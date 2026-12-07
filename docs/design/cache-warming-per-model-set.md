# Cache warming per Model Set

**Created:** 2026-12-07
**Status:** **Committed 2026-12-07** on `sqowe/release` as `dfa4ce18`, after `fa5df3fe`
(`package.json` aligned to a refreshed lock file, committed separately). External review
APPROVED (§7). Not pushed, not built; the manual pass (§6) is open. Q1–Q4 decided (§5); every
new guard checked to fail when its code is removed (§6–§7). Plan sections (§2–§4) are kept as
written; §6 records where the build differs.
**Author:** AI-assisted session
**Baseline:** `sqowe/release` at `8fc9475b` (app 1.7.0, pi 1.8.0).
**Related:** [`pi-sdk-180-uplift-and-adoption-plan.md`](./pi-sdk-180-uplift-and-adoption-plan.md)
§3.1 (how pi warms), §7 (found on the way), §8 (the plan this note details);
`AI_MAIN_PROCESS.md` §1, "Settings pi would otherwise default".

> **Verified 2026-12-07** against the code at `303c7709` (app 1.7.1, pi 1.8.0).
>
> - **Done:** the whole plan — the field on the set (`src/renderer/types/index.ts:1118`),
>   the form field, shown only for a model pi can warm
>   (`src/renderer/components/settings/CacheWarmingField.tsx:24`), the mode a session runs
>   with (`src/main/claude/agent-runner.ts:749`), the log line per repeat
>   (`src/main/claude/pi-cache-warming.ts:39`), and the disposal of a deleted chat's pi
>   session (`src/main/session/session-manager.ts:1411`, `:1453`).
> - **Open:** the manual pass — the code is committed (`dfa4ce18`) but neither pushed nor
>   built; the pass itself is listed in
>   [`pi-sdk-180-uplift-and-adoption-plan.md`](./pi-sdk-180-uplift-and-adoption-plan.md)
>   §10.

---

## 1. Goal and decisions

pi keeps a provider's prompt cache from expiring by repeating the session's last request with a
one-token answer; each repeat is a paid request. Today every session runs with
`cacheWarming: 'streaming'` (`src/main/claude/pi-session-settings.ts`). This step makes the
mode a choice per Model Set. Decided with the user (2026-12-07), not to be reopened:

1. `cacheWarming: 'off' | 'streaming' | 'idle'` on each set, default `'streaming'`; a set
   without the field reads as `'streaming'`.
2. The field is shown only for models pi can warm (catalogue entry with `promptCache`).
   `'idle'` is offered for Custom endpoints too; their hint says pi judges the saving by the
   catalogue's prices, not by what the endpoint charges.
3. Each repeat is one line in the app log (chat, model, cost). Nothing in the chat.
4. First: deleting a chat disposes its pi session.
5. Untouched: the Kiro/Opus set (`claude-opus-5.5`, dotted) and MiniMax-M4 on `minimax-cn`.

## 2. Checked before planning

Against pi 1.8.0 in `node_modules/@earendil-works/` and this repo at `8fc9475b`.

