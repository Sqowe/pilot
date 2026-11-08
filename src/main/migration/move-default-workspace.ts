/**
 * @module main/migration/move-default-workspace
 *
 * Moves the workspace of chats without a folder of their own out of the app's data folder.
 *
 * Until 1.6.x that workspace was `<userData>/default_working_dir`, inside the folder that
 * holds the settings with the access keys, the chats and the memory. The permission gate
 * treats that folder as a place where secrets are kept (`secret-locations.ts`), so an agent
 * working in a chat without a folder asked about nearly every step it could not follow. The
 * workspace now lives at `<documents>/Sqowe Pilot`.
 *
 * A journal at `markerPath` (`{ phase, from, older, to }`) drives it, and a resume uses the
 * folders it records, so that a stop at any point resumes rather than guesses:
 *
 *   - no journal — start only when the target is absent or empty: a folder that already
 *                  holds files is the user's own, and is never written into;
 *   - `moving`   — put the files at the target: a rename, or, across volumes, a copy into
 *                  a new `<target>.partial` (named in the journal before it is made, so
 *                  that only it is ever removed) and one rename of that onto it. A resume
 *                  counts the move as done only on proof — the source gone and the target a
 *                  folder (a rename, when the journal says there was a source), or the mark this move wrote
 *                  into its copy before putting it in place (`MOVE_MARK`) — and otherwise
 *                  touches nothing;
 *   - `moved`    — the files are there, and the target is the workspace whatever fails now.
 *                  Merge in what is still at the source (an old version may have brought it
 *                  back) and each of `olderDirs` — copied, never removed; same name, other
 *                  content → the older one goes beside it as `name.from-<folder>.ext` — then
 *                  rewrite the old paths wherever the app stored them: the sessions' working
 *                  folder and mounted paths, the scheduled tasks, the memory records, the
 *                  memory's session state, the core memory's workspace tags. These only change
 *                  what is still under an old folder, so running them again changes nothing;
 *   - `done`     — and only then is a source still there renamed aside to
 *                  `<currentDir>.moved-to-documents`. It is never deleted.
 *
 * If the workspace later goes missing, an empty one takes its place and the result says where
 * the copy set aside is; nothing is restored on its own.
 *
 * Nothing here throws out of start-up: a failure is returned.
 *
 * PURE: no electron import. The paths come from `src/main/index.ts`.
 */
import Database from 'better-sqlite3';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  hashWorkspaceKey,
  loadJsonFile,
  normalizeWorkspaceKey,
  saveJsonFile,
} from '../memory/memory-utils';

export interface MoveDefaultWorkspaceInput {
  /** The workspace in use until now, `<userData>/default_working_dir`: moved. */
  currentDir: string;
  /** Older workspaces whose files are merged in and whose paths are rewritten: copied. */
  olderDirs: readonly string[];
  /** Where the workspace goes, `<documents>/Sqowe Pilot`. */
  targetDir: string;
  /** Written when everything is done: the move never runs twice. */
  markerPath: string;
  /** The sessions database, `<userData>/data/cowork.db`. */
  sessionsDbPath: string;
  /** The memory folder: `memory.db`, `core_memory.json`, `session_state.json`. */
  memoryRoot: string;
}

export type MoveDefaultWorkspaceOutcome =
  /** The marker was there: nothing to do. */
  | 'already-moved'
  /** No old workspace existed: the new one was created. */
  | 'fresh'
  /** Moved; rewritten, or (with `error`) to be finished at the next start. */
  | 'moved'
  /** The move could not be done: the old workspace stays the default. */
  | 'kept-old';

export interface MoveDefaultWorkspaceResult {
  outcome: MoveDefaultWorkspaceOutcome;
  /** The workspace to use from now on. */
  dir: string;
  /** Older files put beside a newer one of the same name. */
  keptAside: string[];
  /** How many stored paths were rewritten, by where they were. */
  rewritten: Record<string, number>;
  /** Why the move stopped, or why the rewrite will be tried again at the next start. */
  error?: string;
}

/** File operations, replaceable in tests to make a step fail. */
export interface MoveDefaultWorkspaceFs {
  renameSync: (from: string, to: string) => void;
  cpSync: (from: string, to: string) => void;
  /** Writes the journal. */
  saveJson: (file: string, data: unknown) => void;
}

/** The real file operations; tests replace single ones to make a step fail. */
export const defaultMoveFs: MoveDefaultWorkspaceFs = {
  renameSync: (from, to) => fs.renameSync(from, to),
  cpSync: (from, to) =>
    fs.cpSync(from, to, {
      recursive: true,
      errorOnExist: true,
      force: false,
      preserveTimestamps: true,
      verbatimSymlinks: true,
    }),
  saveJson: (file, data) => saveJsonFile(file, data),
};

