import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron-store', () => ({
  default: class {
    store: Record<string, unknown>;
    path = '/tmp/mock-agent-runner-cache-warming.json';
    constructor(options: { defaults?: Record<string, unknown> }) {
      this.store = { ...(options?.defaults ?? {}) };
    }
    get(key: string) {
      return this.store[key];
    }
    set(key: string | Record<string, unknown>, value?: unknown) {
      if (typeof key === 'string') this.store[key] = value;
      else this.store = { ...this.store, ...key };
    }
  },
}));

import { ClaudeAgentRunner } from '../../main/claude/agent-runner';
import { configStore } from '../../main/config/config-store';
import type { AppConfig } from '../../main/config/config-store';

/**
 * The runner's side of cache warming per Model Set, on a real `ClaudeAgentRunner` with stand-in
 * pi sessions: which mode a cached session ends up with when a set is saved while a run is
 * being prepared, and how a run stopped while it was being prepared leaves the cache alone.
 *
 * `run()` reads the active set once at its start and then awaits skills, MCP tools and the
 * session's creation; a save in that window reaches only sessions already cached
 * (`applyCacheWarmingModes`). So the mode is applied from the config store as it is at that
 * point (`syncCacheWarmingMode`), not from the run's snapshot — on reuse, and right after a new
 * session is cached.
 */

interface FakeSession {
  setCacheWarmingMode: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}

interface RunnerInternals {
  piSessions: Map<
    string,
    { session: FakeSession; configSetId?: string; cacheWarming: string; [key: string]: unknown }
  >;
  syncCacheWarmingMode(sessionId: string, fallback: string): void;
  switchCachedSessionModel(entry: unknown, model: { id: string }): Promise<void>;
  applyCacheWarmingModes(sets: ReadonlyArray<{ id: string; cacheWarming?: unknown }>): void;
}

let sets: Array<{ id: string; cacheWarming?: string }>;

function makeRunner(): RunnerInternals {
  const runner = new ClaudeAgentRunner({ sendToRenderer: vi.fn() }, {} as never);
  return runner as unknown as RunnerInternals;
}

function fakeSession(): FakeSession {
  return { setCacheWarmingMode: vi.fn(), dispose: vi.fn() };
}

function cache(
  runner: RunnerInternals,
  sessionId: string,
  entry: { configSetId: string; cacheWarming: string }
): FakeSession {
  const session = fakeSession();
  runner.piSessions.set(sessionId, {
    session,
    modelId: 'claude-opus-5-5',
    thinkingLevel: 'off',
    runtimeSignature: 'sig',
    ...entry,
  });
  return session;
}

beforeEach(() => {
  sets = [];
  vi.spyOn(configStore, 'getAll').mockImplementation(() => ({ configSets: sets }) as AppConfig);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a set saved while a run is being prepared', () => {
  it('a reused session keeps the saved mode, not the one the run read at its start', () => {
    const runner = makeRunner();
    // The run read 'idle'; meanwhile the user saved 'off', and applyCacheWarmingModes switched
    // the cached session to it.
    sets = [{ id: 'a', cacheWarming: 'off' }];
    const session = cache(runner, 'chat', { configSetId: 'a', cacheWarming: 'idle' });
    runner.applyCacheWarmingModes(sets);
    expect(session.setCacheWarmingMode).toHaveBeenLastCalledWith('off');

    // The run reaches its reuse branch with its 'idle' snapshot.
    runner.syncCacheWarmingMode('chat', 'idle');

    expect(session.setCacheWarmingMode).toHaveBeenCalledTimes(1);
    expect(runner.piSessions.get('chat')?.cacheWarming).toBe('off');
  });

  it('a new session takes a mode saved before it reached the cache', () => {
    const runner = makeRunner();
    // The save comes while the session is being created: nothing cached to switch yet.
    sets = [{ id: 'a', cacheWarming: 'off' }];
    runner.applyCacheWarmingModes(sets);

    // The session is created with the run's 'idle' snapshot and cached; the runner then syncs.
    const session = cache(runner, 'chat', { configSetId: 'a', cacheWarming: 'idle' });
    runner.syncCacheWarmingMode('chat', 'idle');

    expect(session.setCacheWarmingMode).toHaveBeenCalledWith('off');
    expect(runner.piSessions.get('chat')?.cacheWarming).toBe('off');
  });

  it("keeps the run's own mode when its set was deleted meanwhile", () => {
    const runner = makeRunner();
    sets = [{ id: 'other', cacheWarming: 'off' }];
    const session = cache(runner, 'chat', { configSetId: 'a', cacheWarming: 'idle' });

    runner.syncCacheWarmingMode('chat', 'idle');

    expect(session.setCacheWarmingMode).not.toHaveBeenCalled();
  });

  it('applyCacheWarmingModes switches only sessions whose set now holds another mode', () => {
    const runner = makeRunner();
    sets = [
      { id: 'a', cacheWarming: 'idle' },
      { id: 'b', cacheWarming: 'off' },
    ];
    const onA = cache(runner, 's1', { configSetId: 'a', cacheWarming: 'streaming' });
    const onB = cache(runner, 's2', { configSetId: 'b', cacheWarming: 'off' });

    runner.applyCacheWarmingModes(sets);

    expect(onA.setCacheWarmingMode).toHaveBeenCalledWith('idle');
    expect(onB.setCacheWarmingMode).not.toHaveBeenCalled();
    expect(runner.piSessions.get('s1')?.cacheWarming).toBe('idle');
  });
});

