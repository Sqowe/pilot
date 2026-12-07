/**
 * pi's cache-warming modes as a Model Set stores them, shared by main and renderer.
 *
 * pi keeps the provider's prompt cache from expiring by repeating the session's last request
 * with a one-token answer before the cache expires — a paid request each time (`CacheWarmer`,
 * `@earendil-works/pi-coding-agent/dist/core/cache-warmer.js`):
 *
 * - `'off'` — no repeats;
 * - `'streaming'` — repeats only while an answer is being produced (pi's default up to 1.4.0);
 * - `'idle'` — repeats also after the answer, for up to 30 minutes (pi's default since 1.5.1).
 *
 * Mirrors `CACHE_WARMING_MODES` in pi's `dist/core/settings-manager.js` (1.8.0). Renderer-safe:
 * no pi import here; `pi-session-settings.ts` takes pi's own type, so a mode pi does not know
 * fails `typecheck` there.
 *
 * Design: docs/design/cache-warming-per-model-set.md.
 */
export const CACHE_WARMING_MODES = ['off', 'streaming', 'idle'] as const;

export type CacheWarmingSetting = (typeof CACHE_WARMING_MODES)[number];

/** What a set without the field, or with an unknown value, runs with. */
export const DEFAULT_CACHE_WARMING_MODE: CacheWarmingSetting = 'streaming';

export function isCacheWarmingSetting(value: unknown): value is CacheWarmingSetting {
  return typeof value === 'string' && (CACHE_WARMING_MODES as readonly string[]).includes(value);
}

/** A stored value as a mode: anything that is not one reads as the default. */
export function normalizeCacheWarmingMode(value: unknown): CacheWarmingSetting {
  return isCacheWarmingSetting(value) ? value : DEFAULT_CACHE_WARMING_MODE;
}
