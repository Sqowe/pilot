/**
 * @module main/config/permission-rules-service
 *
 * The one write path for the permission rules.
 *
 * The main process owns the rules: they live in its config store, it hydrates
 * them at startup, and the permission gate reads them from there. The
 * renderer asks for a change through this service and gets back the list that
 * is in force afterwards — on a rejected payload, the previous one — so the
 * two sides can never quietly drift apart.
 *
 * A payload that sanitizes to nothing is rejected rather than stored: an
 * empty rule list would hand the shipped defaults back, and those allow
 * `read`.
 */

import { configStore } from './config-store';
import { getPermissionRules, setPermissionRules } from './permission-rules-store';
import { logError } from '../utils/logger';
import { sanitizePermissionRules, type PermissionRulesResult } from '../../shared/permission-rules';

/**
 * Validate a permission-rules payload, apply it and persist it.
 *
 * Returns the list in force afterwards.
 *
 * The store is written **before** the in-memory gate is updated: a gate that
 * enforces rules the store does not hold would be the split this write path
 * exists to prevent — the running process would enforce one list while the
 * next start reads another. If the store cannot be written, nothing is
 * published and the rules in force stay as they were.
 */
export function applyPermissionRules(payload: unknown): PermissionRulesResult {
  const sanitized = sanitizePermissionRules(payload);
  if (!sanitized || sanitized.length === 0) {
    return {
      success: false,
      applied: getPermissionRules(),
      error: 'The permission rules payload holds no usable rule.',
    };
  }

  try {
    configStore.setPermissionRules(sanitized);
  } catch (error) {
    logError('[Permissions] Failed to save the permission rules:', error);
    return {
      success: false,
      applied: getPermissionRules(),
      error: 'The permission rules could not be saved.',
    };
  }

  setPermissionRules(sanitized);
  return { success: true, applied: getPermissionRules() };
}
