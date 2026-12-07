import { contextBridge, ipcRenderer } from 'electron';
import type { WorkspaceInstructionsStatus } from '../shared/workspace-instructions-status';
import type {
  ClientEvent,
  ServerEvent,
  AppConfig,
  CustomProtocolType,
  CreateSetPayload,
  ConfigSaveResult,
  ConfigMutationResult,
  PermissionRulesResult,
  ProviderPresets,
  Skill,
  BuiltinSkillStatus,
  PluginCatalogItemV2,
  InstalledPlugin,
  PluginInstallResultV2,
  PluginGitHubResponse,
  PluginGitHubUpdateResult,
  PluginToggleResult,
  PluginComponentKind,
  ScheduleTask,
  ScheduleCreateInput,
  ScheduleUpdateInput,
  ScheduleTaskRun,
  ProviderModelInfo,
  LocalOllamaDiscoveryResult,
  MemoryOverview,
  MemoryPanelState,
  MemorySearchResult,
  MemoryReadResult,
  MemorySearchScope,
  MemoryDebugFileInfo,
  MemoryDebugFileContent,
  MemoryInspectSessionResult,
  ExperienceDbStatus,
  ExperienceExportResult,
  LocalEmbeddingProgress,
  MemoryBackfillProgress,
  LocalModelStatus,
  MemoryModelCheckResult,
  MemoryRuntimeConfig,
  ThinkingCapabilities,
  CacheWarmingSupport,
} from '../renderer/types';
import type { DiagnosticInput, DiagnosticResult } from '../renderer/types';
import type { ProviderCatalogEntry } from '../shared/provider-catalog';
import type {
  McpServerConfig,
  McpTool,
  McpServerStatus,
  McpPresetsMap,
  RemoteConfig,
  GatewayConfig,
  FeishuChannelConfig,
  PairedUser,
  PairingRequest,
  RemoteSessionMapping,
} from '../shared/ipc-types';

// Track registered callbacks to prevent duplicate listeners
let registeredCallback: ((event: ServerEvent) => void) | null = null;
let ipcListener: ((event: Electron.IpcRendererEvent, data: ServerEvent) => void) | null = null;

// Allowlist of valid ClientEvent types to prevent spoofing arbitrary IPC channels
const ALLOWED_CLIENT_EVENTS: ReadonlySet<string> = new Set<ClientEvent['type']>([
  'session.start',
  'session.continue',
  'session.stop',
  'session.delete',
  'session.batchDelete',
  'session.list',
  'session.getMessages',
  'session.getTraceSteps',
  'permission.response',
  'sudo.password.response',
  'settings.update',
  'folder.select',
  'workdir.get',
  'workdir.set',
  'workdir.select',
  'scheduled-task.catch-up-response',
  'prompt.getSections',
  'prompt.updateSection',
  'prompt.resetSection',
  'prompt.resetAll',
  'prompt.toggleSection',
  'prompt.getDir',
]);

