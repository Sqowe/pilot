/**
 * @module shared/bash-restrictions/secret-locations
 *
 * Places where secrets are kept always ask, whatever the lists say and even
 * after "Allow always": the read tools by the path they name, bash by what the
 * command text says.
 *
 * The list lives in code, not in a setting: it reaches installations that keep
 * their own lists, and the agent cannot loosen it by editing a configuration.
 *
 * A host may add its own data folders (`AppDataPlace`, `buildAppDataPlaces`): the app
 * passes its data folder, which then asks for reading and for `write` / `edit`, by path
 * and by the text written. The `pi` CLI passes none.
 *
 * Like the write-zone check this is a permission gate, not a sandbox. What a
 * program opens on its own (`python3 script.py`, `find ~ -name credentials`)
 * cannot be seen — see "Places where secrets are kept" in
 * BASH_COMMAND_RESTRICTIONS.md.
 *
 * Node-standalone; NOT renderer-safe (resolves real paths). Imported by its own
 * path, never re-exported from the barrel — same rule as `write-zone`.
 */
import { homedir } from 'node:os';
import nodePath from 'node:path';
import {
  isCaseInsensitivePlatform,
  isPathWithinRoot,
  normalizeWindowsShellPath,
  realpathExistingPortion,
  resolveShellPath,
  resolveToolPath,
  type ResolveOptions,
} from '../path-permissions';
import { matchesDenylistPattern, subCommandAsShellReadsIt } from './engine';
import { scanBashCommand, type ScanResult } from './scan';
import {
  DIRECTORY_VARIABLE_MENTION,
  enterSubCommand,
  isAbsoluteShellPath,
  leaveSubCommand,
  startDirectories,
  unique,
  wordContextFor,
  wordKnownPrefix,
  wordValue,
  type DirectoryWalkOptions,
} from './shell-directories';

/** Why a tool call touching a secret asks. */
export interface SecretLocationReason {
  kind: 'secret-location';
  /** What was named: the path for a read tool, the place's name for bash. */
  location: string;
}

export interface SecretLocationContext extends ResolveOptions {
  /** The session's working directory (pi: `ctx.cwd`; app: the session workspace). */
  cwd: string | undefined;
}

/**
 * A folder of the host app's own data — its settings with the access keys, the chat
 * history, the memory — which the agent must not read or change without asking. Unlike
 * `SECRET_LOCATIONS` it is known only at run time, so the host passes it in: the app gives
 * its data folders (`buildAppDataPlaces`), the `pi` CLI gives none.
 */
export interface AppDataPlace {
  /** Absolute path of the folder. */
  root: string;
  /**
   * Sub-folders of `root`, as relative paths, that the agent uses on purpose — the default
   * workspace, the skills. They stay outside the check, unless a path leaves them with `..`.
   */
  allowed: readonly string[];
  /**
   * How the folder shows in text: looked for in a bash command and in the text a `write` or
   * `edit` puts into a file. Whole words, any letter case, `/` and `\` alike.
   */
  textMarkers: readonly string[];
  /**
   * The folder's own name and its parent's name. A text that has both as path segments names
   * the folder even when they stand apart: `cd ~/Library/Application\ Support && cat
   * open-cowork/config.json`. Unset: only the markers count.
   */
  split?: { parent: string; name: string };
}

export interface AppDataPlacesInput {
  /** The app's data folder (Electron's `userData`). */
  dataDir: string;
  /** Sub-folders of `dataDir` the agent uses on purpose. */
  allowedInDataDir: readonly string[];
  /**
   * Other folders holding the app's data: the memory folder when the settings move it out
   * of `dataDir`, a copy left by an older name of the app. One inside `dataDir` is skipped:
   * the data folder already covers it.
   */
  otherDirs: readonly string[];
}

/** `Application Support/sqowe-pilot`: a folder named with its parent, as in any path to it. */
function folderWithParent(dir: string): string {
  const resolved = nodePath.resolve(dir);
  const parent = nodePath.basename(nodePath.dirname(resolved));
  const name = nodePath.basename(resolved);
  return parent ? `${parent}/${name}` : name;
}

/** The folder's name and its parent's, for `AppDataPlace.split`; none at the top of the disk. */
function splitNames(dir: string): AppDataPlace['split'] {
  const resolved = nodePath.resolve(dir);
  const parent = nodePath.basename(nodePath.dirname(resolved));
  const name = nodePath.basename(resolved);
  return parent && name ? { parent, name } : undefined;
}

