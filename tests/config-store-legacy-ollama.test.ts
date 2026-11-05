import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The legacy Ollama configuration.
 *
 * Before 2026-11-04 every config load copied a custom OpenAI profile that
 * pointed at a local Ollama server (`localhost:11434`) onto the `ollama`
 * provider profile, so the provider picker showed a ready-made Ollama entry.
 * That copy was removed together with `isOllamaLegacyCustomOpenAIConfig()`.
 *
 * What must not change: how such an installation **resolves**. The copy
 * never switched the active profile, so the legacy custom OpenAI endpoint
 * kept being used, and it must keep being used. These tests pin that down.
 */

vi.mock('electron-store', () => {
  const backing = new Map<string, Record<string, unknown>>();
  const reset = () => backing.clear();

  class MockStore<T extends Record<string, unknown>> {
    public path = '/tmp/mock-legacy-ollama.json';

    static __resetMockBacking = reset;
    /** Seed the backing store — a legacy config file, before any load. */
    static __seedMockBacking = (data: Record<string, unknown>) => {
      backing.set('/tmp/mock-legacy-ollama.json', { ...data });
    };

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

const mockStore = ElectronStore as unknown as {
  __resetMockBacking?: () => void;
  __seedMockBacking?: (data: Record<string, unknown>) => void;
};

/** A configuration written before Ollama had a provider of its own. */
const LEGACY_OLLAMA_CONFIG = {
  provider: 'custom',
  customProtocol: 'openai',
  apiKey: 'sk-legacy',
  baseUrl: 'http://localhost:11434/v1',
  model: 'llama3',
};

beforeEach(() => {
  mockStore.__resetMockBacking?.();
});

describe('a legacy Ollama configuration still resolves', () => {
  it('keeps using the custom OpenAI endpoint it was written with', () => {
    mockStore.__seedMockBacking?.(LEGACY_OLLAMA_CONFIG);

    const config = new ConfigStore().getAll();

    // The active provider is the custom OpenAI one, with the address the user
    // configured — the removal of the Ollama profile copy did not switch it.
    expect(config.provider).toBe('custom');
    expect(config.customProtocol).toBe('openai');
    expect(config.baseUrl).toBe('http://localhost:11434/v1');
    expect(config.model).toBe('llama3');
  });

  it('does not invent an ollama profile from the legacy endpoint', () => {
    mockStore.__seedMockBacking?.(LEGACY_OLLAMA_CONFIG);

    const config = new ConfigStore().getAll();

    // The removed copy was a convenience for the provider picker only. Its
    // absence must not turn into a second, silently different endpoint.
    expect(config.configSets.find((set) => set.provider === 'ollama')).toBeUndefined();
  });

  it('leaves a configuration that never pointed at Ollama alone', () => {
    mockStore.__seedMockBacking?.({
      provider: 'custom',
      customProtocol: 'openai',
      apiKey: 'sk-remote',
      baseUrl: 'https://api.example.internal/v1',
      model: 'some-model',
    });

    const config = new ConfigStore().getAll();

    expect(config.baseUrl).toBe('https://api.example.internal/v1');
    expect(config.configSets.find((set) => set.provider === 'ollama')).toBeUndefined();
  });
});
