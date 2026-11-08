/**
 * @module main/config/permission-rules-store
 *
 * Main-process cache of the permission rules.
 *
 * The rules live in the main process's config store (AppConfig
 * `permissionRules`), so the agent runner has them synchronously, from
 * startup, without waiting for the renderer. The renderer mirrors changes via
 * the `settings.update` IPC event; see `src/main/index.ts`.
 *
 * Security note: renderer-originated settings are treated as untrusted at
 * this boundary. All rules are validated and coerced before being cached —
 * unknown / malformed values fall back to `'ask'` so the worst-case is a
 * harmless extra prompt, never an unintended auto-allow.
 */
import type { PermissionRule } from '../../shared/permission-rules';
import {
  defaultPermissionRules,
  sanitizePermissionRules,
  VALID_PERMISSION_ACTIONS,
} from '../../shared/permission-rules';
import {
  parseMcpToolName,
  decideMcpToolPermission,
  loadWorkspaceMcpPermissions,
  recordMcpToolApproval,
} from '../mcp/mcp-tool-permissions';
import type { MCPServerConfig } from '../mcp/mcp-manager';
import type { McpToolAnnotations } from '../mcp/mcp-tool-permissions';
import {
  decideBashPermission as _decideBashPermissionEngine,
  explainBashPermission,
  sanitizeBashCommandList,
  sanitizeTrustedDirectories,
  type BashCommandLists,
} from '../../shared/bash-restrictions';
// These two resolve real paths; they live outside the fs-free barrel above.
import { checkBashWriteZone } from '../../shared/bash-restrictions/write-zone';
import {
  checkBashSecretLocations,
  checkReadToolSecretLocation,
  checkToolAppDataPlace,
  type AppDataPlace,
} from '../../shared/bash-restrictions/secret-locations';
import {
  buildWriteZone,
  decideWriteToolZone,
  type WriteZoneContext,
} from '../../shared/path-permissions';
import type { PermissionAskReason } from '../../shared/permission-reason';
// splitBashSubCommands is a pure re-export (not used locally in this file).
// sanitizeBashCommandList is imported above (used in setBashCommandLists) and re-exported below.
// Both re-exports maintain backward compatibility: tests and config-store import
// these utilities from this module; direct imports from shared/bash-restrictions
// are equivalent but would require updating every existing import path.
export { splitBashSubCommands } from '../../shared/bash-restrictions';
export { sanitizeBashCommandList, sanitizeTrustedDirectories };

// The default rules and their sanitizer live in src/shared/permission-rules.ts,
// shared with the renderer — see that file for why.

let rules: PermissionRule[] = defaultPermissionRules();

/** Session-scoped "always allow" decisions, keyed by sessionId → set of lowercase tool names. */
const alwaysAllowBySession = new Map<string, Set<string>>();

// ---------------------------------------------------------------------------
// MCP server config lookup (for per-server tool permission policies)
// ---------------------------------------------------------------------------

/** Callback to look up an MCP server config by server name. Set by the agent runner. */
let mcpServerConfigLookup: ((serverName: string) => MCPServerConfig | undefined) | null = null;

/** Callback to look up MCP tool annotations by full prefixed tool name. */
let mcpToolAnnotationsLookup: ((fullToolName: string) => McpToolAnnotations | undefined) | null =
  null;

/** Per-session working directory, used to load workspace MCP permission files. */
const sessionCwdMap = new Map<string, string>();

/**
 * Register the MCP server config lookup function.
 * Called once during app initialization (from agent-runner or main/index.ts).
 */
export function setMcpServerConfigLookup(
  lookup: (serverName: string) => MCPServerConfig | undefined
): void {
  mcpServerConfigLookup = lookup;
}

/**
 * Register the MCP tool annotations lookup function.
 * Called once during app initialization (from agent-runner or main/index.ts).
 */
export function setMcpToolAnnotationsLookup(
  lookup: (fullToolName: string) => McpToolAnnotations | undefined
): void {
  mcpToolAnnotationsLookup = lookup;
}

