/**
 * Moving the workspace of chats without a folder out of the app's data folder, to
 * <documents>/Sqowe Pilot: the files move once, the older pre-rename workspace is merged in,
 * and every stored path follows. Real temporary folders and SQLite files stand in for the
 * app's; nothing here touches its real data.
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  defaultMoveFs,
  moveDefaultWorkspace,
  rewriteWorkspacePath,
  type MoveDefaultWorkspaceInput,
} from '../src/main/migration/move-default-workspace';
import { hashWorkspaceKey } from '../src/main/memory/memory-utils';

let base: string;
let input: MoveDefaultWorkspaceInput;
let current: string;
let older: string;
let target: string;
let memoryRoot: string;

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function makeSessionsDb(rows: Array<{ id: string; cwd: string | null }>): void {
  const db = new Database(input.sessionsDbPath);
  db.exec(`
    CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT, mounted_paths TEXT NOT NULL DEFAULT '[]');
    CREATE TABLE scheduled_tasks (id TEXT PRIMARY KEY, cwd TEXT NOT NULL);
  `);
  const insert = db.prepare('INSERT INTO sessions (id, cwd, mounted_paths) VALUES (?, ?, ?)');
  for (const row of rows) {
    insert.run(
      row.id,
      row.cwd,
      JSON.stringify(row.cwd ? [{ virtual: '/mnt/workspace', real: row.cwd }] : [])
    );
  }
  db.prepare('INSERT INTO scheduled_tasks (id, cwd) VALUES (?, ?)').run('task-1', current);
  db.close();
}

function makeMemoryDb(rows: Array<{ id: string; workspace: string; label: string }>): void {
  const db = new Database(path.join(memoryRoot, 'memory.db'));
  db.exec(`
    CREATE TABLE memory_sessions (id TEXT PRIMARY KEY, source_workspace TEXT, source_workspace_label TEXT);
    CREATE TABLE memory_chunks (id TEXT PRIMARY KEY, source_workspace TEXT, source_workspace_label TEXT);
  `);
  for (const table of ['memory_sessions', 'memory_chunks']) {
    const insert = db.prepare(
      `INSERT INTO ${table} (id, source_workspace, source_workspace_label) VALUES (?, ?, ?)`
    );
    for (const row of rows) insert.run(row.id, row.workspace, row.label);
  }
  db.close();
}

function query<T>(dbPath: string, sql: string): T[] {
  const db = new Database(dbPath, { readonly: true });
  try {
    return db.prepare(sql).all() as T[];
  } finally {
    db.close();
  }
}

beforeEach(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'move-workspace-')));
  const support = path.join(base, 'Library', 'Application Support');
  current = path.join(support, 'sqowe-pilot', 'default_working_dir');
  older = path.join(support, 'open-cowork', 'default_working_dir');
  target = path.join(base, 'Documents', 'Sqowe Pilot');
  memoryRoot = path.join(support, 'sqowe-pilot', 'memory');
  fs.mkdirSync(path.join(support, 'sqowe-pilot', 'data'), { recursive: true });
  fs.mkdirSync(memoryRoot, { recursive: true });
  input = {
    currentDir: current,
    olderDirs: [older],
    targetDir: target,
    markerPath: path.join(support, 'sqowe-pilot', '.default-workspace-moved.json'),
    sessionsDbPath: path.join(support, 'sqowe-pilot', 'data', 'cowork.db'),
    memoryRoot,
  };
});

afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe('rewriteWorkspacePath', () => {
  it('moves a path under an old folder, and leaves everything else', () => {
    expect(rewriteWorkspacePath('/a/dwd', ['/a/dwd'], '/b/Sqowe Pilot')).toBe('/b/Sqowe Pilot');
    expect(rewriteWorkspacePath('/a/dwd/x/y.md', ['/a/dwd'], '/b/W')).toBe('/b/W/x/y.md');
    expect(rewriteWorkspacePath('/a/dwd2/x', ['/a/dwd'], '/b/W')).toBeNull();
    expect(rewriteWorkspacePath('/a/other', ['/a/dwd'], '/b/W')).toBeNull();
    expect(rewriteWorkspacePath(null, ['/a/dwd'], '/b/W')).toBeNull();
    expect(rewriteWorkspacePath('', ['/a/dwd'], '/b/W')).toBeNull();
  });
});

describe('moveDefaultWorkspace', () => {
  it('creates the new workspace on a fresh install and remembers that it is done', () => {
    const result = moveDefaultWorkspace(input);
    expect(result).toMatchObject({ outcome: 'fresh', dir: target });
    expect(fs.existsSync(target)).toBe(true);
    expect(moveDefaultWorkspace(input).outcome).toBe('already-moved');
  });

  it('moves the files and rewrites every stored path, from both old folders', () => {
    write(path.join(current, 'report.md'), 'current');
    write(path.join(current, 'sub', 'notes.md'), 'notes');
    write(path.join(older, 'old-only.md'), 'old');
    const sibling = path.join(path.dirname(current), 'default_working_dir2');
    makeSessionsDb([
      { id: 's-current', cwd: current },
      { id: 's-sub', cwd: path.join(current, 'sub') },
      { id: 's-older', cwd: older },
      { id: 's-project', cwd: '/Users/me/src/project' },
      { id: 's-sibling', cwd: sibling },
      { id: 's-none', cwd: null },
    ]);
    makeMemoryDb([
      { id: 'm-current', workspace: current, label: 'default_working_dir' },
      { id: 'm-older', workspace: older, label: 'default_working_dir' },
      { id: 'm-project', workspace: '/Users/me/src/project', label: 'project' },
    ]);
    write(
      path.join(memoryRoot, 'session_state.json'),
      JSON.stringify({
        sessions: {
          a: { sessionId: 'a', sourceWorkspace: older },
          b: { sessionId: 'b', sourceWorkspace: '/Users/me/src/project' },
        },
      })
    );
    const oldHash = hashWorkspaceKey(current);
    write(
      path.join(memoryRoot, 'core_memory.json'),
      JSON.stringify({
        'identity.name': { value: 'Mike', sourceWorkspaces: [older, '/Users/me/src/project'] },
        [`preferences.tone@${oldHash}`]: {
          value: 'short answers',
          sourceWorkspaces: [current],
          workspacePinned: true,
          scopeHash: oldHash,
        },
        'skills.go': { value: 'some', sourceWorkspaces: ['/Users/me/src/project'] },
      })
    );

    const result = moveDefaultWorkspace(input);

    expect(result).toMatchObject({ outcome: 'moved', dir: target, keptAside: [] });
    expect(result.error).toBeUndefined();
    expect(fs.existsSync(current)).toBe(false);
    expect(fs.readFileSync(path.join(target, 'report.md'), 'utf8')).toBe('current');
    expect(fs.readFileSync(path.join(target, 'sub', 'notes.md'), 'utf8')).toBe('notes');
    expect(fs.readFileSync(path.join(target, 'old-only.md'), 'utf8')).toBe('old');
    // The older folder is copied, never removed.
    expect(fs.readFileSync(path.join(older, 'old-only.md'), 'utf8')).toBe('old');

    const sessions = Object.fromEntries(
      query<{ id: string; cwd: string | null; mounted_paths: string }>(
        input.sessionsDbPath,
        'SELECT id, cwd, mounted_paths FROM sessions'
      ).map((row) => [row.id, row])
    );
    expect(sessions['s-current'].cwd).toBe(target);
    expect(sessions['s-sub'].cwd).toBe(path.join(target, 'sub'));
    expect(sessions['s-older'].cwd).toBe(target);
    expect(sessions['s-project'].cwd).toBe('/Users/me/src/project');
    expect(sessions['s-sibling'].cwd).toBe(sibling);
    expect(sessions['s-none'].cwd).toBeNull();
    expect(JSON.parse(sessions['s-older'].mounted_paths)).toEqual([
      { virtual: '/mnt/workspace', real: target },
    ]);
    expect(
      query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM scheduled_tasks')[0].cwd
    ).toBe(target);

    const memory = query<{ id: string; source_workspace: string; source_workspace_label: string }>(
      path.join(memoryRoot, 'memory.db'),
      'SELECT id, source_workspace, source_workspace_label FROM memory_chunks ORDER BY id'
    );
    expect(memory).toEqual([
      { id: 'm-current', source_workspace: target, source_workspace_label: 'Sqowe Pilot' },
      { id: 'm-older', source_workspace: target, source_workspace_label: 'Sqowe Pilot' },
      {
        id: 'm-project',
        source_workspace: '/Users/me/src/project',
        source_workspace_label: 'project',
      },
    ]);

    const state = JSON.parse(fs.readFileSync(path.join(memoryRoot, 'session_state.json'), 'utf8'));
    expect(state.sessions.a.sourceWorkspace).toBe(target);
    expect(state.sessions.b.sourceWorkspace).toBe('/Users/me/src/project');

    const core = JSON.parse(fs.readFileSync(path.join(memoryRoot, 'core_memory.json'), 'utf8'));
    const newHash = hashWorkspaceKey(target);
    expect(core['identity.name'].sourceWorkspaces).toEqual([target, '/Users/me/src/project']);
    expect(core[`preferences.tone@${newHash}`]).toMatchObject({
      sourceWorkspaces: [target],
      scopeHash: newHash,
    });
    expect(core[`preferences.tone@${oldHash}`]).toBeUndefined();
    expect(fs.existsSync(path.join(memoryRoot, 'core_memory.json.before-workspace-move'))).toBe(
      true
    );

    expect(result.rewritten).toMatchObject({
      sessions: 3,
      scheduledTasks: 1,
      memory_sessions: 2,
      memory_chunks: 2,
      sessionState: 1,
      coreMemory: 2,
    });
    expect(moveDefaultWorkspace(input).outcome).toBe('already-moved');
  });

  it('keeps the moved version of a file in both folders and puts the older one beside it', () => {
    write(path.join(current, '.cowork', 'mcp-servers.json'), '{"new":true}');
    write(path.join(older, '.cowork', 'mcp-servers.json'), '{"old":true}');
    write(path.join(current, 'same.md'), 'same');
    write(path.join(older, 'same.md'), 'same');

    const result = moveDefaultWorkspace(input);

    const aside = path.join(target, '.cowork', 'mcp-servers.from-open-cowork.json');
    expect(result.keptAside).toEqual([aside]);
    expect(fs.readFileSync(path.join(target, '.cowork', 'mcp-servers.json'), 'utf8')).toBe(
      '{"new":true}'
    );
    expect(fs.readFileSync(aside, 'utf8')).toBe('{"old":true}');
    expect(fs.existsSync(path.join(target, 'same.from-open-cowork.md'))).toBe(false);
  });

  it('never merges into a folder of the user own that already holds files', () => {
    write(path.join(current, 'report.md'), 'current');
    write(path.join(target, 'mine.md'), 'mine');
    makeSessionsDb([{ id: 's', cwd: current }]);

    const result = moveDefaultWorkspace(input);

    expect(result).toMatchObject({ outcome: 'kept-old', dir: current });
    expect(result.error).toContain('already holds files');
    expect(fs.existsSync(path.join(current, 'report.md'))).toBe(true);
    expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
      current
    );
    expect(fs.existsSync(input.markerPath)).toBe(false);
  });

  it('keeps the old workspace, and touches nothing, when the move fails', () => {
    write(path.join(current, 'report.md'), 'current');
    makeSessionsDb([{ id: 's', cwd: current }]);
    const result = moveDefaultWorkspace(input, {
      ...defaultMoveFs,
      renameSync: () => {
        throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
      },
      cpSync: () => {
        throw new Error('not reached');
      },
    });
    expect(result).toMatchObject({ outcome: 'kept-old', dir: current });
    expect(result.error).toContain('permission denied');
    expect(fs.existsSync(path.join(current, 'report.md'))).toBe(true);
    expect(fs.existsSync(target)).toBe(false);
    expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
      current
    );
  });

  const acrossVolumes = (from: string, to: string) => {
    if (from === current && to === target) {
      throw Object.assign(new Error('cross-device link'), { code: 'EXDEV' });
    }
    fs.renameSync(from, to);
  };

  it('copies across volumes, and keeps the source aside instead of deleting it', () => {
    write(path.join(current, 'report.md'), 'current');
    const moved = moveDefaultWorkspace(input, {
      ...defaultMoveFs,
      renameSync: acrossVolumes,
      cpSync: (from, to) => fs.cpSync(from, to, { recursive: true }),
    });
    expect(moved).toMatchObject({ outcome: 'moved', dir: target });
    expect(fs.readFileSync(path.join(target, 'report.md'), 'utf8')).toBe('current');
    expect(fs.existsSync(current)).toBe(false);
    expect(fs.readFileSync(path.join(`${current}.moved-to-documents`, 'report.md'), 'utf8')).toBe(
      'current'
    );
    expect(fs.existsSync(`${target}.partial`)).toBe(false);
  });

  it('keeps both copies when setting the source aside fails after the copy', () => {
    write(path.join(current, 'report.md'), 'current');
    const moved = moveDefaultWorkspace(input, {
      ...defaultMoveFs,
      renameSync: (from, to) => {
        if (from === current) {
          throw Object.assign(new Error(to === target ? 'cross-device link' : 'busy'), {
            code: to === target ? 'EXDEV' : 'EBUSY',
          });
        }
        fs.renameSync(from, to);
      },
      cpSync: (from, to) => fs.cpSync(from, to, { recursive: true }),
    });
    expect(moved).toMatchObject({ outcome: 'moved', dir: target });
    expect(moved.error).toBeUndefined();
    expect(fs.readFileSync(path.join(target, 'report.md'), 'utf8')).toBe('current');
    expect(fs.readFileSync(path.join(current, 'report.md'), 'utf8')).toBe('current');
  });

  it('removes only its own half-done copy when copying fails, and keeps the old workspace', () => {
    write(path.join(current, 'report.md'), 'current');
    const failed = moveDefaultWorkspace(input, {
      ...defaultMoveFs,
      renameSync: acrossVolumes,
      cpSync: (_from, to) => {
        write(path.join(to, 'partial.md'), 'half');
        throw new Error('disk full');
      },
    });
    expect(failed).toMatchObject({ outcome: 'kept-old', dir: current });
    expect(failed.error).toContain('disk full');
    expect(fs.existsSync(target)).toBe(false);
    expect(fs.existsSync(`${target}.partial`)).toBe(false);
    expect(fs.readFileSync(path.join(current, 'report.md'), 'utf8')).toBe('current');
    // Nothing was moved: the next start may try again from the beginning.
    expect(fs.existsSync(input.markerPath)).toBe(false);
  });

  it('never removes a folder named like the copy that the journal does not call its own', () => {
    const users = `${target}.partial`;
    write(path.join(users, 'mine.md'), 'mine');
    write(path.join(current, 'report.md'), 'current');
    const failed = moveDefaultWorkspace(input, {
      ...defaultMoveFs,
      renameSync: acrossVolumes,
      cpSync: () => {
        throw new Error('disk full');
      },
    });
    expect(failed.outcome).toBe('kept-old');
    expect(fs.readFileSync(path.join(users, 'mine.md'), 'utf8')).toBe('mine');

    const moved = moveDefaultWorkspace(input, {
      ...defaultMoveFs,
      renameSync: acrossVolumes,
      cpSync: (from, to) => fs.cpSync(from, to, { recursive: true }),
    });
    expect(moved.outcome).toBe('moved');
    expect(fs.readFileSync(path.join(users, 'mine.md'), 'utf8')).toBe('mine');
    expect(fs.readFileSync(path.join(target, 'report.md'), 'utf8')).toBe('current');
  });

  const journal = (phase: string, to = target, extra: Record<string, unknown> = {}) =>
    write(
      input.markerPath,
      JSON.stringify({ phase, from: current, older: [older], to, at: 'x', ...extra })
    );

  it('starts the copy again after a stop that left it half-done', () => {
    write(path.join(current, 'report.md'), 'current');
    journal('moving', target, { partial: `${target}.partial` });
    write(path.join(`${target}.partial`, 'half.md'), 'half');
    expect(moveDefaultWorkspace(input).outcome).toBe('moved');
    expect(fs.existsSync(`${target}.partial`)).toBe(false);
    expect(fs.readFileSync(path.join(target, 'report.md'), 'utf8')).toBe('current');
    expect(fs.existsSync(path.join(target, 'half.md'))).toBe(false);
  });

  it('finishes after a stop that had put the copy in place but not yet set the source aside', () => {
    write(path.join(current, 'report.md'), 'current');
    write(path.join(target, 'report.md'), 'current');
    write(path.join(target, '.sqowe-pilot-move'), 'mark-1');
    makeSessionsDb([{ id: 's', cwd: current }]);
    journal('moving', target, { copyMark: 'mark-1' });
    expect(moveDefaultWorkspace(input)).toMatchObject({ outcome: 'moved', dir: target });
    expect(fs.existsSync(current)).toBe(false);
    expect(fs.existsSync(`${current}.moved-to-documents`)).toBe(true);
    expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
      target
    );
  });

  it('finishes at the next start when a run stopped after moving the files', () => {
    write(path.join(current, 'report.md'), 'current');
    makeSessionsDb([{ id: 's', cwd: current }]);
    // A run that moved the files and stopped before rewriting anything.
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(current, target);
    journal('moved');

    const result = moveDefaultWorkspace(input);

    expect(result).toMatchObject({ outcome: 'moved', dir: target });
    expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
      target
    );
    expect(fs.existsSync(input.markerPath)).toBe(true);
  });

  it('does not take a folder for the copy because it holds the same files, without the mark', () => {
    write(path.join(current, 'report.md'), 'current');
    makeSessionsDb([{ id: 's', cwd: current }]);
    journal('moving', target, { copyMark: 'mark-1' });
    // The user's own folder happens to hold the very same file — but no mark.
    write(path.join(target, 'report.md'), 'current');
    write(path.join(target, 'mine.md'), 'mine');
    const result = moveDefaultWorkspace(input);
    expect(result).toMatchObject({ outcome: 'kept-old', dir: current });
    expect(fs.readdirSync(target).sort()).toEqual(['mine.md', 'report.md']);
    expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
      current
    );
  });

  it('touches nothing when a stopped run left the journal and someone else filled the target', () => {
    write(path.join(current, 'report.md'), 'current');
    makeSessionsDb([{ id: 's', cwd: current }]);
    journal('moving');
    write(path.join(target, 'theirs.md'), 'not ours');
    const result = moveDefaultWorkspace(input);
    expect(result).toMatchObject({ outcome: 'kept-old', dir: current });
    expect(result.error).toContain('holds other files');
    expect(fs.readFileSync(path.join(current, 'report.md'), 'utf8')).toBe('current');
    expect(fs.existsSync(`${current}.moved-to-documents`)).toBe(false);
    expect(fs.readdirSync(target)).toEqual(['theirs.md']);
    expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
      current
    );
    // The journal stays, for a later start once the target is ours again.
    expect(JSON.parse(fs.readFileSync(input.markerPath, 'utf8')).phase).toBe('moving');
  });

  it('stays on the new folder when the journal cannot record the move, and finishes later', () => {
    write(path.join(current, 'report.md'), 'current');
    makeSessionsDb([{ id: 's', cwd: current }]);
    const first = moveDefaultWorkspace(input, {
      ...defaultMoveFs,
      saveJson: (file, data) => {
        if ((data as { phase?: string }).phase !== 'moving') throw new Error('disk full');
        defaultMoveFs.saveJson(file, data);
      },
    });
    expect(first).toMatchObject({ outcome: 'moved', dir: target });
    expect(first.error).toContain('disk full');
    // The moved files are the workspace; the old folder is not brought back empty.
    expect(fs.existsSync(current)).toBe(false);
    expect(fs.readFileSync(path.join(target, 'report.md'), 'utf8')).toBe('current');

    const second = moveDefaultWorkspace(input);
    expect(second).toMatchObject({ outcome: 'moved', dir: target });
    expect(second.error).toBeUndefined();
    expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
      target
    );
  });

  it('brings in files written at the old path when a start could not rewrite the paths', () => {
    write(path.join(current, 'report.md'), 'current');
    write(input.sessionsDbPath, 'not a database');
    const first = moveDefaultWorkspace(input);
    expect(first).toMatchObject({ outcome: 'moved', dir: target });
    expect(first.error).toContain('next start');

    // Meanwhile something wrote at the old path again, and the database is readable.
    write(path.join(current, 'written-meanwhile.md'), 'new');
    fs.rmSync(input.sessionsDbPath);
    makeSessionsDb([{ id: 's', cwd: current }]);

    const second = moveDefaultWorkspace(input);
    expect(second).toMatchObject({ outcome: 'moved', dir: target });
    expect(fs.readFileSync(path.join(target, 'written-meanwhile.md'), 'utf8')).toBe('new');
    expect(fs.readFileSync(path.join(target, 'report.md'), 'utf8')).toBe('current');
    expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
      target
    );
    expect(fs.existsSync(current)).toBe(false);
    expect(fs.existsSync(`${current}.moved-to-documents`)).toBe(true);
  });

  it('resumes with the folders the journal names, whatever this start passes', () => {
    write(path.join(current, 'report.md'), 'current');
    journal('moving');
    const result = moveDefaultWorkspace({
      ...input,
      targetDir: path.join(base, 'Elsewhere', 'Sqowe Pilot'),
    });
    expect(result).toMatchObject({ outcome: 'moved', dir: target });
    expect(fs.existsSync(path.join(base, 'Elsewhere'))).toBe(false);
  });

  it('brings in an old folder an older version brought back after the move', () => {
    write(path.join(current, 'report.md'), 'current');
    expect(moveDefaultWorkspace(input).outcome).toBe('moved');
    // An older version of the app recreates the old folder and starts a chat there.
    write(path.join(current, 'from-old-version.md'), 'old version');
    fs.rmSync(input.sessionsDbPath, { force: true });
    makeSessionsDb([{ id: 'old-version-chat', cwd: current }]);

    expect(moveDefaultWorkspace(input)).toMatchObject({ outcome: 'moved', dir: target });
    expect(fs.readFileSync(path.join(target, 'from-old-version.md'), 'utf8')).toBe('old version');
    expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
      target
    );
    expect(fs.existsSync(current)).toBe(false);
    expect(moveDefaultWorkspace(input).outcome).toBe('already-moved');
  });

  it('keeps newer work saved at the old path under its name when bringing it back', () => {
    write(path.join(current, 'report.md'), 'before the move');
    expect(moveDefaultWorkspace(input).outcome).toBe('moved');
    // An older version brings the old folder back and saves a newer report there.
    write(path.join(current, 'report.md'), 'newer work');
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(path.join(current, 'report.md'), later, later);

    const result = moveDefaultWorkspace(input);
    expect(fs.readFileSync(path.join(target, 'report.md'), 'utf8')).toBe('newer work');
    const aside = path.join(target, 'report.from-sqowe-pilot.md');
    expect(fs.readFileSync(aside, 'utf8')).toBe('before the move');
    expect(result.keptAside).toEqual([aside]);
  });

  it('rewrites the paths even when a file cannot be brought in, and tries it again later', () => {
    if (process.getuid?.() === 0) return; // root reads any file
    write(path.join(current, 'report.md'), 'current');
    const locked = path.join(older, 'locked.md');
    write(locked, 'old');
    fs.chmodSync(locked, 0o000);
    makeSessionsDb([{ id: 's', cwd: current }]);
    try {
      const result = moveDefaultWorkspace(input);
      expect(result).toMatchObject({ outcome: 'moved', dir: target });
      expect(result.error).toContain('not brought in yet');
      expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
        target
      );
      expect(JSON.parse(fs.readFileSync(input.markerPath, 'utf8')).phase).toBe('moved');

      fs.chmodSync(locked, 0o644);
      const again = moveDefaultWorkspace(input);
      expect(again.error).toBeUndefined();
      expect(fs.readFileSync(path.join(target, 'locked.md'), 'utf8')).toBe('old');
      expect(JSON.parse(fs.readFileSync(input.markerPath, 'utf8')).phase).toBe('done');
    } finally {
      if (fs.existsSync(locked)) fs.chmodSync(locked, 0o644);
    }
  });

  it('puts a link beside one of another target instead of dropping it', () => {
    fs.mkdirSync(current, { recursive: true });
    fs.mkdirSync(older, { recursive: true });
    fs.symlinkSync('/a', path.join(current, 'link'));
    fs.symlinkSync('/b', path.join(older, 'link'));
    const result = moveDefaultWorkspace(input);
    expect(fs.readlinkSync(path.join(target, 'link'))).toBe('/a');
    expect(fs.readlinkSync(path.join(target, 'link.from-open-cowork'))).toBe('/b');
    expect(result.keptAside).toEqual([path.join(target, 'link.from-open-cowork')]);
  });

  it('brings in what was added to the older folder after the move, and only then', () => {
    write(path.join(current, 'report.md'), 'current');
    write(path.join(older, 'old.md'), 'old');
    expect(moveDefaultWorkspace(input).outcome).toBe('moved');
    expect(moveDefaultWorkspace(input).outcome).toBe('already-moved');

    write(path.join(older, 'added-later.md'), 'later');
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(path.join(older, 'added-later.md'), later, later);
    expect(moveDefaultWorkspace(input).outcome).toBe('moved');
    expect(fs.readFileSync(path.join(target, 'added-later.md'), 'utf8')).toBe('later');
    expect(moveDefaultWorkspace(input).outcome).toBe('already-moved');
  });

  it('never leaves a link missing when pointing it at the new folder fails', () => {
    write(path.join(current, 'data', 'a.csv'), 'a');
    const oldText = path.join(current, 'data', 'a.csv');
    fs.symlinkSync(oldText, path.join(current, 'latest'));
    const first = moveDefaultWorkspace(input, {
      ...defaultMoveFs,
      renameSync: (from, to) => {
        if (from.endsWith('.retarget')) throw new Error('no space left');
        fs.renameSync(from, to);
      },
    });
    expect(first.error).toContain('not brought in yet');
    expect(fs.readlinkSync(path.join(target, 'latest'))).toBe(oldText);
    expect(fs.existsSync(path.join(target, 'latest.retarget'))).toBe(false);
    expect(JSON.parse(fs.readFileSync(input.markerPath, 'utf8')).phase).toBe('moved');

    const second = moveDefaultWorkspace(input);
    expect(second.error).toBeUndefined();
    expect(fs.readlinkSync(path.join(target, 'latest'))).toBe(path.join(target, 'data', 'a.csv'));
  });

  it('leaves a folder alone that took the copy name after the copy was put in place', () => {
    write(path.join(current, 'report.md'), 'current');
    // A stopped run: the copy was renamed onto the target, the journal still names it.
    write(path.join(target, 'report.md'), 'current');
    write(path.join(target, '.sqowe-pilot-move'), 'mark-1');
    journal('moving', target, { partial: `${target}.partial`, copyMark: 'mark-1' });
    // Meanwhile the user made a folder of that name.
    write(path.join(`${target}.partial`, 'mine.md'), 'mine');
    expect(moveDefaultWorkspace(input).outcome).toBe('moved');
    expect(fs.readFileSync(path.join(`${target}.partial`, 'mine.md'), 'utf8')).toBe('mine');
  });

  it('puts no links beside their own copies after a move across volumes', () => {
    write(path.join(current, 'data', 'a.csv'), 'a');
    fs.symlinkSync(path.join(current, 'data', 'a.csv'), path.join(current, 'latest'));
    const result = moveDefaultWorkspace(input, {
      ...defaultMoveFs,
      renameSync: acrossVolumes,
      cpSync: (from, to) => fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true }),
    });
    expect(result).toMatchObject({ outcome: 'moved', keptAside: [] });
    expect(result.error).toBeUndefined();
    expect(fs.readdirSync(target).sort()).toEqual(['data', 'latest']);
    expect(fs.readlinkSync(path.join(target, 'latest'))).toBe(path.join(target, 'data', 'a.csv'));
  });

  const crossVolume = () => ({
    ...defaultMoveFs,
    renameSync: acrossVolumes,
    cpSync: (from: string, to: string) => fs.cpSync(from, to, { recursive: true }),
  });

  it('says where the copy set aside is, and restores nothing on its own, when the workspace went missing', () => {
    write(path.join(current, 'report.md'), 'current');
    expect(moveDefaultWorkspace(input, crossVolume()).outcome).toBe('moved');
    const aside = `${current}.moved-to-documents`;
    expect(JSON.parse(fs.readFileSync(input.markerPath, 'utf8')).aside).toBe(aside);

    fs.rmSync(target, { recursive: true });
    const result = moveDefaultWorkspace(input);
    expect(result).toMatchObject({ outcome: 'moved', dir: target });
    expect(result.error).toContain('created again');
    expect(result.error).toContain(aside);
    expect(fs.readdirSync(target)).toEqual([]);
    expect(fs.readFileSync(path.join(aside, 'report.md'), 'utf8')).toBe('current');
  });

  it('keeps recording the first copy set aside, and leaves a folder of a similar name alone', () => {
    const users = `${current}.moved-to-documents`;
    write(path.join(users, 'unrelated.md'), 'not the backup');
    write(path.join(current, 'report.md'), 'current');
    expect(moveDefaultWorkspace(input, crossVolume()).outcome).toBe('moved');
    const first = JSON.parse(fs.readFileSync(input.markerPath, 'utf8')).aside;
    expect(first).toBe(`${current}.moved-to-documents-2`);

    // An old version brings the old folder back and saves one new file there.
    write(path.join(current, 'later.md'), 'later');
    expect(moveDefaultWorkspace(input).outcome).toBe('moved');
    expect(fs.readFileSync(path.join(target, 'later.md'), 'utf8')).toBe('later');
    expect(JSON.parse(fs.readFileSync(input.markerPath, 'utf8')).aside).toBe(first);
    expect(fs.readFileSync(path.join(first, 'report.md'), 'utf8')).toBe('current');
    expect(fs.readFileSync(path.join(`${current}.moved-to-documents-3`, 'later.md'), 'utf8')).toBe(
      'later'
    );
    expect(fs.readdirSync(users)).toEqual(['unrelated.md']);
  });

  it('brings in a source still there when the workspace went missing after the move', () => {
    write(path.join(current, 'report.md'), 'current');
    expect(moveDefaultWorkspace(input).outcome).toBe('moved');
    fs.rmSync(target, { recursive: true });
    // An old version brought the old folder back meanwhile.
    write(path.join(current, 'later.md'), 'later');
    const result = moveDefaultWorkspace(input);
    expect(result).toMatchObject({ outcome: 'moved', dir: target });
    expect(result.error).toContain('created again');
    expect(fs.readFileSync(path.join(target, 'later.md'), 'utf8')).toBe('later');
    expect(fs.existsSync(current)).toBe(false);
  });

  it('says so, rather than reporting success, when a missing workspace has nothing to restore', () => {
    journal('done');
    const result = moveDefaultWorkspace(input);
    expect(result).toMatchObject({ outcome: 'moved', dir: target });
    expect(result.error).toContain('created again');
    expect(fs.existsSync(target)).toBe(true);
  });

  it('does not take a filled target for a finished move when there was no source to move', () => {
    // Only the older workspace existed; a run wrote the journal and stopped.
    write(path.join(older, 'old-only.md'), 'old');
    makeSessionsDb([{ id: 's', cwd: older }]);
    journal('moving', target, { fromExisted: false });
    write(path.join(target, 'mine.md'), 'mine');

    const result = moveDefaultWorkspace(input);
    expect(result).toMatchObject({ outcome: 'kept-old' });
    expect(fs.readdirSync(target)).toEqual(['mine.md']);
    expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
      older
    );
    expect(JSON.parse(fs.readFileSync(input.markerPath, 'utf8')).phase).toBe('moving');
  });

  it("does not merge an older workspace alone into a folder of the user's own", () => {
    write(path.join(older, 'old-only.md'), 'old');
    write(path.join(target, 'mine.md'), 'mine');
    makeSessionsDb([{ id: 's', cwd: older }]);
    const result = moveDefaultWorkspace(input);
    expect(result).toMatchObject({ outcome: 'kept-old', dir: current });
    expect(fs.readdirSync(target)).toEqual(['mine.md']);
    expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
      older
    );
    expect(fs.existsSync(input.markerPath)).toBe(false);
  });

  it('uses a folder of that name as it is when there is nothing to move', () => {
    write(path.join(target, 'mine.md'), 'mine');
    expect(moveDefaultWorkspace(input)).toMatchObject({ outcome: 'fresh', dir: target });
    expect(fs.readdirSync(target)).toEqual(['mine.md']);
  });

  it('keeps both texts when two old workspaces pinned the same key', () => {
    write(path.join(current, 'a.md'), 'a');
    const fromCurrent = hashWorkspaceKey(current);
    const fromOlder = hashWorkspaceKey(older);
    write(
      path.join(memoryRoot, 'core_memory.json'),
      JSON.stringify({
        [`preferences.tone@${fromCurrent}`]: {
          value: 'short answers',
          sourceWorkspaces: [current],
          workspacePinned: true,
          scopeHash: fromCurrent,
        },
        [`preferences.tone@${fromOlder}`]: {
          value: 'long answers',
          sourceWorkspaces: [older],
          workspacePinned: true,
          scopeHash: fromOlder,
        },
        [`preferences.lang@${fromCurrent}`]: {
          value: 'Russian',
          sourceWorkspaces: [current],
          workspacePinned: true,
          scopeHash: fromCurrent,
        },
        [`preferences.lang@${fromOlder}`]: {
          value: 'Russian',
          sourceWorkspaces: [older],
          workspacePinned: true,
          scopeHash: fromOlder,
        },
      })
    );
    moveDefaultWorkspace(input);
    const core = JSON.parse(fs.readFileSync(path.join(memoryRoot, 'core_memory.json'), 'utf8'));
    const newHash = hashWorkspaceKey(target);
    const tones = [core[`preferences.tone@${newHash}`], core[`preferences.tone_2@${newHash}`]];
    expect(tones.map((t) => t?.value).sort()).toEqual(['long answers', 'short answers']);
    expect(core[`preferences.lang@${newHash}`]).toMatchObject({
      value: 'Russian',
      sourceWorkspaces: [target],
    });
    expect(core[`preferences.lang_2@${newHash}`]).toBeUndefined();
  });

  it('keeps the old workspace, without throwing, when the target is a file', () => {
    write(path.join(current, 'report.md'), 'current');
    write(target, 'a file where the folder should be');
    expect(moveDefaultWorkspace(input)).toMatchObject({ outcome: 'kept-old', dir: current });
  });

  it('never goes back to the old folder once the move is done, even if the target breaks', () => {
    journal('done');
    write(target, 'a file where the folder should be');
    const result = moveDefaultWorkspace(input);
    expect(result).toMatchObject({ outcome: 'moved', dir: target });
    expect(result.error).toContain('not a folder');
    expect(fs.existsSync(current)).toBe(false);
  });

  it('touches nothing more when the journal cannot record a cross-volume copy', () => {
    write(path.join(current, 'report.md'), 'current');
    write(path.join(older, 'old-only.md'), 'old');
    makeSessionsDb([{ id: 's', cwd: current }]);
    const first = moveDefaultWorkspace(input, {
      ...defaultMoveFs,
      renameSync: acrossVolumes,
      cpSync: (from, to) => fs.cpSync(from, to, { recursive: true }),
      saveJson: (file, data) => {
        if ((data as { phase?: string }).phase === 'moved') throw new Error('userData is full');
        defaultMoveFs.saveJson(file, data);
      },
    });
    // The copy is the workspace now; the source stays as it was.
    expect(first).toMatchObject({ outcome: 'moved', dir: target });
    expect(first.error).toContain('userData is full');
    // Nothing merged or rewritten yet, so that the copy is still the very tree of the source.
    expect(fs.existsSync(path.join(target, 'old-only.md'))).toBe(false);
    expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
      current
    );

    // Work goes on in the copy — and even something written into the source meanwhile does
    // not undo the proof, which is the mark, not the content.
    write(path.join(target, 'meanwhile.md'), 'meanwhile');
    write(path.join(current, 'into-source.md'), 'source');
    const second = moveDefaultWorkspace(input);
    expect(second).toMatchObject({ outcome: 'moved', dir: target });
    expect(second.error).toBeUndefined();
    expect(fs.readFileSync(path.join(target, 'old-only.md'), 'utf8')).toBe('old');
    expect(query<{ cwd: string }>(input.sessionsDbPath, 'SELECT cwd FROM sessions')[0].cwd).toBe(
      target
    );
    expect(fs.readFileSync(path.join(target, 'meanwhile.md'), 'utf8')).toBe('meanwhile');
    expect(fs.readFileSync(path.join(target, 'into-source.md'), 'utf8')).toBe('source');
    expect(fs.existsSync(path.join(target, '.sqowe-pilot-move'))).toBe(false);
    expect(JSON.parse(fs.readFileSync(input.markerPath, 'utf8')).phase).toBe('done');
  });

  it('removes a copy named in the journal only when it is one this move would make', () => {
    write(path.join(current, 'report.md'), 'current');
    const notOurs = path.join(base, 'Projects', 'important');
    write(path.join(notOurs, 'keep.md'), 'keep');
    journal('moving', target, { partial: notOurs });
    expect(moveDefaultWorkspace(input).outcome).toBe('moved');
    expect(fs.readFileSync(path.join(notOurs, 'keep.md'), 'utf8')).toBe('keep');
  });

  it('points links that named the old folders at the new one', () => {
    write(path.join(current, 'data', 'a.csv'), 'a');
    write(path.join(older, 'data', 'b.csv'), 'b');
    fs.symlinkSync(path.join(current, 'data', 'a.csv'), path.join(current, 'latest'));
    fs.symlinkSync(path.join(older, 'data', 'b.csv'), path.join(older, 'previous'));
    fs.symlinkSync('/etc/hosts', path.join(current, 'outside'));
    fs.symlinkSync('data/a.csv', path.join(current, 'relative'));

    moveDefaultWorkspace(input);

    expect(fs.readlinkSync(path.join(target, 'latest'))).toBe(path.join(target, 'data', 'a.csv'));
    expect(fs.readlinkSync(path.join(target, 'previous'))).toBe(path.join(target, 'data', 'b.csv'));
    expect(fs.readlinkSync(path.join(target, 'outside'))).toBe('/etc/hosts');
    expect(fs.readlinkSync(path.join(target, 'relative'))).toBe('data/a.csv');
    expect(fs.readFileSync(path.join(target, 'latest'), 'utf8')).toBe('a');
  });

  it('keeps the old workspace, without throwing, when the journal cannot be written', () => {
    write(path.join(current, 'report.md'), 'current');
    write(path.join(base, 'not-a-folder'), 'x');
    const result = moveDefaultWorkspace({
      ...input,
      markerPath: path.join(base, 'not-a-folder', 'marker.json'),
    });
    expect(result).toMatchObject({ outcome: 'kept-old', dir: current });
    expect(result.error).toContain('unexpected');
    expect(fs.readFileSync(path.join(current, 'report.md'), 'utf8')).toBe('current');
  });

  it('moves into an empty folder of that name', () => {
    write(path.join(current, 'report.md'), 'current');
    fs.mkdirSync(target, { recursive: true });
    write(path.join(target, '.DS_Store'), '');
    expect(moveDefaultWorkspace(input).outcome).toBe('moved');
    expect(fs.readFileSync(path.join(target, 'report.md'), 'utf8')).toBe('current');
  });
});