/** Entries a folder may hold and still count as empty. */
const IGNORABLE = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini', '.sqowe-pilot-move']);

function isEmptyDir(dir: string): boolean {
  return fs.readdirSync(dir).every((name) => IGNORABLE.has(name));
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A path under one of the old folders, moved to the same place under the new one; else null. */
export function rewriteWorkspacePath(
  value: unknown,
  oldDirs: readonly string[],
  targetDir: string
): string | null {
  if (typeof value !== 'string' || !value) return null;
  const resolved = path.resolve(value);
  for (const old of oldDirs) {
    if (resolved === old) return targetDir;
    if (resolved.startsWith(old + path.sep)) return targetDir + resolved.slice(old.length);
  }
  return null;
}

/** `name.from-open-cowork.ext` — a free name for an older file beside a newer one. */
function asideName(dest: string, tag: string): string {
  const ext = path.extname(dest);
  const base = ext ? dest.slice(0, -ext.length) : dest;
  for (let n = 1; ; n += 1) {
    const candidate = `${base}.from-${tag}${n > 1 ? `-${n}` : ''}${ext}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
}

/** Whether two files hold the same bytes, read a block at a time — a large file stays cheap. */
function sameFile(a: string, b: string): boolean {
  if (fs.statSync(a).size !== fs.statSync(b).size) return false;
  const size = 64 * 1024;
  const bufA = Buffer.alloc(size);
  const bufB = Buffer.alloc(size);
  const fdA = fs.openSync(a, 'r');
  try {
    const fdB = fs.openSync(b, 'r');
    try {
      for (;;) {
        const readA = fs.readSync(fdA, bufA, 0, size, null);
        const readB = fs.readSync(fdB, bufB, 0, size, null);
        if (readA !== readB) return false;
        if (readA === 0) return true;
        if (!bufA.subarray(0, readA).equals(bufB.subarray(0, readB))) return false;
      }
    } finally {
      fs.closeSync(fdB);
    }
  } finally {
    fs.closeSync(fdA);
  }
}

interface MergeOptions {
  /** The tag of a name put beside: `name.from-<tag>.ext`. */
  tag: string;
  /**
   * Whether a newer file of the source takes the name — merging back the folder that was the
   * workspace, where an old version may have saved newer work. Otherwise the target's file
   * keeps the name, as for an older workspace.
   */
  preferNewer: boolean;
  keptAside: string[];
  /** What could not be brought in, entry by entry; the rest goes on. */
  errors: string[];
  /** The old workspaces and the target: a link naming an old one is pointed at the target. */
  oldDirs: readonly string[];
  targetDir: string;
}

function lstatOrNull(file: string): fs.Stats | null {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

/** Whether an earlier, interrupted run already put this same thing beside `dest`. */
function alreadyAside(dest: string, tag: string, same: (candidate: string) => boolean): boolean {
  const ext = path.extname(dest);
  const stem = `${path.basename(dest, ext)}.from-${tag}`;
  return fs
    .readdirSync(path.dirname(dest))
    .map((name) => path.join(path.dirname(dest), name))
    .some(
      (candidate) =>
        candidate !== dest && path.basename(candidate).startsWith(stem) && same(candidate)
    );
}

function copyFileWithTimes(source: string, dest: string): void {
  fs.copyFileSync(source, dest);
  const { atime, mtime } = fs.statSync(source);
  fs.utimesSync(dest, atime, mtime);
}

/**
 * Copy `from` into `into`, entry by entry: what is missing is copied, what is the same is
 * left, and when a name is taken by something else one of the two is put beside the other
 * (see `MergeOptions.preferNewer`). Links are copied as links. Nothing is deleted.
 */
function mergeInto(from: string, into: string, options: MergeOptions): void {
  let entries: fs.Dirent[];
  try {
    fs.mkdirSync(into, { recursive: true });
    entries = fs.readdirSync(from, { withFileTypes: true });
  } catch (error) {
    options.errors.push(`${from}: ${errorText(error)}`);
    return;
  }
  for (const entry of entries) {
    if (IGNORABLE.has(entry.name)) continue;
    const source = path.join(from, entry.name);
    try {
      mergeEntry(entry, source, path.join(into, entry.name), options);
    } catch (error) {
      options.errors.push(`${source}: ${errorText(error)}`);
    }
  }
}

function mergeEntry(entry: fs.Dirent, source: string, dest: string, options: MergeOptions): void {
  const existing = lstatOrNull(dest);
  if (entry.isDirectory()) {
    if (existing && !existing.isDirectory()) {
      const aside = asideName(dest, options.tag);
      fs.cpSync(source, aside, { recursive: true, verbatimSymlinks: true });
      options.keptAside.push(aside);
    } else {
      mergeInto(source, dest, options);
    }
    return;
  }
  if (entry.isSymbolicLink()) {
    const text = fs.readlinkSync(source);
    const link = path.isAbsolute(text)
      ? (rewriteWorkspacePath(text, options.oldDirs, options.targetDir) ?? text)
      : text;
    if (!existing) {
      fs.symlinkSync(link, dest);
      return;
    }
    // The copy across volumes carries links over as written; `retargetLinks` points them at
    // the target afterwards. Either text is this same link.
    const sameLink = (candidate: string) => {
      if (!lstatOrNull(candidate)?.isSymbolicLink()) return false;
      const existingText = fs.readlinkSync(candidate);
      return existingText === link || existingText === text;
    };
    if (sameLink(dest) || alreadyAside(dest, options.tag, sameLink)) return;
    const aside = asideName(dest, options.tag);
    fs.symlinkSync(link, aside);
    options.keptAside.push(aside);
    return;
  }
  if (!entry.isFile()) return;
  if (!existing) {
    copyFileWithTimes(source, dest);
    return;
  }
  const sameAsSource = (candidate: string) =>
    Boolean(lstatOrNull(candidate)?.isFile()) && sameFile(source, candidate);
  if (sameAsSource(dest) || alreadyAside(dest, options.tag, sameAsSource)) return;

  const aside = asideName(dest, options.tag);
  const sourceIsNewer =
    options.preferNewer && existing.isFile() && fs.statSync(source).mtimeMs > existing.mtimeMs;
  if (sourceIsNewer) {
    // The newer work keeps the name the sessions use; the target's older bytes go beside.
    fs.renameSync(dest, aside);
    copyFileWithTimes(source, dest);
  } else {
    copyFileWithTimes(source, aside);
  }
  options.keptAside.push(aside);
}

/** The newest change anywhere in the folders, by modification time alone — cheap. */
function newestChange(dirs: readonly string[]): number {
  let newest = 0;
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      newest = Math.max(newest, fs.lstatSync(dir).mtimeMs);
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else newest = Math.max(newest, lstatOrNull(file)?.mtimeMs ?? 0);
    }
  };
  for (const dir of dirs) walk(dir);
  return newest;
}

function hasTable(db: Database.Database, table: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
  );
}

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return columns.some((c) => c.name === column);
}

/** The sessions' working folder and mounted paths, and the scheduled tasks' folder. */
function rewriteSessionsDb(
  dbPath: string,
  oldDirs: readonly string[],
  targetDir: string,
  counts: Record<string, number>
): void {
  if (!fs.existsSync(dbPath)) return;
  const db = new Database(dbPath);
  try {
    db.transaction(() => {
      if (hasTable(db, 'sessions')) {
        const withMounts = hasColumn(db, 'sessions', 'mounted_paths');
        const rows = db
          .prepare(`SELECT id, cwd${withMounts ? ', mounted_paths' : ''} FROM sessions`)
          .all() as Array<{ id: string; cwd: string | null; mounted_paths?: string }>;
        const setCwd = db.prepare('UPDATE sessions SET cwd = ? WHERE id = ?');
        const setMounts = withMounts
          ? db.prepare('UPDATE sessions SET mounted_paths = ? WHERE id = ?')
          : null;
        for (const row of rows) {
          const cwd = rewriteWorkspacePath(row.cwd, oldDirs, targetDir);
          if (cwd) {
            setCwd.run(cwd, row.id);
            counts.sessions = (counts.sessions ?? 0) + 1;
          }
          if (setMounts && row.mounted_paths) {
            let mounts: unknown;
            try {
              mounts = JSON.parse(row.mounted_paths);
            } catch {
              continue;
            }
            if (!Array.isArray(mounts)) continue;
            let changed = false;
            const next = mounts.map((mount) => {
              const real = rewriteWorkspacePath(
                (mount as { real?: unknown } | null)?.real,
                oldDirs,
                targetDir
              );
              if (!real) return mount;
              changed = true;
              return { ...(mount as object), real };
            });
            if (changed) setMounts.run(JSON.stringify(next), row.id);
          }
        }
      }
      if (hasTable(db, 'scheduled_tasks')) {
        const rows = db.prepare('SELECT id, cwd FROM scheduled_tasks').all() as Array<{
          id: string;
          cwd: string | null;
        }>;
        const setCwd = db.prepare('UPDATE scheduled_tasks SET cwd = ? WHERE id = ?');
        for (const row of rows) {
          const cwd = rewriteWorkspacePath(row.cwd, oldDirs, targetDir);
          if (cwd) {
            setCwd.run(cwd, row.id);
            counts.scheduledTasks = (counts.scheduledTasks ?? 0) + 1;
          }
        }
      }
    })();
  } finally {
    db.close();
  }
}

/** The memory records of past chats: their workspace and its label. */
function rewriteMemoryDb(
  dbPath: string,
  oldDirs: readonly string[],
  targetDir: string,
  counts: Record<string, number>
): void {
  if (!fs.existsSync(dbPath)) return;
  const oldLabels = new Set(oldDirs.map((dir) => path.basename(dir)));
  const db = new Database(dbPath);
  try {
    db.transaction(() => {
      for (const table of ['memory_sessions', 'memory_chunks']) {
        if (!hasTable(db, table) || !hasColumn(db, table, 'source_workspace')) continue;
        const withLabel = hasColumn(db, table, 'source_workspace_label');
        const rows = db
          .prepare(
            `SELECT id, source_workspace${withLabel ? ', source_workspace_label' : ''} FROM ${table}`
          )
          .all() as Array<{
          id: string;
          source_workspace: string | null;
          source_workspace_label?: string | null;
        }>;
        const update = db.prepare(
          withLabel
            ? `UPDATE ${table} SET source_workspace = ?, source_workspace_label = ? WHERE id = ?`
            : `UPDATE ${table} SET source_workspace = ? WHERE id = ?`
        );
        for (const row of rows) {
          const workspace = rewriteWorkspacePath(row.source_workspace, oldDirs, targetDir);
          if (!workspace) continue;
          if (withLabel) {
            const label =
              row.source_workspace_label && oldLabels.has(row.source_workspace_label)
                ? path.basename(targetDir)
                : (row.source_workspace_label ?? null);
            update.run(workspace, label, row.id);
          } else {
            update.run(workspace, row.id);
          }
          counts[table] = (counts[table] ?? 0) + 1;
        }
      }
    })();
  } finally {
    db.close();
  }
}

/** Write a JSON file through a temporary file, after keeping a copy of the old one. */
function replaceJsonFile(filePath: string, data: unknown): void {
  const backup = `${filePath}.before-workspace-move`;
  if (!fs.existsSync(backup)) fs.copyFileSync(filePath, backup);
  saveJsonFile(filePath, data);
}

/** The memory's session state: each session's workspace. */
function rewriteSessionState(
  filePath: string,
  oldDirs: readonly string[],
  targetDir: string,
  counts: Record<string, number>
): void {
  if (!fs.existsSync(filePath)) return;
  const state = loadJsonFile<{ sessions?: Record<string, { sourceWorkspace?: unknown }> }>(
    filePath,
    {}
  );
  if (!state.sessions || typeof state.sessions !== 'object') return;
  let changed = 0;
  for (const record of Object.values(state.sessions)) {
    if (!record || typeof record !== 'object') continue;
    const workspace = rewriteWorkspacePath(record.sourceWorkspace, oldDirs, targetDir);
    if (workspace) {
      record.sourceWorkspace = workspace;
      changed += 1;
    }
  }
  if (changed) {
    replaceJsonFile(filePath, state);
    counts.sessionState = changed;
  }
}

interface CoreEntry {
  value?: unknown;
  sourceWorkspaces?: unknown;
  workspacePinned?: boolean;
  scopeHash?: string;
}

/**
 * The core memory's workspace tags. An entry pinned to an old workspace is keyed by that
 * workspace's hash (`key@hash`); it gets the new workspace's hash, so that it still shows
 * in the chats without a folder. Two old workspaces can pin the same key: the two then
 * meet under one new key — the same text is kept once, another text under a numbered key
 * (`key_2@hash`), so that neither is lost.
 */
function rewriteCoreMemory(
  filePath: string,
  oldDirs: readonly string[],
  targetDir: string,
  counts: Record<string, number>
): void {
  if (!fs.existsSync(filePath)) return;
  const memory = loadJsonFile<Record<string, string | CoreEntry>>(filePath, {});
  const oldHashes = new Set(
    oldDirs.map((dir) => hashWorkspaceKey(normalizeWorkspaceKey(dir) ?? dir))
  );
  const newHash = hashWorkspaceKey(normalizeWorkspaceKey(targetDir) ?? targetDir);
  const next: Record<string, string | CoreEntry> = {};
  const moved: Array<[string, CoreEntry]> = [];
  let changed = 0;

  for (const [key, stored] of Object.entries(memory)) {
    if (!stored || typeof stored !== 'object') {
      next[key] = stored;
      continue;
    }
    let entryChanged = false;
    const entry: CoreEntry = { ...stored };
    if (Array.isArray(entry.sourceWorkspaces)) {
      const rewritten = entry.sourceWorkspaces.map((workspace) => {
        const workspaceMoved = rewriteWorkspacePath(workspace, oldDirs, targetDir);
        if (workspaceMoved) entryChanged = true;
        return workspaceMoved ?? workspace;
      });
      entry.sourceWorkspaces = Array.from(new Set(rewritten));
    }
    if (entry.scopeHash && oldHashes.has(entry.scopeHash) && key.endsWith(`@${entry.scopeHash}`)) {
      // Re-keyed below, after every entry that keeps its key is in place.
      moved.push([key.slice(0, -(entry.scopeHash.length + 1)), { ...entry, scopeHash: newHash }]);
      changed += 1;
      continue;
    }
    if (entryChanged) changed += 1;
    next[key] = entry;
  }

  for (const [logical, entry] of moved) {
    let nextKey = `${logical}@${newHash}`;
    const existing = next[nextKey];
    if (existing && typeof existing === 'object' && existing.value === entry.value) {
      const workspaces = [
        ...(Array.isArray(existing.sourceWorkspaces) ? existing.sourceWorkspaces : []),
        ...(Array.isArray(entry.sourceWorkspaces) ? entry.sourceWorkspaces : []),
      ];
      next[nextKey] = { ...existing, sourceWorkspaces: Array.from(new Set(workspaces)) };
      continue;
    }
    for (let n = 2; next[nextKey] !== undefined; n += 1) {
      nextKey = `${logical}_${n}@${newHash}`;
      counts.coreMemoryRenamed = (counts.coreMemoryRenamed ?? 0) + 1;
    }
    next[nextKey] = entry;
  }

  if (changed) {
    replaceJsonFile(filePath, next);
    counts.coreMemory = changed;
  }
}

type JournalPhase = 'moving' | 'moved' | 'done';

/** What the journal records: the phase, and the folders it is about, so a resume uses them. */
interface Journal {
  phase: JournalPhase;
  from: string;
  older: string[];
  to: string;
  at: string;
  /** The copy across volumes this run is making: recorded before it is created, so it is ours. */
  partial?: string;
  /** At `done`: the newest change in the older folders, to notice later additions cheaply. */
  olderChange?: number;
  /**
   * At `moving`: whether the source existed when the move began. Only then does a missing
   * source prove the move done; without one, there was nothing to rename.
   */
  fromExisted?: boolean;
  /**
   * At `moving`, across volumes: the id written into the copy (`MOVE_MARK`) before it is put in
   * place — the only proof a resume accepts that a filled target is this move's copy.
   */
  copyMark?: string;
  /** At `done`: the folder the source was set aside to when it was moved; reported, kept. */
  aside?: string;
}

type JournalExtra = Pick<Journal, 'partial' | 'olderChange' | 'fromExisted' | 'aside' | 'copyMark'>;

/** The file a copy across volumes carries to prove it is this move's: it holds `copyMark`. */
const MOVE_MARK = '.sqowe-pilot-move';

function readJournal(markerPath: string): Journal | null {
  try {
    const raw = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as Partial<Journal>;
    const phaseOk = raw.phase === 'moving' || raw.phase === 'moved' || raw.phase === 'done';
    if (!phaseOk || typeof raw.from !== 'string' || typeof raw.to !== 'string') return null;
    return {
      phase: raw.phase as JournalPhase,
      from: raw.from,
      older: Array.isArray(raw.older) ? raw.older.filter((d) => typeof d === 'string') : [],
      to: raw.to,
      at: typeof raw.at === 'string' ? raw.at : '',
      ...(typeof raw.partial === 'string' ? { partial: raw.partial } : {}),
      ...(typeof raw.olderChange === 'number' ? { olderChange: raw.olderChange } : {}),
      ...(typeof raw.fromExisted === 'boolean' ? { fromExisted: raw.fromExisted } : {}),
      ...(typeof raw.aside === 'string' ? { aside: raw.aside } : {}),
      ...(typeof raw.copyMark === 'string' ? { copyMark: raw.copyMark } : {}),
    };
  } catch {
    return null;
  }
}

type TargetState = 'missing' | 'empty' | 'holds-files' | 'not-a-folder';

function targetState(dir: string): TargetState {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(dir);
  } catch {
    return 'missing';
  }
  if (!stat.isDirectory()) return 'not-a-folder';
  return isEmptyDir(dir) ? 'empty' : 'holds-files';
}

/** Why `moveFiles` did not move, and whether the journal is to be forgotten (nothing moved). */
interface MoveError {
  reason: string;
  forget: boolean;
}

/** Move the default workspace and rewrite the paths stored under it. See the module comment. */
export function moveDefaultWorkspace(
  input: MoveDefaultWorkspaceInput,
  files: MoveDefaultWorkspaceFs = defaultMoveFs
): MoveDefaultWorkspaceResult {
  const keptAside: string[] = [];
  const rewritten: Record<string, number> = {};
  const result = (
    outcome: MoveDefaultWorkspaceOutcome,
    dir: string,
    error?: string
  ): MoveDefaultWorkspaceResult => ({
    outcome,
    dir,
    keptAside,
    rewritten,
    ...(error ? { error } : {}),
  });

  let currentDir = path.resolve(input.currentDir);
  let targetDir = path.resolve(input.targetDir);
  let olderDirs = input.olderDirs.map((dir) => path.resolve(dir));

  // Before the files are at the target, every failure keeps the old layout. Only then: the
  // source is still in place, so recreating it if missing loses nothing.
  const keepOld = (error: string): MoveDefaultWorkspaceResult => {
    try {
      fs.mkdirSync(currentDir, { recursive: true });
    } catch {
      // Start-up creates it again when it is needed; the reason is in `error`.
    }
    return result('kept-old', currentDir, error);
  };

  // --- Before the files move: decide, and move them. ---------------------------------------
  // Once the files are at the target — a journal at `moved` or `done`, or a move this run
  // made — the target is the workspace whatever fails: the old folder is never brought back,
  // because the stored paths may already name the target.
  let committed = false;
  let previousAside: string | undefined;
  let missingNote: string | undefined;
  try {
    const journal = readJournal(input.markerPath);
    previousAside = journal?.aside;
    if (journal) {
      // A resume continues with the folders it started with, whatever this start passes.
      currentDir = path.resolve(journal.from);
      targetDir = path.resolve(journal.to);
      olderDirs = journal.older.map((dir) => path.resolve(dir));
      committed = journal.phase === 'moved' || journal.phase === 'done';
    }

    if (journal?.phase === 'done') {
      const doneTarget = targetState(targetDir);
      if (doneTarget === 'not-a-folder') {
        return result('moved', targetDir, `${targetDir} is not a folder`);
      }
      if (doneTarget === 'missing') {
        // The workspace is gone while the sessions name it — the user removed it, most likely.
        // Nothing is restored on its own: an empty folder takes its place, and the log says
        // where the copy set aside after the move is, if there is one. A source still there is
        // brought in below, as on any start.
        fs.mkdirSync(targetDir, { recursive: true });
        const backup =
          journal.aside && targetState(journal.aside) !== 'missing'
            ? `; the folder set aside after the move is ${journal.aside}`
            : '';
        missingNote = `${targetDir} was missing and was created again${backup}`;
      }
      // An old version may have brought the old folder back, or added to an older one, and
      // worked there: bring that in. Otherwise there is nothing to do.
      const olderChanged = newestChange(olderDirs) > (journal.olderChange ?? 0);
      if (!fs.existsSync(currentDir) && !olderChanged) {
        return missingNote
          ? result('moved', targetDir, missingNote)
          : result('already-moved', targetDir);
      }
    } else if (journal?.phase !== 'moved') {
      if (!journal) {
        const target = targetState(targetDir);
        if (target === 'not-a-folder') return keepOld(`${targetDir} is not a folder`);
        const anything = fs.existsSync(currentDir) || olderDirs.some((d) => fs.existsSync(d));
        if (!anything) {
          // Nothing to move: the folder is the workspace as it is — the user's own included.
          fs.mkdirSync(targetDir, { recursive: true });
          saveJournal(input.markerPath, 'done', currentDir, olderDirs, targetDir, files);
          return result('fresh', targetDir);
        }
        // Never write into a folder of the user's own.
        if (target === 'holds-files') {
          return keepOld(`${targetDir} already holds files; the workspace stays at ${currentDir}`);
        }
        saveJournal(input.markerPath, 'moving', currentDir, olderDirs, targetDir, files, {
          fromExisted: fs.existsSync(currentDir),
        });
      }
      const stalePartial =
        journal?.partial && isOwnPartial(journal.partial, targetDir) ? journal.partial : null;
      // A journal of an older format did not record it; it was then written with a source.
      const fromExisted = journal ? journal.fromExisted !== false : fs.existsSync(currentDir);
      const moveError = moveFiles(
        currentDir,
        targetDir,
        files,
        stalePartial,
        fromExisted,
        journal?.copyMark ?? null,
        (partial, copyMark) =>
          saveJournal(input.markerPath, 'moving', currentDir, olderDirs, targetDir, files, {
            partial,
            fromExisted,
            copyMark,
          })
      );
      if (moveError) {
        // Nothing moved — the source is where it was. A move that failed is forgotten, so the
        // next start begins again; a target that is not our copy keeps the journal, so that a
        // later start, once it is emptied, can still go on.
        if (moveError.forget) fs.rmSync(input.markerPath, { force: true });
        return keepOld(`could not move ${currentDir}: ${moveError.reason}`);
      }
      // The files are at the target. From here on it is the workspace, whatever fails.
      committed = true;
      try {
        saveJournal(input.markerPath, 'moved', currentDir, olderDirs, targetDir, files);
      } catch (error) {
        // Left at `moving`. Touch nothing more — no merge, no rewrite — so that the next start
        // can still prove the move done: by the source gone after a rename, or by the mark in
        // the copy. This start works in the target; the source stays as it was.
        return result(
          'moved',
          targetDir,
          `the journal stays at 'moving', finished at the next start: ${errorText(error)}`
        );
      }
    }
  } catch (error) {
    return committed
      ? result('moved', targetDir, `will finish at the next start: ${errorText(error)}`)
      : keepOld(`unexpected: ${errorText(error)}`);
  }

  // --- The files are at the target: merge, rewrite, then set the source aside. ------------
  // A file that cannot be brought in is recorded and skipped: the paths are rewritten all the
  // same, so that no session keeps naming a folder that is gone.
  const mergeErrors: string[] = [];
  const oldDirs = [currentDir, ...olderDirs];
  try {
    const merge = (from: string, preferNewer: boolean) =>
      mergeInto(from, targetDir, {
        tag: path.basename(path.dirname(from)),
        preferNewer,
        keptAside,
        errors: mergeErrors,
        oldDirs,
        targetDir,
      });
    // The source itself first — the copy across volumes (identical, nothing to do), or a
    // folder an old version brought back and saved newer work in — then the older ones.
    if (fs.existsSync(currentDir)) merge(currentDir, true);
    for (const older of olderDirs) {
      if (fs.existsSync(older)) merge(older, false);
    }
    // Links the move or the copy carried over unchanged, which named the old folder.
    retargetLinks(targetDir, oldDirs, targetDir, files, mergeErrors);
  } catch (error) {
    mergeErrors.push(errorText(error));
  }
  try {
    rewriteSessionsDb(input.sessionsDbPath, oldDirs, targetDir, rewritten);
    rewriteMemoryDb(path.join(input.memoryRoot, 'memory.db'), oldDirs, targetDir, rewritten);
    rewriteSessionState(
      path.join(input.memoryRoot, 'session_state.json'),
      oldDirs,
      targetDir,
      rewritten
    );
    rewriteCoreMemory(
      path.join(input.memoryRoot, 'core_memory.json'),
      oldDirs,
      targetDir,
      rewritten
    );
  } catch (error) {
    return result('moved', targetDir, `will finish at the next start: ${errorText(error)}`);
  }
  if (mergeErrors.length) {
    // The journal stays at `moved`: the next start tries those files again.
    return result(
      'moved',
      targetDir,
      `${mergeErrors.length} item(s) not brought in yet, tried again at the next start: ${mergeErrors[0]}`
    );
  }
  // Where the source goes aside, chosen before `done`. The journal records the first such
  // folder — the source as it was moved — and keeps it: a folder an old version brought back
  // later goes aside under a name of its own, its files already merged in.
  const asideNow = fs.existsSync(currentDir) ? freeAsideName(currentDir) : undefined;
  const recordedAside = previousAside ?? asideNow;
  try {
    saveJournal(input.markerPath, 'done', currentDir, olderDirs, targetDir, files, {
      olderChange: newestChange(olderDirs),
      ...(recordedAside ? { aside: recordedAside } : {}),
    });
  } catch (error) {
    return result('moved', targetDir, `will finish at the next start: ${errorText(error)}`);
  }
  // Only now that nothing names it any more.
  if (asideNow) setAside(currentDir, asideNow, files);
  fs.rmSync(path.join(targetDir, MOVE_MARK), { force: true });
  return result('moved', targetDir, missingNote);
}

/** Whether a path is a copy this move would have made: `<target>.partial` or `.partial-N` beside it. */
function isOwnPartial(partial: string, targetDir: string): boolean {
  const resolved = path.resolve(partial);
  if (path.dirname(resolved) !== path.dirname(targetDir)) return false;
  const name = path.basename(resolved);
  const base = path.basename(targetDir);
  return (
    name === `${base}.partial` || new RegExp(`^${escapeRegExp(base)}\\.partial-\\d+$`).test(name)
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Point every link in the target that names a place in an old workspace at the same place in
 * the target — the move and the copy carry links over as they are, and the old folder is set
 * aside afterwards. Links elsewhere, and relative ones, stay as they are.
 */
function retargetLinks(
  dir: string,
  oldDirs: readonly string[],
  targetDir: string,
  files: MoveDefaultWorkspaceFs,
  errors: string[]
): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    errors.push(`${dir}: ${errorText(error)}`);
    return;
  }
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      retargetLinks(file, oldDirs, targetDir, files, errors);
      continue;
    }
    if (!entry.isSymbolicLink()) continue;
    try {
      const link = fs.readlinkSync(file);
      if (!path.isAbsolute(link)) continue;
      const retargeted = rewriteWorkspacePath(link, oldDirs, targetDir);
      if (!retargeted) continue;
      // The new link under a free name beside it, then one rename over the old: the link is
      // never missing, whatever fails.
      let temp = `${file}.retarget`;
      for (let n = 2; lstatOrNull(temp); n += 1) temp = `${file}.retarget-${n}`;
      fs.symlinkSync(retargeted, temp);
      try {
        files.renameSync(temp, file);
      } catch (error) {
        fs.rmSync(temp, { force: true });
        throw error;
      }
    } catch (error) {
      errors.push(`${file}: ${errorText(error)}`);
    }
  }
}

function saveJournal(
  markerPath: string,
  phase: JournalPhase,
  from: string,
  older: string[],
  to: string,
  files: MoveDefaultWorkspaceFs,
  extra: JournalExtra = {}
): void {
  fs.mkdirSync(path.dirname(markerPath), { recursive: true });
  files.saveJson(markerPath, { phase, from, older, to, at: new Date().toISOString(), ...extra });
}

/**
 * Put the files of `currentDir` at `targetDir`, or prove a stopped run already did. Returns
 * why it could not, or null. Removes only this run's unfinished copy — a new name, recorded
 * in the journal through `recordPartial` before it is created — and an empty target; the
 * source is touched only by the one atomic rename of the same-volume move.
 *
 * Proof that a stopped run finished: the source is gone and the target is a folder (the
 * rename happened), or the source is there and the target holds the very same tree (the copy
 * across volumes was put in place). A target that holds anything else is not ours.
 */
function moveFiles(
  currentDir: string,
  targetDir: string,
  files: MoveDefaultWorkspaceFs,
  stalePartial: string | null,
  fromExisted: boolean,
  copyMark: string | null,
  recordPartial: (partial: string, copyMark: string) => void
): MoveError | null {
  const target = targetState(targetDir);
  if (target === 'not-a-folder') return { reason: `${targetDir} is not a folder`, forget: false };

  if (!fs.existsSync(currentDir)) {
    // With a source at the start, its absence proves the rename happened. Without one there
    // was nothing to rename, and a target that holds files now is someone else's.
    if (!fromExisted && target === 'holds-files') {
      return { reason: `${targetDir} holds other files`, forget: false };
    }
    if (target === 'missing') fs.mkdirSync(targetDir, { recursive: true });
    return null;
  }
  if (target === 'holds-files') {
    // Our copy carries the mark the journal recorded; any other folder, whatever it holds, is
    // not this move's.
    return copyMark && readMark(targetDir) === copyMark
      ? null
      : { reason: `${targetDir} holds other files`, forget: false };
  }

  // Not moved yet: the unfinished copy a stopped run recorded is ours to remove. (Once the
  // move is proven above, that name no longer is the copy — someone else may use it now.)
  if (stalePartial && fs.existsSync(stalePartial)) {
    fs.rmSync(stalePartial, { recursive: true, force: true });
  }
  fs.mkdirSync(path.dirname(targetDir), { recursive: true });
  if (target === 'empty') fs.rmSync(targetDir, { recursive: true, force: true });
  try {
    files.renameSync(currentDir, targetDir);
    return null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') {
      return { reason: errorText(error), forget: true };
    }
  }
  // A name nothing else uses — a folder the user calls `Sqowe Pilot.partial` is not ours.
  let partial = `${targetDir}.partial`;
  for (let n = 2; fs.existsSync(partial); n += 1) partial = `${targetDir}.partial-${n}`;
  const mark = `${Date.now().toString(36)}-${randomBytes(8).toString('hex')}`;
  try {
    recordPartial(partial, mark);
  } catch (error) {
    return { reason: errorText(error), forget: true };
  }
  try {
    files.cpSync(currentDir, partial);
    // The proof that this tree is ours, written before it becomes the target.
    fs.writeFileSync(path.join(partial, MOVE_MARK), mark);
    files.renameSync(partial, targetDir);
    return null;
  } catch (error) {
    if (fs.existsSync(partial)) fs.rmSync(partial, { recursive: true, force: true });
    return { reason: errorText(error), forget: true };
  }
}

/** The mark a copy carries, or null. */
function readMark(dir: string): string | null {
  try {
    return fs.readFileSync(path.join(dir, MOVE_MARK), 'utf8');
  } catch {
    return null;
  }
}

/** A name beside the source that nothing uses yet: `.moved-to-documents`, or `-2`, `-3`, … */
function freeAsideName(currentDir: string): string {
  let aside = `${currentDir}.moved-to-documents`;
  for (let n = 2; fs.existsSync(aside); n += 1) aside = `${currentDir}.moved-to-documents-${n}`;
  return aside;
}

/**
 * After the paths point at the target, rename a source that is still there aside, to the name
 * recorded with `done` — never deleted, never taken for the workspace again. Left in place if
 * the rename fails (the next start brings its files in and tries again).
 */
function setAside(currentDir: string, aside: string, files: MoveDefaultWorkspaceFs): void {
  if (!fs.existsSync(currentDir) || fs.existsSync(aside)) return;
  try {
    files.renameSync(currentDir, aside);
  } catch {
    // Kept in place; nothing names it now.
  }
}