| #   | Fact                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Where                                                                                                                        |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| F1  | `AgentSession.setCacheWarmingMode(mode)` is public; it writes the in-memory settings and reconciles at once. `'idle'`→`'streaming'` or `'off'` after the answer stops the repeats; `'streaming'`→`'idle'` after the answer does not restart them (the run was already stopped) — it applies from the next request.                                                                                                                                                   | `pi-coding-agent/dist/core/agent-session.d.ts:428`, `agent-session.js:1123-1126`; `cache-warmer.js:94-115`, `:213-220`       |
| F2  | A repeat reaches every `subscribe()` listener as `entry_appended` with a `usage` entry, `kind: 'cache_warm'`, `provider`, `model`, `usage.cost.total` and `usage.cost.totalFromProvider`.                                                                                                                                                                                                                                                                            | `agent-session.js:228-231`, `:721-725`; `cache-warmer.js:186-190`; `session-manager.d.ts:36-45`; `pi-ai/dist/types.d.ts:303` |
| F3  | **The runner's listener cannot see idle repeats.** It is attached per run and removed in the `finally` after `prompt()` returns, and it returns early once Stop was pressed. A separate listener for the session's lifetime is needed; `dispose()` drops all listeners and cancels the warmer.                                                                                                                                                                       | `src/main/claude/agent-runner.ts:3295-3297`, `:3939-3944`; `agent-session.js:1099-1104`                                      |
| F4  | **An INFO line is not written to the log file by default.** Only `WARN`, `ERROR` and `AUDIT` are written with detailed logs off, and `enableDevLogs` defaults to `false`.                                                                                                                                                                                                                                                                                            | `src/main/utils/logger.ts:69`, `:364-366`, `:402-405`; `src/main/config/config-store.ts:647`                                 |
| F5  | pi warms a model when `getPromptCacheTtlMs(model)` is defined — exported from pi-ai. 35 of 1666 catalogue models: 16 `anthropic`, 10 `github-copilot`, 9 `radius`. Five of them have no `forceAdaptiveThinking` (`claude-haiku-4-5`, `claude-haiku-4-5-20251001`, `claude-opus-4-5`, `claude-opus-4-5-20251101`, `github-copilot/claude-haiku-4.5`): pi warms those only with thinking off. Report §3.1's "all current Claude models" holds for the newer ones only. | `pi-ai/dist/cache-warming.js:26-33`, `:39-43`; probe listing the catalogue (scratch, not kept)                               |
| F6  | Settings and the runner resolve the model with different arguments: the thinking handler passes `configProvider: payload.provider` and a provider-prefixed model string; the runner passes the route protocol and the stored model id.                                                                                                                                                                                                                               | `src/main/index.ts:2347-2359`; `agent-runner.ts:2115-2135`, `:1700-1710`                                                     |
| F7  | A chat is deleted through two calls only; neither calls `clearSdkSession`. The cwd change does (stop, then clear).                                                                                                                                                                                                                                                                                                                                                   | `src/main/index.ts:5220`, `:5223`; `src/main/session/session-manager.ts:1394-1430`, `:1432-1472`, `:1531-1533`               |
| F8  | `run()` does not check for Stop between its start and `prompt()`, and caches a newly created session before that. A chat stopped or deleted while its request is being prepared (skills, MCP tools, resource loader) still has the message sent, and the session stays cached.                                                                                                                                                                                       | `agent-runner.ts:1716-1723`, `:3173-3180`, `:3931`                                                                           |
| F9  | Runs always use the active set: the chat moves to it before `run()`; scheduled tasks only check that their set exists.                                                                                                                                                                                                                                                                                                                                               | `session-manager.ts:1097-1109`; `src/main/schedule/scheduled-task-manager.ts:570`                                            |
| F10 | Kiro/Opus `claude-opus-5.5`: a Custom set looks up under `anthropic`, where the dotted id does not exist → synthetic model, no `promptCache` → field hidden. MiniMax-M4: no `promptCache` → hidden. Decision 5 needs no code.                                                                                                                                                                                                                                        | `src/main/claude/pi-model-resolution.ts:402-403`                                                                             |

## 3. Plan

### Step 1 — deleting a chat disposes its pi session

- `src/main/session/session-manager.ts`: `deleteSession` and `batchDeleteSessions` call
  `this.agentRunner.clearSdkSession?.(id)` right after `stopSession(id)`, as the cwd change does.
- Q2 (§5): in `run()`, after the session is ready and before `prompt()`, if the run's
  controller is already aborted — send nothing; a session created by this run is disposed and
  not kept. Covers both delete and Stop during preparation.

### Step 2 — the field on the set

- **New `src/shared/cache-warming.ts`** (renderer-safe, no pi import): `CACHE_WARMING_MODES`,
  the `CacheWarmingSetting` type, `DEFAULT_CACHE_WARMING_MODE = 'streaming'`,
  `normalizeCacheWarmingMode(value)` (anything else → `'streaming'`).
