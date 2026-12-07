# 🗺️ Sqowe Pilot Roadmap

> Development direction for Sqowe Pilot, a fork of Open Cowork. This roadmap is
> derived from [TECHNICAL_DEBTS.md](./TECHNICAL_DEBTS.md) and the design docs in
> [docs/design/](./docs/design/). For discussion and feature requests, see
> [GitHub Issues](https://github.com/sqowe/pilot/issues).

---

## ✅ Completed

**Core & Platform**

- Stable Windows & macOS installers with build verification
- **Rebrand to Sqowe Pilot (v1.0.0)** — packaging identity, `appId`, on-disk data
  migration from legacy `open-cowork` directory, attribution to upstream
- Full filesystem sandboxing + path-traversal / zip-slip hardening
- WSL2 (Windows) and Lima (macOS) VM-level sandbox isolation (experimental)
- English / Chinese / Russian / Hungarian localization
- CI/CD: automated builds, smoke tests, PR review bot

**Models & Providers**

- Multi-model: Claude, GPT, Gemini, DeepSeek, Qwen, GLM, Kimi, Grok, MiniMax, Ollama
- Up-to-date model catalogs + corporate-CLI provider support (kiro gateway)

**Agent Engine & Tools**

- Pi SDK 1.8.0 engine (`@earendil-works/pi-coding-agent`)
- MCP connectors: custom servers (stdio / SSE / Streamable HTTP), enable/disable,
  "Save to Workspace" profiles, per-server tool permission policies, LLM-generated
  server descriptions, orphan detection & cleanup
- Rich input: file upload + image input in chat
- Bash command restrictions (trusted/denylist, complex pipes) — both in-app and as
  a standalone `pi` extension (`pi-extensions/bash-restrictions`)

**Memory System**

- Two-layer memory (core profile + workspace-scoped experience), cross-session
  retrieval, active retrieval via tools, embedding-based scoring, Settings UI +
  Memory Lens panel
- Aggressive core-memory updates + configurable recency/supersession scoring (6.1, 6.3)
- Workspace-aware core-memory filtering (prevents cross-project contamination) — tool-result
  scoping, staleness §6.7: `workspacePinned` entries + configurable `pinnedToolPatterns`
  ([`docs/design/archive/memory-tool-result-scoping.md`](docs/design/archive/memory-tool-result-scoping.md))

**Skills & Plugins**

- PPTX / DOCX / PDF / XLSX skills + custom skill management + hot-reload
- Skill pinning (per-session directives)
- **Skill conflict resolution** — policy engine (custom-wins/builtin-wins/ask),
  per-skill source overrides, disable capability, toast notifications, Settings UI
- **Skill workspace profiles** — per-session disable/restore, `.cowork/skills-profile.json`,
  Welcome page + Context Panel integration
- **Plugin system** — archive (`.plugin`) install, plugin-level pinning,
  orchestrator-skill auto-detection, version-stamped auto-update
- Stale workspace-config cleanup (orphan detection + one-click remediation)

**UX**

- Chat timestamps + date separators (with sticky separator)
- Chat export — Markdown (full + selective), DOCX and PDF (one save dialog, three
  format filters)
- Context usage bar, prompt-cache/source badges

**Scheduling**

- Scheduler v2 — anacron-style fuzzy time windows, explicit config-set binding,
  autonomous execution mode, budget controls, catch-up panel, run history

**Remote Control**

- Feishu (Lark) bot integration with pairing mode + approval panel

---

## 🚧 In Progress

- **Memory: Contradiction Annotation at Retrieval** — [`docs/design/memory-fact-staleness-problem.md`](docs/design/memory-fact-staleness-problem.md) §6.2
  (= TECHNICAL_DEBTS #19). Cross-reference retrieved chunks against core memory and
  annotate stale values with warnings.
- **Permission gate — phase 1** — the gate moves to pi's public `tool_call` event
  ([`docs/design/permission-gate-tool-call-event.md`](docs/design/permission-gate-tool-call-event.md));
  phase 0 and phase 1a shipped, phase 1 deferred until codemode or an own tool that
  calls other tools is wanted (= TECHNICAL_DEBTS #13).
- **Project skills as a source** — `<workspace>/.skills/` and `<workspace>/skills/` are
  scanned but never delivered to a session (= TECHNICAL_DEBTS #28).

---

## 📋 Planned

### Near-term — security, correctness & quick wins

**Security & correctness**

- **Permission gate — phase 1** (#13) — the gate moves to pi's public `tool_call` event
  and the `beforeToolCall` shape detection goes away; see Item P below.
- **Credential delivery via secure channel** (#3) — speculative for now: no credential
  reaches the prompt today, and the LLM key already travels through pi's `AuthStorage`.
  Keep the TODO as a marker; build the channel when a use case appears.

**Pi SDK 1.8.0** — [`docs/design/pi-sdk-180-uplift-and-adoption-plan.md`](docs/design/pi-sdk-180-uplift-and-adoption-plan.md)

The 1.4.0 → 1.8.0 uplift changed no pi SDK call; it pinned pi's cache-warming mode,
whose new default sends paid requests after each answer, and moved `openai` to
7.59.0. The 1.3.0 → 1.4.0 uplift shipped as app 1.4.0 (catalog content only —
[`docs/design/pi-sdk-140-uplift-and-adoption-plan.md`](docs/design/archive/pi-sdk-140-uplift-and-adoption-plan.md));
the 1.3.0 uplift shipped as app 1.3.0 — its open items are carried forward here and
in the archived report
[`docs/design/pi-sdk-130-uplift-and-adoption-plan.md`](docs/design/archive/pi-sdk-130-uplift-and-adoption-plan.md)
§8.2. Both reports are archived: they are accurate for what was built, not a to-do list.

- **Cache warming per Model Set — committed (`dfa4ce18`, not pushed or built):** a
  `cacheWarming` field on each set (`off` / `streaming` / `idle`, default `streaming`), shown
  only for models pi can warm, `idle` offered for Custom endpoints too, each repeat written
  to the app log at `COST`; deleting a chat disposes its pi session. External review
  approved; manual pass still open. Design:
  [`docs/design/cache-warming-per-model-set.md`](docs/design/cache-warming-per-model-set.md).

- **Item P — first:** ~~lock down what pi's resource loader loads from the workspace~~
  (phase 0, done 2026-10-20 — `.pi/extensions` from the workspace no longer run; 2026-10-21 —
  pi no longer adds skills on its own, so disabling a skill for a session works); phase 1a
  done 2026-10-21 (the gate body moved into `src/main/claude/permission-gate.ts` with unit
  tests for every branch); next, move the permission gate to pi's public `tool_call` event so
  calls made by other tools are gated too —
  [`docs/design/permission-gate-tool-call-event.md`](docs/design/permission-gate-tool-call-event.md).
- **Items A, B, S, F, G** as before: session usage totals, compaction failure narration,
  the bash session-variable policy, edit-diff rendering, the stuck indicator during a
  permission wait (diagnose first). None of them has been started (checked 2026-12-07 —
  `exposeSessionEnvironment`, `getSessionStats`, `session_compact_failed`,
  `summarization_retry_*` and `ui_prompt_start` appear nowhere under `src/`).
- **Item D** (constrained tool sampling for MCP tools) — dropped: pi now sends Anthropic
  tools non-strict itself and retries non-strict when a schema is refused.
- **Item TS** (`tool_search` with deferred MCP tools) — decided 2026-10-21: not now; the
  per-session and per-workspace MCP switches already keep unused servers out of a chat.
  Revisit when a chat needs a large server whole (EODHD: 100 tools) but uses a few of its
  tools — then as a per-server choice, not for all.
- **Item X** (image generation / classifiers through `ModelRuntime.generateImages()` /
  `classify()`) — later, if a feature asks for it.
- **The catalogue snapshot falls behind** (1.4.0 report §7.2) — pi's registry is a
  snapshot of the provider's live model list, so a model published after the release
  cannot be picked, and a builtin cloud provider cannot be typed into
  (`src/shared/provider-catalog.ts:90`, `manualModelToggle: false`). Three ways out:
  keep uplifting pi; merge the live OpenRouter list into the catalog (the app already
  has a cached client for that API, `src/main/config/openrouter-api.ts`); or let builtin
  cloud providers accept a typed model id, at the price of no thinking levels for a model
  the registry does not know.
- **Investigate after P:** `tool_search` with deferred MCP tools, to keep large MCP schemas
  out of the context.
- **Opportunistic:** RPC extension-UI types, provider-scoped `env` overrides.

**Tool completeness (API-key users)**

- Native `TodoWrite`, `AskUserQuestion`, `Glob`, `Grep`, `WebFetch`, `WebSearch` tool
  schemas + handlers for users without a bundled skill set.

**Chat Export — Phase 3** — [`docs/design/archive/chat-export-markdown.md`](docs/design/archive/chat-export-markdown.md)

- Folder export with extracted images, persist last-used options, batch sidebar export,
  `Cmd+Shift+E` shortcut.

---

### Mid-term — memory, permissions & code health

**Memory hardening**

- **Fact layer with contradiction tracking** (staleness §6.4, high effort) — structured
  facts that get superseded only on explicit contradiction, weighted by mention count.

**Permissions**

- **File-tool path permissions (workspace zone)** — shipped 2026-10-03 as the write zone
  (`trustedDirectories`): `write` and `edit` are allowed inside the trusted directories
  and ask outside; the shared engine and the universal dialog are in place —
  [`docs/design/trusted-directories.md`](docs/design/trusted-directories.md).
  **What is left:** the read family (`read`, `grep`, `find`, `ls`) is not checked against
  the zone — reads ask only for the places where secrets are kept
  (`src/shared/bash-restrictions/secret-locations.ts:601`). The original plan, with the
  superseded parts marked, is
  [`docs/design/archive/file-tool-path-permissions.md`](docs/design/archive/file-tool-path-permissions.md).

**Functional gaps (TECHNICAL_DEBTS P2)**

- **Skills MCP server lifecycle** (#4) — the branch is currently unreachable: no
  caller spawns a skill's MCP server, and only a legacy `.json` config could
  produce an MCP-type skill. Either delete the branch or design the feature
  (how does a skill declare an MCP server?).
- **Feishu webhook encryption** (#7) — AES-256-CBC decryption for enterprise
  deployments.
- **Plugin skills through conflict-resolution pipeline** (#24) — inject
  `PluginRuntimeService` into `SkillsManager` so plugin skills pass through conflict
  detection/resolution like builtin/user skills.
- **Project skills as a source** (#28) — deliver `<workspace>/.skills/` and
  `<workspace>/skills/` to sessions, or remove the scaffolding that promises it.

**Code health & performance**

- **App slimming** — reduce installer (~156 MB → ~80 MB): on-demand Python/Node download,
  lazy-load Feishu SDK, strip unused files.
- **Code cleanup** — split god files (`index.ts` is 5,487 lines with 157 IPC
  handlers, `gui-operate-server.ts`), lazy imports. The dead
  `ToolExecutor`/`SandboxToolExecutor` (#1) and the deprecated sandbox methods
  (#15) are gone as of 2026-11-04.

**UX**

- **Code Assistant tab** — [`docs/design/archive/code-assistant-tab.md`](docs/design/archive/code-assistant-tab.md).
  A project-directory-centric coding-agent view that reuses the existing engine, tools,
  MCP, skills, and permission system. Mostly renderer/UX work.
- **Chat smart scrolling** — [`docs/design/chat-smart-scrolling.md`](docs/design/chat-smart-scrolling.md).
  Click-to-jump day separators and a jump-to-date picker for very long conversations.

---

### Long-term & exploratory

- **Native project-trust alignment** — [`docs/design/native-project-trust-alignment.md`](docs/design/native-project-trust-alignment.md).
  Consolidate Open Cowork's parallel trust/permission surfaces around pi's native
  `project_trust` event / `ctx.isProjectTrusted()`. Security-sensitive, investigation-first.
- **Plugin-as-Agent** — [`docs/design/plugin-as-agent-future.md`](docs/design/plugin-as-agent-future.md).
  Activate a plugin's orchestrator skill as a scoped subagent (depends on Pi SDK
  subagent/delegation support stabilizing).
- **Sandbox stabilization + scheduler wiring** — harden WSL2/Lima reliability and
  startup performance; wire the existing `sandboxMode` field into Scheduler v2
  execution (TECHNICAL_DEBTS #22).
- **Linux support** — first-class Linux builds (currently build-from-source only).
- **Computer Use (CUA)** — GUI automation via screen capture + mouse/keyboard control.
- **Multi-Agent orchestration** — coordinate multiple agents for complex workflows.
- **Mobile companion** — lightweight app for monitoring and quick interactions.

---

## 🧹 Backlog — deferred technical debts

Low-risk / demand-driven items from [TECHNICAL_DEBTS.md](./TECHNICAL_DEBTS.md),
addressed opportunistically: workspace trust system (#5), remote channels beyond
Feishu/Slack (#6), Windows tray icon (#10), legacy encryption-key rotation (#12),
scheduler bounded replay (#8), permission UI desync (#9), memory Lens polish (#20),
memory architectural limits (#23).

Closed on 2026-11-04: dead `ToolExecutor`/`SandboxToolExecutor` (#1), shared
types dedup (#2), permission-rule persistence (#11), legacy Ollama config (#14),
deprecated sandbox methods (#15).

---

_Last updated: 2026-11-04_
_Want to contribute? Check the [Contributing Guide](CONTRIBUTING.md) and issues
labeled `good first issue`._
