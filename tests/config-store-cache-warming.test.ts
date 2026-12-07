import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  seed: {} as Record<string, unknown>,
}));

vi.mock('electron-store', () => {
  class MockStore<T extends Record<string, unknown>> {
    public store: Record<string, unknown>;
    public path = '/tmp/mock-config-store-cache-warming.json';

    constructor(options: { defaults?: Record<string, unknown> }) {
      this.store = { ...(options?.defaults || {}), ...mocks.seed };
    }

    get<K extends keyof T>(key: K): T[K] {
      return this.store[key as string] as T[K];
    }

    set(key: string | Record<string, unknown>, value?: unknown): void {
      if (typeof key === 'string') {
        this.store[key] = value;
        return;
      }
      this.store = { ...this.store, ...key };
    }

    clear(): void {
      this.store = {};
    }
  }

  return { default: MockStore };
});

import { ConfigStore } from '../src/main/config/config-store';

/**
 * The cache-warming mode on each Model Set (docs/design/cache-warming-per-model-set.md):
 * `'off' | 'streaming' | 'idle'`, `'streaming'` for a set that has none — every set saved
 * before the field existed. Projected like `thinkingLevel` from the active set; saving it
 * writes the active set only.
 */

function set(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    isSystem: id === 'default',
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    enableThinking: false,
    thinkingLevel: 'off',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...extra,
  };
}

function modes(store: ConfigStore): Record<string, unknown> {
  return Object.fromEntries(store.getAll().configSets.map((s) => [s.id, s.cacheWarming]));
}

describe('ConfigStore cacheWarming', () => {
  beforeEach(() => {
    mocks.seed = {
      configSets: [
        set('default'), // saved before the field existed
        set('set-2', { cacheWarming: 'idle' }),
        set('set-3', { cacheWarming: 'sometimes' }),
      ],
      activeConfigSetId: 'set-2',
    };
  });

  it("a fresh install runs 'streaming'", () => {
    mocks.seed = {};
    const config = new ConfigStore().getAll();
    expect(config.configSets[0].cacheWarming).toBe('streaming');
    expect(config.cacheWarming).toBe('streaming');
  });

  it("reads a set without the field, or with an unknown value, as 'streaming'", () => {
    expect(modes(new ConfigStore())).toEqual({
      default: 'streaming',
      'set-2': 'idle',
      'set-3': 'streaming',
    });
  });

  it('projects the active set’s mode, and follows a switch', () => {
    const store = new ConfigStore();
    expect(store.getAll().cacheWarming).toBe('idle');
    store.switchSet({ id: 'default' });
    expect(store.getAll().cacheWarming).toBe('streaming');
  });

  it('a save writes the active set only', () => {
    const store = new ConfigStore();
    store.update({ cacheWarming: 'off' });
    expect(modes(store)).toEqual({ default: 'streaming', 'set-2': 'off', 'set-3': 'streaming' });
    expect(store.getAll().cacheWarming).toBe('off');
  });

  it('a save without the field, or with an unknown value, keeps the set’s mode', () => {
    const store = new ConfigStore();
    store.update({ model: 'claude-sonnet-5-5' });
    expect(modes(store)['set-2']).toBe('idle');
    store.update({ cacheWarming: 'always' as never });
    expect(modes(store)['set-2']).toBe('idle');
  });

  it("a clone keeps the source's mode; a blank set starts on 'streaming'", () => {
    const store = new ConfigStore();
    const cloned = store.createSet({ name: 'Clone', mode: 'clone', fromSetId: 'set-2' });
    const clone = cloned.configSets.find((s) => s.name === 'Clone');
    expect(clone?.cacheWarming).toBe('idle');

    const blank = store
      .createSet({ name: 'Blank', mode: 'blank' })
      .configSets.find((s) => s.name === 'Blank');
    expect(blank?.cacheWarming).toBe('streaming');
  });
});
