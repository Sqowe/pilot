/**
 * Which Model Sets get the cache-warming field: those whose model pi would warm, resolved the
 * way the runner resolves a chat's model (`chatModelLookup`). Reads the **installed** pi and
 * goes through the app's real catalogue and model resolution — no mocks.
 *
 * When it fails after an uplift
 * -----------------------------
 * pi changed which models carry `promptCache` (its rule: `getPromptCacheTtlMs`,
 * pi-ai/dist/cache-warming.js), or how a model id resolves. Decide again whether the field
 * should show for the model named in the failure, then bring the table below up to date.
 * In pi 1.8.0: 35 of 1666 catalogue models — Claude on `anthropic`, `github-copilot`, `radius`.
 *
 * Last checked against pi-ai 1.8.0 (2026-12-07).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  chatModelLookup,
  resolveCacheWarmingSupport,
} from '../src/main/claude/pi-model-resolution';
import {
  getFullProviderCatalog,
  resetProviderCatalogCache,
} from '../src/main/config/provider-catalog-native';

beforeAll(async () => {
  // The app builds the catalogue at startup; native providers resolve through it.
  resetProviderCatalogCache();
  await getFullProviderCatalog();
});

afterAll(() => {
  resetProviderCatalogCache();
});

describe('which sets pi would warm (the field shows)', () => {
  it.each([
    ['Claude on Anthropic', { provider: 'anthropic', model: 'claude-opus-5-5' }],
    ['Claude on GitHub Copilot', { provider: 'github-copilot', model: 'claude-opus-5.5' }],
    ['Claude on Radius', { provider: 'radius', model: 'claude-opus-5-5' }],
    // No adaptive thinking: pi warms it only with thinking off — the field still shows.
    ['Claude Haiku 4.5 on Anthropic', { provider: 'anthropic', model: 'claude-haiku-4-5' }],
    [
      'a Custom Anthropic endpoint serving a catalogue id',
      {
        provider: 'custom',
        customProtocol: 'anthropic',
        baseUrl: 'http://127.0.0.1:9000',
        model: 'claude-opus-5-5',
      },
    ],
  ])('%s', (_label, selection) => {
    expect(resolveCacheWarmingSupport(selection)).toBe(true);
  });
});

describe('which sets pi would not warm (the field is hidden)', () => {
  it.each([
    [
      // The Kiro/Opus set: the dotted id is not in pi's `anthropic` catalogue, so the chat runs
      // on a synthetic model, which has no cache lifetime.
      'a Custom endpoint serving the dotted claude-opus-5.5',
      {
        provider: 'custom',
        customProtocol: 'anthropic',
        baseUrl: 'http://127.0.0.1:9000',
        model: 'claude-opus-5.5',
      },
    ],
    ['MiniMax-M4 on MiniMax', { provider: 'minimax', model: 'MiniMax-M4' }],
    ['MiniMax-M4 on MiniMax (China)', { provider: 'minimax-cn', model: 'MiniMax-M4' }],
    ['GPT on OpenAI', { provider: 'openai', model: 'gpt-5.4' }],
    [
      // OpenRouter's catalogue entries carry no cache lifetime. (A stored dashed id is spelled
      // with a dot before it gets here — normalizeLegacyModelId.)
      'Claude on OpenRouter',
      {
        provider: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'anthropic/claude-sonnet-4.6',
      },
    ],
    [
      'a Custom OpenAI-compatible endpoint with an unknown model',
      {
        provider: 'custom',
        customProtocol: 'openai',
        baseUrl: 'http://localhost:4000/v1',
        model: 'my-local-model',
      },
    ],
  ])('%s', (_label, selection) => {
    expect(resolveCacheWarmingSupport(selection)).toBe(false);
  });
});

describe('chatModelLookup — the lookup the runner and Settings share', () => {
  it('sends OpenRouter and Ollama by the OpenAI-compatible route', () => {
    expect(chatModelLookup({ provider: 'openrouter' }).configProtocol).toBe('openai');
    expect(chatModelLookup({ provider: 'ollama' }).configProtocol).toBe('openai');
  });

  it('keeps the protocol a Custom endpoint names, and trims a pasted endpoint suffix', () => {
    const lookup = chatModelLookup({
      provider: 'custom',
      customProtocol: 'openai',
      baseUrl: ' https://gateway.example/v1/chat/completions ',
    });
    expect(lookup.configProtocol).toBe('openai');
    expect(lookup.effectiveBaseUrl).toBe('https://gateway.example/v1');
    expect(lookup.options).toEqual({
      configProvider: 'openai',
      customBaseUrl: 'https://gateway.example/v1',
      rawProvider: 'custom',
      customProtocol: 'openai',
    });
  });
});
