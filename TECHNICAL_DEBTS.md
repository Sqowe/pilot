# Technical Debts

Tracked cleanup tasks, deferred work, and refactoring opportunities found in the codebase.

> **Last reviewed: 2026-11-04** (app 1.6.0, pi 1.4.0). Every item below was
> re-checked against the code, not against the previous review
> ([docs/chats/reviewing-technical-debt-with-semantic-indexing-2026-07-02.md](docs/chats/reviewing-technical-debt-with-semantic-indexing-2026-07-02.md)).
> Items closed since: #1, #2, #11, #14, #15. Items re-scoped: #3, #4, #13. New
> item: #28.

## Priority & Risk Summary

| #   | Item                                         | Priority | Risk       | Effort | Recommendation                                                                         |
| --- | -------------------------------------------- | -------- | ---------- | ------ | -------------------------------------------------------------------------------------- |
| 1   | ~~Dead code: ToolExecutor~~                  | —        | —          | —      | ✅ Done 2026-11-04 — files and their tests deleted                                     |
| 2   | ~~Shared types duplication~~                 | —        | —          | —      | ✅ Done 2026-11-04 — types in `src/shared/`; drift that had already cost data is fixed |
| 3   | Credential delivery                          | P3       | Medium     | 15m    | Speculative — no use case today; keep the TODO as a marker, do not build               |
| 4   | Skills MCP server lifecycle                  | P3       | Low        | 1h     | Not "unimplemented" — **unreachable**. Delete the branch, or design the feature        |
| 5   | Workspace trust system                       | P3       | Low        | 8h     | Folded into `native-project-trust-alignment.md` — do not start standalone              |
| 6   | Remote channel support                       | P4       | Low        | Varies | Implement per user demand                                                              |
| 7   | Feishu encryption                            | P2       | Medium     | 4h     | Blocks enterprise users                                                                |
| 8   | Scheduler bounded replay                     | P3       | Low        | 2h     | Preventive — no current issue                                                          |
| 9   | Permission UI desync                         | P2       | Low        | 4h     | User-visible; diagnose first (ROADMAP item F)                                          |
| 10  | Windows tray icon                            | P4       | Negligible | 0.5h   | Trivial when someone cares                                                             |
| 11  | ~~Permission persistence~~                   | —        | —          | —      | ✅ Done 2026-11-04 — rules live in the config store                                    |
| 12  | Legacy encryption keys                       | P4       | Low        | 2h     | Wait 6+ months, then remove                                                            |
| 13  | Before-tool-call hook: legacy setter cleanup | P2       | Medium     | 2h     | Superseded by the gate → `tool_call` plan; phase 1 deferred                            |
| 14  | ~~Legacy Ollama config~~                     | —        | —          | —      | ✅ Done 2026-11-04 — helper removed                                                    |
| 15  | ~~Deprecated sandbox methods~~               | —        | —          | —      | ✅ Done 2026-11-04 — both aliases removed                                              |
| 16  | Chat export Phase 3                          | P3       | Low        | 4h     | Nice-to-have, no urgency                                                               |
| 17  | Chat smart scrolling                         | P4       | Low        | 8h     | UX polish, low user demand                                                             |
| 18  | ~~MCP descriptions~~                         | —        | —          | —      | ✅ Done                                                                                |
| 19  | Memory contradiction annotation              | P2       | Medium     | 8h     | Next memory improvement                                                                |
| 20  | Memory Lens Panel polish                     | P4       | Low        | 4h     | Cosmetic only                                                                          |
| 21  | ~~Skill Pinning~~                            | —        | —          | —      | ✅ Done                                                                                |
| 22  | Scheduler sandbox wiring                     | P4       | Low        | 4h     | Blocked by sandbox stabilization                                                       |
| 23  | Memory architectural limits                  | P3       | Medium     | High   | Long-term research topic                                                               |
| 24  | Plugin skills not in SkillsManager           | P3       | Low        | 8h     | Only needed if individual plugin skill pinning is required                             |
| 25  | Sandbox toggle disabled in Settings UI       | P4       | Low        | 1h     | Re-enable once sandbox debugging is complete                                           |
| 26  | God files: index.ts, gui-operate-server.ts   | P3       | Low        | Varies | `index.ts` is now 5,487 lines / 157 IPC handlers — split per domain                    |
| 27  | GitHub plugin install: unsupported layouts   | P3       | Low        | Varies | Each gap fails with a clear error; extend per user demand                              |
| 28  | Project skills never reach a session         | P2       | Medium     | 4h     | New (2026-11-04) — the scaffolding exists, but nothing calls it                        |

### My analysis (2026-11-04)

**Closed since the last review:** #1, #2, #11, #14, #15. Five of the twenty-eight
items are done; the rest are unchanged in substance.

**Do first (P2 — functional gaps, with a user-visible effect):**

- **#28** (project skills): `<workspace>/.skills/` and `<workspace>/skills/` are
  scanned by `loadProjectSkills` and never delivered to a session — see the
  item for the exact chain. The scaffolding is written, the call is missing.
- **#9** (permission desync): the user is left looking at a spinner that never
  clears. Diagnose first (ROADMAP item F), then fix.