describe('a run stopped while it was being prepared leaves the cache to the newer run', () => {
  // Stop removes the chat from the session manager's active list at once, so a newer run can
  // start while the stopped one is still awaiting (skills, MCP tools, session creation). The
  // stopped run must not then change the cached session — its model, thinking level, set or
  // cache-warming mode — nor cache a session of its own, nor send. Node runs one thing at a
  // time, so a check of the run's abort signal right after each await, before any of those,
  // is the whole guard: a newer run can only have started while this one was awaiting.
  const source = readFileSync(
    join(__dirname, '..', '..', 'main', 'claude', 'agent-runner.ts'),
    'utf8'
  );
  const start = source.indexOf('  async run(session: Session');
  const end = source.indexOf('const promptResult = await piSession.prompt(', start);
  const lines = source
    .slice(start, end + 'const promptResult = await piSession.prompt('.length)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !line.startsWith('//') && !line.startsWith('*'));
  const touchesCacheOrSends = [
    'this.piSessions.set(',
    'this.piSessions.delete(',
    'session.dispose()',
    '.setModel(',
    '.setThinkingLevel(',
    '.setCacheWarmingMode(',
    '.setActiveToolsByName(',
    'this.syncCacheWarmingMode(',
    'this.switchCachedSessionModel(',
    'cachedSession.configSetId =',
    'cachedSession.modelId =',
    'cachedSession.thinkingLevel =',
    'piSession.prompt(',
  ];

  it('finds run() and its prompt() call', () => {
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
  });

  it('checks the abort signal after every await before touching the cache or sending', () => {
    let checkedSinceAwait = true;
    const unchecked: string[] = [];
    for (const line of lines) {
      if (line.includes('stopIfRunStopped()')) checkedSinceAwait = true;
      if (touchesCacheOrSends.some((needle) => line.includes(needle)) && !checkedSinceAwait) {
        unchecked.push(line);
      }
      if (/\bawait\b/.test(line)) checkedSinceAwait = false;
    }
    expect(unchecked).toEqual([]);
  });

  it('closes a session created by a stopped run instead of caching it', () => {
    const created = source.indexOf('const { session: newPiSession } = await createAgentSession(');
    const cached = source.indexOf('this.piSessions.set(session.id, cachedEntry);', created);
    const between = source.slice(created, cached);
    expect(between).toMatch(
      /if \(controller\.signal\.aborted\) \{[\s\S]*?newPiSession\.dispose\(\);[\s\S]*?stopIfRunStopped\(\);/
    );
  });
});

