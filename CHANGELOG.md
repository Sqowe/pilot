# Changelog

All notable changes to the Sqowe Pilot AI agent desktop app will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.7.2] - 2026-12-07

### Added

- **Code blocks can wrap long lines.** Each code block in a reply has a "Wrap long lines"
  button next to "Copy code". It switches wrapping on or off for every code block at once,
  and the choice is kept after a restart; it is off by default. Wrapping keeps indentation
  and also breaks paths and links that have no spaces. It only changes what is shown:
  copying still gives the original lines. Both buttons have labels for screen readers, and
  they also appear when reached with the keyboard, not only on hover.

### Fixed

- **A code block that names no language is shown as a code block.** It used to look like
  inline code, without a frame or a copy button, and a long line in it widened the whole
  chat, which then had to be scrolled sideways. It now has its frame, its buttons and its
  own scrolling, and its text is no longer coloured as if it were in a guessed language.
  Code blocks in the agent's thinking get the same frame and buttons.

## [1.7.1] - 2026-12-07

### Added

- **Each model set chooses how the provider's prompt cache is kept warm.** For models whose
  cache the agent SDK can keep warm — Claude on Anthropic, GitHub Copilot and Radius, and a
  custom endpoint serving one of those models — the model set has a "Prompt cache warming"
  setting: off; while answering (the default, and what every existing set keeps); or also
  after the answer, for up to 30 minutes. The SDK keeps the cache by repeating the last
  request with a one-token answer, and sends a repeat only when it expects it to save more
  than it costs; for a custom endpoint it judges that by its own catalogue's prices, not by
  what the endpoint charges. Each repeat is a paid request the chat does not show, so each
  one is now written to the app log with its chat, model and cost, whether or not detailed
  logs are on. A change applies at once to the chats last run on that set.

### Fixed

- **Deleting a chat now closes its agent session.** The session used to stay in memory until
  50 newer chats pushed it out or the app quit. A chat stopped — or deleted — while its
  request was still being prepared no longer sends that request, and a message sent right
  after Stop is no longer affected by what the stopped one was still doing, such as
  switching the model.

### Changed

- Dependencies refreshed within their ranges, and `package.json` brought in line with them:
  `electron-builder` 26.18.1, `vite` 7.3.8, `ws` 8.23.1, `i18next` 25.10.10, KaTeX 0.16.47,
  `zod` 4.6.7, `@hono/node-server` 2.1.11 (a dependency of the MCP SDK) and `undici`
  7.30.5.

## [1.7.0] - 2026-12-07

### Added

- **MiniMax-M4 can be picked for the MiniMax provider.** MiniMax published it after the
  agent SDK's model catalogue was taken, so the SDK does not list it yet. The app now
  adds it, described like MiniMax-M3.1-Flash — same address and protocol, 1M-token
  window, images, thinking levels low to max — with M4's own price ($0.80 input, $3.10
  output, $0.05 cache read per million tokens) and output limit (262,144 tokens; MiniMax
  refuses a larger request, which first left new M4 chats without a title). Once the SDK
  lists M4 itself, its entry is used instead.

### Changed

- **The agent SDK was updated from 1.4.0 to 1.8.0.** The model pickers now show the models
  published since 1.4.0 — Claude Opus 5.5, Sonnet 5.5, Haiku 5.5 and Fable 5.2, GPT-6.2,
  and more on OpenRouter. More temporary provider errors are retried by themselves
  (dropped connections, empty OpenRouter replies, Anthropic errors in the middle of a
  reply); OpenRouter no longer rejects a request near the end of a long chat for models
  whose answers can be as long as their context, such as DeepSeek V4.1 Flash; MCP tools
  whose schemas use `$ref` get correct arguments from Claude; the `read` tool reads large
  files without running out of memory; and stopping a `bash` command on macOS no longer
  lets the next command of a list such as `step_one; step_two` run.
- **The suggested models are the current ones.** New model sets start with Claude Fable
  5.2 (Anthropic, OpenRouter) and GPT-6.2 Sol (OpenAI) instead of Fable 5 and GPT-5.5, and
  the short lists of suggested models offer Claude Opus 5.5, Sonnet 5.5 and Haiku 5.5 too.
  Four models the SDK's catalogue no longer lists were taken out of them:
  `google/gemini-2.5-flash` (OpenRouter), `claude-sonnet-4-5`, `o4-mini` and
  `gemini-3.1-flash-lite-preview`. A model set that already uses one of them keeps
  working as long as the provider still serves the model.
- **No paid requests are sent in the background after an answer.** From version 1.5.1 on,
  the SDK by default repeats a chat's last request every few minutes for up to half an
  hour after the answer, to keep the provider's prompt cache from expiring — for Claude
  models with a long conversation, each repeat costs a few cents, and the app showed none
  of them. The app now keeps the SDK's earlier behaviour: the cache is kept warm only while
  an answer is being produced.

## [1.6.2] - 2026-11-08

### Added

- **The agent can save and remove what you ask it to remember.** Two new tools,
  `memory_save` and `memory_forget`, change the core memory through the app's own store.
  Before, an agent asked to remember something had no tool for it and rewrote the memory
  file with a script — and the app, which keeps memory in its own process, overwrote that
  change on its next save, a "put it back" as well. Each call asks first, and the dialog
  shows what would be saved or removed. A chat changes only the entries it can see, an
  entry's text is kept to one line, and an entry the 24-entry limit pushes out is named
  when this chat can see it. The agent is also told that memory updates itself after
  each reply, and not to touch the memory files.
