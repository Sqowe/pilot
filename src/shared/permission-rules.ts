/**
 * @module shared/permission-rules
 *
 * The permission rules the app applies to tool calls, shared by the renderer
 * (which displays them) and the main process (which enforces them).
 *
 * Why shared: the rules used to be declared twice — as a hard-coded default in
 * the renderer's Zustand store and as a separate `DEFAULT_RULES` list in the
 * main process — and the two lists had drifted. The main process's copy held
 * two extra read-only entries (`ls`, `find`) that never took effect, because
 * the renderer overwrote the main's rules with its own list on every
 * bootstrap. One list, one source of truth.
 */

export interface PermissionRule {
  tool: string;
  pattern?: string;
  action: 'allow' | 'deny' | 'ask';
}

/**
 * The rules applied when nothing has been persisted and the renderer has not
 * sent its own. These are the rules that have effectively been in force since
 * the renderer overwrote the main process's list on every bootstrap.
 */
export const DEFAULT_PERMISSION_RULES: readonly PermissionRule[] = [
  { tool: 'read', action: 'allow' },
  { tool: 'glob', action: 'allow' },
  { tool: 'grep', action: 'allow' },
  { tool: 'write', action: 'ask' },
  { tool: 'edit', action: 'ask' },
  { tool: 'bash', action: 'ask' },
];

/** The actions a rule may carry. Anything else is coerced to `'ask'`. */
export const VALID_PERMISSION_ACTIONS: ReadonlySet<PermissionRule['action']> = new Set([
  'allow',
  'deny',
  'ask',
]);

/**
 * Sanitize an untrusted rules payload.
 *
 * Drops entries with an empty tool name, coerces an invalid `action` to
 * `'ask'`, and preserves an optional string `pattern`. The worst case is an
 * extra prompt, never an unintended auto-allow.
 *
 * Returns `null` for a non-array input, so callers can tell "nothing usable"
 * from "an empty list".
 */
export function sanitizePermissionRules(input: unknown): PermissionRule[] | null {
  if (!Array.isArray(input)) return null;
  const out: PermissionRule[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Partial<PermissionRule>;
    const tool = typeof r.tool === 'string' ? r.tool.trim() : '';
    if (!tool) continue;

    const pattern = typeof r.pattern === 'string' ? r.pattern : undefined;
    const rawAction = typeof r.action === 'string' ? r.action : '';
    const action: PermissionRule['action'] = VALID_PERMISSION_ACTIONS.has(
      rawAction as PermissionRule['action']
    )
      ? (rawAction as PermissionRule['action'])
      : 'ask'; // Conservative fallback for unknown / malformed actions

    out.push({ tool, pattern, action });
  }
  return out;
}

/** A fresh copy of the default rules, safe to hand out and mutate. */
export function defaultPermissionRules(): PermissionRule[] {
  return DEFAULT_PERMISSION_RULES.map((rule) => ({ ...rule }));
}

/**
 * The answer to a permission-rules write.
 *
 * `applied` is always present: on rejection it is the list that stayed in
 * force, so the renderer can reconcile its own state instead of showing rules
 * the main process is not enforcing.
 */
export type PermissionRulesResult = {
  success: boolean;
  applied: PermissionRule[];
  error?: string;
};
