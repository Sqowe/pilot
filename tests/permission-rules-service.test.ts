import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The permission-rules write path.
 *
 * The main process owns the rules. `applyPermissionRules` is the single place
 * that writes them: it validates the payload, caches it for the permission
 * gate and persists it — and it always answers with the list that is in force
 * afterwards, so the renderer can reconcile instead of showing rules the main
 * process is not enforcing.
 *
 * The IPC handler in `src/main/index.ts` is a thin wrapper around this
 * function; testing the function covers the real logic, not a copy of it.
 */

vi.mock('electron-store', () => {
  const backing = new Map<string, Record<string, unknown>>();
  const reset = () => backing.clear();

  class MockStore<T extends Record<string, unknown>> {
    public path = '/tmp/mock-permission-rules-service.json';

    static __resetMockBacking = reset;

    constructor(options: { defaults?: Record<string, unknown> }) {
      if (!backing.has(this.path)) {
        backing.set(this.path, { ...(options?.defaults || {}) });
      }
    }

    private get data(): Record<string, unknown> {
      let d = backing.get(this.path);
      if (!d) {
        d = {};
        backing.set(this.path, d);
      }
      return d;
    }

    get store(): Record<string, unknown> {
      return this.data;
    }

    get<K extends keyof T>(key: K): T[K] {
      return this.data[key as string] as T[K];
    }

    set(key: string | Record<string, unknown>, value?: unknown): void {
      if (typeof key === 'string') {
        this.data[key] = value;
        return;
      }
      const merged = { ...this.data, ...key };
      backing.set(this.path, merged);
    }

    clear(): void {
      backing.set(this.path, {});
    }
  }

  return { default: MockStore };
});

import ElectronStore from 'electron-store';
import { applyPermissionRules } from '../src/main/config/permission-rules-service';
import { configStore } from '../src/main/config/config-store';
import { getPermissionRules, setPermissionRules } from '../src/main/config/permission-rules-store';

const resetMockBacking = (ElectronStore as unknown as { __resetMockBacking?: () => void })
  .__resetMockBacking;

beforeEach(() => {
  resetMockBacking?.();
  setPermissionRules([]);
});

describe('applyPermissionRules', () => {
  it('applies a valid payload and answers with the list in force', () => {
    const result = applyPermissionRules([
      { tool: 'read', action: 'ask' },
      { tool: 'bash', action: 'deny' },
    ]);

    expect(result.success).toBe(true);
    expect(result.applied).toEqual([
      { tool: 'read', pattern: undefined, action: 'ask' },
      { tool: 'bash', pattern: undefined, action: 'deny' },
    ]);
    // The gate sees the same list.
    expect(getPermissionRules()).toEqual(result.applied);
    // And it is persisted.
    expect(configStore.get('permissionRules')).toEqual(result.applied);
  });

  it('rejects an empty payload and keeps the rules in force', () => {
    applyPermissionRules([{ tool: 'read', action: 'deny' }]);

    const result = applyPermissionRules([]);

    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
    // The answer carries the list that stayed in force — the renderer
    // reconciles with it instead of showing an empty list.
    expect(result.applied).toEqual([{ tool: 'read', pattern: undefined, action: 'deny' }]);
    expect(getPermissionRules()).toEqual(result.applied);
    expect(configStore.get('permissionRules')).toEqual(result.applied);
  });

  it('rejects a malformed payload and keeps the rules in force', () => {
    applyPermissionRules([{ tool: 'read', action: 'deny' }]);

    for (const payload of ['not-an-array', 42, null, undefined, [{ tool: '' }]]) {
      const result = applyPermissionRules(payload);
      expect(result.success).toBe(false);
      expect(result.applied).toEqual([{ tool: 'read', pattern: undefined, action: 'deny' }]);
    }

    expect(getPermissionRules()).toEqual([{ tool: 'read', pattern: undefined, action: 'deny' }]);
    expect(configStore.get('permissionRules')).toEqual([
      { tool: 'read', pattern: undefined, action: 'deny' },
    ]);
  });

  it('sanitizes the payload before applying it', () => {
    const result = applyPermissionRules([
      { tool: 'read', action: 'allow' },
      { tool: '', action: 'deny' },
      { tool: 'write', action: 'not-an-action' },
    ]);

    expect(result.success).toBe(true);
    expect(result.applied).toEqual([
      { tool: 'read', pattern: undefined, action: 'allow' },
      { tool: 'write', pattern: undefined, action: 'ask' },
    ]);
    expect(configStore.get('permissionRules')).toEqual(result.applied);
  });
  it('keeps the gate unchanged when the store cannot be written', () => {
    applyPermissionRules([{ tool: 'read', action: 'deny' }]);

    const spy = vi.spyOn(configStore, 'setPermissionRules').mockImplementation(() => {
      throw new Error('disk full');
    });

    const result = applyPermissionRules([{ tool: 'read', action: 'allow' }]);
    spy.mockRestore();

    // The store is written before the gate is updated, so a failed write
    // leaves both on the previous list — a gate enforcing rules the store
    // does not hold is exactly the split this path exists to prevent.
    expect(result.success).toBe(false);
    expect(result.applied).toEqual([{ tool: 'read', pattern: undefined, action: 'deny' }]);
    expect(getPermissionRules()).toEqual([{ tool: 'read', pattern: undefined, action: 'deny' }]);
  });
});

describe('the rules have a single write path', () => {
  // A generic config write (`config.save` → `ConfigStore.update`) must not
  // persist rules: it does not update the in-memory gate the permission
  // check reads, so the store and the running process would disagree until
  // the next start.
  it('ignores permissionRules in a generic config update', () => {
    applyPermissionRules([{ tool: 'read', action: 'deny' }]);

    configStore.update({ permissionRules: [{ tool: 'read', action: 'allow' }] });

    // Neither the persisted rules nor the enforced ones changed.
    expect(configStore.get('permissionRules')).toEqual([
      { tool: 'read', pattern: undefined, action: 'deny' },
    ]);
    expect(getPermissionRules()).toEqual([{ tool: 'read', pattern: undefined, action: 'deny' }]);
  });

  it('keeps the rules when an unrelated config update runs', () => {
    applyPermissionRules([{ tool: 'read', action: 'deny' }]);

    configStore.update({ theme: 'dark' });

    expect(configStore.get('permissionRules')).toEqual([
      { tool: 'read', pattern: undefined, action: 'deny' },
    ]);
    expect(getPermissionRules()).toEqual([{ tool: 'read', pattern: undefined, action: 'deny' }]);
  });
});