// ---------------------------------------------------------------------------
// The app's own data folders
// ---------------------------------------------------------------------------
// Settings with the access keys, the chat history, the memory: reading or changing them
// always asks, like a place where secrets are kept. A lookup rather than a list, read at
// each decision, so that moving the memory folder in the settings takes effect at once.
// Unset (tests, a host without app data) means no such places.

let appDataPlacesLookup: (() => readonly AppDataPlace[]) | null = null;

export function setAppDataPlacesLookup(lookup: (() => readonly AppDataPlace[]) | null): void {
  appDataPlacesLookup = lookup;
}

function currentAppDataPlaces(): readonly AppDataPlace[] {
  return appDataPlacesLookup ? appDataPlacesLookup() : [];
}

/**
 * Set the working directory for a session (used for workspace policy lookup).
 */
export function setSessionCwd(sessionId: string, cwd: string): void {
  sessionCwdMap.set(sessionId, cwd);
}

/**
 * Clear session CWD when session is deleted.
 */
export function clearSessionCwd(sessionId: string): void {
  sessionCwdMap.delete(sessionId);
}

/**
 * Sessions running in autonomous mode (executionMode: 'auto').
 * When a session is in this set, 'ask' decisions are converted to blocks
 * instead of prompting the user. The blocked command is returned to the
 * caller for logging.
 */
const autonomousSessions = new Set<string>();

/** Callback to record blocked commands for autonomous sessions. */
let onAutonomousBlock: ((sessionId: string, toolName: string, command: string) => void) | null =
  null;

/**
 * Replace the cached rules.
 *
 * The payload is untrusted (it may come straight from the renderer): it is
 * sanitized by `sanitizePermissionRules()` before it is cached, and a payload
 * that sanitizes to nothing falls back to the shipped defaults.
 */
export function setPermissionRules(next: unknown): void {
  const sanitized = sanitizePermissionRules(next);
  rules = sanitized && sanitized.length > 0 ? sanitized : defaultPermissionRules();
}

export function getPermissionRules(): PermissionRule[] {
  // Return a shallow copy so external callers can't mutate the internal cache.
  return rules.map((r) => ({ ...r }));
}

// ---------------------------------------------------------------------------
// Bash-specific trust list and denylist
// ---------------------------------------------------------------------------
// State mirrored from the renderer via `settings.update` IPC. Decision logic
// lives in `src/shared/bash-restrictions/engine.ts`; see that module for the
// full policy model, shell-syntax rules, and per-pattern matching semantics.
//
// Startup race: between launch and first hydration, both lists are empty so
// a bash call falls through to the generic rule engine. The main process
// hydrates both from its own persisted config at startup (src/main/index.ts),
// so this window no longer exists for them.

let bashTrustedCommands: string[] = [];
let bashDenylist: string[] = [];

/**
 * Update one or both bash command lists. Passing `undefined` for either
 * argument leaves that list unchanged, so callers with partial updates can
 * send just the field they care about without clobbering the other list.
 */
export function setBashCommandLists(trusted: unknown, denied: unknown): void {
  if (trusted !== undefined) {
    bashTrustedCommands = sanitizeBashCommandList(trusted);
  }
  if (denied !== undefined) {
    bashDenylist = sanitizeBashCommandList(denied);
  }
}

export function getBashCommandLists(): { trusted: string[]; denied: string[] } {
  return { trusted: [...bashTrustedCommands], denied: [...bashDenylist] };
}

// ---------------------------------------------------------------------------
// Trusted directories (write zone)
// ---------------------------------------------------------------------------
// Directories the agent may write to without being asked. Governs visible bash
// write targets and the `write` / `edit` tools; see
// docs/design/trusted-directories.md. Empty list = the write checks are off.
// Hydrated from persisted config at startup and mirrored from the renderer via
// `settings.update` IPC, like the bash lists above.

let trustedDirectories: string[] = [];

