import { useEffect, useCallback } from 'react';
import { useAppStore } from '../store';
import type {
  AppConfig,
  ClientEvent,
  ServerEvent,
  PermissionResult,
  Session,
  Message,
  TraceStep,
  ContentBlock,
} from '../types';
import i18n from '../i18n/config';
import { defaultPermissionRules } from '../../shared/permission-rules';

// Check if running in Electron
const isElectron = typeof window !== 'undefined' && window.electronAPI !== undefined;

// Module-level singleton guard so only the FIRST useIPC() caller installs the
// server-event listener. Other callers (PermissionDialog, Sidebar, ChatView,
// etc.) still get the callback API but must NOT re-register the listener —
// the preload's `on()` is a "single-slot" bridge and re-registering (or
// unmounting a subsequent useIPC caller) tears down the single shared
// listener, silently dropping subsequent events from main.
let ipcListenerInstalled = false;

export function useIPC() {
  // Handle incoming server events - only setup once across all useIPC() callers.
  // See module-level `ipcListenerInstalled` guard above for the full reason.
  useEffect(() => {
    if (!isElectron) {
      console.log('[useIPC] Not in Electron, skipping IPC setup');
      return;
    }

    if (ipcListenerInstalled) {
      // A previous useIPC() caller already installed the shared listener.
      // Do nothing here — and crucially return no cleanup, so unmounting
      // this component does NOT tear down the shared listener.
      return;
    }
    ipcListenerInstalled = true;

    console.log('[useIPC] Setting up IPC listener (once)');

    // --- RAF batching for high-frequency events ---
    const pendingPartials: Record<string, string[]> = {};
    let partialRafId: number | null = null;

    const pendingThinking: Record<string, string[]> = {};
    let thinkingRafId: number | null = null;

    const flushPartials = () => {
      partialRafId = null;
      const store = useAppStore.getState();
      for (const sessionId in pendingPartials) {
        const chunks = pendingPartials[sessionId];
        if (chunks.length > 0) {
          store.setPartialMessage(sessionId, chunks.join(''));
          pendingPartials[sessionId] = [];
        }
      }
    };

    const bufferPartial = (sessionId: string, delta: string) => {
      if (!pendingPartials[sessionId]) pendingPartials[sessionId] = [];
      pendingPartials[sessionId].push(delta);
      if (partialRafId === null) {
        partialRafId = requestAnimationFrame(flushPartials);
      }
    };

    const flushThinking = () => {
      thinkingRafId = null;
      const store = useAppStore.getState();
      for (const sessionId in pendingThinking) {
        const chunks = pendingThinking[sessionId];
        if (chunks.length > 0) {
          store.setPartialThinking(sessionId, chunks.join(''));
          pendingThinking[sessionId] = [];
        }
      }
    };

    const bufferThinking = (sessionId: string, delta: string) => {
      if (!pendingThinking[sessionId]) pendingThinking[sessionId] = [];
      pendingThinking[sessionId].push(delta);
      if (thinkingRafId === null) {
        thinkingRafId = requestAnimationFrame(flushThinking);
      }
    };

    type TraceAction =
      | { kind: 'add'; sessionId: string; step: TraceStep }
      | { kind: 'update'; sessionId: string; stepId: string; updates: Partial<TraceStep> };
    let pendingTraces: TraceAction[] = [];
    let traceRafId: number | null = null;

    const flushTraces = () => {
      traceRafId = null;
      const store = useAppStore.getState();
      for (const action of pendingTraces) {
        if (action.kind === 'add') {
          store.addTraceStep(action.sessionId, action.step);
        } else {
          store.updateTraceStep(action.sessionId, action.stepId, action.updates);
        }
      }
      pendingTraces = [];
    };

    const bufferTrace = (action: TraceAction) => {
      pendingTraces.push(action);
      if (traceRafId === null) {
        traceRafId = requestAnimationFrame(flushTraces);
      }
    };

    const applyConfigSnapshot = (config: AppConfig, isConfigured: boolean) => {
      const store = useAppStore.getState();
      const isInitialConfigStatus = !store.hasSeenInitialConfigStatus;
      store.setIsConfigured(isConfigured);
      store.setAppConfig(config);
      // Hydrate settings fields that are persisted on the main side
      // (AppConfig) but surfaced through the `settings` slice on the
      // renderer. Without this, values reset to their hard-coded defaults
      // on every app reboot — because the bootstrap `settings.update`
      // below would push those defaults back to main and overwrite
      // previously-persisted values.
      store.setSettings({
        theme: config.theme || 'light',
        systemPromptFileEnabled: config.systemPromptFileEnabled ?? true,
        systemPromptFilePriority: config.systemPromptFilePriority ?? [
          'CLAUDE.md',
          'AGENTS.md',
          '.cowork/instructions.md',
          'memory.md',
          'instructions.md',
        ],
        globalSkillsPath: config.globalSkillsPath ?? '',
        bashTrustedCommands: config.bashTrustedCommands ?? [],
        bashDenylist: config.bashDenylist ?? [],
        // The permission rules live in the main process's config. The main
        // hydrates them at startup, so the bootstrap `settings.update` below
        // only has to mirror what is already configured — never overwrite it
        // with the renderer's defaults.
        permissionRules:
          Array.isArray(config.permissionRules) && config.permissionRules.length > 0
            ? config.permissionRules
            : defaultPermissionRules(),
        // Display only: main hydrates the trusted directories from its own
        // persisted config at startup, so they are deliberately NOT part of
        // the bootstrap `settings.update` below. Edits reach main through
        // `updateSettings()` like every other settings key.
        trustedDirectories: config.trustedDirectories ?? [],
        permissionTimeoutSeconds: config.permissionTimeoutSeconds ?? 300,
      });
      if (isInitialConfigStatus) {
        store.markInitialConfigStatusSeen();
      }
    };

    const cleanup = window.electronAPI.on((event: ServerEvent) => {
      const store = useAppStore.getState();
      console.log('[useIPC] Received event:', event.type);

      try {
        switch (event.type) {
          case 'session.list':
            store.setSessions(event.payload.sessions);
            break;

          case 'session.status':
            store.updateSession(event.payload.sessionId, {
              status: event.payload.status,
              ...(event.payload.updatedAt != null && { updatedAt: event.payload.updatedAt }),
            });
            if (event.payload.status !== 'running') {
              store.finishExecutionClock(event.payload.sessionId);
              store.setLoading(false);
              store.clearActiveTurn(event.payload.sessionId);
              store.clearPendingTurns(event.payload.sessionId);
              store.clearQueuedMessages(event.payload.sessionId);
            }
            break;

          case 'session.update':
            store.updateSession(event.payload.sessionId, event.payload.updates);
            break;

          case 'stream.message':
            console.log(
              '[useIPC] stream.message received:',
              event.payload.message.role,
              'content:',
              JSON.stringify(event.payload.message.content)
            );
            // Clear pending partial buffer to prevent RAF from appending stale chunks
            delete pendingPartials[event.payload.sessionId];
            // Clear thinking buffer too — final thinking is in the message content blocks
            delete pendingThinking[event.payload.sessionId];
            store.addMessage(event.payload.sessionId, event.payload.message);
            break;

          case 'stream.partial':
            bufferPartial(event.payload.sessionId, event.payload.delta);
            break;

          case 'stream.thinking':
            bufferThinking(event.payload.sessionId, event.payload.delta);
            break;

          case 'trace.step': {
            if (event.payload.step.type === 'thinking' && event.payload.step.status === 'running') {
              const currentState = useAppStore.getState();
              const ss = currentState.sessionStates[event.payload.sessionId];
              const pending = ss?.pendingTurns || [];
              const activeTurn = ss?.activeTurn;
              if (pending.length > 0) {
                store.activateNextTurn(event.payload.sessionId, event.payload.step.id);
              } else if (activeTurn) {
                // 绑定真实 stepId，避免 mock stepId 导致无法清理
                store.updateActiveTurnStep(event.payload.sessionId, event.payload.step.id);
              }
            }
            bufferTrace({
              kind: 'add',
              sessionId: event.payload.sessionId,
              step: event.payload.step,
            });
            break;
          }

          case 'trace.update':
            if (
              event.payload.updates.status &&
              (event.payload.updates.status === 'completed' ||
                event.payload.updates.status === 'error')
            ) {
              store.clearActiveTurn(event.payload.sessionId, event.payload.stepId);
            }
            bufferTrace({
              kind: 'update',
              sessionId: event.payload.sessionId,
              stepId: event.payload.stepId,
              updates: event.payload.updates,
            });
            break;

          case 'permission.request':
            store.setPendingPermission(event.payload);
            break;

          case 'permission.dismiss': {
            const currentPermission = useAppStore.getState().pendingPermission;
            if (currentPermission?.toolUseId === event.payload.toolUseId) {
              store.setPendingPermission(null);
            }
            break;
          }

          case 'stream.executionTime':
            store.updateMessage(event.payload.sessionId, event.payload.messageId, {
              executionTimeMs: event.payload.executionTimeMs,
            });
            break;

          case 'sudo.password.request':
            store.setPendingSudoPassword(event.payload);
            break;

          case 'sudo.password.dismiss': {
            const currentSudo = useAppStore.getState().pendingSudoPassword;
            if (currentSudo?.toolUseId === event.payload.toolUseId) {
              store.setPendingSudoPassword(null);
            }
            break;
          }

          case 'config.status': {
            console.log('[useIPC] config.status received:', event.payload.isConfigured);
            applyConfigSnapshot(event.payload.config, event.payload.isConfigured);
            break;
          }

          case 'sandbox.progress':
            console.log(
              '[useIPC] sandbox.progress received:',
              event.payload.phase,
              event.payload.message
            );
            store.setSandboxSetupProgress(event.payload);
            break;

          case 'sandbox.sync':
            console.log(
              '[useIPC] sandbox.sync received:',
              event.payload.phase,
              event.payload.message
            );
            store.setSandboxSyncStatus(event.payload);
            break;

          case 'skills.storageChanged':
            console.log(
              '[useIPC] skills.storageChanged received:',
              event.payload.path,
              event.payload.reason
            );
            store.setSkillsStorageChangeEvent(event.payload);
            store.setSkillsStorageChangedAt(Date.now());
            break;

          case 'skills.conflict-detected':
            console.log('[useIPC] skills.conflict-detected:', event.payload.skillName);
            // Trigger conflict state refresh in useSkillConflicts
            store.setSkillsStorageChangedAt(Date.now());
            store.setGlobalNotice({
              id: `skill-conflict-${event.payload.skillName}-${Date.now()}`,
              type: 'warning',
              message: `Skill conflict: "${event.payload.skillName}"`,
              messageKey: 'skills.conflictDetectedDesc',
              messageValues: {
                name: event.payload.skillName,
                path: event.payload.customPath,
              },
              action: 'navigate_settings_skills',
            });
            break;

          case 'skills.conflict-resolved':
            console.log(
              '[useIPC] skills.conflict-resolved:',
              event.payload.skillName,
              event.payload.winner
            );
            break;

          case 'skills.session-disabled-changed':
            console.log(
              '[useIPC] skills.session-disabled-changed:',
              event.payload.sessionId,
              event.payload.disabledSkills
            );
            // Trigger re-fetch in ContextPanel so disabled skills state stays in sync
            store.setSkillsStorageChangedAt(Date.now());
            break;

          case 'workdir.changed':
            console.log('[useIPC] workdir.changed received:', event.payload.path);
            store.setWorkingDir(event.payload.path || null);
            // Clear stale orphan data from previous workspace
            store.setWorkspaceOrphans(null);
            store.setShowOrphanCleanup(false);
            // Clear orphan-related global notice if still showing
            if (useAppStore.getState().globalNotice?.action === 'open_orphan_cleanup') {
              store.clearGlobalNotice();
            }
            break;

          case 'session.contextInfo': {
            const p = event.payload;
            const opts: Parameters<typeof store.setSessionContextWindow>[2] = {};
            if (p.toolSchemaTokens !== undefined) opts.toolSchemaTokens = p.toolSchemaTokens;
            if (p.maxOutputTokens !== undefined) opts.maxOutputTokens = p.maxOutputTokens;
            if (p.currentInputTokens !== undefined) opts.currentInputTokens = p.currentInputTokens;
            store.setSessionContextWindow(p.sessionId, p.contextWindow, opts);
            break;
          }

          case 'error':
            console.error('[useIPC] Server error:', event.payload.message);
            store.setLoading(false);
            if (event.payload.code === 'CONFIG_REQUIRED_ACTIVE_SET') {
              store.setGlobalNotice({
                id: `notice-config-required-${Date.now()}`,
                type: 'warning',
                message: i18n.t('api.configRequiredActiveSet'),
                messageKey: 'api.configRequiredActiveSet',
                action:
                  event.payload.action === 'open_api_settings' ? 'open_api_settings' : undefined,
              });
            } else {
              store.setGlobalNotice({
                id: `notice-error-${Date.now()}`,
                type: 'error',
                message: event.payload.message,
              });
            }
            break;

          case 'native-theme.changed':
            store.setSystemDarkMode(event.payload.shouldUseDarkColors);
            break;

          case 'new-session':
            store.setActiveSession(null);
            store.setShowSettings(false);
            break;

          case 'navigate':
            if (event.payload === 'settings') {
              store.setShowSettings(true);
            }
            break;

          case 'workspace.orphans_detected': {
            const payload = event.payload;
            // Validate payload shape (main process may be a different version)
            if (
              !payload ||
              typeof payload !== 'object' ||
              typeof payload.cwd !== 'string' ||
              typeof payload.totalOrphans !== 'number'
            ) {
              console.warn('[useIPC] workspace.orphans_detected: invalid payload, ignoring');
              break;
            }

            // Ignore stale events for a different workspace or when no workspace is set
            const currentCwd = useAppStore.getState().workingDir;
            const activeSessionId = useAppStore.getState().activeSessionId;
            const sessions = useAppStore.getState().sessions;
            const activeSession = activeSessionId
              ? sessions.find((s) => s.id === activeSessionId)
              : null;
            const effectiveCwd = activeSession?.cwd || currentCwd;
            if (!effectiveCwd || payload.cwd !== effectiveCwd) {
              console.log(
                '[useIPC] workspace.orphans_detected: ignoring event for',
                payload.cwd,
                '(effective cwd:',
                effectiveCwd || 'null',
                ')'
              );
              break;
            }

            // Normalize nested arrays — ensure all are string arrays
            const toStringArray = (val: unknown): string[] =>
              Array.isArray(val) ? val.filter((v): v is string => typeof v === 'string') : [];

            const normalizedSkills = {
              inPinned: toStringArray(payload.orphanedSkills?.inPinned),
              inDisabled: toStringArray(payload.orphanedSkills?.inDisabled),
            };
            const normalizedMcp = {
              inDisabled: toStringArray(payload.orphanedMcpServers?.inDisabled),
              inEnabled: toStringArray(payload.orphanedMcpServers?.inEnabled),
            };

            const skillCount =
              normalizedSkills.inPinned.length + normalizedSkills.inDisabled.length;
            const mcpCount = normalizedMcp.inDisabled.length + normalizedMcp.inEnabled.length;
            const totalOrphans = skillCount + mcpCount;

            // Ignore if normalization results in 0 actual orphans
            if (totalOrphans === 0) {
              console.log(
                '[useIPC] workspace.orphans_detected: no valid orphans after normalization'
              );
              break;
            }

            console.log(
              `[useIPC] workspace.orphans_detected: ${totalOrphans} orphans in ${payload.cwd}`
            );

            // Store normalized orphan data for the cleanup modal
            const normalizedPayload = {
              orphanedSkills: normalizedSkills,
              orphanedMcpServers: normalizedMcp,
              totalOrphans,
              cwd: payload.cwd,
            };
            store.setWorkspaceOrphans(normalizedPayload);

            // Build appropriate message
            let messageKey: string;
            const messageValues: Record<string, string | number> = { total: totalOrphans };
            if (skillCount > 0 && mcpCount > 0) {
              messageKey = 'workspace.orphansDetected';
            } else if (skillCount > 0) {
              messageKey = 'workspace.orphansSkillsOnly';
              messageValues.count = skillCount;
            } else {
              messageKey = 'workspace.orphansMcpOnly';
              messageValues.count = mcpCount;
            }

            store.setGlobalNotice({
              id: `workspace-orphans-${Date.now()}`,
              type: 'warning',
              message: `Workspace profile has ${totalOrphans} stale reference(s)`,
              messageKey,
              messageValues,
              action: 'open_orphan_cleanup',
              actionLabel: i18n.t('workspace.reviewCleanup'),
            });
            break;
          }

          default:
            console.log('[useIPC] Unknown server event:', event);
        }
      } catch (err) {
        console.error('[useIPC] Error handling server event:', event.type, err);
      }
    });

    let disposed = false;
    void (async () => {
      try {
        const [config, isConfigured, systemTheme] = await Promise.all([
          window.electronAPI.config.get(),
          window.electronAPI.config.isConfigured(),
          window.electronAPI.getSystemTheme(),
        ]);
        if (disposed) {
          return;
        }
        const store = useAppStore.getState();
        store.setSystemDarkMode(Boolean(systemTheme?.shouldUseDarkColors));
        applyConfigSnapshot(config, Boolean(isConfigured));

        // Bootstrap hydration: push the renderer's (possibly persisted)
        // permission settings to main so the agent has them before the first
        // tool call. Subsequent changes do NOT need to piggyback here —
        // `useAppStore.updateSettings()` already fires `settings.update` for
        // any settings key the UI mutates (see src/renderer/store/index.ts),
        // so `bashTrustedCommands` / `bashDenylist` edits made through the
        // settings UI will reach main automatically.
        //
        // The permission rules are NOT part of this: the main process owns
        // them (they live in its config store) and hydrates them at startup.
        // Pushing them from here could only overwrite a configured list with
        // the renderer's copy. They change through
        // `config.setPermissionRules`, which answers with the list it applied.
        try {
          const latest = useAppStore.getState();
          window.electronAPI.send({
            type: 'settings.update',
            payload: {
              bashTrustedCommands: latest.settings.bashTrustedCommands,
              bashDenylist: latest.settings.bashDenylist,
            } as Record<string, unknown>,
          });
        } catch (syncErr) {
          console.warn('[useIPC] Failed to sync permission settings to main:', syncErr);
        }
      } catch (error) {
        console.error('[useIPC] Failed to bootstrap config/theme state:', error);
      }
    })();

    // Cleanup on unmount only
    return () => {
      disposed = true;
      console.log('[useIPC] Cleaning up IPC listener');
      // Flush any pending RAF batches before cancelling to avoid lost updates
      if (partialRafId !== null) {
        cancelAnimationFrame(partialRafId);
        flushPartials();
      }
      if (thinkingRafId !== null) {
        cancelAnimationFrame(thinkingRafId);
        flushThinking();
      }
      if (traceRafId !== null) {
        cancelAnimationFrame(traceRafId);
        flushTraces();
      }
      cleanup?.();
      // Reset guard so a subsequent mount (e.g., React Strict Mode double-
      // invoke in dev) re-installs the listener instead of silently running
      // with a torn-down bridge.
      ipcListenerInstalled = false;
    };
  }, []); // Empty deps - setup listener only once!

  // Get actions for the rest of the hook
  const addSession = useAppStore((s) => s.addSession);
  const updateSession = useAppStore((s) => s.updateSession);
  const addMessage = useAppStore((s) => s.addMessage);
  const setLoading = useAppStore((s) => s.setLoading);
  const setPendingPermission = useAppStore((s) => s.setPendingPermission);
  const clearActiveTurn = useAppStore((s) => s.clearActiveTurn);
  const activateNextTurn = useAppStore((s) => s.activateNextTurn);
  const clearPendingTurns = useAppStore((s) => s.clearPendingTurns);
  const cancelQueuedMessages = useAppStore((s) => s.cancelQueuedMessages);
  const startExecutionClock = useAppStore((s) => s.startExecutionClock);
  const finishExecutionClock = useAppStore((s) => s.finishExecutionClock);

  // Send event to main process
  const send = useCallback((event: ClientEvent) => {
    if (!isElectron) {
      console.log('[useIPC] Browser mode - would send:', event.type);
      return;
    }
    console.log('[useIPC] Sending:', event.type);
    window.electronAPI.send(event);
  }, []);

  // Invoke and wait for response
  const invoke = useCallback(async <T>(event: ClientEvent): Promise<T> => {
    if (!isElectron) {
      console.log('[useIPC] Browser mode - would invoke:', event.type);
      return null as T;
    }
    console.log('[useIPC] Invoking:', event.type);
    return window.electronAPI.invoke<T>(event);
  }, []);

  // Start a new session
  const startSession = useCallback(
    async (
      title: string,
      promptOrContent: string | ContentBlock[],
      cwd?: string,
      initialDisabledMcpServers?: string[],
      initialPinnedSkills?: string[],
      initialDisabledSkills?: string[]
    ) => {
      setLoading(true);
      console.log('[useIPC] Starting session:', title);

      // Normalize input to ContentBlock array
      const content: ContentBlock[] =
        typeof promptOrContent === 'string'
          ? [{ type: 'text', text: promptOrContent }]
          : promptOrContent;

      // Extract text for legacy backend and session title (if needed)
      const textContent = content.find((block) => block.type === 'text');
      const prompt = textContent && 'text' in textContent ? textContent.text : '';

      // Browser mode mock
      if (!isElectron) {
        const sessionId = `mock-session-${Date.now()}`;
        const session: Session = {
          id: sessionId,
          title: title || 'New Session',
          status: 'running',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          cwd: cwd || '',
          mountedPaths: [],
          allowedTools: [
            'webfetch',
            'websearch',
            'read',
            'write',
            'edit',
            'list_directory',
            'glob',
            'grep',
          ],
          memoryEnabled: true,
        };

        addSession(session);
        useAppStore.getState().setActiveSession(sessionId);

        const userMessage: Message = {
          id: `msg-user-${Date.now()}`,
          sessionId,
          role: 'user',
          content,
          timestamp: Date.now(),
        };
        addMessage(sessionId, userMessage);
        startExecutionClock(sessionId, userMessage.timestamp);
        const mockStepId = `mock-step-${Date.now()}`;
        activateNextTurn(sessionId, mockStepId);

        await new Promise((resolve) => setTimeout(resolve, 500));

        const assistantMessage: Message = {
          id: `msg-assistant-${Date.now()}`,
          sessionId,
          role: 'assistant',
          content: [{ type: 'text', text: `Mock response to: "${prompt}"` }],
          timestamp: Date.now(),
        };
        addMessage(sessionId, assistantMessage);

        updateSession(sessionId, { status: 'idle' });
        clearActiveTurn(sessionId, mockStepId);
        setLoading(false);

        return session;
      }

      // Electron mode
      try {
        const session = await invoke<Session>({
          type: 'session.start',
          payload: {
            title,
            prompt,
            cwd,
            content, // Send full content blocks including images
            initialDisabledMcpServers,
            initialPinnedSkills,
            initialDisabledSkills,
          },
        });
        if (session) {
          addSession(session);
          useAppStore.getState().setActiveSession(session.id);

          // Immediately add user message to UI
          const userMessage: Message = {
            id: `msg-user-${Date.now()}`,
            sessionId: session.id,
            role: 'user',
            content,
            timestamp: Date.now(),
          };
          addMessage(session.id, userMessage);
          startExecutionClock(session.id, userMessage.timestamp);

          // Immediately activate turn to show processing indicator while waiting for API
          const mockStepId = `pending-step-${Date.now()}`;
          activateNextTurn(session.id, mockStepId);
        }
        // Loading will be reset when we receive session.status event
        return session;
      } catch (e) {
        setLoading(false);
        useAppStore.getState().setGlobalNotice({
          id: `notice-session-start-${Date.now()}`,
          type: 'error',
          message: e instanceof Error ? e.message : i18n.t('chat.startFailed'),
          messageKey: e instanceof Error ? undefined : 'chat.startFailed',
        });
        return null;
      }
    },
    [
      invoke,
      addSession,
      addMessage,
      updateSession,
      setLoading,
      activateNextTurn,
      clearActiveTurn,
      startExecutionClock,
    ]
  );

  // Continue an existing session
  const continueSession = useCallback(
    async (sessionId: string, promptOrContent: string | ContentBlock[]) => {
      setLoading(true);
      console.log('[useIPC] Continuing session:', sessionId);

      // Normalize input to ContentBlock array
      const content: ContentBlock[] =
        typeof promptOrContent === 'string'
          ? [{ type: 'text', text: promptOrContent }]
          : promptOrContent;

      // Extract text for legacy backend (if needed)
      const textContent = content.find((block) => block.type === 'text');
      const prompt = textContent && 'text' in textContent ? textContent.text : '';

      // Immediately add user message to UI (for both modes)
      const store = useAppStore.getState();
      const isSessionRunning =
        store.sessions.find((session) => session.id === sessionId)?.status === 'running';
      const ss = store.sessionStates[sessionId];
      const hasActiveTurn = Boolean(ss?.activeTurn);
      const hasPending = (ss?.pendingTurns?.length ?? 0) > 0;
      const shouldQueue = isSessionRunning || hasActiveTurn || hasPending;
      const userMessage: Message = {
        id: `msg-user-${Date.now()}`,
        sessionId,
        role: 'user',
        content,
        timestamp: Date.now(),
        localStatus: shouldQueue ? 'queued' : undefined,
      };
      addMessage(sessionId, userMessage);
      startExecutionClock(sessionId, userMessage.timestamp);

      // Browser mode mock
      if (!isElectron) {
        updateSession(sessionId, { status: 'running' });
        const mockStepId = `mock-step-${Date.now()}`;
        activateNextTurn(sessionId, mockStepId);

        await new Promise((resolve) => setTimeout(resolve, 500));

        const assistantMessage: Message = {
          id: `msg-assistant-${Date.now()}`,
          sessionId,
          role: 'assistant',
          content: [{ type: 'text', text: `Mock response to: "${prompt}"` }],
          timestamp: Date.now(),
        };
        addMessage(sessionId, assistantMessage);

        updateSession(sessionId, { status: 'idle' });
        clearActiveTurn(sessionId, mockStepId);
        clearPendingTurns(sessionId);
        setLoading(false);
        return;
      }

      // Electron mode - send to backend (user message already added above)
      // Immediately activate turn to show processing indicator while waiting for API
      if (!shouldQueue) {
        const mockStepId = `pending-step-${Date.now()}`;
        activateNextTurn(sessionId, mockStepId);
      }

      try {
        send({
          type: 'session.continue',
          payload: {
            sessionId,
            prompt,
            content, // Send full content blocks including images
          },
        });
        // Loading will be reset when we receive session.status event
      } catch (e) {
        setLoading(false);
        useAppStore.getState().setGlobalNotice({
          id: `notice-session-continue-${Date.now()}`,
          type: 'error',
          message: e instanceof Error ? e.message : i18n.t('chat.startFailed'),
          messageKey: e instanceof Error ? undefined : 'chat.startFailed',
        });
      }
    },
    [
      send,
      addMessage,
      updateSession,
      setLoading,
      activateNextTurn,
      clearActiveTurn,
      clearPendingTurns,
      startExecutionClock,
    ]
  );

  const stopSession = useCallback(
    (sessionId: string) => {
      cancelQueuedMessages(sessionId);
      clearPendingTurns(sessionId);
      clearActiveTurn(sessionId);
      finishExecutionClock(sessionId);
      if (!isElectron) {
        updateSession(sessionId, { status: 'idle' });
        setLoading(false);
        return;
      }
      send({ type: 'session.stop', payload: { sessionId } });
      setLoading(false);
    },
    [
      send,
      updateSession,
      setLoading,
      cancelQueuedMessages,
      clearPendingTurns,
      clearActiveTurn,
      finishExecutionClock,
    ]
  );

  const deleteSession = useCallback(
    (sessionId: string) => {
      useAppStore.getState().removeSession(sessionId);
      if (isElectron) {
        send({ type: 'session.delete', payload: { sessionId } });
      }
    },
    [send]
  );

  const batchDeleteSessions = useCallback(
    (sessionIds: string[]) => {
      useAppStore.getState().removeSessions(sessionIds);
      if (isElectron) {
        send({ type: 'session.batchDelete', payload: { sessionIds } });
      }
    },
    [send]
  );

  const listSessions = useCallback(() => {
    if (!isElectron) return;
    send({ type: 'session.list', payload: {} });
  }, [send]);

  // Get messages for a session (from persistent storage)
  const getSessionMessages = useCallback(
    async (sessionId: string): Promise<Message[]> => {
      if (!isElectron) {
        console.log('[useIPC] Browser mode - no persistent messages');
        return [];
      }
      console.log('[useIPC] Getting messages for session:', sessionId);
      const messages = await invoke<Message[]>({
        type: 'session.getMessages',
        payload: { sessionId },
      });
      return messages || [];
    },
    [invoke]
  );

  const getSessionTraceSteps = useCallback(
    async (sessionId: string): Promise<TraceStep[]> => {
      if (!isElectron) {
        console.log('[useIPC] Browser mode - no persistent trace steps');
        return [];
      }
      return (
        (await invoke<TraceStep[]>({ type: 'session.getTraceSteps', payload: { sessionId } })) || []
      );
    },
    [invoke]
  );

  const respondToPermission = useCallback(
    (toolUseId: string, result: PermissionResult, suggestion?: string) => {
      send({
        type: 'permission.response',
        payload: { toolUseId, result, suggestion },
      });
      setPendingPermission(null);
    },
    [send, setPendingPermission]
  );

  const setPendingSudoPassword = useAppStore((s) => s.setPendingSudoPassword);

  const respondToSudoPassword = useCallback(
    (toolUseId: string, password: string | null) => {
      send({
        type: 'sudo.password.response',
        payload: { toolUseId, password },
      });
      setPendingSudoPassword(null);
    },
    [send, setPendingSudoPassword]
  );

  const selectFolder = useCallback(async (): Promise<string | null> => {
    if (!isElectron) {
      return '/mock/folder/path';
    }
    return invoke<string | null>({ type: 'folder.select', payload: {} });
  }, [invoke]);

  const getWorkingDir = useCallback(async (): Promise<string | null> => {
    if (!isElectron) {
      return '/mock/working/dir';
    }
    return invoke<string | null>({ type: 'workdir.get', payload: {} });
  }, [invoke]);

  const changeWorkingDir = useCallback(
    async (
      sessionId?: string,
      currentPath?: string
    ): Promise<{ success: boolean; path: string; error?: string }> => {
      if (!isElectron) {
        return { success: true, path: '/mock/working/dir' };
      }
      return invoke<{ success: boolean; path: string; error?: string }>({
        type: 'workdir.select',
        payload: { sessionId, currentPath },
      });
    },
    [invoke]
  );

  const setWorkingDirDirect = useCallback(
    async (
      path: string,
      sessionId?: string
    ): Promise<{ success: boolean; path: string; error?: string }> => {
      if (!isElectron) {
        // In non-Electron mode, update local state directly since there's no main process
        useAppStore.getState().setWorkingDir(path);
        return { success: true, path };
      }
      return invoke<{ success: boolean; path: string; error?: string }>({
        type: 'workdir.set',
        payload: { path, sessionId },
      });
    },
    [invoke]
  );

  const getMCPServers = useCallback(async () => {
    if (!isElectron) {
      return [];
    }
    // Use the exposed mcp.getServerStatus method
    return window.electronAPI.mcp.getServerStatus();
  }, []);

  return {
    send,
    invoke,
    startSession,
    continueSession,
    stopSession,
    deleteSession,
    batchDeleteSessions,
    listSessions,
    getSessionMessages,
    getSessionTraceSteps,
    respondToPermission,
    respondToSudoPassword,
    selectFolder,
    getWorkingDir,
    changeWorkingDir,
    setWorkingDirDirect,
    getMCPServers,
    isElectron,
  };
}
