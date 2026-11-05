/**
 * The single write path for the permission rules.
 *
 * The rules live in the main process's config store and are enforced from the
 * in-memory cache the permission gate reads. Two writers would let the store
 * and the gate disagree — the running process enforcing one list while the
 * next start reads another. So exactly one path may write them:
 *
 *   config.setPermissionRules → applyPermissionRules() → setPermissionRules()
 *   + ConfigStore.setPermissionRules()
 *
 * This file pins down that the other paths do not write them:
 *   - the `settings.update` IPC event (a renderer payload),
 *   - the generic config write (`config.save` → `ConfigStore.update`).
 *
 * `src/main/index.ts` cannot be imported by a test (it boots Electron), so
 * its `settings.update` branch is checked at the source level — the same
 * approach as `tests/permission-timeout-pause.test.ts`. The behaviour of the
 * write path itself is tested in `tests/permission-rules-service.test.ts`.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

vi.mock('electron-store', () => {
  const backing = new Map<string, Record<string, unknown>>();
  const reset = () => backing.clear();

  class MockStore<T extends Record<string, unknown>> {
    public path = '/tmp/mock-permission-rules-write-path.json';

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
import { ConfigStore } from '../src/main/config/config-store';
import { applyPermissionRules } from '../src/main/config/permission-rules-service';
import { getPermissionRules, setPermissionRules } from '../src/main/config/permission-rules-store';

const resetMockBacking = (ElectronStore as unknown as { __resetMockBacking?: () => void })
  .__resetMockBacking;

const mainIndexPath = path.resolve(process.cwd(), 'src/main/index.ts');
const mainIndexContent = readFileSync(mainIndexPath, 'utf8');

beforeEach(() => {
  resetMockBacking?.();
  setPermissionRules([]);
});

describe('the permission rules have one write path', () => {
  it('the settings.update event does not apply the rules it carries', () => {
    // The branch must not call setPermissionRules / configStore.update with
    // the payload — it only warns and moves on.
    const branch = mainIndexContent.slice(
      mainIndexContent.indexOf("hasOwn('permissionRules')"),
      mainIndexContent.indexOf("hasOwn('permissionRules')") + 600
    );
    expect(branch).toBeTruthy();
    expect(branch).not.toContain('setPermissionRules(');
    expect(branch).not.toContain('configStore.update(');
    expect(branch).toContain('logWarn(');
  });

  it('the generic config write does not persist the rules', () => {
    const store = new ConfigStore();
    store.setPermissionRules([{ tool: 'read', action: 'deny' }]);
    setPermissionRules([{ tool: 'read', action: 'deny' }]);

    store.update({ permissionRules: [{ tool: 'read', action: 'allow' }] });

    // Neither the persisted rules nor the enforced ones changed.
    expect(store.get('permissionRules')).toEqual([
      { tool: 'read', pattern: undefined, action: 'deny' },
    ]);
    expect(getPermissionRules()).toEqual([{ tool: 'read', pattern: undefined, action: 'deny' }]);
  });

  it('an unrelated config write keeps the rules in the persisted file', () => {
    const store = new ConfigStore();
    store.setPermissionRules([{ tool: 'read', action: 'deny' }]);

    store.update({ theme: 'dark' });

    // The persisted object itself carries the rules — not just the value a
    // read normalizes back into them.
    const persisted = (store as unknown as { store: { store: Record<string, unknown> } }).store
      .store;
    expect(persisted.permissionRules).toEqual([
      { tool: 'read', pattern: undefined, action: 'deny' },
    ]);
  });

  it('the write path updates the cache and the store together', () => {
    const result = applyPermissionRules([{ tool: 'read', action: 'deny' }]);

    expect(result.success).toBe(true);
    expect(getPermissionRules()).toEqual(result.applied);
    const store = new ConfigStore();
    expect(store.get('permissionRules')).toEqual(result.applied);
  });
});
