# Pi SDK 1.4.0 → 1.8.0 — Uplift Report

**Created:** 2026-12-07
**Status:** **Released as app 1.7.0** — `package.json` pins 1.8.0, the gates are green, the
external review approved. MiniMax-M4 added through an app-side catalogue supplement (§9).
Committed on `sqowe/release`: `d3578cae` (uplift and MiniMax-M4), `e287b79f` (M4 output
limit, found in the manual pass), `b200f6e0` (release 1.7.0). Not pushed, not built; the
manual pass is in progress (§10). The follow-up (cache warming per Model Set, §8) is committed
as `dfa4ce18`, external review approved, not pushed or built:
[`cache-warming-per-model-set.md`](./cache-warming-per-model-set.md). Before it, `fa5df3fe`
aligned `package.json` with a refreshed lock file.

> **Verified 2026-12-07** against the code at `303c7709` (app 1.7.1, pi 1.8.0).
>
> - **Done:** the uplift itself (app 1.7.0), §8 — cache warming per Model Set, committed as
>   `dfa4ce18` — and §9, MiniMax-M4 through the catalogue supplement.
> - **Open:** the manual pass (§10) — the code is committed but neither pushed nor built;
>   the pass is listed there item by item.

---

**Author:** AI-assisted session
**Baseline before:** 1.4.0 · **after:** 1.8.0 — `@earendil-works/pi-ai` and
`@earendil-works/pi-coding-agent` pinned exactly in `package.json`; `pi-agent-core`,
`pi-tui`, `pi-codemode`, `pi-mcp`, `pi-telemetry` and the new `pi-schema` resolve to 1.8.0
transitively. `openai` 7.19.0 → **7.59.0** (pi-ai's new pin). App version 1.6.2 → **1.7.0**.
**Related:** [`pi-sdk-140-uplift-and-adoption-plan.md`](./archive/pi-sdk-140-uplift-and-adoption-plan.md)
— the previous uplift; [`pi-sdk-130-uplift-and-adoption-plan.md`](./archive/pi-sdk-130-uplift-and-adoption-plan.md);
[`permission-gate-tool-call-event.md`](./permission-gate-tool-call-event.md) — the gate's move
to pi's public `tool_call` event, still open.

---

## 1. Summary

pi went through seven releases since 1.4.0: 1.5.0 (2026-11-02), 1.5.1, 1.5.2, 1.6.0, 1.6.1,
1.7.0 and 1.8.0 (2026-12-03). **No pi SDK call in this app had to change** — `typecheck`
was clean on 1.8.0 before any edit. But the uplift was not a version bump either:

| #   | Change the uplift needed                                            | Why                                                                          |
| --- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| R1  | Pin `cacheWarming: 'streaming'` in the session settings             | pi 1.5.1 changed the default to `'idle'`: paid requests after answers (§3.1) |
| R2  | `openai` 7.19.0 → 7.59.0                                            | pi-ai 1.8.0 pins it; the bundled pi-ai loads the app's copy (§3.2)           |
| R3  | Reword one line of the in-memory boundary test                      | `usesDefaultSessionDir()` changed meaning; the boundary holds (§3.3)         |
| R4  | Curated model picks: drop four the catalogue lost, add the new ones | `tests/api-model-presets-vs-pi-catalog.test.ts` (§3.4)                       |
| R5  | Versions and citations in rule files, tests and docs                | Pin text, moved line numbers, "last checked" stamps (§6)                     |

Gates on the result: `npm run typecheck` clean; `npm run test:coverage` **279 files / 4409
tests** passing, coverage thresholds met; `npm run lint` 0 errors and 15 warnings, none in
a file this work touched.

## 2. How it was checked

- **Source:** only the project's own copy — 1.8.0 installed from registry.npmjs.org, first
  into a scratch clone of the repo (copy-on-write `cp -cR`), then into the project once the
  plan was approved. The published 1.4.0 tarball (`npm pack`) and the project's
  pre-uplift `node_modules` for the diff. Never a locally installed `pi` CLI.
- **Read:** `pi-coding-agent/CHANGELOG.md` of 1.8.0 for 1.5.0–1.8.0 (~500 lines); the
  `.d.ts` of every pi symbol the app imports (9 from pi-coding-agent, 12 from pi-ai and
  `pi-ai/compat`); the `dist/` code behind each behavioural claim below; the model
  catalogue of both versions (`getProviders()` / `getModels()` dumps).
- **Run:** in the scratch clone — `typecheck`, the full suite, `vite build`,
  `scripts/pre-build-check.js`, and three probes on a real pi session (faux provider,
  offline, fake timers); then in the project — `typecheck`, `test:coverage`, `lint`.

## 3. What changed in pi 1.5.0–1.8.0, against this app

### 3.1 Cache warming — the change that reaches the user's bill

**What it is.** pi keeps a provider's prompt cache warm by repeating the session's last
request with a one-token answer shortly before the cache expires — at 90 % of the cache
lifetime, so every 270 s for Anthropic's 5-minute cache
(`pi-ai/dist/cache-warming.js:17-21`). Every repeat is a paid request. `createAgentSession`
always builds the warmer and reads the mode from the session's settings manager
(`pi-coding-agent/dist/core/sdk.js:192`); every session request restarts it (`:269`).

**What changed.** The default mode went from `'streaming'` (1.4.0:
`settings-defaults.js:60`) to `'idle'` (1.8.0: `:64`). `'streaming'` repeats only while an
agent run is active; `'idle'` goes on after the answer for up to 30 minutes from the last
real request (`cache-warming.js:8`). The runner gave pi only `compaction` and `retry`, so
it would have taken the new default.

**When pi repeats.** Before each repeat pi checks (`cache-warmer.js:93-104`, `:204-212`):

1. the mode allows it (`'idle'` after the run, `'streaming'` only during it);
2. the session is still "current" (`sdk.js:213-222`): same model (provider and id) as the
   request, and the history still begins with exactly the request's messages — messages
   added after them do not matter, removed or replaced ones do;
3. it is within 30 minutes (idle) or 60 minutes (streaming) of the last real request;
4. the expected saving is at least $0.05, assuming the user comes back with probability
   0.15 (`cache-warming.js:10`, `:15`, `evaluateCacheWarming`).

"Current" is per pi session, not the chat on screen. This app keeps one pi session per
chat, up to 50 in memory (`src/main/claude/agent-runner.ts:599`), whichever chat is open.

**Which models.** Only those whose catalogue entry has `promptCache`: 35 of 1666 in 1.8.0 —
Claude on `anthropic` (16), `github-copilot` (10) and `radius` (9). All current Claude
models carry `compat.forceAdaptiveThinking`, so warming also runs with reasoning on
(`isCacheWarmingReplayable`). For Claude Opus 5.5 the idle repeats start from about 97K
tokens of context, for Sonnet 5.5 from about 193K. A **Custom** endpoint whose model id is
a catalogue id resolves to the catalogue entry and inherits `promptCache` — probe:
`claude-opus-5-5` on `http://127.0.0.1:9000` came back with `{short: 300, long: 3600}`
(`resolvePiRegistryModel`, `src/main/claude/pi-model-resolution.ts:607-621`).

**Probes** (real pi 1.8.0 session, faux provider priced and cached like Claude Opus 5.5,
~120K-token prompt, fake timers):

| Settings                                          | Requests after the answer, over 31 min |
| ------------------------------------------------- | -------------------------------------- |
| The runner's settings before this uplift          | **6** (≈ $0.024 each)                  |
| `cacheWarming: 'streaming'`                       | 0                                      |
| `cacheWarming: 'off'`                             | 0                                      |
| Default, Stop pressed in the middle of the answer | **6**                                  |

**What stops it in this app:**

| Event                                                                       | Stops idle warming?                                                                                                                                |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| A new message in the chat                                                   | Restarts it from the new request                                                                                                                   |
| A model change or a compaction in the chat                                  | Yes                                                                                                                                                |
| Switching to another chat                                                   | **No**                                                                                                                                             |
| Stop                                                                        | **No** — `cancel()` calls `session.abort()` only (`agent-runner.ts:4106-4139`); with `'streaming'` the settle ends it                              |
| Deleting the chat                                                           | **No** — neither `deleteSession` nor `batchDeleteSessions` disposes the pi session (`src/main/session/session-manager.ts:1394`, `:1432`); see §7.1 |
| Closing the window on macOS                                                 | **No** — the app keeps running (`src/main/index.ts:1493-1502`)                                                                                     |
| Quitting; eviction by the 51st chat; the chat's cwd changing; memory on/off | Yes — `dispose()` cancels the warmer (`agent-session.js:1101-1104`)                                                                                |

The app shows none of the repeats: pi reports each as a `usage` entry of kind `cache_warm`
through `entry_appended` (`session-manager.js:905-918`), which the runner does not handle.

**Decision (R1):** keep pi 1.4.0's behaviour. `src/main/claude/pi-session-settings.ts`
builds the settings the runner passes and sets `cacheWarming: 'streaming'`;
`src/tests/claude/pi-session-settings.test.ts` runs a real session with fake timers and
fails when a request goes out after the answer (checked: with `'idle'` it fails, 7 requests
instead of 1), with a control case showing the setup does make pi warm. Making the mode a
user choice per Model Set is the follow-up in §8.

### 3.2 `openai` 7.59.0

pi-ai 1.8.0 pins `openai` 7.59.0 (1.4.0: 7.19.0). The main build keeps `openai` external
(`vite.config.ts:73`), so the bundled pi-ai loads the app's copy;
`src/tests/bundled-externals-versions.test.ts` failed until the app pinned the same
version. The openai changelog for 7.20–7.59 flags two breaking changes in minor releases,
both in the Live Decisions API, which the app does not use; the app calls
`embeddings.create` (`src/main/memory/memory-llm-client.ts:370`) and `models.list`
(`src/main/config/api-diagnostics.ts:429`). `@anthropic-ai/sdk` stays at 0.129.0. Neither
package has an install script, so `allowScripts` needs no entry.

### 3.3 The in-memory boundary test

In 1.8.0 `usesDefaultSessionDir()` means "no custom session directory was given"
(`session-manager.js:805-807`), which is true for every in-memory manager, so the
"belt and braces" line of `src/tests/claude/sdk-only-session-isolation.test.ts` failed.
The boundary itself holds: `inMemory()` constructs with `persist = false`, the session
directory is `""`, and `_persist()` returns early (`session-manager.js:671`, `:823-824`).
The line now asserts `isPersisted() === false` — the same intent, stated directly.

### 3.4 The model catalogue

- **Providers:** one new, `qwen-token-plan-individual-cn` (the China endpoint of Qwen Token
  Plan Individual). It appears on the Providers tab like its siblings
  `qwen-token-plan-individual` and `qwen-token-plan-cn`; no ready-made setup serves from
  its host or is named after it. `EXCLUDED_NATIVE` unchanged.
- **Curated picks the catalogue dropped:** `google/gemini-2.5-flash` (OpenRouter),
  `claude-sonnet-4-5` (Anthropic), `o4-mini` (OpenAI), `gemini-3.1-flash-lite-preview`
  (Google). Removed from both hand-written lists in `src/shared/api-model-presets.ts`. A
  saved model set that uses one keeps working while the provider serves the id, through
  the synthetic model (no catalogue data: 128K default window, no prices).
- **Curated picks added:** Claude Fable 5.2, Opus 5.5, Sonnet 5.5, Haiku 5.5 (Anthropic and
  OpenRouter) and GPT-6.2 Sol (OpenAI and OpenRouter), placed first in the existing
  "Fable, Opus, Sonnet, Haiku" order. The first pick is the default model of a new set
  (`defaultModelFields`, `src/renderer/hooks/api-config-shared.ts:389-398`), so new sets now
  start on Fable 5.2 ($8/$40 per M tokens, was Fable 5 at $10/$50) and GPT-6.2 Sol ($2/$10,
  was GPT-5.5 at $5/$30 — also pi's own OpenAI default since 1.6.0).
- `tests/pi-model-resolution-reasoning-traits.test.ts` used `claude-sonnet-4-5` as its
  example of a catalogue model; now `claude-sonnet-4-6`.

### 3.5 Breaking changes, against this app

| Change (version)                                                                                   | Reaches the app?   | Why                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cacheWarming` default `'idle'` (1.5.1)                                                            | **Yes**            | §3.1                                                                                                                                                                                                                                                                                                                                                                                                  |
| pi-ai pins `openai` 7.59.0                                                                         | **Yes**            | §3.2                                                                                                                                                                                                                                                                                                                                                                                                  |
| `usesDefaultSessionDir()` meaning; `SessionManager.open()` session folder (1.8.0)                  | Test only          | §3.3; the app never calls `open()`                                                                                                                                                                                                                                                                                                                                                                    |
| Tool-argument validation on `@earendil-works/pi-schema` (1.5.0)                                    | Behaviour, no edit | The app's schemas use nothing TypeBox-only (no `Refine`, `BigInt`, `Undefined`, codecs, formats). MCP tools now get TypeBox's coercion (numeric strings to numbers, a single value to an array). The error text the model sees changed; the app's enrichment only needs `Received arguments: {}` (`src/main/claude/tool-error-enrichment.ts:21`), still emitted (`pi-ai/dist/utils/validation.js:59`) |
| pi-ai no longer re-exports TypeBox; `AgentTool` parameters typed as any JSON Schema object (1.5.0) | No                 | The app imports `Type` from `typebox` directly; `typecheck` clean                                                                                                                                                                                                                                                                                                                                     |
| Anthropic message threads on by default (1.5.1; any `api.anthropic.com` base URL since 1.6.0)      | Behaviour, no edit | A request sends only the new messages and the server continues the conversation; pi falls back to a full request on any mismatch. Only when the base URL contains `api.anthropic.com` (`anthropic-messages.js:163`). Anthropic beta `message-threads-2026-08-12` — in the manual pass                                                                                                                 |
| `showCacheMissNotices` → `notices.*` (1.6.1); `enableInstallTelemetry` removed (1.7.0)             | No                 | Not used                                                                                                                                                                                                                                                                                                                                                                                              |
| grep `readFile` callbacks; grep/find globs relative to the search path (1.5.1, 1.6.0)              | No                 | `createCodingTools` returns `read`, `bash`, `edit`, `write` only (`pi-coding-agent/dist/core/tools/index.js:101-108`)                                                                                                                                                                                                                                                                                 |
| `getShellConfig()` passes the command through an env var for Git Bash on Windows (1.8.0)           | No                 | The sudo wrapper spawns its own `/bin/sh` / `cmd.exe` (`agent-runner.ts:1619`)                                                                                                                                                                                                                                                                                                                        |
| Two `prompt()` calls reaching an idle session in one tick: the second queues (1.8.0)               | No                 | The runner sends one `prompt()` per run                                                                                                                                                                                                                                                                                                                                                               |
| `render()` returns `readonly string[]` (1.6.0); `openrouter-images` renamed (1.8.0)                | No                 | TUI and codemode image generation only                                                                                                                                                                                                                                                                                                                                                                |
| OpenAI-compatible providers other than OpenAI get `system` instead of `developer` messages (1.6.0) | Probably none      | Custom OpenAI-compatible endpoints — in the manual pass                                                                                                                                                                                                                                                                                                                                               |

### 3.6 Fixes in 1.5.0–1.8.0 that reach us

- More temporary errors retried: bare socket errors (`ECONNRESET`, `EPIPE`, `ETIMEDOUT`),
  "Connection closed", Anthropic `api_error` events mid-stream, empty OpenRouter replies,
  streams cut short after the reply began, gateway "upstream SSE stream failed".
- OpenRouter 400 near a full window for models whose output limit is close to the window
  (DeepSeek flash): pi now leaves 15 % of the estimated input spare and requests at most
  32,768 output tokens near a full window (`pi-ai/dist/api/simple-options.js:13-23`). It only
  lowers the per-request value, so it composes with the runner's own cap to 20 % of the
  window (`agent-runner.ts:2273`).
- Anthropic non-strict tool schemas keep root `$defs` — Claude produced wrong arguments for
  MCP tools whose schemas use `$ref`; OpenAI no longer rejects schemas with a node lacking
  `type`; Gemini `const` converted to `enum`.
- `read` streams files instead of loading them whole; `edit` keeps the line endings of
  untouched lines; aborting `bash` on macOS stops the process group, so the next command
  of a list no longer runs; images in queued messages are resized.
- Thinking signatures of Claude via OpenRouter no longer dropped; DeepSeek prompt-update
  form fixed; Groq optional-argument 400 fixed.

### 3.7 Checked and unchanged

- **`createAgentSession` and the tool factory:** `core/sdk.d.ts` and `core/tools/index.d.ts`
  byte-identical. The methods the runner calls (`subscribe`, `prompt`, `setModel`,
  `setThinkingLevel`, `setActiveToolsByName`, `abort`, `dispose`) unchanged; agent event
  types (`pi-agent-core/dist/types.d.ts`) unchanged apart from the tool-schema typing.
- **Permission gate:** `beforeToolCall` is still read per run
  (`pi-agent-core/dist/agent.js:320`); `src/tests/claude/permission-gate-session.test.ts`
  passes. Nested `ctx.executeTool()` calls still run the session's own hook and bypass the
  gate (`agent-session.js:456-487`) — the "no codemode until the gate moves" rule stands.
- **Thinking-level clamp:** `getSupportedThinkingLevels` / `clampThinkingLevel` identical,
  moved to `pi-ai/dist/models.js:717-747`.
- **Network:** the model catalogue refresh stays off — `allowModelNetwork: false`
  (`src/main/claude/shared-auth.ts:22`) against `model-runtime.js:100`; pi's analytics
  setting is read only by the CLI bundle.
- **Bundled files:** photon-node still 0.3.4, `photon_rs_bg.wasm` emitted by the main build;
  `pi-schema` loads no wasm or worker. `vite build` and the pre-build check pass.
- **Compaction:** `shouldCompact` identical to 1.4.0; `generateSummary` still ignores its
  `reserveTokens` argument (the `compaction-budget.ts` header stays true).

## 4. Boundaries re-asserted

| Boundary                                                                         | Where                                       | Verified by                                                                                    |
| -------------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Sessions and settings in memory — the app owns history                           | `src/main/claude/agent-runner.ts:3142-3146` | `src/tests/claude/sdk-only-session-isolation.test.ts`                                          |
| pi defaults that cost money are pinned (**new**)                                 | `src/main/claude/pi-session-settings.ts`    | `src/tests/claude/pi-session-settings.test.ts` (real session)                                  |
| Locked-down resource loader: `noExtensions`, `noSkills`, `projectTrusted: false` | `src/main/claude/pi-resource-loader.ts`     | `src/tests/claude/pi-resource-loader-boundary.test.ts`, `src/tests/claude/skill-paths.test.ts` |
| Permission gate's fail-closed reach-around                                       | `src/main/claude/permission-gate.ts`        | `src/tests/claude/permission-gate-session.test.ts` (real session)                              |
| Clamp reimplemented in the renderer                                              | `src/shared/thinking-levels.ts`             | thinking-level tests                                                                           |
| pi-ai's `openai` / `@anthropic-ai/sdk` pins decide the app's                     | `package.json`                              | `src/tests/bundled-externals-versions.test.ts`                                                 |
| Files pi loads relative to itself                                                | `scripts/photon-wasm.js`                    | `src/tests/photon-wasm.test.ts`                                                                |

All green on 1.8.0.

## 5. Gate results

| Run                           | Scratch clone, 1.8.0 only                             | Project, after the edits                      |
| ----------------------------- | ----------------------------------------------------- | --------------------------------------------- |
| `typecheck`                   | clean                                                 | clean                                         |
| Tests                         | 4392 / 4395 after `openai` 7.59.0 — the 3 of §3.3–3.4 | **279 files / 4409 tests**, coverage met      |
| `lint`                        | —                                                     | 0 errors, 15 warnings (none in touched files) |
| `vite build`, pre-build check | pass                                                  | —                                             |

## 6. What changed in the project

| File                                                                                        | Change                                                                                             |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `package.json`, `package-lock.json`                                                         | pi-ai, pi-coding-agent 1.4.0 → 1.8.0; `openai` 7.19.0 → 7.59.0                                     |
| `src/main/claude/pi-session-settings.ts` (new)                                              | The session settings the runner passes; `cacheWarming: 'streaming'` with the reason                |
| `src/main/claude/agent-runner.ts`                                                           | Uses `piSessionSettings()`; the `dispose()` citation `:562` → `:1087` (stale since 1.4.0)          |
| `src/tests/claude/pi-session-settings.test.ts` (new)                                        | Real session, fake timers: control warms, the runner's settings do not; the runner uses the helper |
| `src/tests/claude/sdk-only-session-isolation.test.ts`                                       | `usesDefaultSessionDir()` → `isPersisted()`                                                        |
| `src/shared/api-model-presets.ts`                                                           | Four dropped picks removed, the Claude 5.x and GPT-6.2 Sol picks added, in both lists              |
| `tests/pi-model-resolution-reasoning-traits.test.ts`                                        | Example catalogue model `claude-sonnet-4-5` → `claude-sonnet-4-6`                                  |
| `tests/api-model-presets-vs-pi-catalog.test.ts`, `tests/provider-setups-vs-catalog.test.ts` | "Last checked against pi-ai 1.8.0"                                                                 |
| `src/shared/thinking-levels.ts`                                                             | Verified-against stamp `models.js:717-747 (1.8.0)`                                                 |
| `AI_MAIN_PROCESS.md`                                                                        | Pin, uplift history, new "Settings pi would otherwise default", checklist step 7, moved citations  |
| `CLAUDE.md`                                                                                 | Pin 1.4.0 → 1.8.0                                                                                  |
| `docs/dependency-tiers.json` / `.md`                                                        | Installed versions and uplift records for pi and `openai`                                          |
| `ROADMAP.md`, `CHANGELOG.md`                                                                | 1.8.0 engine; the follow-up; an Unreleased entry                                                   |
| `src/main/config/pi-catalog-supplement.ts` (new)                                            | Models pi does not list yet — `MiniMax-M4` built from `MiniMax-M3.1-Flash` (§9)                    |
| `src/main/claude/pi-model-resolution.ts`                                                    | `resolvePiRegistryModel` and `resolveNativeProviderInfo` go through the supplement                 |
| `src/main/config/provider-catalog-native.ts`                                                | The catalogue's model lists include the supplement                                                 |
| `tests/pi-catalog-supplement.test.ts` (new)                                                 | The supplement against the installed pi, and through the real catalogue and resolution             |

## 7. Found on the way

### 7.1 Deleting a chat does not dispose its pi session

`deleteSession` and `batchDeleteSessions` stop the run but never call `clearSdkSession`
(the only caller is the cwd change, `src/main/session/session-manager.ts:1532`). The pi
session stays in the runner's cache until 50 newer chats push it out or the app quits —
memory held for a chat that no longer exists. With `'idle'` warming it would also keep
paying for the deleted chat. Not fixed in the uplift; it is the first item of §8. **Fixed
with §8** (`dfa4ce18`): both delete paths call `clearSdkSession`, and a run stopped while its
request is being prepared sends nothing and never caches a session it created
([`cache-warming-per-model-set.md`](./cache-warming-per-model-set.md) §6–§7).

### 7.2 The repeats are invisible

pi records every warm request with its cost as a `usage` entry and emits `entry_appended`;
the runner subscribes to the session but ignores that event. With `'streaming'` this
concerns only long runs (a run longer than 4.5 minutes, such as a permission dialog left
open); with `'idle'` it would be every answer. §8 writes each one to the app log.

## 8. Next: cache warming per Model Set (committed as `dfa4ce18`)

Built as below, with the details in
[`cache-warming-per-model-set.md`](./cache-warming-per-model-set.md). One correction to §3.1
found there: five of the 35 warmable models have no `forceAdaptiveThinking`
(`claude-haiku-4-5` and `claude-opus-4-5` with their dated ids, `github-copilot/claude-haiku-4.5`),
so pi warms them only with thinking off.

Decided with the user on 2026-12-07: a per-set choice, `'idle'` offered for Custom
endpoints too, each repeat written to the app log (no display in the chat).

1. Dispose the pi session when a chat is deleted (`deleteSession`, `batchDeleteSessions`).
2. A `cacheWarming?: 'off' | 'streaming' | 'idle'` field on `ApiConfigSet` (main and renderer
   types), next to `thinkingLevel`; sets without it read as `'streaming'`.
3. Show the field only for models pi can warm: the main process resolves the set's model and
   reports whether it has `promptCache`, the way `config.getThinkingLevels` reports levels
   (`src/main/index.ts:2335-2364`). For a Custom endpoint the hint says pi judges the saving
   by the catalogue's list prices, not by what the endpoint charges.
4. Runner: pass the set's mode to `piSessionSettings()` for a new session; for a cached one
   call `AgentSession.setCacheWarmingMode()` (public since 1.8.0, `agent-session.d.ts:428`),
   as it already swaps the thinking level (`agent-runner.ts:2994`). On saving a set, apply the
   new mode to cached sessions that last ran on it, so a session already warming follows.
5. Log each repeat from `entry_appended` (`usage`, kind `cache_warm`): chat, model, cost.
6. Strings in en, ru, hu and zh (zh unread by the user — mark it).
7. Tests: defaults for old sets; a real session per mode; the form hides the field for
   models without `promptCache`; the runner disposes on delete.

The active Model Set is one for the whole app; a chat moves to it with its next message
(`src/main/session/session-manager.ts:1097-1109`). So a chat's warming follows the set it
last ran on.

## 9. MiniMax-M4 (added through a catalogue supplement)

MiniMax published `MiniMax-M4` (platform.minimax.io, "Model Invocation" and "Pricing"
pages, read 2026-12-07); pi 1.8.0's `minimax` catalogue does not have it. What the pages
say: 1,000,000-token window (input and output together, no separate output limit
stated); Anthropic-compatible `https://api.minimax.io/anthropic` recommended, OpenAI-
compatible `https://api.minimax.io/v1` too; thinking always on, `effort` `low` … `max`
(default `max`), `effort: "none"` or disabled thinking returns 400; multimodal; $0.80 input,
$3.10 output, $0.05 cache read per M tokens. That is the shape of pi's own
`MiniMax-M3.1-Flash` entry (`thinkingLevelMap` with `off`/`minimal` hidden,
`compat.forceAdaptiveThinking`, image input).

The model list of a native provider is pi's static catalogue
(`src/main/config/provider-catalog-native.ts:190-226`) and cannot be typed into, so M4 can
reach the native MiniMax provider only through code. Three options were weighed:

| Option                                         | What it gives                                                                                                                                                                                                                                             |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A — app-side catalogue supplement** (chosen) | M4 in the MiniMax picker, with the thinking levels, limits and image handling of the M3.1-Flash entry and its own price; removed once pi lists it                                                                                                         |
| B — a Custom endpoint, no code                 | Works by code reading, untested: the app treats `MiniMax-M4` as a model without reasoning (it matches neither `REASONING_MODEL_PATTERN` nor a catalogue entry), so no level choice and MiniMax's default `max`; 128K window unless set by hand; no prices |
| C — wait for pi                                | Nothing until a pi release lists it                                                                                                                                                                                                                       |

**What was built (A).** `src/main/config/pi-catalog-supplement.ts` holds
`PI_CATALOG_SUPPLEMENTS`; each entry names a base model of the same provider in pi's
catalogue and is built as a copy of it with its own id, name, price and, when known, output
limit — protocol, base URL, `compat`, `thinkingLevelMap`, `inputLimits` and context window
come from the base. It goes in through `lookupCatalogModel` (used by `resolvePiRegistryModel` and
`resolveNativeProviderInfo` in `src/main/claude/pi-model-resolution.ts`) and
`listCatalogModels` (the catalogue's model lists in `_buildCatalog`,
`src/main/config/provider-catalog-native.ts`). `findRegistryReasoningTraits` keeps reading
pi only, so Custom endpoints are unchanged. pi's own entry always wins.

- Only `minimax`: whether `api.minimaxi.com` (`minimax-cn`) serves M4 was not checked.
- Output limit **262,144**. MiniMax's docs state none; the first build took the base's
  524,288, and the manual pass found MiniMax's API refusing it — the chat-title request
  failed with `invalid params, model[MiniMax-M4] does not support max tokens > 262144
(2013)`. The title request and the connection check (`runPiAiOneShot` without
  `maxTokens`, `src/main/claude/claude-sdk-one-shot.ts:346-350`, `:389-393`) send the
  model's `maxTokens` unchanged; the chat itself had not failed only because the runner
  caps a `maxTokens` above half the window to 20 % of it (`agent-runner.ts:2273`). The
  entry now sets `maxTokens: 262_144`, and the supplement takes an output limit per entry.
- Thinking: the picker offers `off, low, medium, high, xhigh, max`; `off` is clamped by pi
  to `low`, so the request never asks MiniMax to disable thinking (which it rejects).
- `tests/pi-catalog-supplement.test.ts` (11 checks) reads the installed pi and goes through
  the real catalogue build and model resolution. Checked to fail when either wiring point
  is removed. It fails when pi lists M4 itself or drops `MiniMax-M3.1-Flash`.
- Manual pass, 2026-12-07 (dev build, the user's MiniMax key): a chat with a `bash` tool
  call at `xhigh` worked — `minimax / MiniMax-M4`, `https://api.minimax.io/anthropic`,
  `anthropic-messages`, 57,856 tokens read from MiniMax's cache on the second request; only
  the title request failed, on the output limit above. An image is still to be tried.

## 10. Testing & rollout

- Gates: §5.
- **External review** (`review-fix-loop`, run from a scratch clone): **APPROVED** on the
  first pass, 2026-12-07, no issues. Its two recommendations — remove the MiniMax-M4
  supplement once pi lists it, keep the cache-warming and bundled-version tests — are what
  `tests/pi-catalog-supplement.test.ts` and `AI_MAIN_PROCESS.md` §13 already do.
- **Manual pass, in progress** (`AI_MAIN_PROCESS.md` §13 step 5, on a dev build, 2026-12-07).
  Done: a MiniMax-M4 chat with a `bash` call (it found the output limit, §9; after the
  fix the title is generated and the budget uses 262,144); a Custom Anthropic endpoint
  through kiro-gateway (synthetic `claude-opus-5.5` — the dotted id is not in pi's
  catalogue — at `http://127.0.0.1:9000`, a `bash` call, the title). In both, the `env`
  output had no `PI_SESSION_FILE`: sessions stay in memory. Still open: an image to M4;
  a multi-turn chat with tools on the native Anthropic provider (message threads); a
  Custom OpenAI-compatible endpoint (`system` role); an MCP tool call; a long chat with
  DeepSeek through OpenRouter; session reuse, a permission prompt, Stop, a model change
  mid-chat; a compaction trigger. Then the same on the built 1.7.0.
- **Done:** commits `d3578cae`, `e287b79f` and the release `b200f6e0` (app 1.7.0). Not
  pushed, not built.