/** Files that always ask, even inside a trusted directory (the app's own settings file). */
let protectedWriteFiles: string[] = [];

export function setTrustedDirectories(directories: unknown): void {
  trustedDirectories = sanitizeTrustedDirectories(directories);
}

export function getTrustedDirectories(): string[] {
  return [...trustedDirectories];
}

export function setProtectedWriteFiles(files: readonly string[]): void {
  protectedWriteFiles = files.filter((file) => typeof file === 'string' && file.length > 0);
}

/**
 * The write zone for a session, or null when no directory is listed.
 *
 * Built per decision rather than cached: roots are resolved to real paths, and
 * a link created since the last call must be seen. Relative entries resolve
 * against the session's workspace; a session with no known workspace cannot
 * resolve them, and every write there asks.
 */
function writeZoneContextFor(sessionId: string): WriteZoneContext | null {
  if (trustedDirectories.length === 0) return null;
  const cwd = sessionCwdMap.get(sessionId);
  return {
    zone: buildWriteZone({ entries: trustedDirectories, cwd, protectedFiles: protectedWriteFiles }),
    cwd,
  };
}

/**
 * Decide a bash command using the current module-level trust/deny lists.
 *
 * Thin 1-arg wrapper around the shared engine's `decideBashPermission` so
 * existing callers (store, tests) require no changes. Lists are injected
 * from module state; full policy semantics live in
 * `src/shared/bash-restrictions/engine.ts`.
 */
export function decideBashPermission(command: string): 'allow' | 'ask' | null {
  // Enforce short-circuit semantics explicitly at the store boundary, independent
  // of shared engine internals, so this module's public contract stays stable.
  if (!command) return null;
  if (bashTrustedCommands.length === 0 && bashDenylist.length === 0) return null;
  // Typed explicitly so a property-name mismatch with BashCommandLists fails at compile time.
  // Defensive spread copies prevent the engine from accidentally mutating module state.
  // (The current shared engine is pure and does not mutate its inputs, but the copies
  // guard against future engine changes and make the intent explicit.)
  const lists: BashCommandLists = {
    trusted: [...bashTrustedCommands],
    denied: [...bashDenylist],
  };
  // Authoritative mode is active (at least one list is non-empty). Apply ?? 'ask' so that any
  // future engine change that returns null for a non-empty command fails-closed here rather
  // than falling through to generic rules unexpectedly.
  return _decideBashPermissionEngine(command, lists) ?? 'ask';
}

/**
 * Decide how a given tool call should be handled.
 *
 * Matching order:
 *   1. Session-scoped "always allow" memory
 *   2. First rule whose `tool` matches (case-insensitive) AND whose
 *      optional `pattern` (glob-ish: `*` = any substring) matches the
 *      stringified input
 *   3. Default: 'ask' for unknown tools (conservative)
 *
 * Defence-in-depth: even though `setPermissionRules` sanitizes input, we
 * re-validate the matched rule's action here so a malformed rule that
 * somehow bypasses sanitation still falls back to `'ask'` rather than
 * letting an unknown value propagate into the execution path.
 */
export function decidePermission(
  sessionId: string,
  toolName: string,
  input: Record<string, unknown>
): 'allow' | 'deny' | 'ask' {
  return decidePermissionDetailed(sessionId, toolName, input).action;
}

/** A permission decision, with the reason for an `ask` when the gate knows it. */
export interface PermissionDecision {
  action: 'allow' | 'deny' | 'ask';
  reason?: PermissionAskReason;
}

/** The action of the first generic rule that matches, or null when none does. */
function matchGenericRule(
  lowered: string,
  input: Record<string, unknown>
): PermissionRule['action'] | null {
  const inputStr = safeStringify(input);
  for (const rule of rules) {
    if (rule.tool.toLowerCase() !== lowered) continue;
    if (rule.pattern && !matchesPattern(rule.pattern, inputStr)) continue;
    return VALID_PERMISSION_ACTIONS.has(rule.action) ? rule.action : 'ask';
  }
  return null;
}

