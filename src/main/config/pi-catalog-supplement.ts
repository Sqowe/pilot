/**
 * @module main/config/pi-catalog-supplement
 *
 * Models a provider already serves but pi's catalogue does not list yet.
 *
 * pi's model catalogue is a snapshot built into the package; a model published after
 * it cannot be picked for a native provider, because a native provider's model list is
 * the catalogue (provider-catalog-native.ts) and its model field cannot be typed into.
 * An entry here makes such a model look, to the rest of the app, as if pi listed it:
 * the provider's model list shows it, and model resolution (pi-model-resolution.ts)
 * turns it into a pi `Model` the runner can start a session with.
 *
 * An entry does not describe the model from scratch. It names a model of the same
 * provider that pi does list (`basedOn`) and takes everything from it — protocol, base
 * URL, compat flags, thinking-level map, image limits, context window — except the id,
 * the name, the price and, when the entry gives one, the output limit. Use it only for a
 * model whose provider documents it as working like the base. Give `maxTokens` whenever
 * the provider's limit is known: the base's may be higher than the new model accepts, and
 * the chat-title request and the connection check (`runPiAiOneShot` without `maxTokens`)
 * send the model's `maxTokens` unchanged.
 *
 * pi's own entry always wins: once pi lists the id, the supplement is ignored, and
 * `tests/pi-catalog-supplement.test.ts` fails so the entry gets removed. It also fails
 * when the base model leaves pi's catalogue.
 *
 * Deliberately not used by `findRegistryReasoningTraits`, which lends a model's
 * reasoning flag to Custom endpoints: what a Custom endpoint resolves to stays exactly
 * what pi says.
 */
import type { Api, Model } from '@earendil-works/pi-ai';

export interface PiCatalogSupplement {
  /** pi provider id the model is served under. */
  provider: string;
  /** Model id as the provider's API expects it. */
  id: string;
  name: string;
  /** A model of the same provider in pi's catalogue that the new one works like. */
  basedOn: string;
  /** $ per million tokens, from the provider's price list. */
  cost: Model<Api>['cost'];
  /** Largest output the provider accepts, when it differs from the base model's. */
  maxTokens?: number;
  /** Where the facts come from, and when they were read. */
  source: string;
}

export const PI_CATALOG_SUPPLEMENTS: readonly PiCatalogSupplement[] = [
  {
    // Same endpoints as MiniMax-M3.1-Flash (Anthropic-compatible api.minimax.io/anthropic
    // recommended), 1M-token window shared by input and output, image input, thinking
    // always on with effort low…max (default max; disabling it is a 400). The docs state
    // no output limit; the API does: M3.1-Flash's 524,288 was refused with
    // "model[MiniMax-M4] does not support max tokens > 262144 (2013)".
    provider: 'minimax',
    id: 'MiniMax-M4',
    name: 'MiniMax-M4',
    basedOn: 'MiniMax-M3.1-Flash',
    cost: { input: 0.8, output: 3.1, cacheRead: 0.05, cacheWrite: 0 },
    maxTokens: 262_144,
    source:
      'https://platform.minimax.io/docs/guides/text-generation and ' +
      'https://platform.minimax.io/docs/pricing/overview (read 2026-12-07; not in pi 1.8.0); ' +
      'output limit from the API error 2013 (2026-12-07)',
  },
];

/** pi's lookup of one model (`getModel` from `@earendil-works/pi-ai/compat`). */
export type PiModelLookup = (provider: string, modelId: string) => Model<Api> | undefined;
/** pi's list of a provider's models (`getModels` from `@earendil-works/pi-ai/compat`). */
export type PiModelList = (provider: string) => Model<Api>[] | undefined;

function safeLookup(lookup: PiModelLookup, provider: string, modelId: string) {
  try {
    return lookup(provider, modelId);
  } catch {
    return undefined;
  }
}

/**
 * The supplement as a pi `Model`, built from its base model. Undefined when pi lists
 * the model itself (pi's entry wins) or when the base model is gone.
 */
export function buildSupplementModel(
  supplement: PiCatalogSupplement,
  lookup: PiModelLookup
): Model<Api> | undefined {
  if (safeLookup(lookup, supplement.provider, supplement.id)) return undefined;
  const base = safeLookup(lookup, supplement.provider, supplement.basedOn);
  if (!base) return undefined;
  return {
    ...structuredClone(base),
    id: supplement.id,
    name: supplement.name,
    cost: structuredClone(supplement.cost),
    ...(supplement.maxTokens !== undefined ? { maxTokens: supplement.maxTokens } : {}),
  };
}

/** pi's model for `provider`/`modelId`, else the supplement's. */
export function lookupCatalogModel(
  lookup: PiModelLookup,
  provider: string,
  modelId: string
): Model<Api> | undefined {
  const fromPi = safeLookup(lookup, provider, modelId);
  if (fromPi) return fromPi;
  const supplement = PI_CATALOG_SUPPLEMENTS.find(
    (s) => s.provider === provider && s.id === modelId
  );
  return supplement ? buildSupplementModel(supplement, lookup) : undefined;
}

/** pi's models of `provider`, followed by the supplements pi does not list yet. */
export function listCatalogModels(
  lookup: PiModelLookup,
  list: PiModelList,
  provider: string
): Model<Api>[] | undefined {
  const fromPi = list(provider);
  const extra = PI_CATALOG_SUPPLEMENTS.filter((s) => s.provider === provider)
    .map((s) => buildSupplementModel(s, lookup))
    .filter((m): m is Model<Api> => m !== undefined);
  if (extra.length === 0) return fromPi;
  return [...(fromPi ?? []), ...extra];
}
