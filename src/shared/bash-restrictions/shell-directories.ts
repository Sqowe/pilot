/**
 * @module shared/bash-restrictions/shell-directories
 *
 * Where a bash command's words lead: the value of a word (`~`, `$HOME`, `$PWD` resolved)
 * and the directories the shell may be in at each sub-command, following plain `cd` steps.
 * Shared by the trusted-directories check (`write-zone.ts`), which needs the targets of
 * visible writes, and the app-data check (`secret-locations.ts`), which needs every path a
 * command names. One copy, so that both follow `cd` the same way.
 *
 * Moved out of `write-zone.ts` unchanged; only the bookkeeping of `possible` / `reached`
 * became `DirectoryState` with `enterSubCommand` / `leaveSubCommand`.
 *
 * Node-standalone; NOT renderer-safe (resolves real paths through `path-permissions`).
 */
import { normalizeWindowsShellPath, resolveShellPath } from '../path-permissions';
import type { ScannedSubCommand, ScannedWord } from './scan';

/** More possible directories than this and the check stops guessing. */
export const MAX_POSSIBLE_DIRECTORIES = 8;

/**
 * The command mentions HOME, PWD, OLDPWD or CDPATH as a bare name (not as
 * `$HOME` / `${HOME}`): it may assign them (`HOME=/etc`, `export HOME`,
 * `read HOME`), after which `~`, `$HOME`, `$PWD` and a relative `cd` no longer
 * mean what they normally do.
 */