- **Every permission prompt and the answer to it are written to the log.** One line when
  the agent is asked about a call (the tool, the call, the session and the reason, in the
  dialog's words), one for the answer and how long it took, and one when a rule denies a
  call or autonomous mode blocks it — at a new level, `AUDIT`, kept even with detailed
  logs off. Until now a prompt answered "Allow" left no trace, and could not be told from
  a call that never asked. The command itself is not logged.

### Changed

- **The workspace of a chat without a folder of its own is now `~/Documents/Sqowe Pilot`**
  (`Documents\Sqowe Pilot` on Windows). It used to lie inside the app's data folder. The
  first start of this version moves it there, merges in the copy left from before the app
  was renamed (nothing in it is removed; a file in both with other content is kept beside
  the moved one as `name.from-open-cowork.ext`), and points every path the app stored —
  chats, scheduled tasks, memory — at the new place. The old folder is renamed to
  `default_working_dir.moved-to-documents`, never deleted. A stop at any point is finished
  at the next start, and a folder of that name that already holds files is never written
  into: the old workspace then stays. macOS asks once for access to Documents.
- **A prompt nobody answered in time is reported as such.** The agent used to be told that
  the user had denied the call, and passed that on.

### Security

- **The app's own data folder now asks like a place where secrets are kept.**
  `~/Library/Application Support/sqowe-pilot` holds the settings with the access keys,
  every chat and the memory. Reading or changing anything in it — with bash, `read`,
  `write` or `edit`, or with a `write` / `edit` whose text names it — now asks, before
  trusted directories and before "Allow always"; the skills and plugins under `claude/`
  stay free. Bash commands are judged by where their paths really lead, following `cd`,
  so a different spelling, a `cd` elsewhere in the command, a relative path or a link
  cannot hide the folder. This closes the case behind it: a script written to `/tmp` that
  rewrote the memory file, run with `python3` without a prompt. A path a program builds
  while it runs still cannot be seen; only isolation by the operating system closes that.

## [1.6.1] - 2026-11-04

### Changed

- **The permission rules now live in the app's own configuration instead of being
  re-sent by the interface on every start.** They were already the main
  process's decision point, but the list itself lived in the interface's memory
  and travelled over the bridge at start-up — so the window between launch and
  the first request could enforce a different list than the one configured.
  The rules are now stored with the rest of the configuration, read from there
  at start-up, and written through one channel that answers with the list it
  actually applied. A request that holds no usable rule is refused and the
  previous rules stay in force — the interface is then told what is in force,
  so it can never show a rule that is not being enforced.
- **A configuration saved from the settings no longer carries the permission
  rules.** They have a single write path, which also updates the running
  process; a generic save would have stored a list the running process was
  not enforcing.

### Fixed

- **Images a tool returned now reach the exported chat.** A tool that produced
  a screenshot or a picture had it shown in the conversation, but the Markdown,
  Word and PDF export left it out — the export held its own copy of the
  message format, which did not mention images. Both now render them, as
  inline images or as a placeholder, following the same choice as for attached
  images.

- **The exported chat no longer embeds an image it should not.** An image is
  embedded only when its type is a known picture format, its bytes match that
  type and it is small enough; everything else becomes a placeholder. Before,
  the Markdown export embedded whatever it was given, including a picture
  mislabelled as one, and a stored message with a broken image could abort the
  whole export.

### Upgrade notes

- **A legacy Ollama configuration is no longer copied onto the Ollama provider
  automatically.** Before, a configuration that still pointed a custom OpenAI
  endpoint at a local Ollama server (`localhost:11434`) also got a ready-made
  Ollama entry in the provider list. That entry is gone; the active custom
  endpoint is untouched and keeps working. Anyone who wants to switch to the
  Ollama provider fills in the address once.

## [1.6.0] - 2026-10-31

### Added

- **Places where secrets are kept now always ask, on every installation.** Reading was
  free: the `read` tool ran without a prompt anywhere, so a web page that misled the
  agent could have it read a private key and send it out with no question at any step.
  Now `read`, and any bash command that names one of these places, asks first:
  `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.kube`, `~/.netrc`, `~/.npmrc`, `~/.pypirc`,
  `~/.config/gcloud`, `~/.config/gh`, `~/.docker/config.json`, `~/Library/Keychains`, and
  `.env` files anywhere (templates such as `.env.example` do not ask). "Allow always" does
  not cover them. The list is in the code, so it also reaches installations that keep
  their own lists. On one developer's month of real calls it asked about 0 of 304 reads
  and 3 of 2350 bash commands. The standalone `pi` extension gets the same check once it
  is configured, for `grep`, `find` and `ls` as well.

  This is not a sandbox: it cannot see what a script opens on its own, a name built when
  the command runs, or a search from a folder above such as `find ~ -name credentials`.
  `BASH_COMMAND_RESTRICTIONS.md` lists what it does not see.

### Fixed

- **The approvals page in the docs said all file work is confined to the workspace.** It
  is not: the agent could always read outside it. The page now says what asks and what
  does not.

## [1.5.1] - 2026-10-31

### Changed

- **A new install's denylist grows from 52 to 73 patterns.** The agent now also asks
  before `mv`, `unlink`, `find -delete` and `rsync`; before `git restore`,
  `git checkout --`, `git branch -D`, `git stash drop` and `git -C`; before `eval`,
  `osascript`, `bash -lc` and `sh -ec`; before `npx` and `uvx`; before `crontab`,
  `defaults write`, `tccutil` and `nvram`; and before reading a password from the
  macOS keychain. On 2350 real commands the share that asks went from 9.8% to 10.9%.
  Existing installations keep the lists they already have.
- **A stricter trust list is now written down as a ready-made recipe.** With it, whatever
  is not on the list asks. It is in `BASH_COMMAND_RESTRICTIONS.md` and is not the default:
  on the same commands it asked about 45% of them, a bundled skill's script included.

### Security

- **Quotes and backslashes no longer hide a command from the denylist.** The denylist
  compared its patterns with the command as written, while the shell runs it with the
  quotes and escapes removed. So `r''m x`, `s\udo ls`, `git "push"` and `git  push` (two
  spaces) were not seen as `rm`, `sudo` and `git push`, and ran without a prompt wherever
  the trust list let them. Patterns are now also checked against the command as the shell
  reads it. This can only add a prompt, never remove one; on 2350 real commands it added
  none. It closes this one gap: with `*` in the trust list the denylist still cannot see
  inside `python3 -c '…'` or a script, and `BASH_COMMAND_RESTRICTIONS.md` now says so
  plainly.

### Fixed

- **`BASH_COMMAND_RESTRICTIONS.md` described two behaviours wrongly.** `cat x | sh` does
  not ask regardless of the trust list — with `*` it runs without a prompt. And "Allow
  always" does not let unrelated bash commands through while either list has an entry:
  they keep asking. With both lists empty it lets every bash command through for the
  rest of the session, which the document did not say.

## [1.5.0] - 2026-10-24

### Changed

- **A new install starts with sensible bash permissions instead of none.** The trust
  list, the denylist and the trusted directories in Settings → Bash Commands were
  empty on a fresh install, which meant the agent asked about every single shell
  command and nothing was protected by default. A new install now starts with the
  trust list set to `*`, a denylist of 52 patterns for the usual destructive
  commands (`sudo`, `rm`, `git push`, `--force`, `chmod`, `npm install`, `curl`,
  `wget`, inline shells, and the Windows equivalents), and the workspace plus
  `/tmp` and `~/tmp` as trusted directories. In practice the agent now runs
  ordinary commands without a question, while anything destructive, anything
  that writes outside those directories, and anything it cannot check safely
  still asks first.
  Existing installations keep the lists they already have — the shipped
  defaults only fill in a fresh install, so nothing changes without being
  asked.

## [1.4.1] - 2026-10-23

### Changed

- **The "Response time" line shows once, under the final answer.** Every message of the
  agent — each thinking step and each tool call — had its own line, so a task with several
  steps showed a column of times between the steps. Now only the final answer of a task
  has the line, and it appears when the task is finished. It is still how long the model
  took for that last message; the time of the whole request is still shown by the counter
  at the bottom of the chat.

## [1.4.0] - 2026-10-23

### Changed

- **The model lists in Settings are up to date.** The model pickers (Settings → Model
  Sets and Settings → Providers) are filled from the model catalogue that ships with the
  agent SDK, and that catalogue is a snapshot taken when the SDK is released. The SDK was
  updated to version 1.4.0, so the pickers now show the models published since the last
  update — including OpenRouter models such as `deepseek/deepseek-v4.1-flash-1017`, which
  could not be picked before. A model that is in the catalogue also brings its own
  reasoning ("thinking") levels, so the level selector now offers what the model
  supports instead of reporting none.
- **The agent SDK was updated from 1.3.0 to 1.4.0.** No behaviour of the app changed
  because of it; what it brings is a whitespace-only tool result no longer failing a
  request, and the built-in search no longer turning a regular expression into a plain
  text search when the environment points it at a search configuration.

### Fixed

- **A model outside the short list opens in the picker again.** The model pickers show
  the provider's whole list, but the app decided from a short hand-written list whether a
  saved model was "selected" or "typed in". Every model outside that short list opened as
  a plain text field, and for the cloud providers there was no button to go back to the
  list. The saved model is now recognised from the list the picker shows; the model id and
  the model itself are unchanged.
- **Compaction summaries are no longer capped by the reserved tokens.** A long reasoning
  trace could make a summary fail with "generation hit the token cap"; summaries now use
  the model's own output limit.

## [1.3.3] - 2026-10-22

### Changed

- **Messages fade out above the message box instead of ending at a line.** The list of
  messages was cut off at a thin line above the box, often through the middle of a line
  of text. Now the line is gone, and text scrolling past that point fades away before it
  reaches the box. Scrolling and selecting text work there as before.

### Fixed

- **The backup check of the skills folder sees linked skills.** When the app cannot watch
  the skills folder, it checks the folder every three seconds instead. That check counted
  only real folders, but the skills folder is mostly links (to `~/.claude/skills` and to
  the app's built-in skills), so it never noticed a skill being added, removed or edited.
  It now follows the links and skips a broken or looping one.

## [1.3.2] - 2026-10-22

### Changed

- **The message box in an open chat gives the text its full width.** The text shared one
  row with the attach button, the config set list and the Stop and Send buttons, so on a
  narrow window a message wrapped in less than half of the box, with empty space beside
  it. Now the text runs across the whole box and the controls sit on a row below it, as
  on the start screen. Pointing at the config set list shows its name, as it does there.

## [1.3.1] - 2026-10-22

### Added

- **Install a plugin straight from GitHub.** Settings → Skills → **Install from GitHub**
  takes a repository link — `https://github.com/owner/repo`, a link to one plugin's folder
  (`…/tree/main/plugins/name`), a branch or tag, or just `owner/repo`. It works for a
  repository that is a plugin, and for a plugin marketplace that keeps one plugin in the
  same repository, such as `coreyhaines31/marketingskills`. A marketplace with several
  plugins names them, so you can link the folder of the one you want. Public repositories
  only.
- **Update from GitHub.** A plugin installed this way shows its repository, branch and
  commit, and an **Update from GitHub** button. Update downloads nothing when there is no
  newer commit; otherwise it installs the new one and keeps the plugin's switches as you
  set them. Components that appear for the first time start with the install defaults, so
  new hooks and MCP stay off.

### Changed

- **Symbolic links in a plugin archive are skipped instead of failing the install.** An
  archive with a link — the GitHub download of `marketingskills` has one, `CLAUDE.md` —
  was refused as a whole. Now the link is left out (never created, never followed) and the
  success message names it.

### Fixed

- **Importing a large plugin archive no longer hangs.** The archive reader stopped for good
  on any file inside that was more than about 64 KB compressed, so the install spinner in
  Settings → Skills never ended. Small plugins never hit it; a repository such as
  `anthropics/claude-code` (a 1 MB changelog) always did. The reader is updated, and an
  archive that still does not finish unpacking within five minutes now fails with an
  error instead of waiting for ever.

## [1.3.0] - 2026-10-21

### Added

- **Tool cards show how long the tool ran**, and each model reply shows how long it took
  ("Response time: 4.1s"). Both times are measured by pi itself and kept with the chat, so
  they are still there after a restart. Chat exports with timestamps now include the
  reply time as well.

### Changed

- **Updated the pi SDK from 0.87.1 to 1.3.0** (`@earendil-works/pi-ai` and
  `@earendil-works/pi-coding-agent`), twelve releases. New models become selectable —
  Claude Haiku 5.5 and Sonnet 5.5, GPT-6.1 Sol, Gemini 4 Argon — and more temporary
  provider errors are retried by themselves, including during context compaction. When the
  model is switched mid-conversation, the new model no longer sees the previous model's
  reasoning as plain text. The app's own `openai` (now 7.19.0) and `@anthropic-ai/sdk`
  (now 0.129.0) are pinned to the versions pi uses, because the built app hands pi the
  app's copies; until now the Anthropic one was 0.92.0 against pi's 0.124.0.
- **Kimi (Moonshot) follows pi to OpenAI-compatible Chat Completions** at
  `https://api.kimi.com/coding/v1`. "Diagnose connection" for Kimi uses that protocol
  too, and the ready-made Kimi setup suggests the new address; the old `/coding` address
  is still recognised.
- **An error reported by an MCP server is shown as an error.** When a server answers with
  an error result, the tool card turns red and the model is told the call failed, instead
  of reading the error text as a successful result. Tool timeouts, which already said
  "failed", are now marked as errors too.

### Removed

- **The `cowork-memory` built-in skill.** It kept notes as markdown files through Python
  scripts, from before the app had its own memory. It was meant to step in only while
  in-app memory was off, but the agent was given it all the time. Notes saved with it stay
  in the app's `memory` folder; the agent no longer reads them. "Disable Memory" in
  Settings → Memory still turns the in-app memory off — the agent then has no long-term
  memory. The "Skill fallback" line in the memory panel is gone with it.
- Azure OpenAI and TypeSafe no longer turn up on the Providers tab after the update:
  Azure (renamed by pi) needs a resource address the tab cannot take, and TypeSafe has no
  chat models.
- The app's own guard that trimmed old messages from a request mid-way through a tool loop
  is gone. It hooked a field pi does not have, so it never ran; pi compacts the context
  before each further model call instead.

### Fixed

- **Turning a skill off for a session, or in a workspace profile, now takes effect.** The
  agent engine also read the app's skill folder by itself and loaded every skill in it, so
  the skill stayed available to the agent. Now only the skills the app hands over load.
- **A skill disabled in Settings → Skills (Conflict Resolution) no longer reaches the agent.**
  A disabled built-in skill was still loaded from the app's own skills folder, and a
  disabled skill from a custom skills folder from that folder. Chats that are already
  open drop the skill with their next message.
- **Turning an MCP server off for a chat takes effect in that chat.** The agent of an
  open chat kept calling the server's tools until the app happened to restart its
  session, and a server turned on did not appear there; the same held for the
  workspace's saved setup and for servers added or removed in the settings. Now a
  server turned off is withdrawn from the next step without losing the conversation,
  and one turned on is brought in. The list of servers the agent is told about now
  leaves out the ones switched off for the chat.
- **The Disable button on a skill card works.** It only changed what the card showed: the
  agent kept the skill, and after a restart every skill was on again. It now saves the
  skill as disabled — the same setting as Disable in Conflict Resolution, and both places
  show it — so the agent stops using it, including in chats that are already open.
- Skills in your home folder's `~/.agents/skills` are no longer added to every chat on their
  own, past the app's skill settings. To use one, link it into `~/.claude/skills`, where the
  app manages it — Settings → Skills, Conflict Resolution and disabling then apply to it.

### Security

- **A workspace can no longer run code inside the app.** When a chat started, the agent
  engine (pi) treated the open folder as trusted, so an extension in its `.pi/extensions`
  folder could be loaded into the app itself — before any permission prompt — and packages
  listed in a `.pi/settings.json` there could be installed with npm. That folder's
  `.pi/SYSTEM.md` could replace the system prompt, and its `.pi/skills` and `.agents/skills`
  were added as skills. None of this is read any more. The workspace's own `.skills` and
  `skills` folders, which the app manages, still work.

## [1.1.0] - 2026-10-18

### Changed

- **Built on Electron 44**, up from 41, whose security support ended in August: current
  Chromium and Node.js security fixes again.
- **macOS 13 (Ventura) or later is now required.** Electron no longer supports macOS 12.
- **The macOS app is signed** with the project's own certificate. Notifications now appear
  on macOS, and the screen-recording and accessibility permissions you grant are kept
  across updates. This version asks for them once more. A downloaded copy is still not
  notarized by Apple: open it the first time via System Settings → Privacy & Security →
  Open Anyway.
- **PDF exports have wider margins:** 2 cm at the sides and 1.5 cm at the top and bottom,
  instead of 1 cm all round.
- File dialogs reopen in the folder you last picked from, instead of always starting in
  Downloads.
- The app is smaller: about 35 MB less on disk.
- For developers: no native rebuild step any more — the SQLite module ships one prebuilt
  binary that both the tests and the app load.

### Fixed

- **Quitting from the menu or the Dock works on the first try** and shuts down cleanly.
  Before, the first quit could leave the app running, and the shutdown of MCP servers,
  remote channels and sandboxes never ran.
- The Copy button reports success only once the text is on the clipboard.

### Security

- Dependency updates clear nine `npm audit` findings, one of them rated critical. None was
  reachable the way the app uses those packages. What remains, and why, is listed in
  `docs/dependency-tiers.md`.

## [1.0.12] - 2026-10-18

### Fixed

- **Prices no longer turn into garbled text.** When a reply mentioned two dollar amounts
  in one paragraph — "$4.99 … Plus $4.99" — the dollar signs vanished, the words between
  them ran together without spaces, and the passage showed up three times. The text was
  taken for a formula. Prices now stay ordinary text, in chats from earlier versions too.
- **Formulas show once.** Every formula in a reply was displayed three times, twice with
  its spaces removed. It now appears once, in the formula font. The model's thinking gets
  the same treatment, and formulas written as `\(…\)` are now recognised there as well.

## [1.0.11] - 2026-10-08

### Fixed

- **Attached pictures reach the model again.** Since 1.0.8 every picture attached to a
  message was dropped before the request was sent, and the model answered from the text
  alone. Pictures the agent opens from disk were dropped the same way. The library that
  prepares a picture for sending could not find one of its own files in the built app.
- When a picture still cannot be sent, the chat now says so in a warning under your
  message. Before, the only sign was the model replying that it saw no picture.
- The app package no longer carries files left over from earlier builds — close to 2 GB
  of them in 1.0.10.

## [1.0.10] - 2026-10-07

### Changed

- **The first-run setup is two steps.** The dialog opened from the "Open API Settings" notice
  when nothing is set up yet now asks for one thing at a time: a provider and its key — any
  provider the app lists, or a custom endpoint, with the connection check the Providers tab
  has — then the model. Each step is saved on its own, so closing after the first keeps the
  key. Enter goes on, Escape closes it.
- When the active config set has no key but another one is usable, that notice opens
  Settings → Model Sets instead.

## [1.0.9] - 2026-10-06

### Changed

- **Where API keys are stored.** Keys and base URLs are now kept once per provider, and
  custom endpoints as a list of their own, instead of inside each config set. Existing
  settings are converted on the first start; config sets, their names, models and thinking
  levels are kept as they are. Where two config sets held different keys for the same
  provider, one key is kept — the active set's first.
  The conversion is one-way: if an older version of the app (1.0.8 or earlier) is started
  afterwards, it will not find the keys, and they have to be entered again there.
- **Settings → API Settings is now two tabs.** _Providers_ is where keys are entered: your
  custom endpoints as a list, each with a name of its own, and the key of every catalog
  provider. _Model Sets_ is where a config set chooses what it runs on — any provider, or
  one of your custom endpoints by name — and which model. Two custom endpoints can now be
  told apart and chosen between; before, both were just "Custom". An endpoint shows which
  config sets use it and cannot be deleted while one does.
- **A key can be tried before it is saved.** Both dialogs on the Providers tab have a
  connection check that runs against what is typed, saved or not, and says which model it
  tries. The custom-endpoint dialog has the ready-made setups and the hints under protocol
  and address again; an address that belongs to a provider the app lists itself —
  OpenRouter, Ollama, Gemini, Kimi Coding — is pointed at that provider's own entry. The
  Ollama dialog can find a server on this computer. Enter saves a dialog.
- **A key that was not kept is shown.** Where the conversion kept one key out of several
  (see above), the Providers tab says so on that provider or endpoint and names the config
  sets that had a different one. Saving the entry again confirms the key it has.
- **Config-set pickers show the model.** In the chat header and on the welcome screen a
  config set is listed as "name · model".
- Two custom endpoints on one host — a local gateway reached through two protocols — no
  longer get the same default name: the second is named with its protocol, for example
  `127.0.0.1:9000 (OpenAI)`. Names that already exist are not changed.

### Fixed

- An edit to the **Context window** or **Max output tokens** field in Settings → API now
  counts as an unsaved change. Before, a form that differed only there looked saved, so
  switching to another config set dropped the edit without asking.
- A config set on OpenRouter that still held a Claude model id in an older spelling
  (`anthropic/claude-sonnet-4-5`) is now stored in the current one (`…-4.5`), so a chat runs
  on the id that Settings shows. An id that ends in a date (`…-4-20250514`) is left as typed;
  before, opening Settings rewrote it.

## [1.0.8] - 2026-10-05

### Added

- **Trusted directories.** Settings → Bash Commands has a third list: the directories the
  agent may write to without being asked (for example `./` for the session's workspace, and
  `/tmp`). A write inside them runs; a write anywhere else asks. It covers the `write` and
  `edit` tools and the places a shell command visibly writes — output redirections and `tee`.
  For shell commands it only adds a condition: a command still has to pass the trusted and
  denied lists. Empty list = off, which is the default. The same setting works in the
  standalone `pi` extension (`trustedDirectories` in `bash-restrictions.json`), where
  `write` and `edit` otherwise run with no prompt at all.
  This is a check of visible writes, **not a sandbox**: what a program writes on its own
  cannot be seen. The home directory and the file-system root are not accepted as entries,
  and the permission settings files themselves always ask.
- The approval dialog now says **why** it appeared: which denied word matched, which part of
  the command is not on the trust list, what syntax could not be checked, or which path lies
  outside the trusted directories.

### Changed

- **Updated the pi SDK from 0.85.1 to 0.87.1** (`@earendil-works/pi-ai` and
  `@earendil-works/pi-coding-agent`), six releases. No source change was required. The
  practical gain is model coverage: Claude Opus 5.5, GPT-6 Sol and GPT-6 Luna become
  selectable on the providers that carry them, Anthropic's Opus 5.5 with adaptive thinking
  and a 1M context window, and new xAI sessions now default to Grok 4.7.
  Six breaking changes ship in this range and none reaches this app, because all of them
  land on surfaces it does not use: the removed `shouldStopAfterTurn` agent option, the
  `ContextEditEntry` addition to the `SessionEntry` union, the expanded `TurnEndEvent` and
  `ExtensionEvent` unions, `user_bash` failing closed, the custom-provider switch from
  `Context` to `TranscriptContext`, and the narrowing of `ToolCall.arguments` /
  `ToolResultMessage.details` to JSON-compatible values. This app imports only
  `SessionManager`, `ModelRuntime`, `ToolDefinition`, `completeSimple` and a handful of
  types, and registers no extensions or custom providers.
  One change does touch a boundary this app depends on and was re-verified rather than
  assumed: 0.87.0 made `SessionManager` canonical for provider context, but
  `SessionManager.inMemory()` keeps its signature and merely gained an optional third
  `entries` parameter, so pi sessions still stay out of `~/.pi/agent/sessions/` and the app's
  own history remains authoritative. The thinking-level clamp that mirrors pi's algorithm was
  re-checked line by line against the new build and still matches.

- **Multi-line shell commands no longer prompt just for being multi-line.** A line break now
  separates commands exactly like `;`, and each one is checked against the lists on its own.
  A here-document (`python3 - <<'PY' … PY`) is read as data for its command; the denied list
  is still matched against its text. The old unconditional prompt added no protection — the
  same commands written on one line already went through the normal checks. A few multi-line
  shapes still ask: a here-document with no terminator, a `$(...)` in a here-document whose
  delimiter is not quoted, and a `#` comment that starts in the middle of a line. If you
  relied on "multi-line always asks" as a safety net with a broad trust list, add the
  commands you care about to the denied list.

### Security

- Cleared 7 of 13 reported dependency vulnerabilities: `electron` 41.3.0 → 41.10.7 (patch
  releases only — fixes, no breaking changes), `@vitest/coverage-v8` 4.1.0 → 4.1.11 (pulls
  `vitest` to the same, closing a path-traversal issue in the test mocker),
  `@turbodocx/html-to-docx` 1.22.0 → 1.22.2 (drops `image-size` for `probe-image-size`
  outright), and a `sharp` override to 0.35.4, which `@huggingface/transformers` cannot
  request itself because it pins `^0.34.5`.
- **`allowScripts` must be updated whenever those packages move.** It keys on exact
  versions, so bumping `electron` silently blocked its postinstall and left the binary
  undownloaded — the app would not start. `npm rebuild <pkg>` is then needed, since a plain
  `npm install` will not re-run an install script for an already-unpacked package. The same
  applies to `sharp`, `better-sqlite3`, `onnxruntime-node`, `esbuild` and `protobufjs`.
  A pre-existing mismatch was fixed at the same time: `protobufjs` was allowed at 7.6.1 while
  7.6.6 was installed, so its postinstall had been blocked.
- Two shapes that bash runs as commands were being read as harmless arithmetic and now
  ask: `$((cmd) | other)` — a command substitution — and `((cmd); other)` — a subshell.
  Arithmetic is still allowed, but only when it really closes with `))`. Also now asking:
  `cmd >1&`, where a background `&` hid behind a redirection target, and any command that
  uses `$'…'` or `$"…"` quoting — the shell rewrites those strings before running the
  command, so their text cannot be checked as written.
- **Do not run `npm audit fix --force` here.** The six remaining advisories have no real fix,
  and every remedy npm proposes is a downgrade that either fixes nothing or costs a feature:
  `ngrok@4.3.3` depends on the same vulnerable `extract-zip@^2.0.1` and `uuid@^7||^8` as the
  version in use, and the `adm-zip` remedy is a rollback of `@huggingface/transformers` from
  4.2.0 to 3.8.1, which would undo local embeddings. Both remaining paths are narrow:
  `extract-zip` runs only when ngrok first downloads its binary, and `adm-zip` only from
  onnxruntime-node's install script — neither during normal operation.

## [1.0.7] - 2026-09-09

### Changed

- Uplifted `@earendil-works/pi-ai` and `@earendil-works/pi-coding-agent` from **0.82.0 to
  0.85.1**, nine releases. No source change was needed: the two breaking changes in the
  range do not reach this app. 0.84.0's removal of the cumulative `message` and
  `assistantMessageEvent.partial` fields applies only to the JSON and RPC wire protocols,
  and this app subscribes to session events in-process, where both fields remain; 0.83.0's
  TypeBox 1.3.7 upgrade removed no API this app uses. `typecheck` is clean and all 3141
  tests pass. Note for anything reading the SDK version: 0.85.1 no longer exports the
  `./package.json` subpath, so that path must be read from disk rather than required.
  Pin **0.85.1, not 0.85.0** — 0.85.0 shipped broken SDK imports.
- The skills shipped with the app now live in `resources/skills/` instead of `.claude/skills/`.
  That directory belongs to Claude Code, which loaded the app's own product content as if it
  were tooling for working on the repository — `skill-creator`, for one, appeared twice. The
  new location sits next to the other things bundled into the build (`resources/node`,
  `resources/python`, `resources/tools`). **Installed copies are unaffected**: the packaged
  layout is still `<Resources>/skills`, and the `.builtin-hash` stamps and `.user-modified`
  markers under the user data directory keep working, since no skill content changed.
- Four copies of the built-in-skills directory lookup were replaced by one
  (`src/main/skills/builtin-skills-path.ts`). The candidate each copy labelled "development"
  resolved to the parent of the project directory and never matched; the fallbacks reading
  from inside `app.asar` are gone with it, as nothing has been packaged that way since skills
  moved to `extraResources`. The two branches that copied a skill instead of linking it when
  the source sat inside the archive went the same way — they could no longer be reached, and
  the comment beside one of them claimed the link was made only during development, when in
  fact installed builds link too.

## [1.0.6] - 2026-07-22

### Added

- Settings → Memory now reports **embedding coverage** — how many stored chunks actually
  carry a vector. A chunk without one is found by keyword but not by meaning, and until now
  nothing said so: the page reported successful ingestion, which was true and beside the
  point. The card turns amber when records are missing vectors and red, with the reason,
  when an embedding call failed.
- **Backfill embeddings**, an action on that card, computes the missing vectors for records
  already in the database. Unlike **Rebuild all** it runs no LLM extraction and deletes
  nothing — the text a vector is built from is already stored, so only the embedding calls
  are needed. It also picks up records whose vectors came from a previously-configured
  model. Progress is reported per record, and an interrupted run resumes where it stopped.
  The prompts that appear after changing the embedding provider or model now offer this
  instead of a full rebuild — a model change invalidates the vectors, not the summaries.

### Changed

- Experience memory now lives in a SQLite database (`memory.db`) instead of a single
  `experience_memory.json`. The JSON store rewrote the whole file on every ingested session
  and re-parsed it in full on every read, both scaling with total size; at the observed
  growth (~24 MB in a month) that meant a multi-hundred-millisecond main-process stall per
  ingest and a ~1 s parse per read. Reads are now indexed queries and writes are row-level
  upserts. **Migration is automatic and requires no action**: on first launch the JSON is
  copied across in a single transaction and then renamed to `experience_memory.json.bak`,
  which is retained as a rollback artefact. Nothing is deleted. Core memory and session
  state stay JSON by design — they are small enough that indexing buys nothing.
- Rebuilding memory for a workspace is now crash-safe. It clears and re-ingests inside one
  transaction, so an interrupted rebuild can no longer leave a workspace cleared but not
  repopulated.
- Settings → Memory: "Raw File Viewer" is now "Memory Storage". `memory.db` is binary, so
  selecting it shows a status card — schema version, journal mode, size, session/chunk
  counts, embedding model and dimension, integrity check, and a per-workspace breakdown —
  with **Export JSON** and **Vacuum** actions. Export produces a full-fidelity backup in the
  original `{ sessions, chunks }` shape, preserving the raw-inspection capability the JSON
  file used to provide. The other entries are still JSON and open in the raw viewer.
- Memory search no longer decodes embeddings or conversation transcripts it never uses.
  Keyword search over past sessions read every stored embedding and full transcript in order
  to score text; workspace scoping is now applied in SQL rather than in JS.
- Recall no longer parses every stored transcript on each query. Transcripts are the largest
  data in the store and were parsed in full to populate just the top few results; they are
  now fetched only for the sessions that actually rank, bounding the cost by the result count
  rather than by store size. This runs on every prompt, so the saving is in the latency budget
  of each message.

### Fixed

- Embeddings are no longer skipped because of which **chat** provider happens to be selected.
  The embedding path checked the provider against a fixed list of the six original built-in
  providers; once native catalog providers (minimax, zai, deepseek and the rest) were added,
  any of them being active caused embeddings to be silently abandoned and the chunk stored
  without a vector. A configuration that names its own embedding endpoint and model is now
  honoured regardless of the active chat provider — it does not depend on it — and every
  other case is judged by the provider's actual API protocol rather than by its name.
  A provider that genuinely cannot embed now says so instead of failing quietly.
- Settings → Memory refreshes its counters when the tab is reopened. Previously the page
  read them once and kept showing that snapshot for as long as Settings stayed open.
- Changing the embedding model no longer silently degrades search results. Similarity is
  only meaningful within one model's embedding space, so previously a model switch left
  stored vectors being compared against queries from a different space — returning noise
  ranked as though it were relevant. The mismatch is now detected and retrieval falls back
  to keyword-only until the vectors are recomputed, with a prompt offering to do so.

## [1.0.5] - 2026-07-20

### Added

- HTTP proxy setting for routing model API requests through a corporate/egress proxy
  (Settings → API), alongside a refreshed curated model list.
- Single searchable provider and model pickers in Settings → API, backed by the live
  pi-ai registry (replaces the split featured/catalog pickers).
- Compaction estimate in the Context Panel, surfacing when the conversation is
  approaching the auto-compaction threshold (pi SDK 0.80 adoption).
- Per-model thinking level selector in Settings → API, replacing the "Enable
  thinking" on/off checkbox. The offered levels now come straight from pi-ai's
  per-model capability tables (`getSupportedThinkingLevels`), so each model
  shows only the reasoning levels it actually supports (e.g. Sonnet 4.6 hides
  `xhigh`, GLM-5.2 collapses `low`/`medium` into `high`, MiniMax is
  budget-only) and follows pi's updates automatically. Existing `enableThinking`
  settings migrate losslessly (`true → medium`, `false → off`); the stored value
  stays unclamped so switching models never erases the preference. Models reached
  through a Custom endpoint are now detected as reasoning-capable when pi knows
  the model under any provider (previously only OpenAI/Anthropic/Google were
  consulted, so e.g. MiniMax-M3 and z-ai/glm-5.1 were reported as non-reasoning).

### Changed

- Uplifted `@earendil-works/pi-ai` and `@earendil-works/pi-coding-agent` from 0.80.3 to 0.80.10.
- The SDK's `ModelThinkingLevel` type now flows through the config layer,
  agent-runner, IPC, and the Settings UI (previously adopted as an internal
  type only).

### Fixed

- Corrected OpenRouter Anthropic model slugs to the dot form so those models resolve.
- Native provider profiles now persist without crashing `config.save`.
- Native model diagnostics now probe each provider against its own registry endpoint
  instead of defaulting to the OpenAI endpoint.

### Removed

- Removed the prompt-cache hit (CH) chip from the Context Panel — it was buggy and
  redundant next to the Context Usage readout.

## [1.0.4] - 2026-07-06

### Added

- Native provider catalog: z.ai, MiniMax, Kimi, DeepSeek, Groq, xAI and other pi-ai
  first-class providers are now selectable in Settings → API, driven by a data-driven
  projection of the SDK registry (real pricing, context windows, base URLs, and
  provider-specific streaming quirks) behind a searchable model picker. The Custom
  entry remains as the escape hatch. Existing config sets load and behave identically.
- Local embedding hardening: exponential backoff, retry, and warm-up-on-select for
  first-use model downloads; embedding-model validation that blocks chat models and
  warns on misconfiguration; EmbeddingGemma query/document prefixes for better
  retrieval quality; and a "Rebuild now" prompt when the on-disk index format is stale.
- Chat input now refocuses when you start typing outside an editable field.

### Changed

- Uplifted `@earendil-works/pi-ai` and `@earendil-works/pi-coding-agent` from 0.80.2 to 0.80.3.
- Renamed internal `OPEN_COWORK_*` environment variables to `SQOWE_PILOT_*` (rebrand cleanup).

### Fixed

- Externalized `onnxruntime-node` and `sharp` in the build so local embeddings load
  correctly in the packaged app.
- Native provider catalog is now warmed at startup, fixing cold-start routing.

## [1.0.3] - 2026-07-04

### Added

- Local ONNX embedding provider for memory, running fully offline in-process
  (EmbeddingGemma-300M via transformers.js) — the default for new installs, with no
  Python and no API key required.
- Settings UI to select the local embedding provider and model.

## [1.0.2] - 2026-07-02

### Added

- Priority-based workspace-instructions auto-discovery: instead of picking one exact
  filename, the app scans the working directory for a fixed candidate set
  (`CLAUDE.md`, `AGENTS.md`, `.cowork/instructions.md`, `memory.md`, `instructions.md`)
  and injects the first one that exists, in a user-reorderable priority order.
- Animated "agent is working" indicator in the chat input.

### Fixed

- Workspace-instructions migration now reads the decrypted config store.
- Workspace-instructions badge no longer shows a phantom filename when no instructions
  file is found.
- Hungarian and Russian Electron locales are retained during the after-pack cleanup.

## [1.0.1] - 2026-07-01

### Added

- Right-click "Copy" context menu for arbitrary text selections in the chat window.
- Chat export to DOCX and PDF, with format chosen via the save dialog's file-type
  filter (format-as-parameter, no new menu items).

### Fixed

- Skill conflict config and orphan dismissals now persist via `ConfigStore.update`.

## [1.0.0] - 2026-06-25

> Fresh product identity after the **Open Cowork → Sqowe Pilot** rebrand — a deliberate
> version reset and clean break from the `3.3.0-sqowe.N` fork series. Entries below this
> point document the prior Open Cowork lineage under its original versioning.

### Changed

- Rebranded the product to **Sqowe Pilot**: application identity (`appId com.sqowe.pilot`),
  packaging (`productName`, DMG, copyright), runtime strings, documentation, and the
  repository home (`github.com/sqowe/pilot`).

### Added

- First-launch data migration: existing users' data is copied losslessly from the legacy
  `<appData>/open-cowork` directory to `<appData>/sqowe-pilot`, including the encrypted
  config (decrypts transparently — encryption seeds are unchanged). The migration is
  fork-fingerprint gated, copy-not-move, and idempotent via a `.brand` marker.

### Removed

- Dead upstream GitHub automation (Codex PR/issue bots, Homebrew tap workflow), the
  bundled marketing website, and the Chinese README.

## [3.3.0-sqowe.8] - 2026-06-04

### Changed

- Updated default system prompt sections to Sqowe Pilot identity with expanded behavioral rules and tool-routing policies
- Uplifted `@earendil-works/pi-ai` and `@earendil-works/pi-coding-agent` from 0.78.0 to 0.78.1

## [3.3.0-sqowe.7] - 2026-05-27

### Added

- Per-server MCP tool permission policies to reduce permission fatigue
  - Server-level default policy: allow-all, allow-reads, ask-all, deny-all
  - Per-tool permission overrides (sparse, exception-based)
  - Workspace-shareable policies via `.cowork/mcp-permissions.json`
  - Progressive trust tracking (suggests auto-allow after 5 manual approvals)
  - Read-only tool classification heuristic (get*\*, list*\_, search\_\_, etc.)
  - Workspace trust boundary (untrusted repos can restrict but not grant)
  - Canonical server-name normalization with collision detection (fail-closed)
  - Runtime validation for workspace policy JSON
  - Settings UI panel with policy selector and per-tool override management
  - Shared classification module (`src/shared/mcp-tool-classification.ts`)
  - 54 new tests for permission resolution, classification, and caching

## [3.3.0-sqowe.6] - 2026-05-17

### Added

- Per-session and per-workspace MCP server toggle for context window optimization
  - Toggle switches in Context Panel to disable/enable MCP servers mid-conversation
  - Session-level overrides are ephemeral (in-memory only, reset on new session)
  - Workspace-level profiles via `.cowork/mcp-servers.json` (committable to git)
  - Three-layer resolution: session override > workspace profile > global config
  - Input validation and bounded state to prevent memory growth
  - 25 new tests for override precedence, validation, and cleanup

## [3.3.0-sqowe.5] - 2026-05-14

### Added

- Configurable permission dialog timeout (Settings → Bash Commands)
  - Default: 300s (was hardcoded 60s). Set to 0 for infinite (no timeout).
- New "System Prompt" settings tab with editable prompt sections
  - Sections stored as files in {userData}/prompts/ (identity, behavioral-rules, citations, tool-routing)
  - Each section can be independently edited, disabled, or reset to default
  - Workspace-level overrides via .cowork/prompts/ (full replace model)
  - Template variables: {{cwd}}, {{project_name}}, {{date}}, {{model}}
  - mtime+size fingerprint cache for efficient change detection

### Changed

- Moved "Workspace instructions file" selector from General to System Prompt tab

## [3.3.0-sqowe.4] - 2026-05-12

### Changed

- Migrate Pi SDK from deprecated `@mariozechner/pi-*` scope to `@earendil-works/pi-*`
- Uplift pi-coding-agent and pi-ai from 0.71.0 to 0.74.0
- Update all source imports, test mocks, and documentation references

## [3.3.0-sqowe.3] - 2026-05-08

### Changed

- Uplift Electron from 35.7.5 to 41.3.0 (Chromium 146, Node 24.14, V8 14.6)
- Update .nvmrc from 22 to 24 to match host environment
- Route renderer clipboard writes through main process IPC (Electron 40+ deprecation)
- Rename readme.md → README.md
- Document native module rebuild step in README and CONTRIBUTING

## [3.3.0-sqowe.2] - 2026-05-05

### Fixed

- Pass user-attached images to pi-coding-agent SDK prompt (images were silently dropped)

## [3.3.0-sqowe.1] - 2026-05-02

Sqowe fork variant based on upstream `3.3.0`. Tracks upstream functionality with fork-specific customizations layered on top. See the [Sqowe-Specific Features](readme.md#sqowe-specific-features) section in the README for details.

## [3.3.0] - 2026-04-18

First stable release of the 3.3.x series. Graduated from 9 beta releases with 30+ commits since beta.9.

### Added

- Pairing mode UI guidance and approval panel for Feishu remote control (#109)
- Official project website with VitePress (#122)
- Codex-powered PR review bot with GPT-5.3-codex (#94)
- Codex issue auto-response workflow (#95)
- Platform-based issue auto-assignment (#96)
- ROADMAP.md with versioned planning (v3.4.0+)
- SEO optimizations — llms.txt, social preview, FAQ
- Dependency management policy in CONTRIBUTING.md

### Fixed

- Feishu DM policy now correctly syncs to gateway auth mode (#107)
- Feishu WebSocket connection failures (#93, #105)
- Screenshot tool results display as images instead of bloating text context (#135, #124)
- GUI tool-result image deduplication via content hashing
- Gemini and other providers: empty probe response handling (#88)
- Model probe error causes now preserved in diagnostics (#121)
- MCP: prefer system npx on Windows (#120)
- Security: zip-slip and path traversal hardening (#139)
- Dark/light theme switching on website
- Outdated model fallbacks updated to current versions (claude-sonnet-4-6, gemini-3-flash-preview, gpt-5.4-mini)

### Changed

- OpenAI model presets updated: gpt-5.4-mini, gpt-5.4-nano, o4-mini (replaced retired gpt-4.1)
- CI: platform builds moved to release-only, smoke tests added
- Dependabot: grouped CI actions, separated production patch/minor, ignored Electron major

### Removed

- Unused credentials store module and Keychain integration (eliminated macOS Keychain popup on startup)

### Contributors

- [@hqhq1025](https://github.com/hqhq1025)
- [@Sun-sunshine06](https://github.com/Sun-sunshine06)
- [@JackXFan](https://github.com/JackXFan)
- [@andoan16](https://github.com/andoan16)

## [3.3.0-beta.8] - 2026-03-29

### Added

- Build verification and post-install reliability checks for Windows and macOS installers
- ~100 test files with coverage thresholds enforced in CI pipeline

### Fixed

- 8 critical + 10 high security findings from Round 3 security audit
- 20 medium-severity hardening fixes across sandbox and MCP modules
- VM sandbox security against command injection and symlink attacks (WSL2 & Lima)
- MCP server staging and lifecycle issues for external tool integration
- Skills ENOTDIR error when built-in skills (PPTX, DOCX, PDF, XLSX) symlink into .asar archive
- Remote gateway null check in `loadPairedUsers` for Feishu/Slack integration
- Scrypt `maxmem` parameter for startup key derivation performance
- CI pipeline stabilization for cross-platform builds

## [3.2.0] - 2026-03-02

### Added

- GUI automation support for Windows desktop applications (computer use with WeChat workflow)
- Drag-and-drop file and image attachments with bubble layout in chat interface

### Changed

- Updated Open Cowork app icons for Windows and macOS packaging (branding refresh)
- Widened chat content area layout for better readability

### Fixed

- Improved `key_press` robustness for GUI automation on Windows and macOS

## [3.1.0] - 2026-02-13

### Added

- Full V2 plugin runtime and management system for custom MCP connectors
- Demo videos showcasing file organization, PPTX generation, XLSX creation, and GUI operation

### Fixed

- Custom Anthropic API timeout handling for Claude model requests
- Agent runner `sdkPlugins` runtime ReferenceError in multi-model configurations
- Hardcoded Chinese text removed from config modal and titlebar (full English/Chinese localization)
- Sensitive log redaction hardened for API keys and credentials
- Packaged app version alignment to 3.0.0 for consistent update detection

## [3.0.0] - 2026-02-08

### Changed

- **Breaking**: Removed proxy layer — all AI model requests now go through Claude Agent SDK directly
- Architecture redesigned to SDK-first approach for better multi-model support (Claude, OpenAI, Gemini, DeepSeek)

### Fixed

- GUI dock click targeting and verification gating for macOS computer use

## [2.0.0] - 2026-01-25

### Changed

- Major architecture overhaul: Electron-based desktop app with React UI, sandbox isolation, and Skills system

## [1.0.0 — Open Cowork] - 2025-12-01

### Added

- Initial release of Open Cowork — open-source AI agent desktop app with one-click install for Windows and macOS

[Unreleased]: https://github.com/sqowe/pilot/compare/v1.7.2...HEAD
[1.7.2]: https://github.com/sqowe/pilot/compare/v1.7.1...v1.7.2
[1.7.1]: https://github.com/sqowe/pilot/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/sqowe/pilot/compare/v1.6.2...v1.7.0
[1.6.2]: https://github.com/sqowe/pilot/compare/v1.6.1...v1.6.2
[1.6.1]: https://github.com/sqowe/pilot/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/sqowe/pilot/compare/v1.5.1...v1.6.0
[1.5.1]: https://github.com/sqowe/pilot/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/sqowe/pilot/compare/v1.4.1...v1.5.0
[1.4.1]: https://github.com/sqowe/pilot/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/sqowe/pilot/compare/v1.3.3...v1.4.0
[1.3.3]: https://github.com/sqowe/pilot/compare/v1.3.2...v1.3.3
[1.3.2]: https://github.com/sqowe/pilot/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/sqowe/pilot/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/sqowe/pilot/compare/v1.1.0...v1.3.0
[1.1.0]: https://github.com/sqowe/pilot/compare/v1.0.12...v1.1.0
[1.0.12]: https://github.com/sqowe/pilot/compare/v1.0.11...v1.0.12
[1.0.11]: https://github.com/sqowe/pilot/compare/v1.0.10...v1.0.11
[1.0.10]: https://github.com/sqowe/pilot/compare/v1.0.9...v1.0.10
[1.0.9]: https://github.com/sqowe/pilot/compare/v1.0.8...v1.0.9
[1.0.8]: https://github.com/sqowe/pilot/compare/v1.0.7...v1.0.8
[1.0.7]: https://github.com/sqowe/pilot/compare/v1.0.6...v1.0.7
[1.0.6]: https://github.com/sqowe/pilot/compare/v1.0.5...v1.0.6
[1.0.5]: https://github.com/sqowe/pilot/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/sqowe/pilot/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/sqowe/pilot/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/sqowe/pilot/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/sqowe/pilot/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/sqowe/pilot/releases/tag/v1.0.0
[3.3.0-sqowe.8]: https://github.com/sqowe/pilot/compare/v3.3.0-sqowe.7...v3.3.0-sqowe.8
[3.3.0-sqowe.7]: https://github.com/sqowe/pilot/compare/v3.3.0-sqowe.6...v3.3.0-sqowe.7
[3.3.0-sqowe.6]: https://github.com/sqowe/pilot/compare/v3.3.0-sqowe.5...v3.3.0-sqowe.6
[3.3.0-sqowe.5]: https://github.com/sqowe/pilot/compare/v3.3.0-sqowe.4...v3.3.0-sqowe.5
[3.3.0-sqowe.4]: https://github.com/sqowe/pilot/compare/v3.3.0-sqowe.3...v3.3.0-sqowe.4
[3.3.0-sqowe.3]: https://github.com/sqowe/pilot/compare/v3.3.0-sqowe.2...v3.3.0-sqowe.3
[3.3.0-sqowe.2]: https://github.com/sqowe/pilot/compare/v3.3.0-sqowe.1...v3.3.0-sqowe.2
[3.3.0-sqowe.1]: https://github.com/sqowe/pilot/compare/v3.3.0...v3.3.0-sqowe.1
[3.3.0-beta.8]: https://github.com/sqowe/pilot/compare/v3.2.0...v3.3.0-beta.8
[3.2.0]: https://github.com/sqowe/pilot/compare/v3.1.0...v3.2.0
[3.1.0]: https://github.com/sqowe/pilot/compare/v3.0.0...v3.1.0
[3.0.0]: https://github.com/sqowe/pilot/compare/v2.0.0...v3.0.0
[2.0.0]: https://github.com/sqowe/pilot/compare/v1.0...v2.0.0
[1.0.0 — Open Cowork]: https://github.com/OpenCoworkAI/open-cowork/releases/tag/v1.0