/**
 * Same decision as `decidePermission`, plus why it asks. The permission hook
 * uses this so the dialog can tell the user what triggered the prompt.
 */
export function decidePermissionDetailed(
  sessionId: string,
  toolName: string,
  input: Record<string, unknown>
): PermissionDecision {
  const lowered = toolName.toLowerCase();

  // Bash commands get a dedicated trust/deny evaluation BEFORE the session-
  // scoped "always allow" memory. The session memory is keyed by tool name
  // only, so without this ordering a single "Allow always" click on any
  // bash command would silently override the user's denylist and trust list
  // for the rest of the session — making authoritative mode a no-op once
  // the user ever approved a bash call. Consulting the list engine first
  // ensures the denylist is honoured and only commands that fall through
  // to the generic engine (null decision) can be blanket-allowed for the
  // session.
  //
  // The write zone (trusted directories) is consulted right after the lists,
  // and only when they did not already ask: a visible write outside the zone
  // turns `allow` — or "no opinion" — into `ask`. It never turns the lists'
  // `ask` into `allow`, and it never makes an untrusted command trusted.
  if (lowered === 'bash') {
    const rawCmd = input.command;
    const cmd = typeof rawCmd === 'string' ? rawCmd : '';
    const bashDecision = decideBashPermission(cmd);
    if (bashDecision === 'ask') {
      const detail = explainBashPermission(cmd, {
        trusted: [...bashTrustedCommands],
        denied: [...bashDenylist],
      });
      return { action: 'ask', reason: detail.reason };
    }
    // A place where secrets are kept — the app's own data folders among them — asks
    // whatever the lists say, and with both lists empty it still comes before the
    // session memory below.
    const secretReason = checkBashSecretLocations(cmd, {
      places: currentAppDataPlaces(),
      cwd: sessionCwdMap.get(sessionId),
    });
    if (secretReason) return { action: 'ask', reason: secretReason };
    const zoneContext = writeZoneContextFor(sessionId);
    if (zoneContext) {
      const zoneReason = checkBashWriteZone(cmd, zoneContext);
      if (zoneReason) return { action: 'ask', reason: zoneReason };
    }
    if (bashDecision) return { action: bashDecision };
  }

  // Reading a place where secrets are kept. Decided BEFORE the session "always
  // allow" memory for the same reason as bash: one "Allow always" click on `read`
  // must not cover secrets. The user's own rule for the tool can still say deny.
  const secretRead = checkReadToolSecretLocation(lowered, input, {
    cwd: sessionCwdMap.get(sessionId),
  });
  if (secretRead) {
    return matchGenericRule(lowered, input) === 'deny'
      ? { action: 'deny' }
      : { action: 'ask', reason: secretRead };
  }

  // The app's own data folders, for the read family and for `write` / `edit` — by the
  // path, and by the text a write puts into a file. Before the write zone and the session
  // memory: neither a trusted directory nor "Allow always" covers them.
  const appDataReason = checkToolAppDataPlace(lowered, input, {
    cwd: sessionCwdMap.get(sessionId),
    places: currentAppDataPlaces(),
  });
  if (appDataReason) {
    return matchGenericRule(lowered, input) === 'deny'
      ? { action: 'deny' }
      : { action: 'ask', reason: appDataReason };
  }

  // File-writing tools, when trusted directories are configured. Decided
  // BEFORE the session "always allow" memory for the same reason as bash: one
  // "Allow always" click on `write` must not cover writes outside the zone.
  //   - outside, a permission settings file, or undeterminable → ask
  //   - inside → allow, unless the user's own rule for the tool says deny
  if (lowered === 'write' || lowered === 'edit') {
    const zoneContext = writeZoneContextFor(sessionId);
    if (zoneContext) {
      const verdict = decideWriteToolZone(lowered, input, zoneContext);
      if (verdict?.decision === 'ask') return { action: 'ask', reason: verdict.reason };
      if (verdict?.decision === 'allow') {
        return { action: matchGenericRule(lowered, input) === 'deny' ? 'deny' : 'allow' };
      }
    }
  }

  // --- MCP tool permission engine (per-server policies) ---
  // Consulted BEFORE session-scoped "always allow" so that server-level
  // deny policies cannot be overridden by a stale session memory entry.
  // However, if the MCP policy resolves to 'ask', we still check session
  // memory — otherwise previously remembered approvals would be ignored.
  let mcpDecision: 'allow' | 'deny' | 'ask' | null = null;
  const mcpParsed = parseMcpToolName(toolName);
  if (mcpParsed && mcpServerConfigLookup) {
    const serverConfig = mcpServerConfigLookup(mcpParsed.serverName);
    const cwd = sessionCwdMap.get(sessionId);
    const workspacePolicy = cwd ? loadWorkspaceMcpPermissions(cwd) : null;
    // Workspace policies from .cowork/mcp-permissions.json are untrusted by default.
    // They can restrict (deny/ask) but cannot grant (allow) unless workspace is trusted.
    // TODO: integrate with workspace trust system when available.
    const workspaceTrusted = false;
    // Look up server-provided annotations (readOnlyHint, etc.) for enhanced classification
    const annotations = mcpToolAnnotationsLookup ? mcpToolAnnotationsLookup(toolName) : undefined;
    mcpDecision = decideMcpToolPermission(
      serverConfig,
      mcpParsed.toolName,
      workspacePolicy,
      workspaceTrusted,
      annotations
    );
    // 'deny' and 'allow' are authoritative — short-circuit immediately.
    // 'ask' falls through to session memory check below.
    if (mcpDecision === 'deny' || mcpDecision === 'allow') return { action: mcpDecision };
  }

  const session = alwaysAllowBySession.get(sessionId);
  if (session?.has(lowered)) return { action: 'allow' };

  // If MCP policy said 'ask', honour it (don't fall through to generic rules
  // which might have a blanket allow for the mcp__ prefixed name).
  if (mcpDecision === 'ask') return { action: 'ask' };

  return { action: matchGenericRule(lowered, input) ?? 'ask' };
}