- `src/main/config/config-store.ts`, by the pattern of `thinkingLevel`:
  `ApiConfigSet.cacheWarming` (required after normalization); `AppConfig.cacheWarming?`
  projected from the active set (`projectFromConfigSet`, `composeProjectedConfig`);
  `normalizeConfigSet` normalizes it; `update()` counts it in `mutatesActiveSet` and writes it
  to the active set only. Clone copies it; a blank set gets the default (set in
  `buildBlankConfigSet`, which builds the set directly — corrected while building). No
  migration step: an absent field is the default.
- `src/renderer/types/index.ts`: the same two fields.
- Not in `buildAgentRuntimeSignature` (`index.ts:2025`) or the pi session runtime signature: a
  mode change must not recreate a session — that would drop the history pi holds and the
  cache the user is paying to keep.

### Step 3 — can pi warm this model?

- `src/main/claude/pi-model-resolution.ts`: `modelSupportsCacheWarming(model)` =
  `getPromptCacheTtlMs(model) !== undefined` (pi-ai's own rule, F5), and
  `resolveCacheWarmingSupport({ provider, customProtocol, model, baseUrl })`, which resolves
  the registry model **with the runner's arguments** (F6). The runner's own lookup
  (`agent-runner.ts:2115-2135`) moves into the same helper, so the two cannot drift. A model
  that is not in the registry (synthetic) has no `promptCache` → `false`.
- `src/main/index.ts`: new handler `config.getCacheWarmingSupport` → `{ supported: boolean }`,
  same payload as `config.getThinkingLevels`, `{ supported: false }` on error.
  `src/preload/index.ts`: the method and its type (both places, `:264`, `:829`).

### Step 4 — the form

- `src/renderer/hooks/model-sets-state.ts`: `ModelSetDraft.cacheWarming` (on the draft, like
  `thinkingLevel` — not in `ModelFields`, which is per-provider memory); in the signature, the
  save payload, `buildConfigSets`, `hydrateModelSetDraft`, `emptyModelSetDraft`; actions
  `SET_CACHE_WARMING`, `SET_CACHE_WARMING_SUPPORT`, `CLEAR_CACHE_WARMING_SUPPORT`; state
  `cacheWarmingSupport: boolean | null` (`null` = unknown → hidden).
- `src/renderer/hooks/useModelSets.ts`: a second query next to the thinking one, on the same
  inputs; `setCacheWarming`. `useModelSetForm.ts`: pass both through.
- **New `src/renderer/components/settings/CacheWarmingField.tsx`** (`ModelFieldsSection.tsx` is
  at 285 lines): three buttons styled like the thinking levels, a hint, and for `custom` the
  price hint. Rendered by `ModelFieldsSection` after the thinking block. The first-run wizard
  draws only `ModelPickerField`, so it does not get the field.
- A stored value stays as it is when the field is hidden (like `thinkingLevel`).

### Step 5 — the runner

- `src/main/claude/pi-session-settings.ts`: `piSessionSettings(compaction, cacheWarming)`; the
  parameter is pi's `CacheWarmingMode`, so the shared type must stay assignable to pi's
  (typecheck). Comment updated: per set, default `'streaming'`.
- **New `src/main/claude/pi-cache-warming.ts`:**
  - `subscribeCacheWarmLog(session, ctx)` — one listener per pi session, attached when the
    runner creates it, alive until `dispose()` (F3). For each `entry_appended` with a
    `cache_warm` usage entry it writes one line:
    `[CacheWarming] repeat chat=<sessionId> set=<setId> model=<provider>/<model> cacheRead=<tokens> cost=$0.0241 (catalogue estimate | billed)`.
    Level `COST` (Q1).
  - `reconcileCacheWarmingModes(cached, sets)` — pure: which cached sessions must change mode.
- `src/main/utils/logger.ts`: `COST` joins `ALWAYS_PERSIST_LOG_LEVELS` (`:69`); `logCost()`
  beside `logAudit()` — "a paid request the app made without a message from the user".
- `src/main/claude/agent-runner.ts`:
  - `CachedPiSession` gains `configSetId` and `cacheWarming`.
  - `run()` reads `cacheWarming` and `activeConfigSetId` from `configStore.getAll()` next to the
    thinking level (`:2534`). New session: passes the mode to `piSessionSettings`, attaches the
    log listener. Cached session: updates `configSetId`; if the mode differs, calls
    `setCacheWarmingMode` and logs the change — beside the thinking-level swap (`:2987-2996`).
  - `applyCacheWarmingModes(sets)` — for each cached session whose set still exists and holds
    another mode: `setCacheWarmingMode`. A session whose set was deleted keeps its mode until
    its next message moves it to the active set.
- `src/main/session/session-manager.ts`: `AgentRunner.applyCacheWarmingModes?`, and a
  pass-through method. `src/main/index.ts`: `syncConfigAfterMutation` (`:2038`) calls it after
  every config change — at most 50 entries, no diffing needed.

### Step 6 — strings

`api.cacheWarming`, `api.cacheWarmingHint`, `api.cacheWarmingCustomHint`,
`api.cacheWarmingOption.{off,streaming,idle}` in `en`, `ru`, `hu`, `zh`
(`src/renderer/i18n/locales/`). **`zh` is not read by the user — reported as unread.**
Proposed English: "Prompt cache warming"; options "Off", "While answering", "Also after the
answer (up to 30 min)"; hint "Keeps the provider's prompt cache from expiring by repeating the
last request with a one-token answer. Each repeat is a paid request; pi sends one only when it
expects to save more than it costs."; Custom hint "pi estimates the saving from its catalogue's
prices for this model, not from what this endpoint charges."

### Step 7 — rules and docs

- `AI_MAIN_PROCESS.md` §1 "Settings pi would otherwise default": the mode is per set (default
  `'streaming'`), changed on a live session by `setCacheWarmingMode`, never by recreating it;
  repeats are logged by a per-session listener; deleting a chat disposes the session. §12: add
  `cache-warming.ts` to the renderer-safe list. §7: the `COST` level next to `AUDIT`.
- `docs/design/pi-sdk-180-uplift-and-adoption-plan.md` §7.1, §8: status and a link here.
- `CHANGELOG.md` (Unreleased), `ROADMAP.md:112`.

## 4. Tests

| Test                                                                     | What it shows                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/tests/claude/pi-session-settings.test.ts` (extend; real pi session) | Per mode, with a run kept open past 4.5 min by a tool that waits on fake timers: `'off'` — no repeat during or after; `'streaming'` — repeats during, none after; `'idle'` — repeats after. `setCacheWarmingMode('streaming')` and `('off')` after the answer stop idle repeats (what the runner relies on). |
| `src/tests/claude/pi-cache-warming.test.ts` (new; real pi session)       | The listener writes one line per repeat with chat, set, model and cost, nothing for other entries, nothing after `dispose()`; `reconcileCacheWarmingModes` cases (changed, unchanged, set deleted).                                                                                                          |
| `tests/pi-cache-warming-support.test.ts` (new; reads the installed pi)   | `true`: `anthropic/claude-opus-5-5`; Custom (Anthropic) with `claude-opus-5-5`. `false`: `claude-opus-5.5` on Custom (Kiro case), `minimax/MiniMax-M4`, an OpenRouter Claude, a synthetic model. Fails when an uplift changes which models pi warms.                                                         |
| `tests/config-store-cache-warming.test.ts` (new)                         | A set without the field and one with junk read as `'streaming'`; a save writes the active set only; clone keeps the mode; blank gets the default; the projection follows the active set.                                                                                                                     |
| `tests/model-sets-state-cache-warming.test.ts` (new)                     | The draft, signature and save payload carry the mode; an old set reads `'streaming'`; support stays unknown until answered.                                                                                                                                                                                  |
| `tests/api-settings-tabs-render.test.ts` (extend)                        | The field is absent when support is `false` or unknown, present when `true`; the price hint only for a Custom set.                                                                                                                                                                                           |
| `tests/session-manager-crud.test.ts` (extend)                            | `deleteSession` and `batchDeleteSessions` call `clearSdkSession` for every chat.                                                                                                                                                                                                                             |
| `tests/agent-runner-pi.test.ts` (extend; source text, the file's style)  | The runner passes the mode to `piSessionSettings`, attaches the log listener on creation, swaps the mode on reuse; checks for Stop before `prompt()` (Q2).                                                                                                                                                   |
| `tests/logger-level-persistence.test.ts` (extend)                        | `COST` is written with detailed logs on and off (Q1).                                                                                                                                                                                                                                                        |

Each new guard is checked to fail when its line of code is removed. Gates after
implementation: `npm run typecheck`, `npm run test:coverage`, `npm run lint`, and `npx eslint`
on the changed files in `tests/`.

## 5. Decisions on the open questions (user, 2026-12-07)

All four as recommended.

| #   | Question                                                                                              | Decision                                                                                                           |
| --- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Q1  | Log level of the repeat line. At INFO it is written only with detailed logs on — off by default (F4). | A new level `COST`, always written like `AUDIT`: "a paid request the app made without a message from the user".    |
| Q2  | Stop/delete during request preparation still sends the message and keeps the session (F8).            | Fixed in this step (Step 1): the same leak as §7.1 by another door, and with `'idle'` it would pay for 30 minutes. |
| Q3  | The user wiki (`docs/wiki/features/models-and-api.md`) describes the set's fields.                    | Updated after this step, separately, through `product-wiki`.                                                       |
| Q4  | Option labels and hints (Step 6).                                                                     | As proposed in Step 6.                                                                                             |

## 6. As built (2026-12-07)

Built as planned, with these names and differences:

- **Shared lookup:** `chatModelLookup(selection)` in `pi-model-resolution.ts` returns the route
  protocol, the base URL as sent and the lookup options; the runner's own lookup now calls it,
  and `resolveCacheWarmingSupport` uses it for Settings. `modelSupportsCacheWarming(model)` is
  `getPromptCacheTtlMs(model, undefined) !== undefined`.
- **Stop before sending (Q2), as it ended up after the external review (§7):** `run()` calls
  `stopIfRunStopped()` right after each await, before it touches the cached session or sends
  — five places: before the cache lookup, before the reuse/create branch, after the model
  switch, right after `createAgentSession()` (a stopped run disposes the new session instead
  of caching it), and before `prompt()`. It throws an `AbortError`, so the chat shows
  "Cancelled" as for any Stop. The first build discarded a stopped run's session just before
  `prompt()` (`discardSessionOfAbortedRun`); the review showed a newer run could already be
  using it, and the method is gone.
- **Mode applied from the config store, not the run's snapshot:** `syncCacheWarmingMode`
  reads the set's mode at the moment it applies it — on reuse, and right after a new session
  is cached.
- **Model switches one at a time:** `switchCachedSessionModel` waits for a switch still in
  flight on the session, compares with `session.model`, and records the real model after
  every switch.
- **Log line:** `[CacheWarming] repeat chat=<id> set=<id> model=<provider>/<model>
cacheRead=<tokens> cost=$0.0240 (catalogue estimate | billed)`, at `COST` through
  `logCost()`. pi's faux provider prices nothing (cost 0); the cost part is checked with the
  figures pi's Anthropic provider fills in (`calculateCost`, `anthropic-messages.js:610`).
- **One case checked on the way:** an OpenRouter set with a dashed Claude id
  (`anthropic/claude-sonnet-4-6`) would resolve to the `anthropic` catalogue entry and be
  warmed — but a stored dashed id is spelled with a dot before it reaches the runner
  (`normalizeLegacyModelId`), and the dotted OpenRouter id carries no `promptCache`.
- **Tests beyond §4:** the existing contract tests that list a set's fields and the save
  payload's keys (`tests/api-config-state-config-sets.test.ts`,
  `tests/config-ipc-mutation-contract.test.ts`) now include `cacheWarming`; the runner's
  route-protocol text check follows the lookup into `chatModelLookup`
  (`tests/agent-runner-pi.test.ts`); `SessionManager.applyCacheWarmingModes` and the
  `syncConfigAfterMutation` call have their own checks.
- **Not covered by a test:** the renderer's `getCacheWarmingSupport` query in
  `useModelSets.ts` (the suite has no Electron bridge; the thinking-level query beside it is
  uncovered the same way) — the manual pass checks it.

**Mutation check.** Eighteen breakages, one at a time, each against its tests: removing the
clear on delete and on batch delete, ignoring the field in normalization, not routing it in
`update()`, a projection that ignores it, the runner creating sessions without the set's mode,
not swapping it on reuse, no log listener, no check before `prompt()`, logging every usage
entry, `COST` not persisted, every model "warmable", the lookup with the wrong provider, the
signature or the save payload without the mode, the field always shown, no apply after a
config change, and `reconcileCacheWarmingModes` ignoring the current mode. All eighteen
fail a test; "logging every usage entry" did so only after a test with a non-warm usage entry
was added (in a real session the only usage entries are pi's own repeats).

**Gates (final run, after the review):** see §7.

**Manual pass (to do, dev build):** the field appears for a Claude set on `anthropic` and on a
Custom endpoint serving `claude-opus-5-5`, not for the Kiro/Opus or MiniMax sets; `'idle'` on a
Claude chat writes `COST` lines after the answer and stops when the chat is deleted or the set
is switched to `'streaming'`; old sets show `'streaming'`.

## 7. External review (`review-fix-loop`, 2026-12-07)

Run from a scratch clone at `8fc9475b` with the working-tree changes copied in (so the real
index was never staged); `.md` files are not sent. **APPROVED on the fourth of five runs.**

| Run | Verdict       | Findings and what was done                                                                                                                                                                                                                                                                                                                 |
| --- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | NEEDS_CHANGES | HIGH: `run()` re-applied the mode it read at its start, undoing a save made while it was being prepared, or cached a new session with it after the save had been applied → `syncCacheWarmingMode`. MEDIUM: the abort cleanup bypassed `clearSdkSession` → routed through it.                                                               |
| 2   | NEEDS_CHANGES | HIGH: a run stopped during preparation could still change or replace the session a newer run of the chat was using → `stopIfRunStopped()` after every await before the cache is touched. MEDIUM: the abort cleanup guessed ownership from `currentRunId` → removed: a stopped run never caches a session, so there is nothing to clean up. |
| 3   | NEEDS_CHANGES | HIGH: Stop while `setModel()` was in flight left `modelId` disagreeing with the session's real model (introduced by run 2's check) → `switchCachedSessionModel`.                                                                                                                                                                           |
| 4   | APPROVED      | No findings.                                                                                                                                                                                                                                                                                                                               |

The runner-side tests are in `src/tests/claude/agent-runner-cache-warming.test.ts`: a real
`ClaudeAgentRunner` with stand-in pi sessions (a save during a run, a deleted set, deferred
`setModel()` promises for a stopped and an interleaved run, a failed switch), and a rule over
`run()`'s text — every cache mutation and the `prompt()` call has a `stopIfRunStopped()`
since the last await. Removing any of the five checks, the dispose of a stopped run's new
session, the wait for a switch in flight, or the real-model record fails it. Comparing with
the recorded id instead of `session.model` does not: after every switch the record is read
from `session.model`, and nothing else changes the model, so the two agree.

`run()` itself is not driven by a test: it writes the skills folder, resolves real providers
and builds the resource loader, and no test in the repo runs it.

Reviewer recommendations, not acted on here: keep the real-session cache-warming tests in the
uplift checklist (done — `AI_MAIN_PROCESS.md` §1 says so); move the `run()` text rule to a
behavioural test once there is a narrower seam for session preparation; have the `zh` strings
read by a Chinese speaker; a clean `npm ci`, production build and packaged-app smoke test
after the dependency refresh (the user has built and run the app with it).

**Gates (final run):** `npm run typecheck` clean; `npm run test:coverage` 284 files / 4465
tests passing, coverage thresholds met; `npm run lint` 0 errors, the same 15 warnings, none
in a touched file; `npx eslint` clean on the changed files in `tests/`.