/**
 * The places to pass to the checks below for the app's data folders.
 *
 * In text, a folder is recognised only together with its parent (`Application Support/
 * sqowe-pilot`, or both names apart) — never by its bare name, which is also this
 * repository's package name, or (`open-cowork`) the name of its folder. Real paths in a
 * bash command do not need the text at all: they are checked by where they lead.
 */
export function buildAppDataPlaces(input: AppDataPlacesInput): AppDataPlace[] {
  const dataDir = nodePath.resolve(input.dataDir);
  const places: AppDataPlace[] = [
    {
      root: dataDir,
      allowed: [...input.allowedInDataDir],
      textMarkers: [folderWithParent(dataDir)],
      split: splitNames(dataDir),
    },
  ];
  const caseInsensitive = isCaseInsensitivePlatform(process.platform);
  const seen = new Set<string>([dataDir]);
  for (const raw of input.otherDirs) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const dir = nodePath.resolve(raw.trim());
    if (seen.has(dir)) continue;
    seen.add(dir);
    const insideAllowed = input.allowedInDataDir.some((sub) =>
      isPathWithinRoot(dir, nodePath.join(dataDir, sub), caseInsensitive)
    );
    if (isPathWithinRoot(dir, dataDir, caseInsensitive) && !insideAllowed) continue;
    places.push({
      root: dir,
      allowed: [],
      textMarkers: [folderWithParent(dir)],
      split: splitNames(dir),
    });
  }
  return places;
}