export const DIRECTORY_VARIABLE_MENTION =
  /(^|[^A-Za-z0-9_${])(HOME|PWD|OLDPWD|CDPATH)(?![A-Za-z0-9_])/;

export interface WordContext {
  home: string;
  /** False when the command may have changed HOME / PWD itself. */
  variablesReliable: boolean;
  /** The single directory the shell is certainly in, when there is exactly one. */
  currentDirectory: string | null;
}

/** The literal value of a word, or null when it cannot be known from the text. */
export function wordValue(word: ScannedWord, ctx: WordContext): string | null {
  let out = '';
  for (const segment of word.segments) {
    switch (segment.kind) {
      case 'literal':
        out += segment.text;
        break;
      case 'tilde':
        if (!ctx.variablesReliable) return null;
        out += ctx.home;
        break;
      case 'variable':
        if (!ctx.variablesReliable) return null;
        if (segment.name === 'HOME') out += ctx.home;
        else if (segment.name === 'PWD' && ctx.currentDirectory !== null) {
          out += ctx.currentDirectory;
        } else return null;
        break;
      default:
        return null;
    }
  }
  return out;
}

/**
 * The part of a word whose value is known, from its start up to the first part that is not
 * (`../` of `../"$f"`, `/x/` of `/x/$name`) — for a word `wordValue` cannot read whole.
 */
export function wordKnownPrefix(word: ScannedWord, ctx: WordContext): string {
  let out = '';
  for (const segment of word.segments) {
    if (segment.kind === 'literal') {
      out += segment.text;
    } else if (segment.kind === 'tilde' && ctx.variablesReliable) {
      out += ctx.home;
    } else if (segment.kind === 'variable' && ctx.variablesReliable && segment.name === 'HOME') {
      out += ctx.home;
    } else if (
      segment.kind === 'variable' &&
      ctx.variablesReliable &&
      segment.name === 'PWD' &&
      ctx.currentDirectory !== null
    ) {
      out += ctx.currentDirectory;
    } else {
      break;
    }
  }
  return out;
}

/** The word exactly as a plain literal, or null when any part of it is not literal. */
export function plainLiteral(word: ScannedWord): string | null {
  let out = '';
  for (const segment of word.segments) {
    if (segment.kind !== 'literal') return null;
    out += segment.text;
  }
  return out;
}

export function isAbsoluteShellPath(text: string, platform: NodeJS.Platform): boolean {
  if (text.startsWith('/')) return true;
  return platform === 'win32' && (/^[A-Za-z]:[\\/]/.test(text) || text.startsWith('\\\\'));
}

type DirectoryChange = 'none' | 'unknown' | { operand: string | null };

/**
 * What a sub-command does to the shell's working directory.
 *
 *   - `{ operand }` — the plain form `cd [-L|-P] [dir]`; null operand = home. With
 *     `followWrappers`, also `builtin cd …`, `command cd …` and `pushd dir`.
 *   - 'unknown'     — it may change directory in a way that cannot be followed.
 *   - 'none'        — it does not change directory.
 */
function readDirectoryChange(
  whole: ScannedSubCommand,
  ctx: WordContext,
  followWrappers: boolean
): DirectoryChange {
  if (whole.words.length === 0) return 'none';
  const wholeLiterals = whole.words.map(plainLiteral);
  // `builtin cd x` and `command cd x` are `cd x`.
  const wrapped =
    followWrappers &&
    (wholeLiterals[0] === 'builtin' || wholeLiterals[0] === 'command') &&
    wholeLiterals[1] === 'cd';
  const sub: ScannedSubCommand = wrapped ? { ...whole, words: whole.words.slice(1) } : whole;
  const literals = wrapped ? wholeLiterals.slice(1) : wholeLiterals;
  const first = sub.words[0];

  // `pushd dir` moves there like `cd dir`; any other form (`pushd`, `-n`, `+N`) is unknown.
  if (followWrappers && literals[0] === 'pushd') {
    if (sub.words.length !== 2) return 'unknown';
    const operand = wordValue(sub.words[1], ctx);
    if (operand === null || operand === '' || /^[-+]/.test(operand)) return 'unknown';
    return { operand };
  }

  // A command name built from a variable or expansion could be anything, `cd` included.
  if (first.segments.some((s) => s.kind === 'variable' || s.kind === 'dynamic')) return 'unknown';

  const name = literals[0];
  if (name === 'eval' || name === 'source' || name === '.') return 'unknown';

  const mentionsDirectoryCommand = literals.some(
    (text) => text === 'cd' || text === 'pushd' || text === 'popd'
  );
  if (!mentionsDirectoryCommand) return 'none';
  if (name !== 'cd') return 'unknown';

  // Plain `cd`: skip options, then expect at most one operand.
  let index = 1;
  while (index < sub.words.length) {
    const option = literals[index];
    if (option === '--') {
      index += 1;
      break;
    }
    if (option !== null && /^-[LPe@]+$/.test(option)) {
      index += 1;
      continue;
    }
    break;
  }
  const operands = sub.words.slice(index);
  if (operands.length === 0) return ctx.variablesReliable ? { operand: null } : 'unknown';
  if (operands.length > 1) return 'unknown';
  const operand = wordValue(operands[0], ctx);
  if (operand === null || operand === '' || operand === '-') return 'unknown';
  return { operand };
}

export function unique(values: string[]): string[] {
  return Array.from(new Set(values));
}

/** What the walk over a command needs to know besides the command. */
export interface DirectoryWalkOptions {
  home: string;
  /** False when the command may assign HOME, PWD, OLDPWD or CDPATH (`DIRECTORY_VARIABLE_MENTION`). */
  variablesReliable: boolean;
  platform: NodeJS.Platform;
  /** A CDPATH in the environment can send a relative `cd` somewhere else. */
  cdPathSet: boolean;
  /**
   * Also follow `pushd dir`, `builtin cd` and `command cd` as directory changes. The app-data
   * check does, so that they cannot hide a step; the write-zone check leaves them unknown,
   * and so asks about a relative write after them.
   */
  followWrappers?: boolean;
}

/** Where the shell may be while a command runs, sub-command by sub-command. */
export interface DirectoryState {
  /** Directories the shell may be in when the current sub-command runs; null = unknown. */
  possible: string[] | null;
  /** Every directory reached since the last point where a `cd` was certain to have run. */
  reached: string[] | null;
}

export function startDirectories(cwd: string | undefined): DirectoryState {
  const possible = cwd ? [cwd] : null;
  return { possible, reached: possible ? [...possible] : null };
}

/**
 * Before a sub-command runs. Only `&&` guarantees that an earlier `cd` in the chain
 * succeeded; after any other join the shell may be in any directory reached so far.
 */
export function enterSubCommand(state: DirectoryState, sub: ScannedSubCommand): void {
  if (sub.joinedBy !== 'start' && sub.joinedBy !== '&&') {
    state.possible = state.reached === null ? null : [...state.reached];
  }
}

/** The context for reading a word of the current sub-command. */
export function wordContextFor(state: DirectoryState, options: DirectoryWalkOptions): WordContext {
  return {
    home: options.home,
    variablesReliable: options.variablesReliable,
    currentDirectory:
      state.possible !== null && state.possible.length === 1 ? state.possible[0] : null,
  };
}

/** After a sub-command ran: its effect on the working directory. */
export function leaveSubCommand(
  state: DirectoryState,
  sub: ScannedSubCommand,
  options: DirectoryWalkOptions
): void {
  const change = readDirectoryChange(
    sub,
    wordContextFor(state, options),
    options.followWrappers === true
  );
  if (change === 'unknown') {
    state.possible = null;
    state.reached = null;
    return;
  }
  if (change === 'none' || state.possible === null) return;

  const { platform, home } = options;
  const operand = change.operand;
  const relativeViaCdPath =
    operand !== null &&
    options.cdPathSet &&
    !isAbsoluteShellPath(operand, platform) &&
    !/^\.\.?(\/|$)/.test(operand);
  // Same Git Bash limit as for targets: `cd /tmp` on Windows cannot be followed.
  const unmappedOnWindows =
    operand !== null &&
    platform === 'win32' &&
    operand.startsWith('/') &&
    normalizeWindowsShellPath(operand) === operand;
  if (relativeViaCdPath || unmappedOnWindows) {
    state.possible = null;
    state.reached = null;
    return;
  }
  const next = unique(
    state.possible.map((base) =>
      operand === null ? home : resolveShellPath(operand, base, { platform })
    )
  );
  state.possible = next;
  state.reached = state.reached === null ? null : unique([...state.reached, ...next]);
  if (state.reached !== null && state.reached.length > MAX_POSSIBLE_DIRECTORIES) {
    state.possible = null;
    state.reached = null;
  }
}
