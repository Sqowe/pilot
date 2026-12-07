# Permission audit log, the app's own data, and memory the agent can change

Status: implemented 2026-11-08 (three steps, each reviewed on its own). Background: the
analysis of 2026-11-08 in `docs/chats/`.

> **Verified 2026-12-07** against the code at `303c7709` (app 1.7.1, pi 1.8.0).
>
> - **Done:** steps 1–4 — the audit log (`src/main/utils/logger.ts:423`; `AUDIT` reaches the
>   log file whatever the detailed-log setting says, `:71`), the app's own data folders
>   (`src/shared/bash-restrictions/secret-locations.ts:125`, wired at
>   `src/main/index.ts:1070`), `memory_save` / `memory_forget`
>   (`src/main/memory/memory-tools.ts:156` → `src/main/memory/memory-extension.ts:28`),
>   and the default workspace out of the data folder
>   (`src/main/migration/move-default-workspace.ts:637`).
> - **Open:** the items under "Still open" below — still open. The bidi controls are not
>   stripped (`src/main/claude/permission-gate.ts:102` covers no U+202A–U+202E and no
>   U+2066–U+2069); no `AUDIT` line is written when a malformed answer closes a prompt;
>   `memory_forget` matches the stored key, not the one-line form the prompt shows; the
>   1000-entry limit is written in two places; and `memory_search` / `memory_read` are
>   still built and never given to the agent — `MemoryService.getTools()`
>   (`src/main/memory/memory-service.ts:295`) has no caller outside the class.

---

## The case

On 2026-11-07 the user asked an agent (MiniMax-M3.1-Flash, bash lists `*` + 73 denied
words, trusted directories `./`, `/tmp`, `~/tmp`) to remember that they disliked three
films. The agent had no tool for that. It went looking, found
`~/Library/Application Support/sqowe-pilot/memory/core_memory.json`, wrote a script to
`/tmp/mem_update.py` and ran it with `python3`. Nothing asked:

- `write` into `/tmp` — a trusted directory;
- `python3 /tmp/mem_update.py` — trusted under `*`, no denied word, no visible write.

The user asked "who allowed you? Put it back". The restoring command (`cp … && rm …`) did
ask (`rm` is denied) and was allowed within 1.5 s, but the log showed nothing of it: only
the time between `tool_execution_start` and the run (pi emits the event before
`beforeToolCall`) gave the dialog away. And the restore did not hold: `CoreMemoryStore`
keeps memory in the process and rewrote the file the same minute.

## Step 1 — an audit log of prompts

`logAudit()` writes level `AUDIT`, kept in the log file whatever the detailed-log setting
says. The gate writes one line when it asks (tool, call id = trace step id, session, reason
in the dialog's words), one for the answer (`allow` / `allow_always` / `deny` /
`deny_with_suggestion` and the wait), one for a deny by rule, one for an autonomous-mode
block. A prompt nobody answered is resolved `{ result: 'deny', timedOut: true }` by the
session manager; the gate logs it as "no answer", and tells the model that nobody answered
— before, the model was told "User denied" and passed that on to the user.

Not logged: the command (it is in `trace_steps` under the call id) and a deny's
suggestion text. Every value from the call passes `oneLine()` — a `read` path with a line
break must not be able to forge a line. A failure to write the line never changes the
decision (`audit()` catches it).

## Step 2 — the app's data folders ask

`buildAppDataPlaces()` (in `secret-locations.ts`, shared) describes the folders; the app
hands them over with `setAppDataPlacesLookup()`, read at each decision so a moved memory
folder counts at once. `pi` passes none.

| Folder                                   | Free inside       | Named in text by                                 |
| ---------------------------------------- | ----------------- | ------------------------------------------------ |
| the data folder (`userData`)             | `claude` (step 4) | `Application Support/sqowe-pilot`, or both apart |
| the memory folder, if moved              | —                 | its name with its parent, or both apart          |
| `<appData>/open-cowork`, where it exists | —                 | `Application Support/open-cowork`, or both apart |

**bash, by path** (`appDataPlaceByPaths`): every word and redirection target, read as the
shell reads it, is resolved from each directory the shell may be in — following `cd`, and
for this check also `pushd dir`, `builtin cd`, `command cd` — named and at its real
location, and compared with the places at their real location. Directory tracking is the
write zone's own, moved into `shell-directories.ts`. It fails closed: when a step cannot be
followed, the directories reached are kept and those above them are searched too; from
inside a place such a command asks; a word of partly unknown value is judged by its known
start.

**bash and written text, by text**: for what paths cannot show — `python3 -c` code, the
text of `write` / `edit`. Paths are read with `//`, `/./` and `x/..` resolved; a folder
counts with its parent's name, beside it or apart; any `..` in a text that names a place at
all asks (`os.chdir('…/default_working_dir'); open('../memory/…')`); a path spelled out in
written text is also checked by where it leads.

**read family, `write`, `edit`**: by path, named and real. All of it before trusted
directories and "Allow always"; a user's `deny` rule still denies.

