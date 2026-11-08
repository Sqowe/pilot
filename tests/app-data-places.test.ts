/**
 * The app's own data folders — the settings with the access keys, the chats, the memory —
 * ask before any read or change, like a place where secrets are kept: bash by what the
 * command says, the read family and `write` / `edit` by the path, and a `write` / `edit`
 * also by the text it puts into a file. Real temporary folders stand in for the data
 * folder; nothing here touches the app's real data.
 *
 * The case behind it: an agent wrote a script to `/tmp` (a trusted directory) and ran it
 * with `python3` (trusted under `*`); the script rewrote the memory file, and nothing asked.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildAppDataPlaces,
  checkBashSecretLocations,
  checkToolAppDataPlace,
  type AppDataPlace,
} from '../src/shared/bash-restrictions/secret-locations';
import {
  decidePermissionDetailed,
  forgetSessionPermissions,
  rememberAlwaysAllow,
  setAppDataPlacesLookup,
  setBashCommandLists,
  setPermissionRules,
  setSessionCwd,
  setTrustedDirectories,
} from '../src/main/config/permission-rules-store';

let base: string;
let support: string;
let dataDir: string;
let legacyDir: string;
let movedMemory: string;
let workspace: string;
let skillsOutside: string;
let places: AppDataPlace[];
let linkedDataDir: string;
let linkedPlaces: AppDataPlace[];

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'app-data-places-')));
  support = path.join(base, 'Library', 'Application Support');
  dataDir = path.join(support, 'sqowe-pilot');
  legacyDir = path.join(support, 'open-cowork');
  movedMemory = path.join(base, 'Dropbox', 'pilot-memory');
  workspace = path.join(base, 'src', 'project');
  skillsOutside = path.join(base, '.kiro', 'skills', 'pdf');
  for (const dir of [
    path.join(dataDir, 'memory'),
    path.join(dataDir, 'default_working_dir'),
    path.join(dataDir, 'claude', 'skills'),
    path.join(dataDir, 'claude-backup'),
    legacyDir,
    movedMemory,
    workspace,
    skillsOutside,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(path.join(dataDir, 'config.json'), 'x');
  fs.writeFileSync(path.join(dataDir, 'memory', 'core_memory.json'), '{}');
  fs.writeFileSync(path.join(legacyDir, 'config.json'), 'x');
  fs.writeFileSync(path.join(movedMemory, 'core_memory.json'), '{}');
  fs.writeFileSync(path.join(skillsOutside, 'SKILL.md'), 'x');
  // As on a real install: the skills folder holds links to skills kept elsewhere.
  fs.symlinkSync(skillsOutside, path.join(dataDir, 'claude', 'skills', 'pdf'));
  // A link in the default workspace, and one in a project, that lead into the memory folder.
  fs.symlinkSync(path.join(dataDir, 'memory'), path.join(dataDir, 'default_working_dir', 'mem'));
  fs.symlinkSync(path.join(dataDir, 'memory'), path.join(workspace, 'innocent'));

  places = buildAppDataPlaces({
    dataDir,
    allowedInDataDir: ['default_working_dir', 'claude'],
    otherDirs: [path.join(dataDir, 'memory'), legacyDir, movedMemory],
  });

  // A second data folder whose allowed `claude` was replaced by a link to the folder itself.
  linkedDataDir = path.join(support, 'linked-pilot');
  fs.mkdirSync(linkedDataDir, { recursive: true });
  fs.writeFileSync(path.join(linkedDataDir, 'config.json'), 'x');
  fs.symlinkSync(linkedDataDir, path.join(linkedDataDir, 'claude'));
  linkedPlaces = buildAppDataPlaces({
    dataDir: linkedDataDir,
    allowedInDataDir: ['claude'],
    otherDirs: [],
  });
});

afterAll(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe('buildAppDataPlaces', () => {
  it('names the data folder by itself in commands, and with its parent everywhere', () => {
    expect(places[0]).toEqual({
      root: dataDir,
      allowed: ['default_working_dir', 'claude'],
      textMarkers: ['Application Support/sqowe-pilot'],
      split: { parent: 'Application Support', name: 'sqowe-pilot' },
    });
  });

  it('adds the other folders by name with parent only, and skips one the data folder covers', () => {
    expect(places.slice(1)).toEqual([
      {
        root: legacyDir,
        allowed: [],
        textMarkers: ['Application Support/open-cowork'],
        split: { parent: 'Application Support', name: 'open-cowork' },
      },
      {
        root: movedMemory,
        allowed: [],
        textMarkers: ['Dropbox/pilot-memory'],
        split: { parent: 'Dropbox', name: 'pilot-memory' },
      },
    ]);
  });

  it('keeps a folder that sits in an allowed sub-folder, and ignores blanks and repeats', () => {
    const inside = path.join(dataDir, 'default_working_dir', 'memory');
    const built = buildAppDataPlaces({
      dataDir,
      allowedInDataDir: ['default_working_dir'],
      otherDirs: ['', '   ', inside, `${inside}/`, dataDir],
    });
    expect(built.map((place) => place.root)).toEqual([dataDir, inside]);
  });
});

describe('bash', () => {
  const asks = (command: string, cwd: string | undefined = workspace) =>
    checkBashSecretLocations(command, { places, cwd, homeDir: base });

  it('asks for the command that rewrote the memory file', () => {
    const command =
      `cd "${dataDir}/memory" && cp core_memory.json.bak core_memory.json && ` +
      `rm core_memory.json.bak && python3 -c "import json; json.load(open('core_memory.json'))"`;
    expect(asks(command)).toEqual({ kind: 'secret-location', location: dataDir });
  });

  it('asks however the data folder is written', () => {
    for (const command of [
      'cat ~/Library/Application\\ Support/sqowe-pilot/config.json',
      'ls "$HOME/Library/Application Support/sqowe-pilot"',
      'cd ~/Library/Application\\ Support && cat sqowe-pilot/config.json',
      "cat ~/Library/Application\\ Support/sqo''we-pilot/config.json",
      'cat ~/LIBRARY/application\\ support/SQOWE-PILOT/config.json',
      'sqlite3 "$HOME/Library/Application Support/sqowe-pilot/data/cowork.db" .tables',
    ]) {
      expect(asks(command), command).toEqual({ kind: 'secret-location', location: dataDir });
    }
  });

  it('asks for the other folders, by name with parent', () => {
    expect(asks(`cat "${legacyDir}/config.json"`)).toEqual({
      kind: 'secret-location',
      location: legacyDir,
    });
    expect(asks('cat ~/Dropbox/pilot-memory/core_memory.json')).toEqual({
      kind: 'secret-location',
      location: movedMemory,
    });
  });

  it('leaves the default workspace and the skills alone', () => {
    for (const command of [
      `ls "${dataDir}/default_working_dir/notes"`,
      `cat ~/Library/Application\\ Support/sqowe-pilot/claude/skills/pdf/SKILL.md`,
      `uv run "${dataDir}/claude/skills/pdf/run.py" --out "${dataDir}/default_working_dir/out.pdf"`,
      `cd "${dataDir}/default_working_dir" && ls`,
    ]) {
      expect(asks(command), command).toBeNull();
    }
  });

  it('asks when a path leaves an allowed sub-folder, or only looks like one', () => {
    for (const command of [
      `cat "${dataDir}/default_working_dir/../config.json"`,
      `cat "${dataDir}/claude/skills/../../memory/core_memory.json"`,
      `ls "${dataDir}/claude-backup"`,
      `ls "${dataDir}/default_working_dir.old"`,
      `cat "${dataDir}/default_working_dir/a" "${dataDir}/config.json"`,
    ]) {
      expect(asks(command), command).toEqual({ kind: 'secret-location', location: dataDir });
    }
  });

  it('asks for a relative path that leaves the default workspace, when run from it', () => {
    const inDefault = path.join(dataDir, 'default_working_dir');
    expect(asks('cat ../memory/core_memory.json', inDefault)).toEqual({
      kind: 'secret-location',
      location: dataDir,
    });
    expect(asks('cat ../config.json', path.join(inDefault, 'mem'))).not.toBeNull();
    expect(asks('ls -la', inDefault)).toBeNull();
    expect(asks('cat ../README.md', workspace)).toBeNull();
  });

  it('reads Windows paths with backslashes the same way', () => {
    const windows: AppDataPlace = {
      root: 'C:\\Users\\me\\AppData\\Roaming\\sqowe-pilot',
      allowed: ['default_working_dir'],
      textMarkers: ['Roaming/sqowe-pilot'],
    };
    const check = (command: string) =>
      // A known directory: this checks the text; the paths are not Windows paths here.
      checkBashSecretLocations(command, { places: [windows], cwd: workspace });
    expect(
      check('type "C:\\Users\\me\\AppData\\Roaming\\sqowe-pilot\\config.json"')
    ).not.toBeNull();
    expect(
      check('type "C:\\Users\\me\\AppData\\Roaming\\sqowe-pilot\\default_working_dir\\a.txt"')
    ).toBeNull();
  });

  it('leaves alone what only looks similar', () => {
    for (const command of [
      'cd ~/src/open-cowork && npm test',
      'grep -rn "pilot" src',
      'npm view sqowe-pilotage',
      'ls ~/Library/Application\\ Support/other-app',
      'cat ~/Dropbox/pilot-memory-old/notes.txt',
      'ls ~/Library/Application\\ Support/sqowe-pilot-dev',
      'cat ~/Library/Application\\ Support/.sqowe-pilot/x',
    ]) {
      expect(asks(command), command).toBeNull();
    }
  });

  it('is not thrown off by a letter whose lower case is longer, before the path', () => {
    // 'İ'.toLowerCase() is two characters: folded as a whole, the text would shift past
    // the marker and hide it.
    for (const command of [
      'İ=1 cat ~/Library/Application\\ Support/sqowe-pilot/config.json',
      `echo ẞİİ; cat "${dataDir}/memory/core_memory.json"`,
      `cat "${dataDir}/İ/x"`,
    ]) {
      expect(asks(command), command).toEqual({ kind: 'secret-location', location: dataDir });
    }
  });

  it('asks for a step out of an allowed sub-folder in another piece of the command', () => {
    for (const command of [
      `cd "${dataDir}/default_working_dir" && cat ../config.json`,
      `cd "${dataDir}/default_working_dir"; cat ../memory/core_memory.json`,
      `cd ~/Library/Application\\ Support/sqowe-pilot/claude/skills/pdf && cat ../../../config.json`,
      `python3 -c "import os; os.chdir('${dataDir}/default_working_dir'); open('../memory/core_memory.json')"`,
    ]) {
      expect(asks(command), command).toEqual({ kind: 'secret-location', location: dataDir });
    }
  });

  it('follows a link in an allowed sub-folder that leads into the data', () => {
    expect(asks(`cat "${dataDir}/default_working_dir/mem/core_memory.json"`)).toEqual({
      kind: 'secret-location',
      location: dataDir,
    });
    expect(asks('cat ~/Library/Application\\ Support/sqowe-pilot/default_working_dir/mem')).toEqual(
      { kind: 'secret-location', location: dataDir }
    );
    // A link that leads elsewhere — the skills — stays free.
    expect(asks(`cat "${dataDir}/claude/skills/pdf/SKILL.md"`)).toBeNull();
  });

  it('asks through an allowed sub-folder that is itself a link to the data folder', () => {
    expect(
      checkBashSecretLocations(`cat "${linkedDataDir}/claude/config.json"`, {
        places: linkedPlaces,
        cwd: workspace,
      })
    ).toEqual({ kind: 'secret-location', location: linkedDataDir });
  });

  it('reads a path by where it leads, however it is spelled', () => {
    for (const [command, location] of [
      ['cat ~/Library/Application\\ Support/./sqowe-pilot/config.json', dataDir],
      ['cat ~/Library/Application\\ Support//sqowe-pilot/config.json', dataDir],
      ['cat ~/Library/Application\\ Support/x/../sqowe-pilot/config.json', dataDir],
      ['cat ~/Library/Application\\ Support/./open-cowork/config.json', legacyDir],
      ['cat ~/Library/Application\\ Support/x/../open-cowork/config.json', legacyDir],
      ['cat ~/Dropbox//pilot-memory/core_memory.json', movedMemory],
      ['cat ~/Dropbox/./pilot-memory/core_memory.json', movedMemory],
    ]) {
      expect(asks(command), command).toEqual({ kind: 'secret-location', location });
    }
  });

  it('follows a cd in another piece of the command, after && and after ;', () => {
    for (const [command, location] of [
      ['cd ~/Library/Application\\ Support && cat open-cowork/config.json', legacyDir],
      ['cd ~/Library/Application\\ Support; cat open-cowork/config.json', legacyDir],
      ['cd ~/Dropbox && cat pilot-memory/core_memory.json', movedMemory],
      ['cd ~/Dropbox; cat pilot-memory/core_memory.json', movedMemory],
      [`cd "${dataDir}/default_working_dir" && cd ..&& cat config.json`, dataDir],
    ]) {
      expect(asks(command), command).toEqual({ kind: 'secret-location', location });
    }
  });

  it('asks for .. glued to an operator, run from the default workspace', () => {
    const inDefault = path.join(dataDir, 'default_working_dir');
    for (const command of [
      'cd ..&& cat config.json',
      'cd ..; cat config.json',
      'cat ..>/tmp/out',
    ]) {
      expect(asks(command, inDefault), command).toEqual({
        kind: 'secret-location',
        location: dataDir,
      });
    }
  });

  it('follows links and relative paths in bash as the tools do', () => {
    expect(asks('cat innocent/core_memory.json')).toEqual({
      kind: 'secret-location',
      location: dataDir,
    });
    expect(asks('cat mem/core_memory.json', path.join(dataDir, 'default_working_dir'))).toEqual({
      kind: 'secret-location',
      location: dataDir,
    });
    expect(asks('cat config.json', dataDir)).toEqual({
      kind: 'secret-location',
      location: dataDir,
    });
  });

  it('asks when it loses track of the directory in a command that names a data folder', () => {
    expect(asks(`cd "$DIR" && cp notes.txt "${dataDir}/default_working_dir/"`)).toEqual({
      kind: 'secret-location',
      location: dataDir,
    });
    expect(asks('cd "$DIR" && cat notes.txt')).toBeNull();
  });

  it('keeps ordinary work in the default workspace free', () => {
    const inDefault = path.join(dataDir, 'default_working_dir');
    for (const command of [
      'ls -la',
      'cat notes.md',
      'python3 run.py --out report.pdf',
      'mkdir -p out && cd out && touch a.txt',
      `uv run "${dataDir}/claude/skills/pdf/run.py" notes.md`,
    ]) {
      expect(asks(command, inDefault), command).toBeNull();
    }
  });

  it('keeps the directories it reached when it cannot follow a step, and asks from inside', () => {
    const inDefault = path.join(dataDir, 'default_working_dir');
    const failedCds = Array.from({ length: 9 }, (_, i) => `cd /missing${i}`).join('; ');
    for (const command of [
      'pushd .; cat ../config.json',
      'eval true; cat ../config.json',
      'source x.sh; cat ../config.json',
      'cd "$DIR"; cat ../config.json',
      `${failedCds}; cat ../config.json`,
      'popd; cat ../config.json',
      // Fails closed: from inside the data folder, a step it cannot follow asks by itself.
      'pushd && ls',
      'eval "cd /tmp" && ls',
    ]) {
      expect(asks(command, inDefault), command).toEqual({
        kind: 'secret-location',
        location: dataDir,
      });
    }
    // From an ordinary project the same steps are free.
    for (const command of ['pushd . && ls', 'source .venv/bin/activate && python3 x.py']) {
      expect(asks(command), command).toBeNull();
    }
  });

  it('judges a word with a part of unknown value by its known start', () => {
    const inDefault = path.join(dataDir, 'default_working_dir');
    for (const [command, cwd] of [
      ['cat ../"$f"', inDefault],
      ['cat ../$X', inDefault],
      ['cd /nonexistent; cat "$PWD/config.json"', dataDir],
      [`cat "${dataDir}/$f"`, workspace],
      [`cat "${support}/$X/config.json"`, workspace],
    ]) {
      expect(asks(command, cwd), command).toEqual({ kind: 'secret-location', location: dataDir });
    }
    for (const command of ['cat ../"$f"', 'cat /etc/$f', 'for f in *.md; do cat "$f"; done']) {
      expect(asks(command), command).toBeNull();
    }
  });

  it('resolves a relative known start from where the shell is', () => {
    const sibling = path.join(support, 'other-app');
    for (const [command, cwd] of [
      ['cat sqowe-pilot/$f', support],
      ['cat "sqowe-pilot/$f"', support],
      ['cat ../$f', sibling],
      ['cat ../sqowe-pilot/$f', sibling],
    ]) {
      expect(asks(command, cwd), command).toEqual({ kind: 'secret-location', location: dataDir });
    }
    // An empty start stays free from outside the data folder: it could be anything.
    expect(asks('cat "$f"', support)).toBeNull();
  });

  it('follows pushd and a wrapped cd as it follows cd', () => {
    const sibling = path.join(support, 'other-app');
    for (const command of [
      'pushd .. && cat sqowe-pilot/config.json',
      'builtin cd .. && cat sqowe-pilot/config.json',
      'command cd .. && cat sqowe-pilot/config.json',
      'cd .. && cat sqowe-pilot/config.json',
    ]) {
      expect(asks(command, sibling), command).toEqual({
        kind: 'secret-location',
        location: dataDir,
      });
    }
    const inDefault = path.join(dataDir, 'default_working_dir');
    expect(asks('pushd /tmp && ls', inDefault)).toBeNull();
    expect(asks('pushd out && cat notes.md', inDefault)).toBeNull();
  });

  it('looks above the directories it kept when a step it cannot follow may have gone up', () => {
    const sibling = path.join(support, 'other-app');
    expect(asks('eval "cd .."; cat sqowe-pilot/config.json', sibling)).toEqual({
      kind: 'secret-location',
      location: dataDir,
    });
    expect(asks('source .venv/bin/activate && python3 run.py')).toBeNull();
  });

  it('leaves behind a directory that a cd joined by && certainly left', () => {
    const inDefault = path.join(dataDir, 'default_working_dir');
    expect(asks('cd /tmp && source script.sh', inDefault)).toBeNull();
    // After `;` the cd may have failed: the default workspace is still possible.
    expect(asks('cd /tmp; source script.sh', inDefault)).toEqual({
      kind: 'secret-location',
      location: dataDir,
    });
  });

  it('does not take a folder of the same name elsewhere for the data folder', () => {
    for (const command of [
      'cd ~/src/sqowe-pilot && npm test',
      'git clone https://example.com/sqowe-pilot.git',
      'ls ~/src/open-cowork',
    ]) {
      expect(asks(command), command).toBeNull();
    }
  });

  it('knows nothing of app data without the places — the pi CLI passes none', () => {
    expect(checkBashSecretLocations(`cat "${dataDir}/config.json"`)).toBeNull();
    expect(
      checkBashSecretLocations(`cat "${dataDir}/config.json"`, { places: [], cwd: workspace })
    ).toBeNull();
  });
});

describe('the read family, write and edit', () => {
  const check = (
    tool: string,
    input: Record<string, unknown>,
    cwd: string | undefined = workspace
  ) => checkToolAppDataPlace(tool, input, { cwd, places });

  it('asks for a path inside a data folder, naming the path', () => {
    for (const target of [
      path.join(dataDir, 'config.json'),
      path.join(dataDir, 'memory', 'core_memory.json'),
      path.join(dataDir, 'logs'),
      path.join(legacyDir, 'config.json'),
      path.join(movedMemory, 'core_memory.json'),
    ]) {
      expect(check('read', { path: target }), target).toEqual({
        kind: 'secret-location',
        location: target,
      });
    }
  });

  it('covers ls, grep, find, write and edit as well', () => {
    const target = path.join(dataDir, 'memory', 'core_memory.json');
    for (const tool of ['ls', 'grep', 'find', 'write', 'edit', 'READ']) {
      expect(check(tool, { path: target }), tool).not.toBeNull();
    }
    expect(check('bash', { path: target })).toBeNull();
    expect(check('mcp__files__read', { path: target })).toBeNull();
  });

  it('leaves the default workspace and the skills alone, links to elsewhere included', () => {
    expect(check('read', { path: path.join(dataDir, 'default_working_dir', 'a.txt') })).toBeNull();
    expect(
      check('write', { path: 'notes.md' }, path.join(dataDir, 'default_working_dir'))
    ).toBeNull();
    expect(
      check('read', { path: path.join(dataDir, 'claude', 'skills', 'pdf', 'SKILL.md') })
    ).toBeNull();
  });

  it('follows links into a data folder, from an allowed sub-folder or from anywhere', () => {
    const viaDefault = path.join(dataDir, 'default_working_dir', 'mem', 'core_memory.json');
    expect(check('read', { path: viaDefault })).toEqual({
      kind: 'secret-location',
      location: viaDefault,
    });
    expect(check('edit', { path: 'innocent/core_memory.json' })).toEqual({
      kind: 'secret-location',
      location: path.join(workspace, 'innocent', 'core_memory.json'),
    });
  });

  it('asks for a relative path that leaves the default workspace', () => {
    expect(
      check('read', { path: '../config.json' }, path.join(dataDir, 'default_working_dir'))
    ).toEqual({
      kind: 'secret-location',
      location: path.join(dataDir, 'config.json'),
    });
  });

  it('asks for a write whose text names a data folder: the script written to /tmp', () => {
    const script = [
      'import json, shutil',
      `path = "${dataDir}/memory/core_memory.json"`,
      'shutil.copy2(path, path + ".bak")',
    ].join('\n');
    expect(check('write', { path: '/tmp/mem_update.py', content: script })).toEqual({
      kind: 'secret-location',
      location: dataDir,
    });
    expect(
      check('write', {
        path: '/tmp/a.py',
        content: 'p = os.path.expanduser("~/Library/Application Support/sqowe-pilot/config.json")',
      })
    ).not.toBeNull();
    expect(
      check('write', {
        path: '/tmp/a.sh',
        content: 'cat ~/Library/Application\\ Support/open-cowork/config.json',
      })
    ).toEqual({ kind: 'secret-location', location: legacyDir });
  });

  it('finds the folder in a written script after a letter whose lower case is longer', () => {
    const content = `# İstanbul\np = "~/Library/Application Support/sqowe-pilot/config.json"`;
    expect(check('write', { path: '/tmp/a.py', content })).toEqual({
      kind: 'secret-location',
      location: dataDir,
    });
  });

  it('asks for a written script that steps out of an allowed sub-folder', () => {
    const content = [
      'import os',
      `os.chdir("${dataDir}/default_working_dir")`,
      'open("../memory/core_memory.json", "w").write("{}")',
    ].join('\n');
    expect(check('write', { path: '/tmp/a.py', content })).toEqual({
      kind: 'secret-location',
      location: dataDir,
    });
  });

  it('finds the folder in a written script however the path is spelled, or split', () => {
    for (const [content, location] of [
      [`p = "${support}/./sqowe-pilot/config.json"`, dataDir],
      [`p = "${support}//sqowe-pilot/memory/core_memory.json"`, dataDir],
      [`p = "${support}/x/../sqowe-pilot/config.json"`, dataDir],
      [`p = "${support}/./open-cowork/config.json"`, legacyDir],
      [`p = "${base}/Dropbox/x/../pilot-memory/core_memory.json"`, movedMemory],
      [
        'base = os.path.expanduser("~/Library/Application Support")\n' +
          'open(os.path.join(base, "open-cowork", "config.json"))',
        legacyDir,
      ],
      ['cd ~/Library/Application\\ Support\ncat sqowe-pilot/memory/core_memory.json', dataDir],
    ]) {
      expect(check('write', { path: '/tmp/a.py', content }), content).toEqual({
        kind: 'secret-location',
        location,
      });
    }
  });

  it('follows a path spelled out in a written script through a link', () => {
    const viaLink = path.join(dataDir, 'default_working_dir', 'mem', 'core_memory.json');
    expect(check('write', { path: '/tmp/a.py', content: `open("${viaLink}", "w")` })).toEqual({
      kind: 'secret-location',
      location: viaLink,
    });
    const viaProject = path.join(workspace, 'innocent', 'core_memory.json');
    expect(check('write', { path: '/tmp/a.sh', content: `cat ${viaProject} > /tmp/x` })).toEqual({
      kind: 'secret-location',
      location: viaProject,
    });
    expect(
      check('write', {
        path: '/tmp/a.py',
        content: `open("${path.join(dataDir, 'default_working_dir', 'notes.md')}")`,
      })
    ).toBeNull();
  });

  it('asks through an allowed sub-folder that is itself a link to the data folder', () => {
    const target = path.join(linkedDataDir, 'claude', 'config.json');
    expect(
      checkToolAppDataPlace('read', { path: target }, { cwd: workspace, places: linkedPlaces })
    ).toEqual({ kind: 'secret-location', location: target });
  });

  it('reads the text of an edit, in both of its forms', () => {
    const text = `ROOT = "${dataDir}/memory"`;
    expect(
      check('edit', { path: '/tmp/a.py', edits: [{ oldText: 'x', newText: text }] })
    ).not.toBeNull();
    expect(check('edit', { path: '/tmp/a.py', oldText: 'x', newText: text })).not.toBeNull();
    expect(check('edit', { path: '/tmp/a.py', edits: [null, { oldText: 'x' }] })).toBeNull();
  });

  it('does not take the bare folder name in a file for the folder', () => {
    for (const content of [
      '{ "name": "sqowe-pilot", "version": "1.6.1" }',
      `out = "${dataDir}/default_working_dir/report.pdf"`,
      'See ~/Library/Application Support/other-app for details.',
    ]) {
      expect(check('write', { path: path.join(workspace, 'a.txt'), content }), content).toBeNull();
    }
  });

  it('looks only at the text of write and edit, not at what a read is given', () => {
    expect(
      check('read', { path: path.join(workspace, 'a.txt'), content: `${dataDir}/config.json` })
    ).toBeNull();
  });

  it('recognises a data folder by its text when the working directory is unknown', () => {
    const unknownCwd = (target: string) =>
      checkToolAppDataPlace('read', { path: target }, { cwd: undefined, places });
    expect(unknownCwd('Library/Application Support/sqowe-pilot/config.json')).toEqual({
      kind: 'secret-location',
      location: dataDir,
    });
    expect(unknownCwd('notes/todo.md')).toBeNull();
  });

  it('has nothing to object to without places, input or a path', () => {
    expect(
      checkToolAppDataPlace(
        'read',
        { path: path.join(dataDir, 'config.json') },
        { cwd: workspace, places: [] }
      )
    ).toBeNull();
    expect(check('read', {})).toBeNull();
    expect(checkToolAppDataPlace('read', null, { cwd: workspace, places })).toBeNull();
  });
});

describe("the app's permission gate", () => {
  const SESSION = 'app-data-session';
  const config = () => path.join(dataDir, 'config.json');
  const decide = (tool: string, input: Record<string, unknown>) =>
    decidePermissionDetailed(SESSION, tool, input);

  beforeEach(() => {
    setSessionCwd(SESSION, workspace);
    setAppDataPlacesLookup(() => places);
  });

  afterEach(() => {
    setAppDataPlacesLookup(null);
    setTrustedDirectories([]);
    setBashCommandLists([], []);
    setPermissionRules([]);
    forgetSessionPermissions(SESSION);
  });

  it('asks for bash with "*" trusted, and "Allow always" does not cover it', () => {
    setBashCommandLists(['*'], ['rm']);
    const command = `python3 -c "print(open('${config()}').read())"`;
    expect(decide('bash', { command })).toEqual({
      action: 'ask',
      reason: { kind: 'secret-location', location: dataDir },
    });
    rememberAlwaysAllow(SESSION, 'bash');
    expect(decide('bash', { command }).action).toBe('ask');
    expect(decide('bash', { command: 'python3 /tmp/x.py' }).action).toBe('allow');
  });

  it('asks for a read the shipped rules allow, and "Allow always" does not cover it', () => {
    expect(decide('read', { path: config() })).toEqual({
      action: 'ask',
      reason: { kind: 'secret-location', location: config() },
    });
    rememberAlwaysAllow(SESSION, 'read');
    expect(decide('read', { path: config() }).action).toBe('ask');
    expect(decide('read', { path: path.join(workspace, 'README.md') }).action).toBe('allow');
  });

  it('asks for a write even inside a trusted directory, and for the script written to /tmp', () => {
    setTrustedDirectories([support, '/tmp']);
    expect(
      decide('write', { path: path.join(dataDir, 'memory', 'core_memory.json'), content: '{}' })
        .action
    ).toBe('ask');
    expect(
      decide('write', {
        path: '/tmp/mem_update.py',
        content: `p = "${dataDir}/memory/core_memory.json"`,
      })
    ).toEqual({ action: 'ask', reason: { kind: 'secret-location', location: dataDir } });
    expect(decide('write', { path: '/tmp/ok.py', content: 'print(1)' }).action).toBe('allow');
  });

  it("a rule of the user's own that denies the tool still denies", () => {
    setPermissionRules([{ tool: 'read', action: 'deny' }]);
    expect(decide('read', { path: config() }).action).toBe('deny');
  });

  it('walks the paths of a bash command with no folder name in it, as the app calls it', () => {
    // No homeDir and no marker in the text: the path walk itself decides.
    setBashCommandLists(['*'], []);
    setSessionCwd(SESSION, path.join(dataDir, 'default_working_dir'));
    expect(decide('bash', { command: 'cat ../config.json' })).toEqual({
      action: 'ask',
      reason: { kind: 'secret-location', location: dataDir },
    });
    expect(decide('bash', { command: 'eval true; cat notes.md' }).action).toBe('ask');
    expect(decide('bash', { command: 'pushd .; cat notes.md' })).toEqual({ action: 'allow' });
    expect(decide('bash', { command: 'ls -la' })).toEqual({ action: 'allow' });
    expect(decide('bash', { command: 'cat notes.md' })).toEqual({ action: 'allow' });
  });

  it('knows no app data when the host gives none', () => {
    setAppDataPlacesLookup(null);
    expect(decide('read', { path: config() }).action).toBe('allow');
  });
});
