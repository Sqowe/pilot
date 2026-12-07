/**
 * @module main/claude/pi-session-settings
 *
 * The settings every pi agent session is created with. They go into an in-memory
 * `SettingsManager` — the SDK-only boundary (ARCHITECTURE.md §4.1) — so pi reads no
 * settings file, and every value not given here is pi's own default. A pi uplift can
 * change those defaults; a default that costs the user money or changes what the agent
 * does is set here explicitly, so an uplift cannot change it silently.
 *
 * - `cacheWarming`: the mode of the Model Set the chat runs on, `'streaming'` when the set
 *   has none. pi keeps the provider's prompt cache warm by repeating the session's last
 *   request with a one-token answer shortly before the cache expires (`CacheWarmer`,
 *   pi-coding-agent/dist/core/cache-warmer.js). Every repeat is a paid request. pi 1.5.1
 *   changed its default from 'streaming' to 'idle': repeats then go on for up to 30 minutes
 *   after the answer, for every session the runner keeps cached — chats that were stopped or
 *   left for another chat included. 'streaming' (pi's default up to 1.4.0) repeats only while
 *   a run is active; 'off' never. Only models whose catalogue entry has `promptCache` are
 *   warmed: Claude on `anthropic`, `github-copilot` and `radius`, and a Custom endpoint whose
 *   model id resolves to one of those entries. A cached session changes mode through
 *   `AgentSession.setCacheWarmingMode()` (agent-runner.ts), never by being recreated; each
 *   repeat is written to the app log (pi-cache-warming.ts).
 *
 * Guard: src/tests/claude/pi-session-settings.test.ts (a real pi session per mode).
 * Design: docs/design/cache-warming-per-model-set.md.
 */
import type { CacheWarmingMode } from '@earendil-works/pi-coding-agent';
import type { PiCompactionSettings } from './compaction-budget';
import { DEFAULT_CACHE_WARMING_MODE } from '../../shared/cache-warming';

/**
 * The settings for `SettingsManager.inMemory()` when the runner creates a session.
 *
 * `cacheWarming` is pi's own type: the app's modes (`src/shared/cache-warming.ts`) are passed
 * in here, so one that pi does not know fails `typecheck`.
 */
export function piSessionSettings(
  compaction: PiCompactionSettings,
  cacheWarming: CacheWarmingMode = DEFAULT_CACHE_WARMING_MODE
) {
  return {
    compaction,
    retry: { enabled: true, maxRetries: 2 },
    cacheWarming,
  };
}
