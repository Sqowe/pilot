/**
 * The app's supplement to pi's model catalogue (src/main/config/pi-catalog-supplement.ts),
 * checked against the **installed** pi and through the app's own catalogue and model
 * resolution — no mocks.
 *
 * When it fails after an uplift
 * -----------------------------
 * - "pi now lists …": pi caught up. Remove the entry from `PI_CATALOG_SUPPLEMENTS`;
 *   pi's own entry is already the one in use.
 * - "base model … is gone": the model the entry was built from left pi's catalogue.
 *   Pick another base of the same provider that the provider documents as working the
 *   same way, or drop the entry.
 *
 * Last checked against pi-ai 1.8.0 (2026-12-07).
 */
import type { Api, Model } from '@earendil-works/pi-ai';
import { getModel, getModels, getSupportedThinkingLevels } from '@earendil-works/pi-ai/compat';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  clampModelThinkingLevel,
  findRegistryReasoningTraits,
  resolveNativeProviderInfo,
  resolvePiModelString,
  resolvePiRegistryModel,
  resolveThinkingCapabilities,
} from '../src/main/claude/pi-model-resolution';
import {
  buildSupplementModel,
  listCatalogModels,
  lookupCatalogModel,
  PI_CATALOG_SUPPLEMENTS,
  type PiModelList,
  type PiModelLookup,
} from '../src/main/config/pi-catalog-supplement';
import {
  getFullProviderCatalog,
  resetProviderCatalogCache,
} from '../src/main/config/provider-catalog-native';
import type { ProviderCatalogEntry } from '../src/shared/provider-catalog';

const lookup = getModel as unknown as PiModelLookup;
const list = getModels as unknown as PiModelList;

describe('the supplement against the installed pi', () => {
  it('pi does not list any supplemented model yet', () => {
    for (const s of PI_CATALOG_SUPPLEMENTS) {
      expect(
        lookup(s.provider, s.id),
        `pi now lists ${s.provider}/${s.id} itself — remove it from PI_CATALOG_SUPPLEMENTS.`
      ).toBeUndefined();
    }
  });

  it("every entry's base model is in pi's catalogue under the same provider", () => {
    for (const s of PI_CATALOG_SUPPLEMENTS) {
      expect(
        lookup(s.provider, s.basedOn),
        `base model ${s.provider}/${s.basedOn} of ${s.id} is gone from pi's catalogue.`
      ).toBeDefined();
    }
  });
});

describe('MiniMax-M4', () => {
  it('is built from MiniMax-M3.1-Flash with its own id, name, price and output limit', () => {
    const m4 = lookupCatalogModel(lookup, 'minimax', 'MiniMax-M4');

    expect(m4).toMatchObject({
      id: 'MiniMax-M4',
      name: 'MiniMax-M4',
      provider: 'minimax',
      api: 'anthropic-messages',
      baseUrl: 'https://api.minimax.io/anthropic',
      reasoning: true,
      input: ['text', 'image'],
      contextWindow: 1_000_000,
      // MiniMax's API refuses more: "does not support max tokens > 262144 (2013)".
      // The chat-title request and the connection check send the model's maxTokens.
      maxTokens: 262_144,
    });
    expect(m4?.cost).toEqual({ input: 0.8, output: 3.1, cacheRead: 0.05, cacheWrite: 0 });
    // MiniMax: thinking cannot be turned off; effort low…max.
    expect(m4?.compat?.forceAdaptiveThinking).toBe(true);
    expect(getSupportedThinkingLevels(m4!)).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
  });

  it("leaves pi's own base entry untouched", () => {
    const before = structuredClone(lookup('minimax', 'MiniMax-M3.1-Flash'));
    const m4 = lookupCatalogModel(lookup, 'minimax', 'MiniMax-M4')!;
    m4.thinkingLevelMap!.low = null;

    expect(lookup('minimax', 'MiniMax-M3.1-Flash')).toEqual(before);
  });

  it("is listed once, after pi's own MiniMax models, and only for minimax", () => {
    const ids = (listCatalogModels(lookup, list, 'minimax') ?? []).map((m) => m.id);

    expect(ids.slice(0, -1)).toEqual((list('minimax') ?? []).map((m) => m.id));
    expect(ids.at(-1)).toBe('MiniMax-M4');
    expect(listCatalogModels(lookup, list, 'minimax-cn')).toEqual(list('minimax-cn'));
  });
});