Five external reviews, none approving: each found a new way round a text heuristic — case
folding that shifted positions, `..` in another piece of the command, `/./` spellings,
`pushd` and `eval` hiding a step, links in an allowed folder. The move from text to paths
closed most of them as a class. The fifth review's findings are fixed as well, with tests,
but no sixth review was run (the loop's cap); the user chose to save the step this way.

Decided: the bare name `sqowe-pilot` does not count anywhere (it is this repository's
package name and asked about `~/src/sqowe-pilot`), and `open-cowork` alone never does (the
repository's folder).

## Step 3 — `memory_save` and `memory_forget`

Two tools from `MemoryExtension`, beside the chat search, when memory is on. Both go through
`MemoryService.saveCoreEntry` / `forgetCoreEntry` → `CoreMemoryStore.applyActions`. No
permission rule, so each call asks; `<memory_context>` and the tool descriptions say memory
updates itself and that the files are not to be touched.

A chat changes only what it can see (`getEntriesForWorkspace`): `memory_save` refuses a key
that belongs to another folder or chat (`not-visible`), `memory_forget` removes only a
visible entry. The service itself checks the category, the key (`^[a-z0-9_]{1,64}$`) and
the length (1000, the Settings limit), whoever calls; text goes on one line, and the memory
block renders every entry on one line — a line break must not add a made-up entry. Of the
entries the 24-entry limit pushes out, only visible ones are named; others are counted.

Three external reviews; the third approved.

## Step 4 — the default workspace leaves the data folder

`default_working_dir` lay inside the data folder, so in a chat without a folder of its own
any step the check could not follow, and any word with a variable, asked. The workspace is
now `<documents>/Sqowe Pilot` (the user chose Documents; macOS asks once for access to it,
and an app signed only by the linker may lose that grant on an update).

`moveDefaultWorkspace()` (`src/main/migration/move-default-workspace.ts`, no electron) runs
in `initializeDefaultWorkingDir()`, before the sessions database and the memory open. A
journal at `<userData>/.default-workspace-moved.json` (`moving` → `moved` → `done`) drives
it, so a stop at any point resumes instead of guessing:

1. **moving** — only when the target is absent or empty (a folder that already holds files
   is the user's own and is never written into). A rename; across volumes a copy into
   `<target>.partial` and one rename of that onto the target. A resume counts the move as
   done only on proof: the source gone and the target a folder, or the target carrying the
   mark this move wrote into its copy before putting it in place (recorded in the journal;
   removed after `done`); a target holding anything else is left alone;
2. **moved** — the target is the workspace from here, whatever fails. Merge in what is
   still at the source (an old version may have brought it back) and
   `<appData>/open-cowork/default_working_dir` (copied, never removed; a file in both with
   other content keeps the moved version, the older one goes beside it as
   `name.from-open-cowork.ext`); rewrite both old paths wherever they were stored —
   `sessions.cwd` and `mounted_paths`, `scheduled_tasks.cwd`, `memory_sessions` /
   `memory_chunks.source_workspace` (and the label), `session_state.json`, and
   `core_memory.json` (`sourceWorkspaces`, and the hash of an entry pinned to an old
   workspace; two such entries meeting under one key are both kept) — each database in one
   transaction, each JSON file through a temporary file after a `.before-workspace-move` copy;
3. **done** — and only then is a source still there renamed aside to
   `default_working_dir.moved-to-documents`. It is never deleted.

The journal records the folders, and a resume uses them. The copy across volumes goes to a
new `<target>.partial` named in the journal before it is made — the only folder the move
ever removes. When the folder that was the workspace is brought back in (an old version
recreated it), a newer file keeps its name and the target's older one goes beside it; for
the older workspace the target's file keeps the name. A file that cannot be brought in is
recorded and tried again at the next start, and the paths are rewritten regardless. After
`done`, a start only looks again when the old folder is back or the older one changed (by
modification time, without reading files). Absolute links into an old folder are pointed at the target, each
replaced by one rename over it so it is never missing; a link counts as the same whether it
reads the old or the new text. A finished move whose workspace went missing is not restored on its own (a restore that
could be interrupted, or point at a partial copy, cost more than it saved): an empty folder
takes its place and the start-up log names the copy set aside — the first one, which the
journal records once and keeps. The journal also records whether there was a source at all,
so that its absence proves a move only when there was one. A failure before the files are in place keeps the old folder as the workspace (and then
`default_working_dir` stays free in the permission check); one after leaves `moved` for the
next start. Nothing in it throws out of start-up.

Nine external reviews over two cycles, none approving: each found a further crash window
or recovery case (deleting a copy that was not ours, inferring a finished move, restoring
from the wrong folder); all were fixed with tests, and the automatic restore of a missing
workspace was dropped instead of being patched again. Saved without a tenth review, at the
user's choice.

On the author's install the two old folders had drifted apart (about 150 files in one only,
one in both), 23 of 28 such sessions pointed at the pre-rename one, and the memory used both
paths.

## Still open

- From the third review of step 3, not blocking: `memory_forget` matches the stored key, not
  the one-line form the prompt shows, so an old entry with a line break in its key cannot be
  removed by the agent (Settings can); the shared 24-entry limit can push out another
  folder's entry when the agent saves (as the extractor already could); the 1000 limit is
  written in two places; keys echoed in tool results are not put on one line.
- From the third review of step 1, not blocking: strip bidi controls (U+202A–U+202E,
  U+2066–U+2069) in audit lines; write an `AUDIT` line when a malformed answer closes a prompt.

- Only isolation by the operating system stops a program from opening a file on its own.
- After `memory_forget`, the next automatic extraction reads the same conversation and
  may add the fact back; the extractor sees the request to forget, but that is up to it.
- `memory_search` / `memory_read` (`createMemoryTools`) are still built and never given to
  the agent.
