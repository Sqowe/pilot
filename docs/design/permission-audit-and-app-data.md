# Permission audit log, the app's own data, and memory the agent can change

Status: implemented 2026-11-08 (three steps, each reviewed on its own). Background: the
analysis of 2026-11-08 in `docs/chats/`.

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

| Folder                                   | Free inside                     | Named in text by                                 |
| ---------------------------------------- | ------------------------------- | ------------------------------------------------ |
| the data folder (`userData`)             | `default_working_dir`, `claude` | `Application Support/sqowe-pilot`, or both apart |
| the memory folder, if moved              | —                               | its name with its parent, or both apart          |
| `<appData>/open-cowork`, where it exists | —                               | `Application Support/open-cowork`, or both apart |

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

## Still open

- From the third review of step 3, not blocking: `memory_forget` matches the stored key, not
  the one-line form the prompt shows, so an old entry with a line break in its key cannot be
  removed by the agent (Settings can); the shared 24-entry limit can push out another
  folder's entry when the agent saves (as the extractor already could); the 1000 limit is
  written in two places; keys echoed in tool results are not put on one line.
- From the third review of step 1, not blocking: strip bidi controls (U+202A–U+202E,
  U+2066–U+2069) in audit lines; write an `AUDIT` line when a malformed answer closes a prompt.

- `default_working_dir` lies inside the data folder, so in a chat without a folder of its own
  any step the check cannot follow, and any word with a variable, asks. Planned: move the
  default workspace out of the data folder.

- Only isolation by the operating system stops a program from opening a file on its own.
- After `memory_forget`, the next automatic extraction reads the same conversation and
  may add the fact back; the extractor sees the request to forget, but that is up to it.
- `memory_search` / `memory_read` (`createMemoryTools`) are still built and never given to
  the agent.
