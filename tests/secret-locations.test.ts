/**
 * Places where secrets are kept always ask: the read tools by the path they
 * name, bash by what the command text says. Real temporary directories stand
 * in for the home directory; nothing here reads a real secret.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  SECRET_LOCATIONS,
  checkBashSecretLocations,
  checkReadToolSecretLocation,
  describeSecretLocationReason,
} from '../src/shared/bash-restrictions/secret-locations';
import { decideBashWithZone, describeBashReason } from '../src/shared/bash-restrictions/write-zone';
import { buildWriteZone } from '../src/shared/path-permissions';
import {
  decidePermissionDetailed,
  forgetSessionPermissions,
  rememberAlwaysAllow,
  setBashCommandLists,
  setPermissionRules,
  setSessionCwd,
  setTrustedDirectories,
} from '../src/main/config/permission-rules-store';

let base: string;
let home: string;
let workspace: string;

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'secret-locations-')));
  home = path.join(base, 'home');
  workspace = path.join(base, 'workspace');
  for (const dir of [
    path.join(home, '.aws'),
    path.join(home, 'dotfiles', 'ssh'),
    path.join(home, 'notes'),
    path.join(workspace, 'nested'),
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(path.join(home, '.aws', 'credentials'), 'x');
  // The folder itself is a link, as with dotfiles kept in a repository.
  fs.symlinkSync(path.join(home, 'dotfiles', 'ssh'), path.join(home, '.ssh'));
  fs.writeFileSync(path.join(home, 'dotfiles', 'ssh', 'id_rsa'), 'x');
  // A link inside the workspace that leads into a secret folder.
  fs.symlinkSync(path.join(home, '.aws'), path.join(workspace, 'innocent'));
  // A file inside a secret folder that is itself a link leading out of it.
  fs.writeFileSync(path.join(home, 'notes', 'config'), 'x');
  fs.symlinkSync(path.join(home, 'notes', 'config'), path.join(home, '.aws', 'config'));
  // The same, inside a secret folder that is a link: only the names show where it is.
  fs.symlinkSync(path.join(home, 'notes', 'config'), path.join(home, 'dotfiles', 'ssh', 'config'));
});

afterAll(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

const readTool = (target: string, tool = 'read', cwd: string | undefined = workspace) =>
  checkReadToolSecretLocation(tool, { path: target }, { cwd, homeDir: home });

describe('the read tools', () => {
  it('asks for a file in each listed place, however it is written', () => {
    for (const location of SECRET_LOCATIONS) {
      expect(readTool(path.join(home, location, 'x'))).not.toBeNull();
      expect(readTool(path.join(home, location))).not.toBeNull();
      expect(readTool(`~/${location}/x`)).not.toBeNull();
    }
    expect(readTool('@~/.aws/credentials')).not.toBeNull();
    expect(readTool(`file://${path.join(home, '.aws', 'credentials')}`)).not.toBeNull();
    expect(readTool('../home/.aws/credentials')).not.toBeNull();
    expect(readTool('.aws/credentials', 'read', home)).not.toBeNull();
    expect(readTool(path.join(home, 'notes', '..', '.aws', 'credentials'))).not.toBeNull();
  });

  it('follows links in both directions', () => {
    // A link into a secret folder.
    expect(readTool(path.join(workspace, 'innocent', 'credentials'))).not.toBeNull();
    // The real location of a secret folder that is a link.
    expect(readTool(path.join(home, 'dotfiles', 'ssh', 'id_rsa'))).not.toBeNull();
    expect(readTool('~/.ssh/id_rsa')).not.toBeNull();
    // A file named as being inside a secret folder, whose link leads out of it.
    expect(readTool('~/.aws/config')).not.toBeNull();
    expect(readTool('~/.ssh/config')).not.toBeNull();
  });

  it('asks for a .env file anywhere', () => {
    for (const name of ['.env', '.env.local', '.env.production', 'nested/.env']) {
      expect(readTool(path.join(workspace, name))).not.toBeNull();
      expect(readTool(name)).not.toBeNull();
    }
  });

  it('leaves alone what only looks similar', () => {
    for (const target of [
      'README.md',
      'nested/notes.txt',
      '.env.example',
      '.env.sample',
      '.env.template',
      '.environment',
      '.envrc',
      'prod.env',
      '~/.sshfoo/x',
      '~/.config/ghostty/config',
      '~/.config/other',
      '~/.docker/other.json',
      '~/notes/config',
      '/tmp/x.txt',
      // The same names, but not in the home directory.
      path.join(workspace, '.aws', 'credentials'),
      path.join(workspace, '.ssh', 'id_rsa'),
    ]) {
      expect(readTool(target), target).toBeNull();
    }
  });

  it('covers the whole read family and only it', () => {
    for (const tool of ['read', 'READ', 'grep', 'find', 'ls']) {
      expect(readTool('~/.aws/credentials', tool)).not.toBeNull();
    }
    for (const tool of ['write', 'edit', 'bash', 'mcp__x__read']) {
      expect(readTool('~/.aws/credentials', tool)).toBeNull();
    }
  });

  it('has nothing to object to when no path is named', () => {
    const check = (input: Record<string, unknown> | null) =>
      checkReadToolSecretLocation('ls', input, { cwd: workspace, homeDir: home });
    expect(check({})).toBeNull();
    expect(check(null)).toBeNull();
    expect(check({ path: '' })).toBeNull();
    expect(check({ path: 42 })).toBeNull();
  });

  it('still recognises a location when the working directory is unknown', () => {
    const noCwd = (target: string) =>
      checkReadToolSecretLocation('read', { path: target }, { cwd: undefined, homeDir: home });
    expect(noCwd(path.join(home, 'dotfiles', 'ssh', 'id_rsa'))).not.toBeNull();
    expect(noCwd('~/.aws/credentials')).not.toBeNull();
    expect(noCwd('.aws/credentials')).not.toBeNull();
    expect(noCwd('.env')).not.toBeNull();
    expect(noCwd('README.md')).toBeNull();
  });

  it('ignores letter case where the file system does', () => {
    // A folder that does not exist, so the real-path step cannot correct the case.
    const check = (platform: NodeJS.Platform) =>
      checkReadToolSecretLocation(
        'read',
        { path: path.join(home, '.KUBE', 'config') },
        { cwd: workspace, homeDir: home, platform }
      );
    expect(check('darwin')).not.toBeNull();
    expect(check('linux')).toBeNull();
  });
});

describe('bash', () => {
  it('asks when the text names a listed place', () => {
    for (const command of [
      'cat ~/.ssh/id_rsa',
      'cat ~/.aws/credentials',
      'cat "$HOME/.aws/credentials"',
      'cat /Users/me/.aws/credentials',
      'cd ~ && cat .aws/credentials',
      'cd ~/.aws && cat credentials',
      'head ~/.gnupg/secring.gpg',
      'cat ~/.kube/config',
      'cat ~/.netrc',
      'cat ~/.npmrc',
      'cat ~/.pypirc',
      'ls ~/.config/gcloud',
      'cat ~/.config/gh/hosts.yml',
      'cat ~/.docker/config.json',
      'ls ~/Library/Keychains',
      'cp ~/.aws/credentials /tmp/x',
      'cat < ~/.aws/credentials',
      `python3 -c "print(open('/Users/x/.aws/credentials').read())"`,
      'ls -la && cat ~/.aws/credentials | head',
      'cat .env',
      'cat ./.env.local',
      'source .env',
      'cat .env.example .env',
      'CAT ~/.AWS/CREDENTIALS',
    ]) {
      expect(checkBashSecretLocations(command), command).not.toBeNull();
    }
  });

  it('is not fooled by quotes, escapes or a here-document', () => {
    expect(checkBashSecretLocations("cat ~/.a''ws/credentials")).not.toBeNull();
    expect(checkBashSecretLocations('cat ~/.a\\ws/credentials')).not.toBeNull();
    expect(checkBashSecretLocations('cat ~/".aws"/credentials')).not.toBeNull();
    expect(checkBashSecretLocations("cat < ~/.a''ws/credentials")).not.toBeNull();
    expect(
      checkBashSecretLocations(["python3 - <<'PY'", "open('/x/.aws/credentials')", 'PY'].join('\n'))
    ).not.toBeNull();
  });

  it('names what it found', () => {
    expect(checkBashSecretLocations('cat ~/.aws/credentials')).toEqual({
      kind: 'secret-location',
      location: '.aws',
    });
    expect(checkBashSecretLocations('cat .env')).toEqual({
      kind: 'secret-location',
      location: '.env',
    });
  });

  it('leaves alone what only looks similar', () => {
    for (const command of [
      'ls -la',
      'git status',
      'npm run build',
      'cat .env.example',
      'cat .env.sample',
      'cat .env.template',
      'cp .env.example /tmp/x',
      'node -e "console.log(process.env.HOME)"',
      'grep -rn process.env src',
      'cat .environment',
      'cat ~/.sshfoo',
      'cat foo.ssh',
      'cat ~/.config/ghostty/config',
      'ls ~/.configs',
    ]) {
      expect(checkBashSecretLocations(command), command).toBeNull();
    }
    expect(checkBashSecretLocations('')).toBeNull();
  });

  it('cannot see a name built at run time or what a program opens itself', () => {
    // Documented limits — see "Places where secrets are kept" in BASH_COMMAND_RESTRICTIONS.md.
    expect(checkBashSecretLocations('A=.a; B=ws; cat ~/$A$B/credentials')).toBeNull();
    expect(checkBashSecretLocations('cat ~/.a?s/credentials')).toBeNull();
    expect(checkBashSecretLocations('python3 script.py')).toBeNull();
    expect(checkBashSecretLocations('find ~ -name credentials')).toBeNull();
    expect(checkBashSecretLocations('printenv')).toBeNull();
  });
});

describe('reason text', () => {
  it('says what was touched', () => {
    const reason = { kind: 'secret-location', location: '.aws' } as const;
    expect(describeSecretLocationReason(reason)).toContain('.aws');
    expect(describeBashReason(reason)).toBe(describeSecretLocationReason(reason));
  });
});

describe('decideBashWithZone', () => {
  const ctx = () => ({
    zone: buildWriteZone({ entries: ['./'], cwd: workspace }),
    cwd: workspace,
  });

  it('asks about a secret location even when every list would allow it', () => {
    expect(
      decideBashWithZone('cat ~/.aws/credentials', { trusted: ['*'], denied: [] }, ctx())
    ).toEqual({ decision: 'ask', reason: { kind: 'secret-location', location: '.aws' } });
  });

  it('asks even with both lists empty and the zone off', () => {
    const off = { zone: buildWriteZone({ entries: [], cwd: workspace }), cwd: workspace };
    expect(decideBashWithZone('cat .env', { trusted: [], denied: [] }, off).decision).toBe('ask');
    expect(decideBashWithZone('ls', { trusted: [], denied: [] }, off).decision).toBeNull();
  });

  it("keeps the lists' own reason when they already ask", () => {
    const detail = decideBashWithZone('rm ~/.aws/x', { trusted: ['*'], denied: ['rm'] }, ctx());
    expect(detail.reason).toMatchObject({ kind: 'denied', pattern: 'rm' });
  });
});

describe("the app's permission gate", () => {
  const SESSION = 'secret-session';
  const secretPath = () => path.join(os.homedir(), '.aws', 'credentials');
  const read = (target: string) => decidePermissionDetailed(SESSION, 'read', { path: target });
  const bash = (command: string) => decidePermissionDetailed(SESSION, 'bash', { command });

  beforeEach(() => {
    setSessionCwd(SESSION, workspace);
  });

  afterEach(() => {
    setTrustedDirectories([]);
    setBashCommandLists([], []);
    setPermissionRules([]);
    forgetSessionPermissions(SESSION);
  });

  it('asks before reading a secret, and lets everything else through', () => {
    expect(read(secretPath())).toEqual({
      action: 'ask',
      reason: { kind: 'secret-location', location: secretPath() },
    });
    expect(read(path.join(workspace, 'README.md')).action).toBe('allow');
    expect(read('/etc/hosts').action).toBe('allow');
  });

  it('"Allow always" on read does not cover a secret', () => {
    rememberAlwaysAllow(SESSION, 'read');
    expect(read(secretPath()).action).toBe('ask');
    expect(read(path.join(workspace, 'README.md')).action).toBe('allow');
  });

  it("a rule of the user's own that denies reading still denies", () => {
    setPermissionRules([{ tool: 'read', action: 'deny' }]);
    expect(read(secretPath()).action).toBe('deny');
  });

  it('bash asks whatever the lists say, and "Allow always" does not cover it', () => {
    setBashCommandLists(['*'], []);
    expect(bash('cat ~/.aws/credentials')).toEqual({
      action: 'ask',
      reason: { kind: 'secret-location', location: '.aws' },
    });
    expect(bash('ls').action).toBe('allow');

    setBashCommandLists([], []);
    rememberAlwaysAllow(SESSION, 'bash');
    expect(bash('cat ~/.aws/credentials').action).toBe('ask');
    expect(bash('ls').action).toBe('allow');
  });
});
