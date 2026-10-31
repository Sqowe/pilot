/**
 * Places where secrets are kept in the pi extension: config files → loader →
 * check → dialog mapping, for bash and for the read tools, and the `tool_call`
 * handler that connects them.
 *
 * Nothing is stubbed except the UI dialog surface and the home directory, which
 * points at a temporary folder.
 *
 * SAFETY: these functions only DECIDE — no command or read is ever executed.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { loadBashRestrictions } from '../pi-extensions/bash-restrictions/config';
import extensionFactory, {
  CHOICE_ALLOW,
  CHOICE_DENY,
  resolveBashToolCall,
  resolveReadToolCall,
  type BashCtx,
  type WriteZoneSession,
} from '../pi-extensions/bash-restrictions/extension';

let tmpHome: string;
let tmpProject: string;

beforeEach(() => {
  tmpHome = realpathSync.native(mkdtempSync(join(tmpdir(), 'pi-secret-home-')));
  tmpProject = realpathSync.native(mkdtempSync(join(tmpdir(), 'pi-secret-proj-')));
});

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of [tmpHome, tmpProject]) rmSync(dir, { recursive: true, force: true });
});

function writeGlobal(content: unknown): void {
  const dir = join(tmpHome, '.pi', 'agent');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'bash-restrictions.json'), JSON.stringify(content));
}

function load() {
  const loaded = loadBashRestrictions(tmpProject, { homeDir: tmpHome, projectTrusted: true });
  const session: WriteZoneSession = { zone: loaded.zone, cwd: tmpProject, homeDir: tmpHome };
  return { settings: loaded.settings, session };
}

type SpyCtx = BashCtx & {
  ui: { select: ReturnType<typeof vi.fn>; input: ReturnType<typeof vi.fn> };
};
function uiCtx(selectResult: string | undefined): SpyCtx {
  return {
    hasUI: true,
    ui: {
      select: vi.fn().mockResolvedValue(selectResult),
      input: vi.fn().mockResolvedValue(''),
    },
  };
}
const headlessCtx: BashCtx = { hasUI: false };
const titleOf = (ctx: SpyCtx): string => ctx.ui.select.mock.calls[0][0] as string;

describe('nothing configured', () => {
  it('stays inactive: the extension must not ask until it is set up', async () => {
    const { settings, session } = load();
    const ctx = uiCtx(CHOICE_DENY);
    expect(
      await resolveBashToolCall('cat ~/.aws/credentials', ctx, settings, session)
    ).toBeUndefined();
    expect(
      await resolveReadToolCall('read', { path: '~/.aws/credentials' }, ctx, settings, session)
    ).toBeUndefined();
    expect(ctx.ui.select).not.toHaveBeenCalled();
  });
});

describe('bash', () => {
  it('asks about a secret place even when the trust list covers everything', async () => {
    writeGlobal({ trusted: ['*'] });
    const { settings, session } = load();
    const ctx = uiCtx(CHOICE_ALLOW);
    expect(
      await resolveBashToolCall('cat ~/.aws/credentials', ctx, settings, session)
    ).toBeUndefined();
    expect(titleOf(ctx)).toContain('where secrets are kept: .aws');
  });

  it('asks with only trusted directories configured, and blocks with no UI', async () => {
    writeGlobal({ trustedDirectories: ['./'] });
    const { settings, session } = load();
    expect(await resolveBashToolCall('cat .env', headlessCtx, settings, session)).toMatchObject({
      block: true,
    });
    expect(await resolveBashToolCall('ls', headlessCtx, settings, session)).toBeUndefined();
  });
});

describe('the read tools', () => {
  it('asks about a secret place, says why, and respects the answer', async () => {
    writeGlobal({ trusted: ['*'] });
    const { settings, session } = load();
    const target = '~/.aws/credentials';

    const allowed = uiCtx(CHOICE_ALLOW);
    expect(
      await resolveReadToolCall('read', { path: target }, allowed, settings, session)
    ).toBeUndefined();
    expect(titleOf(allowed)).toContain('Read from a place where secrets are kept');
    expect(titleOf(allowed)).toContain(target);

    const denied = uiCtx(CHOICE_DENY);
    expect(
      await resolveReadToolCall('read', { path: target }, denied, settings, session)
    ).toMatchObject({ block: true });
  });

  it('blocks with no UI, and names the right gate', async () => {
    writeGlobal({ denied: ['rm'] });
    const { settings, session } = load();
    expect(
      await resolveReadToolCall('read', { path: '.env' }, headlessCtx, settings, session)
    ).toEqual({ block: true, reason: 'Blocked by secret locations (no UI to confirm)' });
  });

  it('covers grep, find and ls', async () => {
    writeGlobal({ trusted: ['*'] });
    const { settings, session } = load();
    for (const tool of ['grep', 'find', 'ls']) {
      expect(
        await resolveReadToolCall(tool, { path: '~/.ssh' }, headlessCtx, settings, session)
      ).toMatchObject({ block: true });
      expect(await resolveReadToolCall(tool, {}, headlessCtx, settings, session)).toBeUndefined();
    }
  });

  it('lets an ordinary file through without a dialog', async () => {
    writeGlobal({ trusted: ['*'] });
    const { settings, session } = load();
    const ctx = uiCtx(CHOICE_DENY);
    expect(
      await resolveReadToolCall('read', { path: 'README.md' }, ctx, settings, session)
    ).toBeUndefined();
    expect(ctx.ui.select).not.toHaveBeenCalled();
  });
});

describe('the tool_call handler', () => {
  type Handler = (event: unknown, ctx: unknown) => Promise<unknown>;

  function start(): Handler {
    const handlers = new Map<string, Handler>();
    extensionFactory({
      on: (name: string, handler: Handler) => handlers.set(name, handler),
    } as unknown as ExtensionAPI);
    const ctx = { cwd: tmpProject, hasUI: false, isProjectTrusted: () => false };
    void handlers.get('session_start')?.({}, ctx);
    return (event) => handlers.get('tool_call')!(event, ctx);
  }

  it('sends the read tools to the check and leaves other tools alone', async () => {
    vi.stubEnv('HOME', tmpHome);
    vi.stubEnv('USERPROFILE', tmpHome);
    writeGlobal({ trusted: ['*'] });
    const toolCall = start();

    for (const toolName of ['read', 'grep', 'find', 'ls']) {
      expect(await toolCall({ toolName, input: { path: '~/.aws/credentials' } }, null)).toEqual({
        block: true,
        reason: 'Blocked by secret locations (no UI to confirm)',
      });
    }
    expect(
      await toolCall({ toolName: 'read', input: { path: 'README.md' } }, null)
    ).toBeUndefined();
    expect(
      await toolCall({ toolName: 'bash', input: { command: 'cat ~/.aws/credentials' } }, null)
    ).toMatchObject({ block: true });
    expect(
      await toolCall({ toolName: 'mcp__x__read', input: { path: '~/.aws/credentials' } }, null)
    ).toBeUndefined();
  });
});
