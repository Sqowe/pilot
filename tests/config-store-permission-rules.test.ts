import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PERMISSION_RULES,
  defaultPermissionRules,
  sanitizePermissionRules,
} from '../src/shared/permission-rules';

/**
 * ConfigStore persistence tests for the permission rules.
 *
 * The rules used to live only in the main process's memory and were pushed
 * there by the renderer on every bootstrap — so they were lost on restart and
 * the main process had no rules until the renderer had booted. They now live
 * in the main process's config store, like the bash trust/deny lists, and the
 * main process hydrates them at startup.
 *
 * These tests pin down the round-trip, the sanitization at the trust
 * boundary, and the "a malformed payload must not wipe the configured rules"
 * rule.
 */

vi.mock('electron-store', () => {
  // Module-level backing state keyed by store path, so a fresh ConfigStore
  // instance sees what the previous one wrote — that is what makes the
  // "restart" simulation real.
  const backing = new Map<string, Record<string, unknown>>();
  const reset = () => backing.clear();

  class MockStore<T extends Record<string, unknown>> {
    public path = '/tmp/mock-config-store-permission-rules.json';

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

import { ConfigStore } from '../src/main/config/config-store';
import ElectronStore from 'electron-store';

const resetMockBacking = (ElectronStore as unknown as { __resetMockBacking?: () => void })
  .__resetMockBacking;

beforeEach(() => {
  resetMockBacking?.();
});

describe('sanitizePermissionRules', () => {
  it('keeps well-formed rules', () => {
    expect(
      sanitizePermissionRules([
        { tool: 'read', action: 'allow' },
        { tool: 'bash', pattern: 'npm *', action: 'ask' },
      ])
    ).toEqual([
      { tool: 'read', pattern: undefined, action: 'allow' },
      { tool: 'bash', pattern: 'npm *', action: 'ask' },
    ]);
  });

  it('drops entries without a tool name', () => {
    expect(sanitizePermissionRules([{ tool: '  ', action: 'allow' }, { action: 'deny' }])).toEqual(
      []
    );
  });

  it('coerces an unknown action to "ask" rather than to "allow"', () => {
    expect(sanitizePermissionRules([{ tool: 'read', action: 'allow-all' }])).toEqual([
      { tool: 'read', pattern: undefined, action: 'ask' },
    ]);
  });

  it('returns null for a non-array payload', () => {
    expect(sanitizePermissionRules('not-an-array')).toBeNull();
    expect(sanitizePermissionRules(undefined)).toBeNull();
  });
});

describe('ConfigStore permission rules', () => {
  it('starts a fresh install with the shared default rules', () => {
    const store = new ConfigStore();
    expect(store.get('permissionRules')).toEqual([...DEFAULT_PERMISSION_RULES]);
  });

  it('persists rules through setPermissionRules()', () => {
    const store = new ConfigStore();
    store.setPermissionRules([{ tool: 'read', action: 'deny' }]);
    expect(store.get('permissionRules')).toEqual([
      { tool: 'read', pattern: undefined, action: 'deny' },
    ]);
  });

  it('ignores the rules in a generic update()', () => {
    // The rules have one write path. A generic write would persist them
    // without updating the in-memory gate, so the store and the running
    // process would disagree until the next start.
    const store = new ConfigStore();
    store.setPermissionRules([{ tool: 'read', action: 'deny' }]);
    store.update({ permissionRules: [{ tool: 'read', action: 'allow' }] });
    expect(store.get('permissionRules')).toEqual([
      { tool: 'read', pattern: undefined, action: 'deny' },
    ]);
  });

  it('round-trips the rules through getAll()', () => {
    const store = new ConfigStore();
    store.setPermissionRules([{ tool: 'edit', action: 'allow' }]);
    expect(store.getAll().permissionRules).toEqual([
      { tool: 'edit', pattern: undefined, action: 'allow' },
    ]);
  });

  it('sanitizes a malformed payload instead of storing it', () => {
    const store = new ConfigStore();
    store.setPermissionRules([
      { tool: 'read', action: 'allow' },
      { tool: '', action: 'deny' },
      { tool: 'write', action: 'maybe' },
    ] as never);
    expect(store.get('permissionRules')).toEqual([
      { tool: 'read', pattern: undefined, action: 'allow' },
      { tool: 'write', pattern: undefined, action: 'ask' },
    ]);
  });

  it('keeps the configured rules when a malformed payload arrives', () => {
    const store = new ConfigStore();
    store.setPermissionRules([{ tool: 'read', action: 'deny' }]);
    // A payload that sanitizes to nothing must not wipe the rules — it would
    // silently hand back the shipped defaults, which allow `read`.
    store.setPermissionRules([]);
    expect(store.get('permissionRules')).toEqual([
      { tool: 'read', pattern: undefined, action: 'deny' },
    ]);
    store.setPermissionRules('not-an-array' as never);
    expect(store.get('permissionRules')).toEqual([
      { tool: 'read', pattern: undefined, action: 'deny' },
    ]);
  });

  it('leaves the rules untouched on an unrelated partial update', () => {
    const store = new ConfigStore();
    store.setPermissionRules([{ tool: 'read', action: 'deny' }]);
    store.update({ theme: 'dark' });
    expect(store.get('permissionRules')).toEqual([
      { tool: 'read', pattern: undefined, action: 'deny' },
    ]);
  });

  it('genuinely persists across ConfigStore instances (true restart simulation)', () => {
    const first = new ConfigStore();
    first.setPermissionRules([{ tool: 'bash', action: 'deny' }]);

    const second = new ConfigStore();
    expect(second.get('permissionRules')).toEqual([
      { tool: 'bash', pattern: undefined, action: 'deny' },
    ]);
  });
});

describe('defaultPermissionRules', () => {
  it('returns a fresh copy each time', () => {
    const a = defaultPermissionRules();
    const b = defaultPermissionRules();
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    a[0].action = 'deny';
    expect(defaultPermissionRules()[0].action).toBe('allow');
  });
});