- **#13** (permission gate): phase 0 and phase 1a shipped; the gate still
  reaches into pi's private `agent.beforeToolCall`, and since pi 0.99.0 a call
  made through `ctx.executeTool()` bypasses it. No tool in the app makes such
  calls today, so the hole is closed for now — but the reach-around is the
  last one the project allows itself.

**Do soon (P2 — deliberate feature work):**

- **#7** (Feishu encryption): enterprise deployments require it.
- **#19** (memory contradiction annotation): the memory system's biggest
  remaining weakness — without annotation, models confidently act on stale
  facts from experience memory.

**Do when convenient (P3 — cleanup):**

- Items #3, #4, #5, #8, #23, #24, #26, #27 — these work fine today, fail
  safe, or need a product decision rather than engineering.

**Backlog (P4 — deferred/optional):**

- Items #6, #10, #12, #16, #17, #20, #22, #25.

**Reclassified in this review:**

- **#3** (credentials) dropped from P1 to P3. The risk it describes is real, but
  there is no use case: the LLM key travels through pi's `AuthStorage`, the
  remote-channel secrets never leave the `remote/` layer, and nothing injects
  a secret into a prompt. The right move is to keep the TODO as a marker, not
  to build a channel for a caller that does not exist.
- **#4** (skills MCP) dropped from P2 to P3 and re-described: `startMcpServer`,
  `stopMcpServer` and `stopAllServers` have **no callers at all**, and the only
  code that could produce an MCP-type skill reads a legacy `.json` format.
  The honest options are deleting the branch (~1h) or designing the feature
  properly — not 8h of plumbing.
- **#13** raised from P4 to P2, because the table understated it: the remaining
  work is not only cleanup, it is the last private reach-around in the project
  and a gate that pi can walk around.

---

## 1. ~~Dead Code: ToolExecutor & SandboxToolExecutor~~ ✅ DONE 2026-11-04

**Closed.** `src/main/tools/tool-executor.ts` (985 lines) and
`src/main/tools/sandbox-tool-executor.ts` (600 lines) had no production
imports — the agent runs pi's `createCodingTools(cwd)`
(`src/main/claude/agent-runner.ts:2947`). Both files, their two test files
(`tests/tool-executor-sandbox.test.ts`, `tests/tool-executor-unc-paths.test.ts`)
and the README's directory tree entry were deleted on 2026-11-04.

`src/main/tools/` keeps `path-containment.ts`, which is still used by the
sandbox, the path guard and the workspace prompt.

**Proof it was dead:** `tests/removed-dead-code.test.ts` greps every production
source for `ToolExecutor`, `SandboxToolExecutor`, `resolveWorkspacePath`,
`validateCommandSandbox`, `copyFileToSandbox`, `finalSync` and
`isOllamaLegacyCustomOpenAIConfig` and asserts that none of them is
mentioned, and that the live containment — `src/shared/path-permissions/`
(the write zone) and `src/shared/bash-restrictions/` (the command engine) — is
in place and covered by its own tests.

**What was replaced:** nothing — the app never called these classes.

---

## 2. ~~Shared Types Duplication (Main ↔ Renderer)~~ ✅ DONE 2026-11-04

**Closed.** The message/content types live in
[`src/shared/chat-content-types.ts`](src/shared/chat-content-types.ts) and are
imported by both processes; the renderer re-exports them from
`src/renderer/types/index.ts`, so every existing import path still works.

**What the duplication had already cost** (found while closing this item):

- `ToolResultContent.images` — the images a tool returned (a screenshot, a
  generated picture) were declared only in the renderer. The exporters
  therefore could not render them, and the data was in the messages they were
  handed: `src/main/claude/agent-runner.ts:3620` puts the images into the
  block, and the message is persisted (`sendMessage` → `saveMessage`). The
  UI showed them; the MD/DOCX/PDF export silently dropped them. Both
  serializers now render them (`isSafeInlineImage` in `export-common.ts`
  applies the same MIME whitelist and strict-base64 check the UI uses).
- `FileAttachmentContent.inlineDataBase64` — the bytes of a pasted file. This
  one turned out **not** to be an export bug: the session manager writes the
  bytes into the session's `.tmp` folder and drops the field before the
  message is stored (`src/main/session/session-manager.ts:988`). The file is
  on disk; what the export does not say is _where_.
- `ImageContent.source.media_type` — a closed union in the renderer, `string`
  in the main process. The shared type uses `string`, because the value comes
  from stored messages and is validated where it is rendered.