// Expose protected methods that allow the renderer process to use
// the ipcRenderer without exposing the entire object
contextBridge.exposeInMainWorld('electronAPI', {
  // Send events to main process
  send: (event: ClientEvent) => {
    if (!ALLOWED_CLIENT_EVENTS.has(event.type)) {
      console.warn('[Preload] Blocked unauthorized event type:', event.type);
      return;
    }
    console.log('[Preload] Sending event:', event.type);
    ipcRenderer.send('client-event', event);
  },

  // Receive events from main process - ensures only ONE listener
  on: (callback: (event: ServerEvent) => void) => {
    // Remove previous listener if exists
    if (ipcListener) {
      console.log('[Preload] Removing previous listener');
      ipcRenderer.removeListener('server-event', ipcListener);
    }

    registeredCallback = callback;
    ipcListener = (_: Electron.IpcRendererEvent, data: ServerEvent) => {
      console.log('[Preload] Received event:', data.type);
      if (registeredCallback) {
        registeredCallback(data);
      }
    };

    console.log('[Preload] Registering new listener');
    ipcRenderer.on('server-event', ipcListener);

    // Return cleanup function
    return () => {
      console.log('[Preload] Cleanup called');
      if (ipcListener) {
        ipcRenderer.removeListener('server-event', ipcListener);
        ipcListener = null;
        registeredCallback = null;
      }
    };
  },

  // Invoke and wait for response
  invoke: async <T>(event: ClientEvent): Promise<T> => {
    if (!ALLOWED_CLIENT_EVENTS.has(event.type)) {
      console.warn('[Preload] Blocked unauthorized invoke type:', event.type);
      throw new Error(`Unauthorized event type: ${event.type}`);
    }
    console.log('[Preload] Invoking:', event.type);
    return ipcRenderer.invoke('client-invoke', event);
  },

  // Platform info
  platform: process.platform,

  // System theme
  getSystemTheme: () => ipcRenderer.invoke('system.getTheme'),

  // App info
  getVersion: () => ipcRenderer.invoke('get-version'),

  // Open links in default browser
  openExternal: (url: string) => {
    // Sanitize mailto: URLs to strip dangerous query params that could attach files
    let safeUrl = url;
    if (/^mailto:/i.test(url)) {
      try {
        const parsed = new URL(url);
        parsed.searchParams.delete('attach');
        parsed.searchParams.delete('attachment');
        safeUrl = parsed.toString();
      } catch {
        // If URL parsing fails, block the call
        return Promise.resolve(false);
      }
    }
    return ipcRenderer.invoke('shell.openExternal', safeUrl);
  },

  // Get list of installed browsers (macOS)
  getInstalledBrowsers: (): Promise<Array<{ bundleId: string; name: string }>> =>
    ipcRenderer.invoke('shell.getInstalledBrowsers'),

  // Open URL in a specific browser by bundle ID
  openUrlInBrowser: (url: string, bundleId: string): Promise<boolean> =>
    ipcRenderer.invoke('shell.openUrlInBrowser', url, bundleId),

  showItemInFolder: (filePath: string, cwd?: string) =>
    ipcRenderer.invoke('shell.showItemInFolder', filePath, cwd),

  // Select files using native dialog
  selectFiles: (): Promise<string[]> => ipcRenderer.invoke('dialog.selectFiles'),

  artifacts: {
    listRecentFiles: (
      cwd: string,
      sinceMs: number,
      limit = 50
    ): Promise<Array<{ path: string; modifiedAt: number; size: number }>> =>
      ipcRenderer.invoke('artifacts.listRecentFiles', cwd, sinceMs, Math.min(limit, 500)),
  },

  // Config methods
  config: {
    get: (): Promise<AppConfig> => ipcRenderer.invoke('config.get'),
    getPresets: (): Promise<ProviderPresets> => ipcRenderer.invoke('config.getPresets'),
    getProviderCatalog: (): Promise<ProviderCatalogEntry[]> =>
      ipcRenderer.invoke('config.getProviderCatalog'),
    /**
     * Saves config. **Can reject without throwing** — `httpProxy` is validated in
     * main, so callers must check the `success` discriminant, not just catch.
     */
    save: (config: Partial<AppConfig>): Promise<ConfigSaveResult> =>
      ipcRenderer.invoke('config.save', config),
    /**
     * Sets the permission rules. The main process validates the payload and
     * answers with the list it actually applied — `applied` is present even
     * when the payload was rejected, so the renderer can reconcile.
     */
    setPermissionRules: (rules: unknown): Promise<PermissionRulesResult> =>
      ipcRenderer.invoke('config.setPermissionRules', rules),
    // The config-set and custom-endpoint mutations signal failure by **rejecting**
    // (cap reached, duplicate URL, endpoint in use, not found). They return no
    // `success` flag: one that is always true only invites a dead branch.
    createSet: (payload: CreateSetPayload): Promise<ConfigMutationResult> =>
      ipcRenderer.invoke('config.createSet', payload),
    renameSet: (payload: { id: string; name: string }): Promise<ConfigMutationResult> =>
      ipcRenderer.invoke('config.renameSet', payload),
    deleteSet: (payload: { id: string }): Promise<ConfigMutationResult> =>
      ipcRenderer.invoke('config.deleteSet', payload),
    switchSet: (payload: { id: string }): Promise<ConfigMutationResult> =>
      ipcRenderer.invoke('config.switchSet', payload),
    // Custom endpoint CRUD. Returns the full config like the config-set methods,
    // so the renderer re-hydrates from one authoritative payload.
    createCustomEndpoint: (payload: {
      name: string;
      protocol: CustomProtocolType;
      baseUrl: string;
      apiKey?: string;
      defaultModel?: string;
    }): Promise<ConfigMutationResult> => ipcRenderer.invoke('config.createCustomEndpoint', payload),
    updateCustomEndpoint: (payload: {
      id: string;
      name?: string;
      protocol?: CustomProtocolType;
      baseUrl?: string;
      apiKey?: string;
      defaultModel?: string;
    }): Promise<ConfigMutationResult> => ipcRenderer.invoke('config.updateCustomEndpoint', payload),
    /** Rejects when a config set still references the endpoint (design §3.2). */
    deleteCustomEndpoint: (payload: { id: string }): Promise<ConfigMutationResult> =>
      ipcRenderer.invoke('config.deleteCustomEndpoint', payload),
    /**
     * Saves one catalog provider's credential without touching any config set.
     * A field left out is left unchanged; `baseUrl: ''` removes the override.
     * Rejects for `custom` — those credentials are endpoints.
     */
    setProviderCredential: (payload: {
      provider: string;
      apiKey?: string;
      baseUrl?: string;
    }): Promise<ConfigMutationResult> =>
      ipcRenderer.invoke('config.setProviderCredential', payload),
    isConfigured: (): Promise<boolean> => ipcRenderer.invoke('config.isConfigured'),
    listModels: (payload: {
      provider: AppConfig['provider'];
      apiKey: string;
      baseUrl?: string;
    }): Promise<ProviderModelInfo[]> => ipcRenderer.invoke('config.listModels', payload),
    diagnose: (input: DiagnosticInput): Promise<DiagnosticResult> =>
      ipcRenderer.invoke('config.diagnose', input),
    discoverLocal: (payload?: { baseUrl?: string }): Promise<LocalOllamaDiscoveryResult> =>
      ipcRenderer.invoke('config.discover-local', payload),
    getThinkingLevels: (payload: {
      provider: string;
      model: string;
      customProtocol?: string;
      baseUrl?: string;
    }): Promise<ThinkingCapabilities> => ipcRenderer.invoke('config.getThinkingLevels', payload),
    getCacheWarmingSupport: (payload: {
      provider: string;
      model: string;
      customProtocol?: string;
      baseUrl?: string;
    }): Promise<CacheWarmingSupport> =>
      ipcRenderer.invoke('config.getCacheWarmingSupport', payload),
  },

  // Window control methods
  window: {
    minimize: () => ipcRenderer.send('window.minimize'),
    maximize: () => ipcRenderer.send('window.maximize'),
    close: () => ipcRenderer.send('window.close'),
  },

  // Clipboard methods (routed through main process to avoid renderer deprecation)
  clipboard: {
    writeText: (text: string): Promise<void> => ipcRenderer.invoke('clipboard.writeText', text),
  },

  // Chat export
  chat: {
    // Primary: multi-format export (format chosen via the native save dialog)
    export: (request: {
      sessionId: string;
      messageIds?: string[];
      format?: 'md' | 'docx' | 'pdf';
      options?: Partial<{
        includeToolCalls: boolean;
        includeThinking: boolean;
        includeTimestamps: boolean;
        includeTokenUsage: boolean;
        imageHandling: 'skip' | 'placeholder' | 'inline';
      }>;
    }): Promise<{ success: boolean; path?: string; error?: string }> =>
      ipcRenderer.invoke('chat.export', request),
    // Backward-compat alias — invokes 'chat.exportMarkdown' on the main process,
    // which routes through the same multi-format router as 'chat.export'.
    // Both show the full save dialog with .md/.docx/.pdf filters.
    exportMarkdown: (request: {
      sessionId: string;
      messageIds?: string[];
      format?: 'md' | 'docx' | 'pdf';
      options?: Partial<{
        includeToolCalls: boolean;
        includeThinking: boolean;
        includeTimestamps: boolean;
        includeTokenUsage: boolean;
        imageHandling: 'skip' | 'placeholder' | 'inline';
      }>;
    }): Promise<{ success: boolean; path?: string; error?: string }> =>
      ipcRenderer.invoke('chat.exportMarkdown', request),
  },

  // MCP methods
  mcp: {
    getServers: (): Promise<McpServerConfig[]> => ipcRenderer.invoke('mcp.getServers'),
    getServer: (serverId: string): Promise<McpServerConfig | undefined> =>
      ipcRenderer.invoke('mcp.getServer', serverId),
    saveServer: (config: McpServerConfig): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('mcp.saveServer', config),
    deleteServer: (serverId: string): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('mcp.deleteServer', serverId),
    getTools: (): Promise<McpTool[]> => ipcRenderer.invoke('mcp.getTools'),
    getServerStatus: (): Promise<McpServerStatus[]> => ipcRenderer.invoke('mcp.getServerStatus'),
    getPresets: (): Promise<McpPresetsMap> => ipcRenderer.invoke('mcp.getPresets'),
    regenerateDescription: (
      serverId: string
    ): Promise<{ success: boolean; description?: string; error?: string }> =>
      ipcRenderer.invoke('mcp.regenerateDescription', serverId),
    saveDescription: (
      serverId: string,
      description: string
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('mcp.saveDescription', serverId, description),
    toggleSessionServer: (
      sessionId: string,
      serverId: string,
      disabled: boolean
    ): Promise<{ success: boolean; disabledServers?: string[]; error?: string }> =>
      ipcRenderer.invoke('mcp.toggleSessionServer', sessionId, serverId, disabled),
    getSessionDisabledServers: (sessionId: string): Promise<string[]> =>
      ipcRenderer.invoke('mcp.getSessionDisabledServers', sessionId),
    saveWorkspaceProfile: (
      cwd: string,
      disabledServerIds: string[]
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('mcp.saveWorkspaceProfile', cwd, disabledServerIds),
    getWorkspaceProfile: (
      cwd: string
    ): Promise<{ disabled?: string[]; enabled?: string[] } | null> =>
      ipcRenderer.invoke('mcp.getWorkspaceProfile', cwd),
  },

  // Skills methods
  skills: {
    getAll: (): Promise<Skill[]> => ipcRenderer.invoke('skills.getAll'),
    install: (skillPath: string): Promise<{ success: boolean; skill: Skill }> =>
      ipcRenderer.invoke('skills.install', skillPath),
    delete: (skillId: string): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('skills.delete', skillId),
    setEnabled: (skillId: string, enabled: boolean): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('skills.setEnabled', skillId, enabled),
    validate: (skillPath: string): Promise<{ valid: boolean; errors: string[] }> =>
      ipcRenderer.invoke('skills.validate', skillPath),
    getStoragePath: (): Promise<string> => ipcRenderer.invoke('skills.getStoragePath'),
    setStoragePath: (
      targetPath: string,
      migrate = true
    ): Promise<{
      success: boolean;
      path: string;
      migratedCount: number;
      skippedCount: number;
      error?: string;
    }> => ipcRenderer.invoke('skills.setStoragePath', targetPath, migrate),
    openStoragePath: (): Promise<{ success: boolean; path: string; error?: string }> =>
      ipcRenderer.invoke('skills.openStoragePath'),
    toggleSessionPin: (
      sessionId: string,
      skillId: string,
      pinned: boolean
    ): Promise<{ success: boolean; pinnedSkills?: string[]; error?: string }> =>
      ipcRenderer.invoke('skills.toggleSessionPin', sessionId, skillId, pinned),
    getSessionPinnedSkills: (sessionId: string): Promise<string[]> =>
      ipcRenderer.invoke('skills.getSessionPinnedSkills', sessionId),
    getBuiltinStatus: (): Promise<BuiltinSkillStatus[]> =>
      ipcRenderer.invoke('skills.getBuiltinStatus'),
    setUserModified: (
      skillName: string,
      protect: boolean
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('skills.setUserModified', skillName, protect),
    forceRefreshBuiltin: (skillName: string): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('skills.forceRefreshBuiltin', skillName),

    // --- Conflict Resolution ---
    getConflictConfig: (): Promise<import('../shared/skill-conflict-types').SkillConflictConfig> =>
      ipcRenderer.invoke('skills.getConflictConfig'),
    setConflictPolicy: (
      policy: import('../shared/skill-conflict-types').ConflictPolicy
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('skills.setConflictPolicy', policy),
    setSourceOverride: (
      skillName: string,
      source: import('../shared/skill-conflict-types').SkillSource
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('skills.setSourceOverride', skillName, source),
    toggleDisabled: (
      skillName: string,
      disabled: boolean
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('skills.toggleDisabled', skillName, disabled),
    acknowledgeConflict: (
      skillName: string,
      choice: import('../shared/skill-conflict-types').SkillSource
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('skills.acknowledgeConflict', skillName, choice),
    getConflicts: (): Promise<{
      conflicts: import('../shared/skill-conflict-types').SkillConflict[];
      notImplemented?: boolean;
    }> => ipcRenderer.invoke('skills.getConflicts'),
    resetToBuiltin: (skillName: string): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('skills.resetToBuiltin', skillName),

    // --- Workspace Profiles ---
    toggleSessionDisabled: (
      sessionId: string,
      skillId: string,
      disabled: boolean
    ): Promise<{ success: boolean; disabledSkills?: string[]; error?: string }> =>
      ipcRenderer.invoke('skills.toggleSessionDisabled', sessionId, skillId, disabled),
    getSessionDisabledSkills: (sessionId: string): Promise<string[]> =>
      ipcRenderer.invoke('skills.getSessionDisabledSkills', sessionId),
    getWorkspaceProfile: (
      cwd: string
    ): Promise<import('../shared/skill-conflict-types').SkillsWorkspaceProfile | null> =>
      ipcRenderer.invoke('skills.getWorkspaceProfile', cwd),
    saveWorkspaceProfile: (
      cwd: string,
      profile: import('../shared/skill-conflict-types').SkillsWorkspaceProfile
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('skills.saveWorkspaceProfile', cwd, profile),
    seedSessionFromProfile: (
      sessionId: string,
      profile: { pinned?: string[]; disabled?: string[] }
    ): Promise<{
      success: boolean;
      pinnedSkills?: string[];
      disabledSkills?: string[];
      error?: string;
    }> => ipcRenderer.invoke('skills.seedSessionFromProfile', sessionId, profile),
  },

  // Environment methods
  env: {
    getEffectivePath: (): Promise<string> => ipcRenderer.invoke('env.getEffectivePath'),
  },

  // Workspace instructions status
  workspaceInstructions: {
    getStatus: (cwd?: string): Promise<WorkspaceInstructionsStatus> =>
      ipcRenderer.invoke('workspace-instructions.getStatus', cwd),
  },

  // Workspace orphan detection & cleanup
  workspace: {
    detectOrphans: (
      cwd: string
    ): Promise<import('../shared/workspace-orphan-types').OrphanDetectionResult | null> =>
      ipcRenderer.invoke('workspace.detectOrphans', cwd),
    cleanupOrphans: (
      payload: import('../shared/workspace-orphan-types').OrphanCleanupPayload
    ): Promise<import('../shared/workspace-orphan-types').OrphanCleanupResult> =>
      ipcRenderer.invoke('workspace.cleanupOrphans', payload),
    dismissOrphanNotice: (cwd: string): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('workspace.dismissOrphanNotice', cwd),
  },

  plugins: {
    listCatalog: (options?: { installableOnly?: boolean }): Promise<PluginCatalogItemV2[]> =>
      ipcRenderer.invoke('plugins.listCatalog', options),
    listInstalled: (): Promise<InstalledPlugin[]> => ipcRenderer.invoke('plugins.listInstalled'),
    install: (pluginName: string): Promise<PluginInstallResultV2> =>
      ipcRenderer.invoke('plugins.install', pluginName),
    installFromFile: (): Promise<PluginInstallResultV2 | null> =>
      ipcRenderer.invoke('plugins.installFromFile'),
    installFromGitHub: (url: string): Promise<PluginGitHubResponse<PluginInstallResultV2>> =>
      ipcRenderer.invoke('plugins.installFromGitHub', url),
    updateFromGitHub: (pluginId: string): Promise<PluginGitHubResponse<PluginGitHubUpdateResult>> =>
      ipcRenderer.invoke('plugins.updateFromGitHub', pluginId),
    getSessionPinnedPlugins: (sessionId: string): Promise<string[]> =>
      ipcRenderer.invoke('plugins.getSessionPinnedPlugins', sessionId),
    toggleSessionPluginPin: (sessionId: string, pluginId: string): Promise<string[]> =>
      ipcRenderer.invoke('plugins.toggleSessionPluginPin', sessionId, pluginId),
    setEnabled: (pluginId: string, enabled: boolean): Promise<PluginToggleResult> =>
      ipcRenderer.invoke('plugins.setEnabled', pluginId, enabled),
    setComponentEnabled: (
      pluginId: string,
      component: PluginComponentKind,
      enabled: boolean
    ): Promise<PluginToggleResult> =>
      ipcRenderer.invoke('plugins.setComponentEnabled', pluginId, component, enabled),
    uninstall: (pluginId: string): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('plugins.uninstall', pluginId),
  },

  // Sandbox methods
  sandbox: {
    getStatus: (): Promise<{
      platform: string;
      mode: string;
      initialized: boolean;
      wsl?: {
        available: boolean;
        distro?: string;
        nodeAvailable?: boolean;
        version?: string;
        pythonAvailable?: boolean;
        pythonVersion?: string;
        pipAvailable?: boolean;
        claudeCodeAvailable?: boolean;
      };
      lima?: {
        available: boolean;
        instanceExists?: boolean;
        instanceRunning?: boolean;
        instanceName?: string;
        nodeAvailable?: boolean;
        version?: string;
        pythonAvailable?: boolean;
        pythonVersion?: string;
        pipAvailable?: boolean;
        claudeCodeAvailable?: boolean;
      };
      error?: string;
    }> => ipcRenderer.invoke('sandbox.getStatus'),
    checkWSL: (): Promise<{
      available: boolean;
      distro?: string;
      nodeAvailable?: boolean;
      version?: string;
      pythonAvailable?: boolean;
      pythonVersion?: string;
      pipAvailable?: boolean;
      claudeCodeAvailable?: boolean;
    }> => ipcRenderer.invoke('sandbox.checkWSL'),
    checkLima: (): Promise<{
      available: boolean;
      instanceExists?: boolean;
      instanceRunning?: boolean;
      instanceName?: string;
      nodeAvailable?: boolean;
      version?: string;
      pythonAvailable?: boolean;
      pythonVersion?: string;
      pipAvailable?: boolean;
      claudeCodeAvailable?: boolean;
    }> => ipcRenderer.invoke('sandbox.checkLima'),
    installNodeInWSL: (distro: string): Promise<boolean> =>
      ipcRenderer.invoke('sandbox.installNodeInWSL', distro),
    installPythonInWSL: (distro: string): Promise<boolean> =>
      ipcRenderer.invoke('sandbox.installPythonInWSL', distro),
    installNodeInLima: (): Promise<boolean> => ipcRenderer.invoke('sandbox.installNodeInLima'),
    installPythonInLima: (): Promise<boolean> => ipcRenderer.invoke('sandbox.installPythonInLima'),
    startLimaInstance: (): Promise<boolean> => ipcRenderer.invoke('sandbox.startLimaInstance'),
    stopLimaInstance: (): Promise<boolean> => ipcRenderer.invoke('sandbox.stopLimaInstance'),
    retrySetup: (): Promise<{ success: boolean; error?: string; result?: unknown }> =>
      ipcRenderer.invoke('sandbox.retrySetup'),
    retryLimaSetup: (): Promise<{ success: boolean; error?: string; result?: unknown }> =>
      ipcRenderer.invoke('sandbox.retryLimaSetup'),
  },

  // Logs methods
  logs: {
    getPath: (): Promise<string | null> => ipcRenderer.invoke('logs.getPath'),
    getDirectory: (): Promise<string> => ipcRenderer.invoke('logs.getDirectory'),
    getAll: (): Promise<Array<{ name: string; path: string; size: number; mtime: Date }>> =>
      ipcRenderer.invoke('logs.getAll'),
    export: (): Promise<{ success: boolean; path?: string; size?: number; error?: string }> =>
      ipcRenderer.invoke('logs.export'),
    open: (): Promise<{ success: boolean; error?: string }> => ipcRenderer.invoke('logs.open'),
    clear: (): Promise<{ success: boolean; deletedCount?: number; error?: string }> =>
      ipcRenderer.invoke('logs.clear'),
    setEnabled: (
      enabled: boolean
    ): Promise<{ success: boolean; enabled?: boolean; error?: string }> =>
      ipcRenderer.invoke('logs.setEnabled', enabled),
    isEnabled: (): Promise<{ success: boolean; enabled?: boolean; error?: string }> =>
      ipcRenderer.invoke('logs.isEnabled'),
    write: (
      level: 'info' | 'warn' | 'error',
      ...args: unknown[]
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('logs.write', level, ...args),
  },

  // Remote control methods
  remote: {
    getConfig: (): Promise<RemoteConfig> => ipcRenderer.invoke('remote.getConfig'),
    getStatus: (): Promise<{
      running: boolean;
      port?: number;
      publicUrl?: string;
      channels: Array<{ type: string; connected: boolean; error?: string }>;
      activeSessions: number;
      pendingPairings: number;
    }> => ipcRenderer.invoke('remote.getStatus'),
    setEnabled: (enabled: boolean): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('remote.setEnabled', enabled),
    updateGatewayConfig: (
      config: Partial<GatewayConfig>
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('remote.updateGatewayConfig', config),
    updateFeishuConfig: (
      config: FeishuChannelConfig
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('remote.updateFeishuConfig', config),
    getPairedUsers: (): Promise<PairedUser[]> => ipcRenderer.invoke('remote.getPairedUsers'),
    getPendingPairings: (): Promise<PairingRequest[]> =>
      ipcRenderer.invoke('remote.getPendingPairings'),
    approvePairing: (
      channelType: string,
      userId: string
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('remote.approvePairing', channelType, userId),
    revokePairing: (
      channelType: string,
      userId: string
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('remote.revokePairing', channelType, userId),
    rejectPairing: (
      channelType: string,
      userId: string
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('remote.rejectPairing', channelType, userId),
    getRemoteSessions: (): Promise<RemoteSessionMapping[]> =>
      ipcRenderer.invoke('remote.getRemoteSessions'),
    clearRemoteSession: (sessionId: string): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('remote.clearRemoteSession', sessionId),
    getTunnelStatus: (): Promise<{
      connected: boolean;
      url: string | null;
      provider: string;
      error?: string;
    }> => ipcRenderer.invoke('remote.getTunnelStatus'),
    getWebhookUrl: (): Promise<string | null> => ipcRenderer.invoke('remote.getWebhookUrl'),
    restart: (): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('remote.restart'),
  },

  schedule: {
    list: (): Promise<ScheduleTask[]> => ipcRenderer.invoke('schedule.list'),
    create: (payload: ScheduleCreateInput): Promise<ScheduleTask> =>
      ipcRenderer.invoke('schedule.create', payload),
    update: (id: string, updates: ScheduleUpdateInput): Promise<ScheduleTask | null> =>
      ipcRenderer.invoke('schedule.update', id, updates),
    delete: (id: string): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('schedule.delete', id),
    toggle: (id: string, enabled: boolean): Promise<ScheduleTask | null> =>
      ipcRenderer.invoke('schedule.toggle', id, enabled),
    runNow: (id: string): Promise<ScheduleTask | null> => ipcRenderer.invoke('schedule.runNow', id),
    getHistory: (taskId: string): Promise<ScheduleTaskRun[]> =>
      ipcRenderer.invoke('schedule.getHistory', taskId),
  },

  memory: {
    getOverview: (cwd?: string): Promise<MemoryOverview> =>
      ipcRenderer.invoke('memory.getOverview', cwd),
    getPanelState: (cwd?: string, sessionId?: string): Promise<MemoryPanelState> =>
      ipcRenderer.invoke('memory.getPanelState', cwd, sessionId),
    search: (payload: {
      query: string;
      cwd?: string;
      sourceWorkspace?: string | null;
      scope?: MemorySearchScope;
      limit?: number;
    }): Promise<MemorySearchResult[]> => ipcRenderer.invoke('memory.search', payload),
    read: (id: string): Promise<MemoryReadResult | null> => ipcRenderer.invoke('memory.read', id),
    rebuildWorkspace: (cwd: string): Promise<{ success: boolean; workspaceKey: string }> =>
      ipcRenderer.invoke('memory.rebuildWorkspace', cwd),
    clearWorkspace: (cwd: string): Promise<{ success: boolean; workspaceKey: string }> =>
      ipcRenderer.invoke('memory.clearWorkspace', cwd),
    clearCoreMemory: (): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('memory.clearCoreMemory'),
    dismissIngestionErrors: (): Promise<{ success: boolean; clearedCount: number }> =>
      ipcRenderer.invoke('memory.dismissIngestionErrors'),
    deleteCoreEntry: (combinedKey: string): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('memory.deleteCoreEntry', combinedKey),
    updateCoreEntry: (combinedKey: string, newValue: string): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('memory.updateCoreEntry', combinedKey, newValue),
    rebuildAll: (): Promise<{ success: boolean; workspaceCount: number; sessionCount: number }> =>
      ipcRenderer.invoke('memory.rebuildAll'),
    listFiles: (): Promise<MemoryDebugFileInfo[]> => ipcRenderer.invoke('memory.listFiles'),
    readFile: (filePath: string): Promise<MemoryDebugFileContent> =>
      ipcRenderer.invoke('memory.readFile', filePath),
    inspectSession: (
      sessionId: string,
      workspaceKey?: string
    ): Promise<MemoryInspectSessionResult | null> =>
      ipcRenderer.invoke('memory.inspectSession', sessionId, workspaceKey),
    setEnabled: (enabled: boolean): Promise<{ success: boolean; enabled: boolean }> =>
      ipcRenderer.invoke('memory.setEnabled', enabled),
    getBuiltinExtractionPrompt: (): Promise<string> =>
      ipcRenderer.invoke('memory.getBuiltinExtractionPrompt'),
    getCustomExtractionPrompt: (): Promise<{ exists: boolean; content: string }> =>
      ipcRenderer.invoke('memory.getCustomExtractionPrompt'),
    createCustomExtractionPrompt: (): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('memory.createCustomExtractionPrompt'),
    deleteCustomExtractionPrompt: (): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('memory.deleteCustomExtractionPrompt'),
    openFileInEditor: (): Promise<void> => ipcRenderer.invoke('memory.openFileInEditor'),
    removeLocalModel: (): Promise<{ success: boolean; removed: boolean; error?: string }> =>
      ipcRenderer.invoke('memory.removeLocalModel'),
    isLocalModelDownloaded: (): Promise<{ downloaded: boolean }> =>
      ipcRenderer.invoke('memory.isLocalModelDownloaded'),
    isEmbeddingFormatStale: (): Promise<{ stale: boolean; modelStale: boolean }> =>
      ipcRenderer.invoke('memory.isEmbeddingFormatStale'),
    getLocalModelStatus: (): Promise<LocalModelStatus> =>
      ipcRenderer.invoke('memory.getLocalModelStatus'),
    warmUpLocalModel: (force?: boolean): Promise<LocalModelStatus> =>
      ipcRenderer.invoke('memory.warmUpLocalModel', force),
    checkModelAvailability: (draft: MemoryRuntimeConfig): Promise<MemoryModelCheckResult> =>
      ipcRenderer.invoke('memory.checkModelAvailability', draft),
    getExperienceDbStatus: (): Promise<
      { success: true; status: ExperienceDbStatus } | { success: false; error: string }
    > => ipcRenderer.invoke('memory.getExperienceDbStatus'),
    exportExperienceMemoryToFile: (): Promise<ExperienceExportResult> =>
      ipcRenderer.invoke('memory.exportExperienceMemoryToFile'),
    vacuumExperienceDb: (): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('memory.vacuumExperienceDb'),
    backfillEmbeddings: (): Promise<{
      success: boolean;
      embedded: number;
      failed: number;
      error?: string;
    }> => ipcRenderer.invoke('memory.backfillEmbeddings'),
    countEmbeddingBackfill: (): Promise<{ sessionCount: number; chunkCount: number }> =>
      ipcRenderer.invoke('memory.countEmbeddingBackfill'),
    onBackfillProgress: (callback: (p: MemoryBackfillProgress) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, p: MemoryBackfillProgress) => {
        try {
          callback(p);
        } catch (err) {
          console.error('[preload] onBackfillProgress callback threw:', err);
        }
      };
      ipcRenderer.on('memory.backfillProgress', listener);
      return () => ipcRenderer.removeListener('memory.backfillProgress', listener);
    },
    onLocalEmbeddingProgress: (callback: (p: LocalEmbeddingProgress) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, p: LocalEmbeddingProgress) => {
        try {
          callback(p);
        } catch (err) {
          console.error('[preload] onLocalEmbeddingProgress callback threw:', err);
        }
      };
      ipcRenderer.on('memory.localEmbeddingProgress', listener);
      return () => ipcRenderer.removeListener('memory.localEmbeddingProgress', listener);
    },
  },
});

// Type declaration for the renderer process
declare global {
  interface Window {
    electronAPI: {
      send: (event: ClientEvent) => void;
      on: (callback: (event: ServerEvent) => void) => () => void;
      invoke: <T>(event: ClientEvent) => Promise<T>;
      platform: NodeJS.Platform;
      getSystemTheme: () => Promise<{ shouldUseDarkColors: boolean }>;
      getVersion: () => Promise<string>;
      openExternal: (url: string) => Promise<boolean>;
      getInstalledBrowsers: () => Promise<Array<{ bundleId: string; name: string }>>;
      openUrlInBrowser: (url: string, bundleId: string) => Promise<boolean>;
      showItemInFolder: (filePath: string, cwd?: string) => Promise<boolean>;
      selectFiles: () => Promise<string[]>;
      artifacts: {
        listRecentFiles: (
          cwd: string,
          sinceMs: number,
          limit?: number
        ) => Promise<Array<{ path: string; modifiedAt: number; size: number }>>;
      };
      config: {
        get: () => Promise<AppConfig>;
        getPresets: () => Promise<ProviderPresets>;
        getProviderCatalog: () => Promise<ProviderCatalogEntry[]>;
        save: (config: Partial<AppConfig>) => Promise<ConfigSaveResult>;
        setPermissionRules: (rules: unknown) => Promise<PermissionRulesResult>;
        createSet: (payload: CreateSetPayload) => Promise<ConfigMutationResult>;
        renameSet: (payload: { id: string; name: string }) => Promise<ConfigMutationResult>;
        deleteSet: (payload: { id: string }) => Promise<ConfigMutationResult>;
        switchSet: (payload: { id: string }) => Promise<ConfigMutationResult>;
        createCustomEndpoint: (payload: {
          name: string;
          protocol: CustomProtocolType;
          baseUrl: string;
          apiKey?: string;
          defaultModel?: string;
        }) => Promise<ConfigMutationResult>;
        updateCustomEndpoint: (payload: {
          id: string;
          name?: string;
          protocol?: CustomProtocolType;
          baseUrl?: string;
          apiKey?: string;
          defaultModel?: string;
        }) => Promise<ConfigMutationResult>;
        deleteCustomEndpoint: (payload: { id: string }) => Promise<ConfigMutationResult>;
        setProviderCredential: (payload: {
          provider: string;
          apiKey?: string;
          baseUrl?: string;
        }) => Promise<ConfigMutationResult>;
        isConfigured: () => Promise<boolean>;
        listModels: (payload: {
          provider: AppConfig['provider'];
          apiKey: string;
          baseUrl?: string;
        }) => Promise<ProviderModelInfo[]>;
        diagnose: (input: DiagnosticInput) => Promise<DiagnosticResult>;
        discoverLocal: (payload?: { baseUrl?: string }) => Promise<LocalOllamaDiscoveryResult>;
        getThinkingLevels: (payload: {
          provider: string;
          model: string;
          customProtocol?: string;
          baseUrl?: string;
        }) => Promise<ThinkingCapabilities>;
        getCacheWarmingSupport: (payload: {
          provider: string;
          model: string;
          customProtocol?: string;
          baseUrl?: string;
        }) => Promise<CacheWarmingSupport>;
      };
      window: {
        minimize: () => void;
        maximize: () => void;
        close: () => void;
      };
      clipboard: {
        writeText: (text: string) => Promise<void>;
      };
      chat: {
        export: (request: {
          sessionId: string;
          messageIds?: string[];
          format?: 'md' | 'docx' | 'pdf';
          options?: Partial<{
            includeToolCalls: boolean;
            includeThinking: boolean;
            includeTimestamps: boolean;
            includeTokenUsage: boolean;
            imageHandling: 'skip' | 'placeholder' | 'inline';
          }>;
        }) => Promise<{ success: boolean; path?: string; error?: string }>;
        // Backward-compat alias — forwards to chat.export
        exportMarkdown: (request: {
          sessionId: string;
          messageIds?: string[];
          format?: 'md' | 'docx' | 'pdf';
          options?: Partial<{
            includeToolCalls: boolean;
            includeThinking: boolean;
            includeTimestamps: boolean;
            includeTokenUsage: boolean;
            imageHandling: 'skip' | 'placeholder' | 'inline';
          }>;
        }) => Promise<{ success: boolean; path?: string; error?: string }>;
      };
      mcp: {
        getServers: () => Promise<McpServerConfig[]>;
        getServer: (serverId: string) => Promise<McpServerConfig | undefined>;
        saveServer: (config: McpServerConfig) => Promise<{ success: boolean; error?: string }>;
        deleteServer: (serverId: string) => Promise<{ success: boolean }>;
        getTools: () => Promise<McpTool[]>;
        getServerStatus: () => Promise<McpServerStatus[]>;
        getPresets: () => Promise<McpPresetsMap>;
        regenerateDescription: (
          serverId: string
        ) => Promise<{ success: boolean; description?: string; error?: string }>;
        saveDescription: (
          serverId: string,
          description: string
        ) => Promise<{ success: boolean; error?: string }>;
        toggleSessionServer: (
          sessionId: string,
          serverId: string,
          disabled: boolean
        ) => Promise<{ success: boolean; disabledServers?: string[]; error?: string }>;
        getSessionDisabledServers: (sessionId: string) => Promise<string[]>;
        saveWorkspaceProfile: (
          cwd: string,
          disabledServerIds: string[]
        ) => Promise<{ success: boolean; error?: string }>;
        getWorkspaceProfile: (
          cwd: string
        ) => Promise<{ disabled?: string[]; enabled?: string[] } | null>;
      };
      skills: {
        getAll: () => Promise<Skill[]>;
        install: (skillPath: string) => Promise<{ success: boolean; skill: Skill }>;
        delete: (skillId: string) => Promise<{ success: boolean }>;
        setEnabled: (skillId: string, enabled: boolean) => Promise<{ success: boolean }>;
        validate: (skillPath: string) => Promise<{ valid: boolean; errors: string[] }>;
        getStoragePath: () => Promise<string>;
        setStoragePath: (
          targetPath: string,
          migrate?: boolean
        ) => Promise<{
          success: boolean;
          path: string;
          migratedCount: number;
          skippedCount: number;
          error?: string;
        }>;
        openStoragePath: () => Promise<{ success: boolean; path: string; error?: string }>;
        toggleSessionPin: (
          sessionId: string,
          skillId: string,
          pinned: boolean
        ) => Promise<{ success: boolean; pinnedSkills?: string[]; error?: string }>;
        getSessionPinnedSkills: (sessionId: string) => Promise<string[]>;
        getBuiltinStatus: () => Promise<BuiltinSkillStatus[]>;
        setUserModified: (
          skillName: string,
          protect: boolean
        ) => Promise<{ success: boolean; error?: string }>;
        forceRefreshBuiltin: (skillName: string) => Promise<{ success: boolean; error?: string }>;

        // Conflict Resolution
        getConflictConfig: () => Promise<
          import('../shared/skill-conflict-types').SkillConflictConfig
        >;
        setConflictPolicy: (
          policy: import('../shared/skill-conflict-types').ConflictPolicy
        ) => Promise<{ success: boolean; error?: string }>;
        setSourceOverride: (
          skillName: string,
          source: import('../shared/skill-conflict-types').SkillSource
        ) => Promise<{ success: boolean; error?: string }>;
        toggleDisabled: (
          skillName: string,
          disabled: boolean
        ) => Promise<{ success: boolean; error?: string }>;
        acknowledgeConflict: (
          skillName: string,
          choice: import('../shared/skill-conflict-types').SkillSource
        ) => Promise<{ success: boolean; error?: string }>;
        getConflicts: () => Promise<{
          conflicts: import('../shared/skill-conflict-types').SkillConflict[];
          notImplemented?: boolean;
        }>;
        resetToBuiltin: (skillName: string) => Promise<{ success: boolean; error?: string }>;

        // Workspace Profiles
        toggleSessionDisabled: (
          sessionId: string,
          skillId: string,
          disabled: boolean
        ) => Promise<{ success: boolean; disabledSkills?: string[]; error?: string }>;
        getSessionDisabledSkills: (sessionId: string) => Promise<string[]>;
        getWorkspaceProfile: (
          cwd: string
        ) => Promise<import('../shared/skill-conflict-types').SkillsWorkspaceProfile | null>;
        saveWorkspaceProfile: (
          cwd: string,
          profile: import('../shared/skill-conflict-types').SkillsWorkspaceProfile
        ) => Promise<{ success: boolean; error?: string }>;
        seedSessionFromProfile: (
          sessionId: string,
          profile: { pinned?: string[]; disabled?: string[] }
        ) => Promise<{
          success: boolean;
          pinnedSkills?: string[];
          disabledSkills?: string[];
          error?: string;
        }>;
      };
      env: {
        getEffectivePath: () => Promise<string>;
      };
      workspaceInstructions: {
        getStatus: (cwd?: string) => Promise<WorkspaceInstructionsStatus>;
      };
      workspace: {
        detectOrphans: (
          cwd: string
        ) => Promise<import('../shared/workspace-orphan-types').OrphanDetectionResult | null>;
        cleanupOrphans: (
          payload: import('../shared/workspace-orphan-types').OrphanCleanupPayload
        ) => Promise<import('../shared/workspace-orphan-types').OrphanCleanupResult>;
        dismissOrphanNotice: (cwd: string) => Promise<{ success: boolean; error?: string }>;
      };
      plugins: {
        listCatalog: (options?: { installableOnly?: boolean }) => Promise<PluginCatalogItemV2[]>;
        listInstalled: () => Promise<InstalledPlugin[]>;
        install: (pluginName: string) => Promise<PluginInstallResultV2>;
        installFromFile: () => Promise<PluginInstallResultV2 | null>;
        installFromGitHub: (url: string) => Promise<PluginGitHubResponse<PluginInstallResultV2>>;
        updateFromGitHub: (
          pluginId: string
        ) => Promise<PluginGitHubResponse<PluginGitHubUpdateResult>>;
        getSessionPinnedPlugins: (sessionId: string) => Promise<string[]>;
        toggleSessionPluginPin: (sessionId: string, pluginId: string) => Promise<string[]>;
        setEnabled: (pluginId: string, enabled: boolean) => Promise<PluginToggleResult>;
        setComponentEnabled: (
          pluginId: string,
          component: PluginComponentKind,
          enabled: boolean
        ) => Promise<PluginToggleResult>;
        uninstall: (pluginId: string) => Promise<{ success: boolean }>;
      };
      sandbox: {
        getStatus: () => Promise<{
          platform: string;
          mode: string;
          initialized: boolean;
          wsl?: {
            available: boolean;
            distro?: string;
            nodeAvailable?: boolean;
            version?: string;
            pythonAvailable?: boolean;
            pythonVersion?: string;
            pipAvailable?: boolean;
            claudeCodeAvailable?: boolean;
          };
          lima?: {
            available: boolean;
            instanceExists?: boolean;
            instanceRunning?: boolean;
            instanceName?: string;
            nodeAvailable?: boolean;
            version?: string;
            pythonAvailable?: boolean;
            pythonVersion?: string;
            pipAvailable?: boolean;
            claudeCodeAvailable?: boolean;
          };
          error?: string;
        }>;
        checkWSL: () => Promise<{
          available: boolean;
          distro?: string;
          nodeAvailable?: boolean;
          version?: string;
          pythonAvailable?: boolean;
          pythonVersion?: string;
          pipAvailable?: boolean;
          claudeCodeAvailable?: boolean;
        }>;
        checkLima: () => Promise<{
          available: boolean;
          instanceExists?: boolean;
          instanceRunning?: boolean;
          instanceName?: string;
          nodeAvailable?: boolean;
          version?: string;
          pythonAvailable?: boolean;
          pythonVersion?: string;
          pipAvailable?: boolean;
          claudeCodeAvailable?: boolean;
        }>;
        installNodeInWSL: (distro: string) => Promise<boolean>;
        installPythonInWSL: (distro: string) => Promise<boolean>;
        installNodeInLima: () => Promise<boolean>;
        installPythonInLima: () => Promise<boolean>;
        startLimaInstance: () => Promise<boolean>;
        stopLimaInstance: () => Promise<boolean>;
        retrySetup: () => Promise<{ success: boolean; error?: string; result?: unknown }>;
        retryLimaSetup: () => Promise<{ success: boolean; error?: string; result?: unknown }>;
      };
      logs: {
        getPath: () => Promise<string | null>;
        getDirectory: () => Promise<string>;
        getAll: () => Promise<Array<{ name: string; path: string; size: number; mtime: Date }>>;
        export: () => Promise<{ success: boolean; path?: string; size?: number; error?: string }>;
        open: () => Promise<{ success: boolean; error?: string }>;
        clear: () => Promise<{ success: boolean; deletedCount?: number; error?: string }>;
        setEnabled: (
          enabled: boolean
        ) => Promise<{ success: boolean; enabled?: boolean; error?: string }>;
        isEnabled: () => Promise<{ success: boolean; enabled?: boolean; error?: string }>;
        write: (
          level: 'info' | 'warn' | 'error',
          ...args: unknown[]
        ) => Promise<{ success: boolean; error?: string }>;
      };
      remote: {
        getConfig: () => Promise<RemoteConfig>;
        getStatus: () => Promise<{
          running: boolean;
          port?: number;
          publicUrl?: string;
          channels: Array<{ type: string; connected: boolean; error?: string }>;
          activeSessions: number;
          pendingPairings: number;
        }>;
        setEnabled: (enabled: boolean) => Promise<{ success: boolean; error?: string }>;
        updateGatewayConfig: (
          config: Partial<GatewayConfig>
        ) => Promise<{ success: boolean; error?: string }>;
        updateFeishuConfig: (
          config: FeishuChannelConfig
        ) => Promise<{ success: boolean; error?: string }>;
        getPairedUsers: () => Promise<PairedUser[]>;
        getPendingPairings: () => Promise<PairingRequest[]>;
        approvePairing: (
          channelType: string,
          userId: string
        ) => Promise<{ success: boolean; error?: string }>;
        revokePairing: (
          channelType: string,
          userId: string
        ) => Promise<{ success: boolean; error?: string }>;
        rejectPairing: (
          channelType: string,
          userId: string
        ) => Promise<{ success: boolean; error?: string }>;
        getRemoteSessions: () => Promise<RemoteSessionMapping[]>;
        clearRemoteSession: (sessionId: string) => Promise<{ success: boolean; error?: string }>;
        getTunnelStatus: () => Promise<{
          connected: boolean;
          url: string | null;
          provider: string;
          error?: string;
        }>;
        getWebhookUrl: () => Promise<string | null>;
        restart: () => Promise<{ success: boolean; error?: string }>;
      };
      schedule: {
        list: () => Promise<ScheduleTask[]>;
        create: (payload: ScheduleCreateInput) => Promise<ScheduleTask>;
        update: (id: string, updates: ScheduleUpdateInput) => Promise<ScheduleTask | null>;
        delete: (id: string) => Promise<{ success: boolean }>;
        toggle: (id: string, enabled: boolean) => Promise<ScheduleTask | null>;
        runNow: (id: string) => Promise<ScheduleTask | null>;
        getHistory: (taskId: string) => Promise<ScheduleTaskRun[]>;
      };
      memory: {
        getOverview: (cwd?: string) => Promise<MemoryOverview>;
        getPanelState: (cwd?: string, sessionId?: string) => Promise<MemoryPanelState>;
        search: (payload: {
          query: string;
          cwd?: string;
          sourceWorkspace?: string | null;
          scope?: MemorySearchScope;
          limit?: number;
        }) => Promise<MemorySearchResult[]>;
        read: (id: string) => Promise<MemoryReadResult | null>;
        rebuildWorkspace: (cwd: string) => Promise<{ success: boolean; workspaceKey: string }>;
        clearWorkspace: (cwd: string) => Promise<{ success: boolean; workspaceKey: string }>;
        clearCoreMemory: () => Promise<{ success: boolean }>;
        dismissIngestionErrors: () => Promise<{ success: boolean; clearedCount: number }>;
        deleteCoreEntry: (combinedKey: string) => Promise<{ success: boolean }>;
        updateCoreEntry: (combinedKey: string, newValue: string) => Promise<{ success: boolean }>;
        rebuildAll: () => Promise<{
          success: boolean;
          workspaceCount: number;
          sessionCount: number;
        }>;
        listFiles: () => Promise<MemoryDebugFileInfo[]>;
        readFile: (filePath: string) => Promise<MemoryDebugFileContent>;
        inspectSession: (
          sessionId: string,
          workspaceKey?: string
        ) => Promise<MemoryInspectSessionResult | null>;
        setEnabled: (enabled: boolean) => Promise<{ success: boolean; enabled: boolean }>;
        getBuiltinExtractionPrompt: () => Promise<string>;
        getCustomExtractionPrompt: () => Promise<{ exists: boolean; content: string }>;
        createCustomExtractionPrompt: () => Promise<{ success: boolean }>;
        deleteCustomExtractionPrompt: () => Promise<{ success: boolean }>;
        openFileInEditor: () => Promise<void>;
        removeLocalModel: () => Promise<{ success: boolean; removed: boolean; error?: string }>;
        isLocalModelDownloaded: () => Promise<{ downloaded: boolean }>;
        isEmbeddingFormatStale: () => Promise<{ stale: boolean; modelStale: boolean }>;
        getLocalModelStatus: () => Promise<LocalModelStatus>;
        warmUpLocalModel: (force?: boolean) => Promise<LocalModelStatus>;
        checkModelAvailability: (draft: MemoryRuntimeConfig) => Promise<MemoryModelCheckResult>;
        getExperienceDbStatus: () => Promise<
          { success: true; status: ExperienceDbStatus } | { success: false; error: string }
        >;
        exportExperienceMemoryToFile: () => Promise<ExperienceExportResult>;
        vacuumExperienceDb: () => Promise<{ success: boolean; error?: string }>;
        backfillEmbeddings: () => Promise<{
          success: boolean;
          embedded: number;
          failed: number;
          error?: string;
        }>;
        countEmbeddingBackfill: () => Promise<{ sessionCount: number; chunkCount: number }>;
        onBackfillProgress: (callback: (p: MemoryBackfillProgress) => void) => () => void;
        onLocalEmbeddingProgress: (callback: (p: LocalEmbeddingProgress) => void) => () => void;
      };
    };
  }
}