/** Characters that end a path in a command: white space aside, which a quoted path may hold. */
const PATH_END = /[\n;|&<>()`]/;
/**
 * A character that may continue a folder name. A marker or an allowed name next to one of
 * these is part of another name: `sqowe-pilot-dev`, `default_working_dir.old`.
 */
const NAME_CHAR = /[A-Za-z0-9_.-]/;
/**
 * A `..` path segment: two dots that are not part of a longer name — `../x`, `cd ..&&`,
 * `cat ..>out`, `'..'` — but not `...` or `..foo`.
 */
const PARENT_SEGMENT = /(^|[^A-Za-z0-9_.-])\.\.(?![A-Za-z0-9_.-])/;

/** Text with `\ ` read as a space and any other run of `\` as `/`, so both spellings compare. */
function withForwardSlashes(text: string): string {
  return text.replace(/\\ /g, ' ').replace(/\\+/g, '/');
}

/**
 * The paths in a text, each written one way: `//` and `/./` collapsed, `x/..` resolved, so
 * that `Application Support/./sqowe-pilot`, `Application Support//sqowe-pilot` and
 * `Application Support/x/../sqowe-pilot` all read as `Application Support/sqowe-pilot` —
 * the shell and Python open them as that folder.
 */
function canonicalSpelling(text: string): string {
  let out = withForwardSlashes(text).replace(/\/{2,}/g, '/');
  for (let round = 0; round < 64; round += 1) {
    const next = out
      .replace(/\/\.(?=\/|$)/g, '')
      .replace(/\/(?!\.\.(?:\/|$))[^/\s"'`]+\/\.\.(?=\/|$)/, '');
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * Lower case, one character at a time and only where that keeps the character's length, so
 * that a position in the folded text is the same position in the original. `'İ'.toLowerCase()`
 * is two characters; folded as a whole, it would shift every position after it and hide a
 * marker further on.
 */
function foldCase(text: string): string {
  return text.replace(/[\s\S]/gu, (ch) => {
    const lower = ch.toLowerCase();
    return lower.length === ch.length ? lower : ch;
  });
}

/** Every position where `needle` stands in `haystack` as a whole name. Both already folded. */
function wholeNameAt(haystack: string, needle: string): number[] {
  const found: number[] = [];
  if (!needle.trim()) return found;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    const before = at === 0 ? '' : haystack.charAt(at - 1);
    const after = haystack.charAt(at + needle.length);
    if ((before && NAME_CHAR.test(before)) || (after && NAME_CHAR.test(after))) continue;
    found.push(at);
  }
  return found;
}

/**
 * Whether `rest` — the folded text right after a marker — goes on into one of the allowed
 * sub-folders and stays there within its own path.
 */
function leadsIntoAllowed(rest: string, allowed: readonly string[]): boolean {
  for (const sub of allowed) {
    const prefix = `/${foldCase(withForwardSlashes(sub).replace(/^\/+|\/+$/g, ''))}`;
    if (!rest.startsWith(prefix)) continue;
    const next = rest.charAt(prefix.length);
    if (next && next !== '/' && NAME_CHAR.test(next)) continue;
    // `…/default_working_dir/../memory` leaves the allowed folder again.
    const end = rest.search(PATH_END);
    const pathPart = end === -1 ? rest : rest.slice(0, end);
    if (PARENT_SEGMENT.test(pathPart.slice(prefix.length))) continue;
    return true;
  }
  return false;
}

/**
 * Each place in the text where the folder is named — by a marker, or by its own name when
 * its parent's name is in the text as well — and whether that leads into an allowed
 * sub-folder.
 */
function markerHits(
  text: string,
  place: AppDataPlace,
  markers: readonly string[]
): Array<{ intoAllowed: boolean }> {
  const folded = foldCase(canonicalSpelling(text));
  const hits: Array<{ intoAllowed: boolean }> = [];
  const hitAt = (at: number, length: number) =>
    hits.push({ intoAllowed: leadsIntoAllowed(folded.slice(at + length), place.allowed) });

  for (const raw of markers) {
    const marker = foldCase(canonicalSpelling(raw));
    for (const at of wholeNameAt(folded, marker)) hitAt(at, marker.length);
  }
  if (place.split) {
    const parent = foldCase(place.split.parent);
    const name = foldCase(place.split.name);
    if (wholeNameAt(folded, parent).length > 0) {
      for (const at of wholeNameAt(folded, name)) hitAt(at, name.length);
    }
  }
  return hits;
}

/**
 * Whether the text reaches the place: it names the folder outside its allowed sub-folders, or
 * it names the folder at all — an allowed sub-folder included — and has a `..` path segment
 * anywhere. The second catches a relative step out of an allowed sub-folder that is not part
 * of the same path: `os.chdir('…/default_working_dir'); open('../memory/core_memory.json')`.
 */
function appDataPlaceReachedBy(
  text: string,
  place: AppDataPlace,
  markers: readonly string[]
): boolean {
  const hits = markerHits(text, place, markers);
  if (hits.some((hit) => !hit.intoAllowed)) return true;
  return hits.length > 0 && PARENT_SEGMENT.test(withForwardSlashes(text));
}

/**
 * Whether an absolute path is inside the place and outside its allowed sub-folders. Both the
 * path and the place are taken as named and at their real locations, so a link leads around
 * the check in neither direction: a link in the default workspace that leads into the
 * memory folder counts as the memory folder.
 *
 * An allowed sub-folder is free only where it is named inside the place (as named or at the
 * place's real location) — never at its own real location. Were `claude` replaced by a link
 * to the data folder itself, its real location would otherwise free the whole folder.
 */
function isInsideAppDataPlace(
  absolute: string,
  place: AppDataPlace,
  caseInsensitive: boolean
): boolean {
  const real = realpathExistingPortion(absolute);
  const paths = real && real !== absolute ? [absolute, real] : [absolute];
  const roots = [place.root, realpathExistingPortion(place.root) ?? place.root];
  const allowedRoots = place.allowed.flatMap((sub) =>
    roots.map((root) => nodePath.join(root, sub))
  );
  return paths.some(
    (candidate) =>
      roots.some((root) => isPathWithinRoot(candidate, root, caseInsensitive)) &&
      !allowedRoots.some((allowed) => isPathWithinRoot(candidate, allowed, caseInsensitive))
  );
}

/**
 * The text a `write` or `edit` call puts into a file: `content`, and each `newText` of
 * `edits` (and of the older single-edit form, which pi turns into `edits`).
 */
function textWrittenBy(toolName: string, input: Record<string, unknown>): string[] {
  if (toolName === 'write') {
    return typeof input.content === 'string' ? [input.content] : [];
  }
  if (toolName !== 'edit') return [];
  const texts: string[] = [];
  if (typeof input.newText === 'string') texts.push(input.newText);
  if (Array.isArray(input.edits)) {
    for (const edit of input.edits) {
      const newText = (edit as { newText?: unknown } | null)?.newText;
      if (typeof newText === 'string') texts.push(newText);
    }
  }
  return texts;
}

/**
 * Check whether a tool call reaches into the app's own data: a read-family, `write` or `edit`
 * call whose `path` is inside one of the places (outside its allowed sub-folders), or a
 * `write` / `edit` that puts text naming one of them into a file — a script written to
 * `/tmp` that rewrites the memory file when it runs. Returns the reason to ask, or null.
 *
 * The text check is a heuristic: a path assembled from parts in the file is not seen.
 */
export function checkToolAppDataPlace(
  toolName: string,
  input: Record<string, unknown> | null | undefined,
  ctx: SecretLocationContext & { places: readonly AppDataPlace[] }
): SecretLocationReason | null {
  const lowered = String(toolName).toLowerCase();
  if (!APP_DATA_PATH_TOOLS.has(lowered) || !input || ctx.places.length === 0) return null;
  const caseInsensitive = isCaseInsensitivePlatform(ctx.platform ?? process.platform);

  const rawPath = input.path;
  if (typeof rawPath === 'string' && rawPath) {
    if (!ctx.cwd) {
      const named = ctx.places.find((place) =>
        appDataPlaceReachedBy(rawPath, place, place.textMarkers)
      );
      if (named) return { kind: 'secret-location', location: named.root };
    }
    const absolute = resolveToolPath(rawPath, ctx.cwd ?? '', ctx);
    if (
      absolute &&
      ctx.places.some((place) => isInsideAppDataPlace(absolute, place, caseInsensitive))
    ) {
      return { kind: 'secret-location', location: absolute };
    }
  }

  const home = ctx.homeDir ?? homedir();
  for (const text of textWrittenBy(lowered, input)) {
    const named = ctx.places.find((place) => appDataPlaceReachedBy(text, place, place.textMarkers));
    if (named) return { kind: 'secret-location', location: named.root };
    // A path spelled out in the text, by where it really leads: one through a link in an
    // allowed sub-folder reads as that sub-folder by its name alone.
    for (const literal of literalPathsIn(text, home)) {
      if (ctx.places.some((place) => isInsideAppDataPlace(literal, place, caseInsensitive))) {
        return { kind: 'secret-location', location: literal };
      }
    }
  }
  return null;
}

/** At most this many paths are taken from one text, so that a large file stays cheap. */
const MAX_LITERAL_PATHS = 200;
/** A character that ends a path written in code: a quote, a bracket, a separator. */
const LITERAL_PATH_END = /["'`()<>;|&,\n]/;

/**
 * The absolute paths spelled out in a text — starting with `/`, `~/` or `$HOME/` — each up to
 * the quote or bracket that ends it, and also cut at its first space (a path may hold spaces;
 * an unquoted one ends there).
 */
function literalPathsIn(text: string, home: string): string[] {
  const found = new Set<string>();
  const start = /(^|[\s"'`=(,:])(~\/|\$HOME\/|\/)/g;
  let match: RegExpExecArray | null;
  while ((match = start.exec(text)) !== null && found.size < MAX_LITERAL_PATHS) {
    const from = match.index + match[1].length;
    const rest = text.slice(from);
    const end = rest.search(LITERAL_PATH_END);
    const full = (end === -1 ? rest : rest.slice(0, end)).trimEnd();
    const space = full.search(/\s/);
    for (const raw of space === -1 ? [full] : [full, full.slice(0, space)]) {
      const expanded = raw.startsWith('~/')
        ? nodePath.join(home, raw.slice(2))
        : raw.startsWith('$HOME/')
          ? nodePath.join(home, raw.slice('$HOME/'.length))
          : raw;
      if (expanded.length > 1 && nodePath.isAbsolute(expanded)) {
        found.add(nodePath.normalize(expanded));
      }
    }
  }
  return [...found];
}

/** The app's data passed to the bash check: the places and the session's working directory. */
export interface BashAppDataContext {
  places: readonly AppDataPlace[];
  cwd: string | undefined;
  platform?: NodeJS.Platform;
  /** The home directory for `~` and `$HOME`; the real one when absent. */
  homeDir?: string;
}

/** Whether a directory is inside the place's folder — an allowed sub-folder included — by name or at its real location. */
function isInsidePlaceRoot(dir: string, place: AppDataPlace, caseInsensitive: boolean): boolean {
  const roots = [place.root, realpathExistingPortion(place.root) ?? place.root];
  const dirs = [dir, realpathExistingPortion(dir) ?? dir];
  return dirs.some((d) => roots.some((root) => isPathWithinRoot(d, root, caseInsensitive)));
}

/** Whether a place's folder is inside a directory: the directory holds it, at any depth. */
function holdsPlace(dir: string, place: AppDataPlace, caseInsensitive: boolean): boolean {
  const roots = [place.root, realpathExistingPortion(place.root) ?? place.root];
  const dirs = [dir, realpathExistingPortion(dir) ?? dir];
  return roots.some((root) => dirs.some((d) => isPathWithinRoot(root, d, caseInsensitive)));
}

/** The directories and every directory above each of them, up to the top of the disk. */
function withAncestors(dirs: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const start of dirs) {
    for (let dir = start; !out.has(dir); dir = nodePath.dirname(dir)) {
      out.add(dir);
      if (nodePath.dirname(dir) === dir) break;
    }
  }
  return [...out];
}

/**
 * Where a bash command's words lead, by path rather than by text: every word and redirection
 * target is read as the shell reads it (`~`, `$HOME`, `$PWD`), resolved against each
 * directory the shell may be in at that point — following plain `cd` steps the way the
 * trusted-directories check does — and compared with the places at its real location.
 * Spelling (`/./`, `//`, `x/..`), a `cd` in another piece of the command, a relative path
 * and a link all count by where they lead.
 *
 * It fails closed where it cannot see:
 *   - the directories reached are kept when a step cannot be followed (`pushd`, `eval`,
 *     `cd "$DIR"`, more directories than it follows), and later relative words are resolved
 *     against them; if the shell may still be inside a place then, the command asks;
 *   - a word with a part of unknown value (`../"$f"`, `$PWD` with several directories
 *     possible) is judged by its known start: an absolute start inside a place, or holding
 *     one, asks; a relative start asks when the shell may be inside a place.
 *
 * Returns the place reached, or `'uncertain'` when a step could not be followed or no
 * directory was known for a relative word — the shell may then be anywhere, and the caller
 * asks if the text names a place at all.
 */
function appDataPlaceByPaths(
  scan: ScanResult,
  command: string,
  appData: BashAppDataContext
): AppDataPlace | 'uncertain' | null {
  const platform = appData.platform ?? process.platform;
  const caseInsensitive = isCaseInsensitivePlatform(platform);
  const walk: DirectoryWalkOptions = {
    home: appData.homeDir ?? homedir(),
    variablesReliable: !DIRECTORY_VARIABLE_MENTION.test(command),
    platform,
    cdPathSet: Boolean(process.env.CDPATH),
    followWrappers: true,
  };
  const directories = startDirectories(appData.cwd);
  // The directories the shell may be in, as last followed; kept when the walk loses track.
  let retained = new Set<string>(appData.cwd ? [appData.cwd] : []);
  let uncertain = false;
  let lost = false;

  const placeAround = (dirs: Iterable<string>): AppDataPlace | undefined => {
    const list = [...dirs];
    return appData.places.find((p) => list.some((d) => isInsidePlaceRoot(d, p, caseInsensitive)));
  };

  for (const sub of scan.subCommands) {
    enterSubCommand(directories, sub);
    // Where the shell may be: the directories followed — a `cd` that `&&` guarantees ran
    // leaves the earlier ones behind — or, once a step could not be followed, those it had
    // reached then and every directory above them (`eval "cd .."` hides a step up).
    if (directories.possible !== null) retained = new Set(directories.possible);
    const current = directories.possible ?? withAncestors(retained);
    const wordCtx = wordContextFor(directories, walk);
    const words = [
      ...sub.words,
      ...sub.redirects.flatMap((redirect) => (redirect.target ? [redirect.target] : [])),
    ];
    for (const word of words) {
      const value = wordValue(word, wordCtx);
      if (value === null) {
        const known = wordKnownPrefix(word, wordCtx);
        // The directory the known start reaches — `sqowe-pilot/` of `sqowe-pilot/$f` from
        // the data folder's parent — counts if it is inside a place or holds one: the unknown
        // rest may lead anywhere below it.
        const reachesPlace = (base: string): AppDataPlace | undefined => {
          const resolved = resolveShellPath(known, base, { platform });
          const dir = known.endsWith('/') ? resolved : nodePath.dirname(resolved);
          return appData.places.find(
            (p) => isInsidePlaceRoot(dir, p, caseInsensitive) || holdsPlace(dir, p, caseInsensitive)
          );
        };
        if (isAbsoluteShellPath(known, platform)) {
          const place = reachesPlace('');
          if (place) return place;
          continue;
        }
        if (current.length === 0) {
          lost = true;
          continue;
        }
        // A relative start: from a directory inside a place it may lead anywhere in it.
        const around = placeAround(current);
        if (around) return around;
        // A start with a visible path (not an empty one: `"$f"` alone would make every
        // variable under the home directory ask), from each directory as named and real.
        if (known.includes('/') || known === '..' || known === '.') {
          const bases = unique(current.flatMap((b) => [b, realpathExistingPortion(b) ?? b]));
          for (const base of bases) {
            const place = reachesPlace(base);
            if (place) return place;
          }
        }
        continue;
      }
      if (value === '') continue;
      // Git Bash maps `/x` in ways that cannot be reproduced; the text check still applies.
      if (
        platform === 'win32' &&
        value.startsWith('/') &&
        normalizeWindowsShellPath(value) === value
      ) {
        continue;
      }
      const absolute = isAbsoluteShellPath(value, platform);
      if (!absolute && current.length === 0) {
        lost = true;
        continue;
      }
      // A relative word from each directory as named and at its real location: a program
      // opening `../config.json` from a linked directory goes up from where the link leads.
      const bases = absolute
        ? ['']
        : unique(current.flatMap((base) => [base, realpathExistingPortion(base) ?? base]));
      for (const candidate of unique(
        bases.map((base) => resolveShellPath(value, base, { platform }))
      )) {
        const place = appData.places.find((p) =>
          isInsideAppDataPlace(candidate, p, caseInsensitive)
        );
        if (place) return place;
      }
    }
    leaveSubCommand(directories, sub, walk);
    if (directories.possible === null) uncertain = true;
  }

  // The walk could not follow a step while the shell may have been inside a place.
  if (uncertain) {
    const place = placeAround(retained);
    if (place) return place;
  }
  return uncertain || lost ? 'uncertain' : null;
}

/** Folders and files under the home directory that hold secrets. */
export const SECRET_LOCATIONS: readonly string[] = Object.freeze([
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.netrc',
  '.npmrc',
  '.pypirc',
  '.config/gcloud',
  '.config/gh',
  '.docker/config.json',
  'Library/Keychains',
]);

/**
 * Tools that read through a `path` argument. The app only gives the agent `read`;
 * the `pi` CLI can also have `grep`, `find` and `ls`.
 */
const READ_TOOLS: ReadonlySet<string> = new Set(['read', 'grep', 'find', 'ls']);

/** The tools whose `path` the app-data check reads: the read family, `write` and `edit`. */
const APP_DATA_PATH_TOOLS: ReadonlySet<string> = new Set([...READ_TOOLS, 'write', 'edit']);

const ENV_FILE = '.env';
const ENV_FILE_NAME = /^\.env(\.[^/\\]+)?$/i;
/** Templates are written to be committed; they hold no secrets. */
const ENV_TEMPLATE_NAME = /^\.env\.(example|sample|template)$/i;
const ENV_TEMPLATE_IN_TEXT = /\.env\.(example|sample|template)(?![A-Za-z0-9_])/gi;

function isEnvFileName(name: string): boolean {
  return ENV_FILE_NAME.test(name) && !ENV_TEMPLATE_NAME.test(name);
}

/**
 * The first secret place named in a piece of text, or null. Matching follows the
 * denylist's rules: whole words, any letter case. It does not know which folder
 * a name is in, so a project's own `.npmrc` asks too; over-reporting costs a prompt.
 */
function secretLocationNamedIn(text: string): string | null {
  for (const location of SECRET_LOCATIONS) {
    if (matchesDenylistPattern(location, text)) return location;
  }
  const withoutTemplates = text.replace(ENV_TEMPLATE_IN_TEXT, ' ');
  return matchesDenylistPattern(ENV_FILE, withoutTemplates) ? ENV_FILE : null;
}

/**
 * Check whether a bash command names a place where secrets are kept, both as
 * written and as the shell reads it, so `~/.a''ws` counts as `~/.aws`. A
 * here-document's body is part of the text. Returns the reason to ask, or null.
 *
 * With `appData` the app's own data folders count as such places too; the reason then
 * names the folder.
 */
export function checkBashSecretLocations(
  command: string,
  appData?: BashAppDataContext
): SecretLocationReason | null {
  if (!command) return null;
  const scan = scanBashCommand(command);
  for (const sub of scan.subCommands) {
    for (const text of [sub.text, subCommandAsShellReadsIt(sub)]) {
      const location = secretLocationNamedIn(text);
      if (location) return { kind: 'secret-location', location };
    }
  }
  if (!appData || appData.places.length === 0) return null;

  // By text, over the whole command — as written, and every piece as the shell reads it — so
  // that what one piece says counts with what another says: `python3 -c` code,
  // `cd …/default_working_dir && cat ../config.json`.
  const whole = [command, scan.subCommands.map(subCommandAsShellReadsIt).join('\n')];
  const allMarkers = (place: AppDataPlace) => place.textMarkers;
  const byText = appData.places.find((place) =>
    whole.some((text) => appDataPlaceReachedBy(text, place, allMarkers(place)))
  );
  if (byText) return { kind: 'secret-location', location: byText.root };

  // By path: where each word really leads.
  const byPath = appDataPlaceByPaths(scan, command, appData);
  if (byPath && byPath !== 'uncertain') {
    return { kind: 'secret-location', location: byPath.root };
  }

  // The shell may have been anywhere (`cd "$DIR"`, no known directory): a command that names
  // a place at all — an allowed sub-folder included — asks rather than guesses.
  if (byPath === 'uncertain') {
    const named = appData.places.find((p) =>
      whole.some((text) => markerHits(text, p, allMarkers(p)).length > 0)
    );
    if (named) return { kind: 'secret-location', location: named.root };
  }
  return null;
}

/**
 * Check whether a read tool's `path` is a place where secrets are kept. Returns
 * the reason to ask, or null.
 *
 * Both the path as named and its real location are compared with both the place
 * as named and its real location, so a link cannot lead around the check in
 * either direction, and neither can a secret folder that is itself a link.
 *
 * `resolveToolPath` mirrors how pi resolves the path. pi's `read` may then try
 * other spellings of a missing file (AM/PM space, NFD, curly quotes —
 * `dist/core/tools/path-utils.js`); they only change characters none of these
 * names contain.
 */
export function checkReadToolSecretLocation(
  toolName: string,
  input: Record<string, unknown> | null | undefined,
  ctx: SecretLocationContext
): SecretLocationReason | null {
  if (!READ_TOOLS.has(String(toolName).toLowerCase())) return null;
  const rawPath = input?.path;
  if (typeof rawPath !== 'string' || !rawPath) return null;

  // A relative path cannot be placed without a working directory; its text still can.
  if (!ctx.cwd) {
    const named = secretLocationNamedIn(rawPath);
    if (named) return { kind: 'secret-location', location: named };
  }

  // Malformed (a broken `file://`): pi's own resolver cannot read it either.
  const absolute = resolveToolPath(rawPath, ctx.cwd ?? '', ctx);
  if (!absolute) return null;
  const found: SecretLocationReason = { kind: 'secret-location', location: absolute };

  const real = realpathExistingPortion(absolute);
  const places = real && real !== absolute ? [absolute, real] : [absolute];
  if (places.some((place) => isEnvFileName(nodePath.basename(place)))) return found;

  const home = ctx.homeDir ?? homedir();
  const caseInsensitive = isCaseInsensitivePlatform(ctx.platform ?? process.platform);
  for (const location of SECRET_LOCATIONS) {
    const named = nodePath.join(home, location);
    const roots = [named, realpathExistingPortion(named) ?? named];
    const inside = places.some((place) =>
      roots.some((root) => isPathWithinRoot(place, root, caseInsensitive))
    );
    if (inside) return found;
  }
  return null;
}

/** Human-readable text for the reason, for permission prompts. */
export function describeSecretLocationReason(reason: SecretLocationReason): string {
  return `touches a place where secrets are kept: ${reason.location}`;
}
