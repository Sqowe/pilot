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
  realpathExistingPortion,
  resolveToolPath,
  type ResolveOptions,
} from '../path-permissions';
import { matchesDenylistPattern, subCommandAsShellReadsIt } from './engine';
import { scanBashCommand } from './scan';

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
 */
export function checkBashSecretLocations(command: string): SecretLocationReason | null {
  if (!command) return null;
  for (const sub of scanBashCommand(command).subCommands) {
    for (const text of [sub.text, subCommandAsShellReadsIt(sub)]) {
      const location = secretLocationNamedIn(text);
      if (location) return { kind: 'secret-location', location };
    }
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