The permission rules were the other duplicated pair; they now live in
[`src/shared/permission-rules.ts`](src/shared/permission-rules.ts) (see #11).

**Hardening that came with it.** The inline-image check is now a single
decision point (`isSafeInlineImage` in `export-common.ts`): a known raster
MIME type, base64 of a valid length, bytes that match the declared type
(the `WEBP` fourcc, so a RIFF/WAV payload cannot pass as a WebP), and a size
limit. Both serializers read the stored fields defensively — an image block
without a source, a `tool_result.images` that is not an array, or a malformed
entry no longer aborts the export. The markdown serializer previously embedded
the attached image without any of these checks.

---

## 3. Credential Delivery via System Prompt

**File:** `src/main/claude/agent-runner.ts` (line ~833)

**Issue:** `TODO: Credentials should be served via a secure MCP tool or IPC channel,
not injected as plaintext into the system prompt.` The `getCredentialsPrompt()` method was
removed, but the architectural problem remains — credentials that the agent needs should flow
through a secure tool, not prompt injection.

**Current assessment (2026-11-04):** there is no use case for this today.
The LLM API key travels through pi's `AuthStorage`; the remote-channel
secrets (`appSecret`, `encryptKey`, `authToken`) live in
`remote-config-store.ts` and are used only inside the `remote/` layer; no code
path injects a credential into a prompt. The risk is that someone re-adds
prompt injection under pressure.

**Action:** keep the TODO as the marker it is. When a use case appears, the
only acceptable channel is a registered MCP tool that serves the secret
on demand — never prompt injection.

**Risk:** Medium in principle, zero in practice today.

---

## 4. Skills Manager: MCP Server Lifecycle — Unreachable, Not Unimplemented

**File:** `src/main/skills/skills-manager.ts` (`startMcpServer` ~:665, `stopMcpServer` ~:691, `stopAllServers` ~:706)

**Issue:** Two TODO markers:

- `TODO: Implement actual MCP server startup` — skill MCP servers are never actually spawned
- `TODO: Implement graceful shutdown` — no cleanup on skill MCP server stop

**Re-scoped 2026-11-04.** The previous framing ("skills that declare MCP servers
are broken today — they silently do nothing") was wrong in an important way:
the branch is not reachable at all.

- `startMcpServer`, `stopMcpServer` and `stopAllServers` have **no callers**
  anywhere in `src/`.
- The only code that can produce a skill of `type: 'mcp'` reads a legacy
  `.json` skill config (`skills-manager.ts:605`). A skill directory with a
  `SKILL.md` is always `type: 'custom'` (:583).

So there is no "skill ecosystem growth" being blocked — nothing can reach the
feature yet.

**Action:** two honest options, not "8h of plumbing":

1. **Delete the branch** (~1h): remove the three methods, the `mcp` skill
   type and the legacy `.json` MCP path. The tree loses a dead promise.
2. **Design the feature first**: decide how a skill declares an MCP server
   (frontmatter? `plugin.json`? a manifest?) and how `MCPManager` registers
   and tears it down. That is a product decision, not a plumbing task.

**Risk:** Low — nothing calls the code.

---

## 5. Permission Rules: Workspace Trust System Missing

**File:** `src/main/config/permission-rules-store.ts` (:403-404)

**Issue:** `TODO: integrate with workspace trust system when available.` Workspace MCP permission policies are permanently untrusted (`workspaceTrusted = false`). They can restrict but never grant access, even for projects the user has explicitly trusted.

**Folded into a larger design (2026-11-04).** Do not start this standalone:
[`docs/design/native-project-trust-alignment.md`](docs/design/native-project-trust-alignment.md)
covers the same ground, is classified **High** (security boundary), and is
still at "Phase 0 — not started. Investigation-first". Its own re-check
(2026-09-09) questions whether the project is worth doing at all: pi stores
trust decisions in a location shared with the user's `pi` CLI, so the state
must be ours; and with our own store the payoff shrinks to one resolution
routine. It also notes that the five permission surfaces it enumerates may
not all be as built-out as it assumes — re-audit before costing the work.

Note that the app now has a _different_ trust surface —
`trustedDirectories`, the write zone
([`docs/design/trusted-directories.md`](docs/design/trusted-directories.md),
shipped 2026-10-03). It is not a workspace-trust system and does not answer
this item.

**Action:** treat as one work item with the design doc above.

**Risk:** Low — fails safe (deny), but limits useful workspace-level policy configuration.

---

## 6. Remote Gateway: Incomplete Channel Support

**Files:** `src/main/remote/remote-manager.ts`, `src/main/remote/gateway.ts`, `src/main/remote/message-router.ts`

**Issues:**

- `TODO: Register other channels (WeChat, Telegram, DingTalk)` — only Feishu/Slack implemented
- `TODO: Add tunnel support` — publicUrl always undefined
- `TODO: Check channel-specific group settings` — groups always require mention
- `TODO: Download image and convert to base64` — image messages not processed
- `TODO: Transcribe voice message` — voice messages get placeholder text

**Action:** Implement missing channel types and media handling as needed.

**Risk:** Low — features clearly marked as unimplemented, no silent failures.

---

## 7. Feishu Channel: Encrypted Webhooks Unsupported

**File:** `src/main/remote/channels/feishu/feishu-channel.ts` (line ~230)

**Issue:** `TODO: Implement message decryption` — returns HTTP 501 when Feishu sends encrypted webhooks. Users must disable encryption in Feishu app settings to work around this.

**Action:** Implement AES-256-CBC decryption using the configured `encryptKey`.

**Risk:** Medium — blocks enterprise deployments where encryption is mandatory.

---

## 8. Scheduled Tasks: Bounded Occurrence Replay Missing

**File:** `src/main/schedule/scheduled-task-manager.ts` (line ~824)

**Issue:** `TODO: Implement bounded occurrence replay in a future iteration.` When the app restarts after being offline, missed recurring tasks are detected but the replay logic lacks bounds (safety cap for how many missed occurrences to execute).

**Action:** Add a bounded replay mechanism (e.g., max 5 missed runs) with user notification for large gaps.

**Risk:** Low currently — but unbounded replay could cause issues if implemented naively later.

---

## 9. Permission Hook: Renderer UI Desync on Async Permission Dialogs

**File:** `src/main/claude/permission-gate.ts` (:21-23) — moved there with the gate on 2026-10-21; it used to be in `agent-runner.ts`.

**Issue:** `Known limitation: the async requestPermission wait (user dialog) causes the renderer to miss UI update events. The tool executes correctly on the backend, but the renderer's loading spinner may not clear. This is a renderer-side issue tracked as a follow-up.`

**Action:** Fix the renderer event subscription to handle async permission waits without missing state updates. Diagnose first — the app's roadmap tracks it as "the stuck indicator during a permission wait (diagnose first)", item F of the pi uplift plan.

**Risk:** Low for correctness — the tool runs correctly. But the user is left looking at a spinner that never clears, so it is the most _visible_ item in this list.

---

## 10. Windows Tray Icon Missing

**File:** `src/main/index.ts` (:399)

**Issue:** `TODO: create resources/tray-icon.ico from tray-icon.png for full Windows tray fidelity` — Windows uses a PNG instead of a native ICO file for the system tray. `resources/` holds `tray-icon.png` and `tray-iconTemplate.png`, no `.ico`.

**Action:** Generate a proper `.ico` file and include in resources.

**Risk:** Negligible — cosmetic only.

---

## 11. ~~Permission Rules: No Main-Process Persistence~~ ✅ DONE 2026-11-04 (partly)

**What was closed.** The permission rules live in the main process's config
store now (`AppConfig.permissionRules`), like the bash trust/deny lists:

- the rule type, the defaults and the sanitizer moved to
  [`src/shared/permission-rules.ts`](src/shared/permission-rules.ts), shared
  with the renderer — the two copies had drifted (the main's list held two
  extra read-only entries, `ls` and `find`, that never took effect, because
  the renderer overwrote the main's rules with its own list on every
  bootstrap);
- the main process hydrates the rules from its own persisted config at
  startup (`src/main/index.ts`, next to `setBashCommandLists`), so the first
  tool call no longer depends on the renderer's bootstrap arriving first;
- the renderer reads the persisted rules from the config snapshot
  (`src/renderer/hooks/useIPC.ts`) instead of pushing its own defaults;
- **one write path**: `config.setPermissionRules` →
  `applyPermissionRules()` (`src/main/config/permission-rules-service.ts`).
  It validates the payload, writes the store **first** and only then updates
  the in-memory gate (a store failure must not leave the gate enforcing rules
  the store does not hold), and answers with the list that is in force
  afterwards — on a rejected payload, the previous one — so the renderer
  reconciles instead of showing rules the main process is not enforcing. The
  renderer writes the rules serially, one in flight at a time: the main
  process applies them in arrival order, so overlapping writes could leave the
  interface showing a list that is not enforced. The renderer store routes
  `updateSettings({permissionRules})` through this channel and mirrors the
  applied list; the rules are no longer part of the bootstrap
  `settings.update` payload, and a `settings.update` that carries them is
  ignored with a warning. A generic config write (`config.save` →
  `ConfigStore.update`) ignores the field too — it does not update the
  in-memory gate, so persisting there would leave the store and the running
  process disagreeing until the next start.

Tests: `tests/config-store-permission-rules.test.ts` (round-trip across store
instances, sanitization, the "malformed payload keeps the rules" rule),
`tests/permission-rules-service.test.ts` (the write path: apply, reject,
reconcile, failed store write) and
`src/tests/store/permission-rules-renderer.test.ts` (the renderer mirrors the
enforced set; overlapping writes are serialized).

**What is still open.** The session-scoped "always allow" memory is still
in-memory (`alwaysAllowBySession`, `permission-rules-store.ts:69`), so those
grants are lost when the app restarts.

**Deliberately not done.** Persisting "always allow" across restarts changes
security semantics: today a restart clears every grant, which is the
fail-safe direction. Making grants sticky is a product decision, not a
cleanup — it needs its own item and a decision about how a grant expires.

**Risk:** Low — the rules themselves are the shipped defaults in practice.

---

## 12. Legacy Encryption Key Rotation Overhead

**Files:** `src/main/utils/store-encryption.ts`, `src/main/config/config-store.ts`, `src/main/remote/remote-config-store.ts`

**Issue:** Multiple legacy encryption key derivation strategies (`getLegacyDerivedKeyHexes`, `getLegacyDerivedKeyBuffers`, `LEGACY_SCRYPT_OPTIONS`) are maintained for backward compatibility. Every config store initialization tries multiple legacy keys before settling on the stable key.

**Action:** After sufficient user migration time, remove legacy key candidates and simplify store initialization. Consider a one-time migration prompt.

**Risk:** Low — removing too early breaks config for users who haven't opened the app since the key rotation.

---

## 13. Before-Tool-Call Hook: Legacy Setter Cleanup

**File:** `src/main/claude/before-tool-call-hook.ts`

**Status (2026-07-02):** The dangerous scenario this item originally warned about — a silent failure disabling all permission checks — was already fixed in commit `80ad1f9` (2026-05-01), before this document was first written (2026-06-03). Shape detection now lives in a dedicated, fully unit-tested module (`tests/before-tool-call-hook.test.ts`, 13 cases covering shape combinations, fail-closed behavior, and no partial mutation on the throw path). It **throws** when neither the modern `beforeToolCall` property nor the legacy `setBeforeToolCall` setter is available, so a future SDK change fails loudly at session start instead of silently disabling permissions.

**Remaining issue:** The module still supports two SDK shapes (modern `beforeToolCall` property + legacy `setBeforeToolCall` setter), plus a legacy `_beforeToolCall` private-field read in `captureExistingHook`. This is intentional — kept for compatibility during the SDK migration window — but is now pure cleanup, not a safety risk.

**Action:** After dropping support for pi-coding-agent < 0.74 (current: **1.4.0**, so this is safe to do now), remove the legacy `setBeforeToolCall` path and `_beforeToolCall` fallback, simplify to property-only.

**Risk:** Low — the silent-failure scenario is already mitigated by fail-closed behavior; what remains is simplification, not a safety fix.

**Update (2026-10-20, pi 1.3.0):** Superseded by [`docs/design/permission-gate-tool-call-event.md`](docs/design/permission-gate-tool-call-event.md), which removes this module instead of trimming it. The risk is no longer only cleanup: since pi 0.99.0, calls a tool makes through `ctx.executeTool()` run pi's session hook directly and never reach `agent.beforeToolCall`, so they would bypass this gate. No tool in the app makes such calls today.

**Update (2026-11-04):** the design doc's rollout is half done — **phase 0** (lock down
what pi's resource loader loads) shipped 2026-10-20, **phase 1a** (the gate body
moved into `src/main/claude/permission-gate.ts` with unit tests for every
branch, plus a session-level test on pi's faux provider) shipped 2026-10-21.
**Phase 1** — the gate moving to pi's public `tool_call` event, which drops
`before-tool-call-hook.ts` and the reach-around entirely — is **deferred**, and
with it this item. The doc's own reason: deferred until codemode or an own tool
that calls other tools is wanted.

So this item is no longer "trim the legacy setter path" (2h); it is "finish
phase 1 of the gate plan" (~2h once the trigger arrives), and until then the
project keeps its last private reach-around into pi.

**Note (2026-11-04):** the stale `AI_MAIN_PROCESS.md` reference is gone — that
file's "Public surface vs. private reach-arounds" section (§1) has since been
rewritten and already names `permission-gate.ts` and `before-tool-call-hook.ts`
correctly.

---

## 14. ~~Legacy Ollama Config Detection~~ ✅ DONE 2026-11-04

**Closed.** `isOllamaLegacyCustomOpenAIConfig()` and its single caller
(`config-store.ts:2303`) are gone, together with the four test cases in
`tests/auth-utils.test.ts`.

**Why it was safe to remove:** the helper was added on 2026-03-09
(`b18b7de3`, "feat(config): add first-class ollama support") — the same commit
that gave Ollama its own provider entry — as a migration shim for configs
written before that. Eight months and several releases later, the migration
window has passed.

**What it did, and what its removal changes:** on config load it _added_ an
`ollama` profile copied from a legacy `custom:openai` profile pointing at
`localhost:11434`, but it never changed the active profile. A legacy user
therefore kept running on `custom:openai` exactly as before; the only loss is
the pre-seeded Ollama profile in the picker, which they now fill in themselves.

**Upgrade impact (2026-11-04, recorded in the CHANGELOG):** an installation
that never ran a build containing the migration loses the pre-seeded Ollama
profile — nothing else. The active `custom:openai` profile is not switched and
keeps working; a user who wants the Ollama provider fills in the address once.
No one-shot flag was added for this: the migration never changed what was
enforced, only which entries the provider picker showed.

---

## 15. ~~Deprecated Sandbox Sync Methods~~ ✅ DONE 2026-11-04

**Closed.** Both aliases are removed:

- `SandboxSync.finalSync` (`src/main/sandbox/sandbox-sync.ts`) — had the
  `@deprecated` tag; no callers.
- `LimaSync.copyFileToSandbox` (`src/main/sandbox/lima-sync.ts`) — carried the
  deprecation only in prose; no callers.

Note the second one never had the `@deprecated` tag, which is why the previous
review found a mismatch here. Both are gone now, so the mismatch is moot.

---

## 16. Chat Export: Phase 3 (Rich Export) Not Implemented

**Design doc:** [`docs/design/archive/chat-export-markdown.md`](docs/design/archive/chat-export-markdown.md)
(moved to `archive/` on 2026-07-02, when the design docs were audited against
the code)

**Status:** Phases 1 (Full Export) and 2 (Selective Export) are ✅ Done. Phase 3 is unimplemented.

**Update (2026-07-02):** A separate initiative shipped outside this phase plan — DOCX and PDF export landed 2026-07-01 (commit `84010ec`, 64 tests), tracked in [`docs/design/archive/chat-export-multiformat.md`](docs/design/archive/chat-export-multiformat.md) (✅ Shipped, Phases 1+2). That doc's own Non-Goals section confirms folder/zip export is still deferred to this doc's Phase 3 below.

**Re-checked 2026-11-04 — nothing from the list has landed:**

- Folder export mode (directory picker + image extraction as separate files) —
  no folder/zip export in `src/main/chat/`
- Persist user's last-used export options in electron-store — the dialog
  (`src/renderer/components/ExportOptionsDialog.tsx`) still starts from a
  hard-coded `DEFAULT_OPTIONS` on every open
- Batch export from sidebar (select multiple sessions → export all) — no
  multi-select export path
- Keyboard shortcut (`Cmd+Shift+E` for export) — no such shortcut

**See also** item #2, closed 2026-11-04: the shared types that feed these three
serializers now live in `src/shared/`.

**Risk:** Low — quality-of-life feature, no functional regression.

---

## 17. Chat Smart Scrolling: Entirely Unimplemented

**Design doc:** `docs/design/chat-smart-scrolling.md`

**Status:** Concept only. No implementation started.

**Designed features (none done):**

- Sticky day separator that pins to viewport top while scrolling (IntersectionObserver + fixed overlay)
- Click day separator to jump — date list popover for quick navigation
- Jump-to-date picker for very long conversations (calendar icon)

**Dependencies:** Requires existing day separators from `chat-timestamps.md` Phase 1 (✅ done).

**Risk:** Low — UX enhancement for long conversations only.

---

## ~~18. MCP Server Descriptions~~ ✅ DONE

**Design doc:** `docs/design/archive/mcp-server-descriptions.md` (archived 2026-07-02)

**Status:** Fully implemented. All 6 phases complete:

- Data model (`description`, `descriptionToolsHash`, `descriptionSource` on MCPServerConfig)
- Generator module (`mcp-description-generator.ts`) with LLM one-shot + heuristic fallback
- MCPManager integration (auto-generate on first connect, change detection via hash)
- System prompt injection (`buildMcpServerDirectory()` in agent-runner with `<mcp_server_directory>` XML block)
- IPC endpoints (`mcp.regenerateDescription`, manual edit saves with `descriptionSource: 'manual'`)
- UI (description display, ✨/✍️ source badge, Regenerate button, manual edit in server config dialog)

---

## 19. Memory: Contradiction Annotation at Retrieval Time

**Design doc:** `docs/design/memory-fact-staleness-problem.md`

**Status:** Recommendations 6.1 (aggressive core memory updates) and 6.3 (stronger recency + supersession) are ✅ Done. Recommendation 6.2 is next in priority but unimplemented.

**Remaining work (6.2):**

- When `search_workspace_chats` returns results, cross-reference against current core memory
- If a chunk contains a value contradicting a core memory entry, annotate it with a warning
- Model sees explicit "⚠️ This chunk may contain outdated info" annotations

**Higher-effort remaining items (6.4, 6.5):**

- Fact layer with structured fact extraction and contradiction tracking (High effort)
- Write-time contradiction detection for experience memory (High effort)

**Risk:** Medium — without annotation, models still sometimes act on stale experience memory.

---

## 20. Memory Lens Panel: Phase 3/4 Incomplete Items

**Design doc:** `docs/design/archive/memory-lens-panel.md`

**Status:** Phases 1, 2 mostly done. Phase 3 partially done. Phase 4 partially done.

**Remaining work:**

- "Full Memory View" modal with search/filter (deferred — only "View all →" link exists)
- Animations (pulse on update, smooth expand/collapse)
- Historical retrieval log (last 5 turns, not just the latest)

**Risk:** Low — cosmetic polish items.

---

## ~~21. Skill Pinning UX~~ ✅ DONE

**Design doc:** `docs/design/archive/skill-pinning-ux.md` (archived 2026-07-02)

**Status:** Fully implemented with comprehensive test coverage (`tests/skill-pinning.test.ts`):

- Welcome screen skill pinning picker (star/unstar with limit enforcement)
- ContextPanel section with pin/unpin toggle per skill
- `buildPinnedSkillsDirective()` in agent-runner injects `<pinned_skills>` block into system prompt
- `SessionManager.toggleSessionPinnedSkill()` with validation and per-session storage
- IPC endpoints (`skills.toggleSessionPin`, `skills.getSessionPinnedSkills`)
- Preload bridge exposure
- Shared constants (`SAFE_SKILL_ID_REGEX`, `MAX_PINNED_SKILLS_PER_SESSION`, `isValidSkillId`)
- Defense-in-depth: sanitization of skill IDs before prompt injection
- `initialPinnedSkills` passed on session creation from WelcomeView
- Cleanup on session delete

---

## 22. Scheduler v2: Sandbox Integration Not Wired

**Design doc:** [`docs/design/archive/scheduler-v2.md`](docs/design/archive/scheduler-v2.md)
(moved to `archive/` on 2026-07-02)

**Status:** All 5 implementation phases (Data Model, Engine, IPC, UI, Testing) are ✅ Done. The `sandboxMode` field exists in the schema but is **not functionally wired**.

**Re-checked 2026-11-04:** `sandboxMode` is still only a column and a type
(`scheduled-task-manager.ts:94,131,153`, `scheduled-task-store.ts:77,120,147`);
the trigger path never reads it.

**Remaining work:**

- When `sandboxEnabled` is un-gated in Settings UI, wire `sandboxMode` into `ScheduledTaskManager.handleTrigger()`
- Implement `'require'` mode (refuse execution without sandbox)
- Implement `'skip'` mode (always run native even when sandbox is global)

**Blocked by more than the schema.** The sandbox itself is not ready:
`sandboxEnabled` defaults to `false` (`config-store.ts:639`) and the Settings
toggle is disabled (item #25). So this item waits on sandbox stabilization
first, not only on this wiring.

**Risk:** Low — schema is future-proofed.

---

## 23. Memory: Known Architectural Limitations

**Design doc:** [`docs/internals/memory-system-architecture.md`](docs/internals/memory-system-architecture.md) (Section 9)

**Note:** the doc moved. It was `docs/design/memory-system-architecture.md` until
the design-doc audit of 2026-07-02 deleted it from `docs/design/`; the
as-built version now lives under `docs/internals/`.

**Documented limitations without planned fixes:**

- No temporal versioning (facts don't carry valid_from/valid_until)
- Experience memory is append-only (old chunks never updated/invalidated)
- No confidence/strength scoring (all entries equally weighted regardless of confirmation count)
- No fact extraction from experience (stores narrative chunks, not structured facts)
- Core memory update is per-session (profiler can't assess cross-session frequency)

**Risk:** These are known architectural constraints. The staleness problem doc proposes solutions, but most require High/Very High effort.

---

## 24. Plugin Skills Not Integrated into SkillsManager (By Design)

**Files:**

- `src/main/index.ts` (`skills.getAll` IPC handler — reverted to its simple form; just calls `listSkills()`)
- `src/main/skills/skills-manager.ts` (does not load plugin skills)
- `src/main/skills/skill-conflict-detector.ts` (`SOURCE_PRIORITY` has no `'plugin'` entry)

**Status (2026-07-02):** An earlier attempt (commit `d943cb2`) merged plugin skills into `skills.getAll` so they'd appear individually in the skill list and pass through conflict resolution. It was deliberately reverted eight days later (commit `12b36be`, 2026-06-11):

> "Plugins should appear as ONE item in the Plugin Pinning section, not decomposed into 38 individual skills in the skill list. The plugin pinning system (`buildPinnedPluginsDirective`) already handles this correctly — one compact directive per plugin."

**Current design:** Plugin skills are intentionally invisible to `SkillsManager`/`skills.getAll` and the conflict-resolution pipeline. They're surfaced exclusively through the Plugin Pinning UI, one entry per plugin rather than per skill.

**Remaining consideration:** If a future feature needs individual (not per-plugin) pinning, delete, or conflict-badge behavior for plugin-bundled skills, this would need to be revisited — at that point, inject `PluginRuntimeService` into `SkillsManager` (or a shared `SkillDiscoveryService`) so plugin skills pass through the full discovery/conflict flow.

**Priority:** P3 — Not needed for the current design. Revisit only if per-skill (not per-plugin) plugin management becomes a requirement.

**Effort:** 8h if revisited — same scope as before (SkillsManager dependency injection, discovery loop, conflict tests).

---

## 25. Sandbox Toggle Disabled in Settings UI

**File:** `src/renderer/components/settings/SettingsSandbox.tsx` (:106, and the `{false && sandboxEnabled && …}` guard at :334)

**Issue:** `TODO: Re-enable when sandbox debugging is complete` — the `handleToggleSandbox` function is commented out, so users cannot toggle sandbox mode from Settings. Related to item #22 (scheduler sandbox wiring), which is also blocked on the sandbox feature.

**Action:** Re-enable once sandbox debugging (referenced in the TODO) is complete.

**Risk:** Low — sandbox status is still visible/read-only; only the toggle is disabled.

---

## 26. God Files: index.ts and gui-operate-server.ts

**Files:**

- `src/main/index.ts` (5,487 lines as of 2026-11-04, with **157** `ipcMain.handle` registrations — up from 5,077 / 2,672 lines noted in a 2026-05-08 roadmap review)
- `src/main/mcp/gui-operate-server.ts` (6,889 lines)

**Issue:** Both files have grown large enough to make navigation and review difficult. Not previously tracked in this document; noted only in an earlier roadmap chat (`docs/chats/application-roadmap-analysis-pending-features-and-development-plans-2026-05-08.md`) as a "Code Cleanup" goal for v3.4.0, but never carried over here.

**Action:** Consider splitting `index.ts`'s IPC handlers into per-domain modules — several domains (skills, mcp, remote, schedule) already have their own directories, so handlers could move closer to their domain logic. Same idea for `gui-operate-server.ts`.

**Do it one domain per change.** A single 5,000-line move is unreviewable; the
IPC handlers are already grouped by domain in the file, so each group can be
extracted on its own.

**Risk:** Low — no functional bugs, but increases the cost of every future change that touches these files.

---

## 27. Plugin Install from GitHub: Unsupported Repository Layouts

**Files:**

- `src/main/skills/plugin-runtime-service.ts` (`locateGitHubPlugin`, `resolveMarketplacePlugin`, `extractZipSafe`, `countSkills`)
- `src/main/skills/plugin-github-source.ts`
- `src/shared/plugin-github-url.ts`

**Design:** [`docs/design/plugin-github-install.md`](docs/design/plugin-github-install.md)

**Issue:** "Install from GitHub" (2026-10-22) covers a repository that is one plugin, a
marketplace with one plugin stored in the same repository, and a link to one plugin's folder.
These cases fail with an error message instead of installing:

1. **Marketplace with several plugins** — `multiplePlugins`, listing the names. The user has to
   link one plugin's folder (`/tree/<ref>/<folder>`). A picker in the dialog would remove that step.
2. **Plugin stored somewhere else** — a marketplace entry whose `source` is an object (`github`,
   `url`, `git-subdir`, `npm`, `archive`, `command`) gives `unsupportedSource`. Only relative
   paths inside the downloaded repository are followed.
3. **Branch names with a `/`** in a `/tree/<branch>/<folder>` link — the first segment is taken as
   the ref, so `/tree/feature/x/plugins/y` is read as ref `feature` and folder `x/plugins/y`.
   GitHub's own UI resolves this by asking the API for the list of refs.
4. **Private repositories** — no token is sent; a private repository looks like `repoNotFound`.
5. **HTTP proxy setting not used** — the main process's global `fetch` does not read
   `HTTP_PROXY`/`HTTPS_PROXY` (checked 2026-10-22 under Electron 44 / Node 24: a dead proxy in
   the environment did not stop a request). Same as the marketplace catalog in
   `plugin-catalog-service.ts`. pi sets its own dispatcher only in its CLI
   (`pi-coding-agent/dist/core/http-dispatcher.js`, `configureHttpDispatcher`), which the app
   never calls.

Two gaps apply to every plugin install, not only GitHub:

6. **Symbolic links are skipped, not preserved.** Claude Code keeps a link that resolves inside
   the plugin and skips the rest (code.claude.com/docs/en/plugins/host-marketplace, "Share files
   within a marketplace with symlinks"). We skip all of them, so a plugin that shares a file
   through an internal link loses that file. The skipped names are shown to the user after install.
7. **`skills` in `plugin.json` is ignored.** `countSkills`/`listSkillNames` and the agent's skill
   path (`agent-runner.ts` → `runtime/<id>/skills`) only look at `skills/`. A plugin that declares
   `"skills": "./other"` installs with 0 skills.

**Action:** Fix per user demand. #1 and #7 are the most likely to come up; #5 needs a decision on
proxying all main-process `fetch` calls (undici `EnvHttpProxyAgent` as the global dispatcher),
not a plugin-only fix.

**Risk:** Low — every case fails visibly with a translated message; nothing is installed partially.

---

## 28. Project Skills Never Reach a Session

**Found 2026-11-04.** Not previously tracked anywhere.

**Files:**

- `src/main/skills/skills-manager.ts` — `loadProjectSkills` (:451), `getActiveSkills` (:629)
- `src/main/skills/skill-conflict-detector.ts` — `discoverAllSkillSources` (:102, the `projectDir` parameter), `SOURCE_PRIORITY` (:51)
- `src/main/index.ts` — the `skills.getConflicts` handler (:3053)

**Issue:** a project can ship skills in `<workspace>/.skills/` or
`<workspace>/skills/`, and the app has code for exactly that — but nothing
calls it, so those skills never reach a session and never take part in
conflict resolution:

- `loadProjectSkills` is called from `getActiveSkills` (:645) and from nowhere
  else;
- `getActiveSkills` has **no callers at all**;
- `listSkills()` (:793) calls `loadGlobalSkills()`, never
  `loadProjectSkills()`;
- `discoverAllSkillSources` takes a `projectDir` argument and `SOURCE_PRIORITY`
  has a `'project'` entry, but the `skills.getConflicts` handler calls it with
  three arguments — the project directory is never passed.

**Why it matters:** the conflict-resolution machinery is built to choose between
sources by priority (`builtin` < `user` < `configured` < `project`), and the
highest-priority source is never consulted. A project skill that collides with
a built-in is not detected, not resolved, and not shown.

**Note:** `src/main/index.ts:3066` carries a comment saying as much — "project
skill syncing is not implemented in ClaudeAgentRunner yet (Phase 2+)" — but the
comment reads as a planned phase of a larger effort, not as a tracked gap.
`docs/design/permission-gate-tool-call-event.md` §2.4, by contrast, states
that the app's project skills are "unaffected" by pi's `noSkills` — which
reads as if they do reach sessions. They do not.

**Action:** decide whether project skills are a supported source:

1. **Wire them up** (~4h): copy/link them into the runtime skills dir the way
   `importUserSkills` does for `~/.claude/skills`, pass the project directory
   to `discoverAllSkillSources`, and let the existing priority rules decide
   the winner. The conflict-resolution UI, the per-skill disable and the
   pin/unpin UI would then work for project skills too.
2. **Remove the scaffolding** (~1h): if project skills are not a supported
   source, delete `loadProjectSkills`, `getActiveSkills`, the `projectDir`
   parameter and the `'project'` priority entry, so the code stops promising
   something it does not do.

**Risk:** Medium — a project skill that shadows a built-in is invisible to the
user today. Nothing crashes; a skill is simply missing.

---