describe('switching the model of a cached session', () => {
  // pi's setModel() awaits an auth check before it changes the model, so a switch can still be
  // in flight when its run is stopped and a newer run of the chat reuses the session.
  function sessionWithDeferredSwitches(initial: string) {
    const pending: Array<() => void> = [];
    const session = {
      model: { id: initial },
      setModel: vi.fn((target: { id: string }) => {
        return new Promise<void>((resolve) => {
          pending.push(() => {
            session.model = target;
            resolve();
          });
        });
      }),
    };
    const entry = { session, modelId: initial } as {
      session: typeof session;
      modelId: string;
      modelSwitch?: Promise<void>;
    };
    const finishNext = async () => {
      pending.shift()?.();
      await new Promise((r) => setTimeout(r, 0));
    };
    return { session, entry, finishNext };
  }

  it('a switch that lands after its run was stopped is recorded, and the next run switches back', async () => {
    const runner = makeRunner();
    const { session, entry, finishNext } = sessionWithDeferredSwitches('old');

    // R1 asks for 'new' and is stopped while the switch is in flight; nobody awaits it further.
    void runner.switchCachedSessionModel(entry, { id: 'new' }).catch(() => undefined);
    await finishNext();
    expect(session.model.id).toBe('new');
    expect(entry.modelId).toBe('new');

    // A later run asks for 'old': it must switch, not trust what R1 asked for.
    const r3 = runner.switchCachedSessionModel(entry, { id: 'old' });
    await finishNext();
    await r3;
    expect(session.setModel).toHaveBeenLastCalledWith({ id: 'old' });
    expect(session.model.id).toBe('old');
  });

  it('a newer run waits for a switch in flight, then switches to its own model', async () => {
    const runner = makeRunner();
    const { session, entry, finishNext } = sessionWithDeferredSwitches('old');

    void runner.switchCachedSessionModel(entry, { id: 'new' }).catch(() => undefined); // R1
    const r2 = runner.switchCachedSessionModel(entry, { id: 'old' }); // R2, interleaved
    await new Promise((r) => setTimeout(r, 0));
    // R2 has not compared yet: it waits for R1's switch.
    expect(session.setModel).toHaveBeenCalledTimes(1);

    await finishNext(); // R1's switch lands: the session is on 'new'
    await finishNext(); // R2's own switch back to 'old'
    await r2;
    expect(session.setModel.mock.calls.map(([m]) => m.id)).toEqual(['new', 'old']);
    expect(session.model.id).toBe('old');
    expect(entry.modelId).toBe('old');
    expect(entry.modelSwitch).toBeUndefined();
  });

  it('a newer run that wants the model the switch in flight brings does not switch again', async () => {
    const runner = makeRunner();
    const { session, entry, finishNext } = sessionWithDeferredSwitches('old');

    void runner.switchCachedSessionModel(entry, { id: 'new' }).catch(() => undefined);
    const r2 = runner.switchCachedSessionModel(entry, { id: 'new' });
    await finishNext();
    await r2;
    expect(session.setModel).toHaveBeenCalledTimes(1);
    expect(session.model.id).toBe('new');
  });

  it('records the real model when a switch fails', async () => {
    const runner = makeRunner();
    const session = {
      model: { id: 'old' },
      setModel: vi.fn(() => Promise.reject(new Error('No API key'))),
    };
    const entry = { session, modelId: 'old' } as {
      session: typeof session;
      modelId: string;
      modelSwitch?: Promise<void>;
    };

    await expect(runner.switchCachedSessionModel(entry, { id: 'new' })).rejects.toThrow(
      'No API key'
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(entry.modelId).toBe('old');
    expect(entry.modelSwitch).toBeUndefined();
  });
});

describe('where run() applies the mode', () => {
  const source = readFileSync(
    join(__dirname, '..', '..', 'main', 'claude', 'agent-runner.ts'),
    'utf8'
  );

  it('on reuse, after recording the set the chat now runs on', () => {
    expect(source).toMatch(
      /cachedSession\.configSetId = configSetId;\s*this\.syncCacheWarmingMode\(session\.id, cacheWarming\);/
    );
  });

  it('on creation, right after caching the session, with no await in between', () => {
    const cached = source.indexOf('this.piSessions.set(session.id, cachedEntry);');
    const synced = source.indexOf('this.syncCacheWarmingMode(session.id, cacheWarming);', cached);
    expect(cached).toBeGreaterThan(-1);
    expect(synced).toBeGreaterThan(cached);
    const between = source
      .slice(cached, synced)
      .split('\n')
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n');
    expect(between).not.toMatch(/\bawait\b/);
  });
});
