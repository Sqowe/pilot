/**
 * @module main/claude/pi-cache-warming
 *
 * What the runner does about pi's cache warming once a session exists: write each repeat to
 * the app log, and say which cached sessions must change mode after the Model Sets changed.
 * The mode a session starts with comes from `piSessionSettings()` (pi-session-settings.ts).
 *
 * - **The log.** pi reports a repeat as `entry_appended` with a `usage` entry of kind
 *   `cache_warm` (`CacheWarmer.refresh` → `onWarmed`, pi-coding-agent/dist/core/cache-warmer.js
 *   and agent-session.js:228-231, 1.8.0). The runner's own listener lives for one run only and
 *   is gone before the idle repeats come, so this one is attached once per pi session and
 *   lives until `dispose()`, which drops every listener. The line is written at `COST`, which
 *   reaches the log file with detailed logs off — the chat shows none of these requests.
 * - **Mode changes.** A cached session follows its set through `setCacheWarmingMode()`; pi
 *   reconciles at once (a stricter mode stops repeats already scheduled). A session whose
 *   set no longer exists keeps its mode until its next message moves it to the active set.
 *
 * Design: docs/design/cache-warming-per-model-set.md.
 */
import type { AgentSession, SessionEntry } from '@earendil-works/pi-coding-agent';
import { type CacheWarmingSetting, normalizeCacheWarmingMode } from '../../shared/cache-warming';
import { logCost, logWarn } from '../utils/logger';

/** pi's record of one repeat. */
export type CacheWarmEntry = Extract<SessionEntry, { type: 'usage' }>;

export function isCacheWarmEntry(entry: SessionEntry): entry is CacheWarmEntry {
  return entry.type === 'usage' && entry.kind === 'cache_warm';
}

/** The log line for one repeat: chat, set, model, cached tokens read, cost. */
export function formatCacheWarmLogLine(
  entry: CacheWarmEntry,
  chatId: string,
  configSetId: string | undefined
): string {
  const { cost, cacheRead } = entry.usage;
  const source = cost.totalFromProvider ? 'billed' : 'catalogue estimate';
  return (
    `[CacheWarming] repeat chat=${chatId} set=${configSetId ?? '-'} ` +
    `model=${entry.provider}/${entry.model} cacheRead=${cacheRead} ` +
    `cost=$${cost.total.toFixed(4)} (${source})`
  );
}

export interface CacheWarmLogContext {
  chatId: string;
  /** Read at each repeat: the chat moves to another set with its next message. */
  configSetId: () => string | undefined;
}

/**
 * Write one `COST` line per repeat of this pi session. Attach once, when the session is
 * created; the listener goes with the session's `dispose()`. Returns the unsubscribe.
 */
export function subscribeCacheWarmLog(
  session: Pick<AgentSession, 'subscribe'>,
  context: CacheWarmLogContext
): () => void {
  return session.subscribe((event) => {
    if (event.type !== 'entry_appended' || !isCacheWarmEntry(event.entry)) return;
    try {
      logCost(formatCacheWarmLogLine(event.entry, context.chatId, context.configSetId()));
    } catch (error) {
      // pi calls listeners inline; a failing log line must not reach its warmer.
      logWarn('[CacheWarming] could not log a repeat:', error);
    }
  });
}

/** A cached pi session as far as its cache-warming mode is concerned. */
export interface CachedSessionWarming {
  sessionId: string;
  /** The set the chat last ran on. */
  configSetId?: string;
  cacheWarming: CacheWarmingSetting;
}

export interface CacheWarmingModeChange {
  sessionId: string;
  from: CacheWarmingSetting;
  to: CacheWarmingSetting;
}

/**
 * Which cached sessions must change mode for the sets as they are now: those whose set still
 * exists and holds another mode. A set without the field counts as `'streaming'`.
 */
export function reconcileCacheWarmingModes(
  cached: Iterable<CachedSessionWarming>,
  sets: ReadonlyArray<{ id: string; cacheWarming?: unknown }>
): CacheWarmingModeChange[] {
  const modeBySet = new Map(
    sets.map((set) => [set.id, normalizeCacheWarmingMode(set.cacheWarming)])
  );
  const changes: CacheWarmingModeChange[] = [];
  for (const session of cached) {
    if (session.configSetId === undefined) continue;
    const to = modeBySet.get(session.configSetId);
    if (to !== undefined && to !== session.cacheWarming) {
      changes.push({ sessionId: session.sessionId, from: session.cacheWarming, to });
    }
  }
  return changes;
}
