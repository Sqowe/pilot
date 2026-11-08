/**
 * @module shared/bash-restrictions/write-zone
 *
 * The trusted-directories check for bash commands: find the places a command
 * VISIBLY writes to and compare them with the write zone.
 *
 * "Visibly" is the limit of this check. It reads output redirections and `tee`
 * operands from the command text and follows plain `cd` steps. What a program
 * writes on its own (`python3 script.py`, `sed -i`, `bash -c '…'`) cannot be
 * seen from the text; that stays under the `denied` list. This is a permission
 * gate, not a sandbox — see docs/design/trusted-directories.md §6 and §11.
 *
 * Everything that cannot be determined asks. Over-reporting costs a prompt;
 * under-reporting would let a write outside the zone through.
 *
 * Node-standalone; NOT renderer-safe (resolves real paths).
 */
import { homedir } from 'node:os';
import {
  classifyAbsolutePath,
  describeWriteZoneReason,
  normalizeWindowsShellPath,
  resolveShellPath,
  type WriteZoneContext,
  type WriteZoneReason,
} from '../path-permissions';
import {
  explainBashPermission,
  type BashAskReason,
  type BashCommandLists,
  type BashDecision,
} from './engine';
import { scanBashCommand, type ScannedWord } from './scan';
import {
  DIRECTORY_VARIABLE_MENTION,
  enterSubCommand,
  isAbsoluteShellPath,
  leaveSubCommand,
  plainLiteral,
  startDirectories,
  unique,
  wordContextFor,
  wordValue,
  type DirectoryWalkOptions,
} from './shell-directories';
import {
  checkBashSecretLocations,
  describeSecretLocationReason,
  type SecretLocationReason,
} from './secret-locations';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Why the write-zone check made a bash command ask. */
export type BashZoneReason = WriteZoneReason | { kind: 'unsupported-syntax'; detail: string };

/** Any reason a bash command asks: the command lists, a secret location, or the write zone. */
export type BashReason = BashAskReason | BashZoneReason | SecretLocationReason;

export interface BashZoneDecision {
  decision: BashDecision;
  reason?: BashReason;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/** Redirection targets that touch no file on disk. */
const HARMLESS_TARGETS: ReadonlySet<string> = new Set(['/dev/null', '/dev/stdout', '/dev/stderr']);

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

/**
 * Check where a bash command visibly writes.
 *
 * Returns the reason the command must ask, or null when the zone is off or
 * nothing visible lands outside it.
 */
export function checkBashWriteZone(command: string, ctx: WriteZoneContext): BashZoneReason | null {
  if (!ctx.zone.enabled || !command) return null;

  const scan = scanBashCommand(command);
  if (scan.unsupported !== null) {
    return { kind: 'unsupported-syntax', detail: scan.unsupported };
  }

  const platform = ctx.platform ?? process.platform;
  const home = ctx.homeDir ?? homedir();
  const variablesReliable = !DIRECTORY_VARIABLE_MENTION.test(command);
  // A CDPATH in the environment can send a relative `cd` somewhere else.
  const cdPathSet = Boolean(process.env.CDPATH);

  const walk: DirectoryWalkOptions = { home, variablesReliable, platform, cdPathSet };
  // Where the shell may be at each sub-command; `possible` null = unknown.
  const directories = startDirectories(ctx.cwd);

  const undetermined = (detail: string): BashZoneReason => ({
    kind: 'write-undetermined',
    detail,
  });

  const checkTarget = (word: ScannedWord | null, shown: string): BashZoneReason | null => {
    if (word === null) return undetermined(`${shown} has no target`);
    const possible = directories.possible;
    const text = wordValue(word, wordContextFor(directories, walk));
    if (text === null || text === '') return undetermined(shown);
    if (HARMLESS_TARGETS.has(text)) return null;

    // On Windows, bash is Git Bash: `/c/x` names a drive, but any other path
    // starting with `/` (`/tmp`, `/etc`, `//server/share`) is mapped by the
    // shell in ways this check cannot reproduce.
    if (platform === 'win32' && text.startsWith('/') && normalizeWindowsShellPath(text) === text) {
      return undetermined(text);
    }

    const absolute = isAbsoluteShellPath(text, platform);
    if (!absolute && possible === null) return undetermined(text);
    const bases = absolute || possible === null ? [''] : possible;
    const candidates = unique(bases.map((base) => resolveShellPath(text, base, { platform })));

    for (const candidate of candidates) {
      const classified = classifyAbsolutePath(candidate, ctx.zone);
      if (classified.zone === 'inside') continue;
      if (classified.zone === 'outside') {
        return { kind: 'write-outside', path: classified.realPath ?? candidate };
      }
      if (classified.zone === 'protected') {
        return { kind: 'write-protected', path: classified.realPath ?? candidate };
      }
      return undetermined(text);
    }
    return null;
  };

  for (const sub of scan.subCommands) {
    enterSubCommand(directories, sub);

    // 1. Output redirections.
    for (const redirect of sub.redirects) {
      if (redirect.kind !== 'out') continue;
      const reason = checkTarget(redirect.target, `the target of ${redirect.operator}`);
      if (reason) return reason;
    }

    // 2. `tee` operands: every non-option word after the word `tee`.
    const literals = sub.words.map(plainLiteral);
    const teeAt = literals.findIndex((text) => text === 'tee' || Boolean(text?.endsWith('/tee')));
    if (teeAt !== -1) {
      let optionsEnded = false;
      for (let w = teeAt + 1; w < sub.words.length; w += 1) {
        const literal = literals[w];
        if (!optionsEnded && literal === '--') {
          optionsEnded = true;
          continue;
        }
        if (!optionsEnded && literal !== null && literal.startsWith('-')) continue;
        const reason = checkTarget(sub.words[w], 'a tee target');
        if (reason) return reason;
      }
    }

    // 3. The effect of this sub-command on the working directory.
    leaveSubCommand(directories, sub, walk);
  }

  return null;
}

/**
 * The full bash decision: the command lists first, then — only when they did
 * not already ask — a place where secrets are kept, then the write zone.
 *
 * The last two can only add an `ask`; they never turn the lists' `ask` into
 * `allow`, and they never make an untrusted command trusted. When both lists
 * are empty the result is `null` (the host's own default applies) unless one of
 * them objects.
 */
export function decideBashWithZone(
  command: string,
  lists: BashCommandLists,
  ctx: WriteZoneContext
): BashZoneDecision {
  const detail = explainBashPermission(command, lists);
  if (detail.decision === 'ask') return detail;
  const secretReason = checkBashSecretLocations(command);
  if (secretReason !== null) return { decision: 'ask', reason: secretReason };
  const zoneReason = checkBashWriteZone(command, ctx);
  if (zoneReason !== null) return { decision: 'ask', reason: zoneReason };
  return detail;
}

/** Human-readable text for any reason a bash command asks, for permission prompts. */
export function describeBashReason(reason: BashReason): string {
  switch (reason.kind) {
    case 'unsupported-syntax':
      return `the command uses ${reason.detail}, which cannot be checked`;
    case 'denied':
      return `matches the denied pattern "${reason.pattern}"`;
    case 'not-trusted': {
      const firstLine = reason.subCommand.split('\n')[0];
      const shown = firstLine.length > 80 ? `${firstLine.slice(0, 80)}…` : firstLine;
      return `not in the trusted list: ${shown}`;
    }
    case 'empty':
      return 'there is nothing to run';
    case 'secret-location':
      return describeSecretLocationReason(reason);
    default:
      return describeWriteZoneReason(reason);
  }
}