describe("pi's own entry wins", () => {
  const piM4 = { id: 'MiniMax-M4', provider: 'minimax', name: 'from pi' } as Model<Api>;
  const lookupWithM4: PiModelLookup = (provider, id) =>
    provider === 'minimax' && id === 'MiniMax-M4' ? piM4 : lookup(provider, id);
  const listWithM4: PiModelList = (provider) =>
    provider === 'minimax' ? [...(list(provider) ?? []), piM4] : list(provider);

  it('once pi lists the model, the supplement is not used', () => {
    expect(lookupCatalogModel(lookupWithM4, 'minimax', 'MiniMax-M4')).toBe(piM4);
    expect(buildSupplementModel(PI_CATALOG_SUPPLEMENTS[0], lookupWithM4)).toBeUndefined();
    const ids = (listCatalogModels(lookupWithM4, listWithM4, 'minimax') ?? []).map((m) => m.id);
    expect(ids.filter((id) => id === 'MiniMax-M4')).toHaveLength(1);
  });
});

describe('through the app: the MiniMax provider', () => {
  let catalog: ProviderCatalogEntry[];
  // How the runner calls model resolution for the native MiniMax provider
  // (agent-runner.ts: configProvider is the route protocol, rawProvider the provider).
  const runnerOptions = { configProvider: 'anthropic', rawProvider: 'minimax' };

  beforeAll(async () => {
    resetProviderCatalogCache();
    catalog = await getFullProviderCatalog();
  });

  afterAll(() => {
    resetProviderCatalogCache();
  });

  it('offers MiniMax-M4 in the model list', () => {
    const minimax = catalog.find((entry) => entry.id === 'minimax');
    expect(minimax?.modelOptions.map((m) => m.id)).toContain('MiniMax-M4');
  });

  it('resolves MiniMax-M4 to a model the runner can start a session with', () => {
    const model = resolvePiRegistryModel('MiniMax-M4', runnerOptions);

    expect(model).toMatchObject({
      id: 'MiniMax-M4',
      provider: 'minimax',
      api: 'anthropic-messages',
      baseUrl: 'https://api.minimax.io/anthropic',
    });
    expect(resolveNativeProviderInfo('minimax', 'MiniMax-M4')?.baseUrl).toBe(
      'https://api.minimax.io/anthropic'
    );
  });

  it("offers MiniMax-M4's thinking levels, and never runs it with thinking off", () => {
    expect(resolveThinkingCapabilities('MiniMax-M4', runnerOptions)).toEqual({
      supportsThinking: true,
      levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
    });
    // 'off' stays selectable so a stored level can be cleared; pi runs it at the
    // nearest level the model has.
    expect(clampModelThinkingLevel('MiniMax-M4', 'off', runnerOptions)).toBe('low');
  });

  it('gives Settings the same levels (the config.getThinkingLevels path)', () => {
    // src/main/index.ts: the handler prefixes the model with the provider first.
    const modelString = resolvePiModelString({ provider: 'minimax', model: 'MiniMax-M4' });
    expect(modelString).toBe('minimax/MiniMax-M4');
    expect(
      resolveThinkingCapabilities(modelString, {
        configProvider: 'minimax',
        rawProvider: 'minimax',
      }).levels
    ).toEqual(['off', 'low', 'medium', 'high', 'xhigh', 'max']);
  });

  it('lends nothing to Custom endpoints', () => {
    expect(findRegistryReasoningTraits('MiniMax-M4')).toBeUndefined();
  });
});
