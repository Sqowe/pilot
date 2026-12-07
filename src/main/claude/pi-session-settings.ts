/**
 * @module main/claude/pi-session-settings
 *
 * The settings every pi agent session is created with. They go into an in-memory
 * `SettingsManager` — the SDK-only boundary (ARCHITECTURE.md §4.1) — so pi reads no
 * settings file, and every value not given here is pi's own default. A pi uplift can
 * change those defaults; a default that costs the user money or changes what the agent
 * does is set here explicitly, so an uplift cannot change it silently.
 *
 * - `cacheWarming: 'streaming'`. pi keeps the provider's prompt cache warm by repeating
 *   the session's last request with a one-token answer shortly before the cache expires
 *   (`CacheWarmer`, pi-coding-agent/dist/core/cache-warmer.js). Every repeat is a paid
 *   request. pi 1.5.1 changed the default from 'streaming' to 'idle': repeats then go on
 *   for up to 30 minutes after the answer, for every session the runner keeps cached —
 *   chats that were stopped, left for another chat or deleted included — and the app
 *   shows none of them. 'streaming' (pi's default up to 1.4.0) repeats only while a run
 *   is active. Only models whose catalogue entry has `promptCache` are warmed: Claude on
 *   `anthropic`, `github-copilot` and `radius`, and a Custom endpoint whose model id
 *   resolves to one of those entries.
 *
 * Guard: src/tests/claude/pi-session-settings.test.ts (a real pi session).
 * Report: docs/design/pi-sdk-180-uplift-and-adoption-plan.md.
 */
import type { CacheWarmingMode } from '@earendil-works/pi-coding-agent';
import type { PiCompactionSettings } from './compaction-budget';

/** pi's cache-warming mode for every agent session. */
export const PI_CACHE_WARMING_MODE: CacheWarmingMode = 'streaming';

/** The settings for `SettingsManager.inMemory()` when the runner creates a session. */
export function piSessionSettings(compaction: PiCompactionSettings) {
  return {
    compaction,
    retry: { enabled: true, maxRetries: 2 },
    cacheWarming: PI_CACHE_WARMING_MODE,
  };
}