export function rememberAlwaysAllow(sessionId: string, toolName: string): void {
  const set = alwaysAllowBySession.get(sessionId) ?? new Set<string>();
  set.add(toolName.toLowerCase());
  alwaysAllowBySession.set(sessionId, set);

  // Track MCP tool approvals for progressive trust suggestions
  if (toolName.startsWith('mcp__')) {
    recordMcpToolApproval(toolName);
  }
}

export function forgetSessionPermissions(sessionId: string): void {
  alwaysAllowBySession.delete(sessionId);
  autonomousSessions.delete(sessionId);
  sessionCwdMap.delete(sessionId);
}

// --- Autonomous session management ---

/**
 * Mark a session as running in autonomous mode.
 * When 'ask' decisions occur for this session, they will be blocked
 * instead of prompting the user.
 */
export function markSessionAutonomous(sessionId: string): void {
  autonomousSessions.add(sessionId);
}

/**
 * Check if a session is in autonomous mode.
 */
export function isSessionAutonomous(sessionId: string): boolean {
  return autonomousSessions.has(sessionId);
}

/**
 * Set the callback for when an autonomous session has a command blocked.
 */
export function setAutonomousBlockCallback(
  callback: ((sessionId: string, toolName: string, command: string) => void) | null
): void {
  onAutonomousBlock = callback;
}

/**
 * Get the autonomous block callback (used by the permission hook).
 */
export function getAutonomousBlockCallback():
  | ((sessionId: string, toolName: string, command: string) => void)
  | null {
  return onAutonomousBlock;
}

function safeStringify(v: unknown): string {
  try {
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    return s ?? '';
  } catch {
    return '';
  }
}

function matchesPattern(pattern: string, haystack: string): boolean {
  // Escape regex metacharacters except '*', then convert '*' → '.*'
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(escaped, 'i').test(haystack);
}
