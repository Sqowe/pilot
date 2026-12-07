import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createAgentSession,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import {
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxProvider,
} from '@earendil-works/pi-ai';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { logCost } = vi.hoisted(() => ({ logCost: vi.fn() }));
vi.mock('../../main/utils/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../main/utils/logger')>()),
  logCost,
}));

import {
  type CacheWarmEntry,
  formatCacheWarmLogLine,
  reconcileCacheWarmingModes,
  subscribeCacheWarmLog,
} from '../../main/claude/pi-cache-warming';
import { createPiResourceLoader } from '../../main/claude/pi-resource-loader';
import { piSessionSettings } from '../../main/claude/pi-session-settings';

/**
 * Every cache-warming repeat is a paid request the chat never shows, so each one is written
 * to the app log — by a listener attached once per pi session, because the runner's own
 * listener is gone before the repeats after the answer come. Real pi session, faux provider,
 * fake timers, 'idle' mode: the setup of pi-session-settings.test.ts.
 */

const COMPACTION = { enabled: true, reserveTokens: 16_384, keepRecentTokens: 20_000 };
const COST = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };
const PROMPT_CACHE = { short: 300, long: 3600 };
const PROMPT = 'lorem ipsum dolor '.repeat(27_000);

let root: string;
let previousOffline: string | undefined;

beforeAll(() => {
  previousOffline = process.env.PI_OFFLINE;
  process.env.PI_OFFLINE = '1';
  root = mkdtempSync(join(tmpdir(), 'pi-cache-warming-'));
  mkdirSync(join(root, 'ws'), { recursive: true });
});

afterAll(() => {
  if (previousOffline === undefined) delete process.env.PI_OFFLINE;
  else process.env.PI_OFFLINE = previousOffline;
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  logCost.mockClear();
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the cache-warming log on a real pi session', () => {
  it('writes one COST line per repeat — chat, set, model, cost — and none after dispose', async () => {
    const modelRuntime = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false });
    const faux = fauxProvider({
      provider: 'faux-cache-log',
      models: [{ id: 'faux-claude', contextWindow: 1_000_000, maxTokens: 8000, cost: COST }],
    });
    modelRuntime.registerNativeProvider(faux.provider);
    let repeats = 0;
    const respond: FauxResponseFactory = (_context, requestOptions) => {
      if (requestOptions?.maxTokens === 1) repeats += 1;
      return fauxAssistantMessage(requestOptions?.maxTokens === 1 ? 'warm' : 'done');
    };
    faux.setResponses(Array.from({ length: 40 }, () => respond));

    const cwd = join(root, 'ws');
    const { session } = await createAgentSession({
      model: { ...faux.getModel(), promptCache: PROMPT_CACHE },
      thinkingLevel: 'off',
      modelRuntime,
      noTools: 'builtin',
      customTools: [],
      sessionManager: SessionManager.inMemory(),
      settingsManager: SettingsManager.inMemory(piSessionSettings(COMPACTION, 'idle')),
      resourceLoader: await createPiResourceLoader({
        cwd,
        agentDir: join(root, 'agent'),
        additionalSkillPaths: [],
        appendSystemPrompt: undefined,
      }),
      cwd,
    });
    let setId = 'set-a';
    subscribeCacheWarmLog(session, { chatId: 'chat-1', configSetId: () => setId });

    await session.prompt(PROMPT);
    // The answer's own entries reach the listener too; none of them is a repeat.
    expect(logCost).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(repeats).toBeGreaterThan(0);
    expect(logCost).toHaveBeenCalledTimes(repeats);
    const line = String(logCost.mock.calls[0][0]);
    expect(line).toMatch(
      /^\[CacheWarming\] repeat chat=chat-1 set=set-a model=faux-cache-log\/faux-claude cacheRead=[1-9]\d+ cost=\$\d+\.\d{4} \(catalogue estimate\)$/
    );
    // The faux provider reports cost as 0 (it prices nothing); the cost part of the line is
    // checked below with the figures pi's Anthropic provider fills in (`calculateCost`).

    // The set is read at each repeat: the chat may have moved to another one.
    setId = 'set-b';
    const before = logCost.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(logCost.mock.calls.length).toBeGreaterThan(before);
    expect(String(logCost.mock.calls.at(-1)?.[0])).toContain('set=set-b');

    session.dispose();
    const atDispose = logCost.mock.calls.length;
    const repeatsAtDispose = repeats;
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(repeats).toBe(repeatsAtDispose);
    expect(logCost).toHaveBeenCalledTimes(atDispose);
  });
});

describe('what the listener logs', () => {
  it('only usage entries of kind cache_warm — not other usage, not messages', () => {
    let listener: ((event: unknown) => void) | undefined;
    const session = {
      subscribe: (l: (event: unknown) => void) => {
        listener = l;
        return () => undefined;
      },
    } as unknown as Parameters<typeof subscribeCacheWarmLog>[0];
    subscribeCacheWarmLog(session, { chatId: 'c', configSetId: () => 's' });
    const usage = (kind: string) => ({
      type: 'entry_appended',
      entry: {
        type: 'usage',
        kind,
        provider: 'anthropic',
        model: 'claude-opus-5-5',
        usage: { cacheRead: 1, cost: { total: 0.01 } },
      },
    });

    // An extension may record usage of its own kind (pi.appendUsage); the app loads none.
    listener?.(usage('extension_call'));
    listener?.({ type: 'entry_appended', entry: { type: 'message', message: {} } });
    listener?.({ type: 'agent_end' });
    expect(logCost).not.toHaveBeenCalled();

    listener?.(usage('cache_warm'));
    expect(logCost).toHaveBeenCalledTimes(1);
  });
});

describe('the line for one repeat', () => {
  const entry = (total: number, totalFromProvider?: boolean): CacheWarmEntry =>
    ({
      type: 'usage',
      id: 'e1',
      parentId: null,
      timestamp: '2026-12-07T12:00:00.000Z',
      kind: 'cache_warm',
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      usage: {
        input: 3,
        output: 1,
        cacheRead: 120_000,
        cacheWrite: 0,
        totalTokens: 120_004,
        cost: { input: 0, output: 0, cacheRead: 0.024, cacheWrite: 0, total, totalFromProvider },
      },
    }) as CacheWarmEntry;

  it('says what the repeat cost and whether the provider billed that figure', () => {
    expect(formatCacheWarmLogLine(entry(0.02403), 'chat-9', 'set-x')).toBe(
      '[CacheWarming] repeat chat=chat-9 set=set-x model=anthropic/claude-opus-5-5 cacheRead=120000 cost=$0.0240 (catalogue estimate)'
    );
    expect(formatCacheWarmLogLine(entry(0.0241, true), 'chat-9', undefined)).toBe(
      '[CacheWarming] repeat chat=chat-9 set=- model=anthropic/claude-opus-5-5 cacheRead=120000 cost=$0.0241 (billed)'
    );
  });
});

describe('reconcileCacheWarmingModes', () => {
  const sets = [
    { id: 'a', cacheWarming: 'idle' },
    { id: 'b', cacheWarming: 'off' },
    { id: 'old' }, // saved before the field existed
  ];

  it('changes sessions whose set now holds another mode, and only those', () => {
    expect(
      reconcileCacheWarmingModes(
        [
          { sessionId: 's1', configSetId: 'a', cacheWarming: 'streaming' },
          { sessionId: 's2', configSetId: 'b', cacheWarming: 'off' },
          { sessionId: 's3', configSetId: 'old', cacheWarming: 'idle' },
        ],
        sets
      )
    ).toEqual([
      { sessionId: 's1', from: 'streaming', to: 'idle' },
      { sessionId: 's3', from: 'idle', to: 'streaming' },
    ]);
  });

  it('leaves a session whose set was deleted, or that never ran on one', () => {
    expect(
      reconcileCacheWarmingModes(
        [
          { sessionId: 's1', configSetId: 'gone', cacheWarming: 'idle' },
          { sessionId: 's2', cacheWarming: 'idle' },
        ],
        sets
      )
    ).toEqual([]);
  });
});

describe('wiring: a saved mode reaches the open sessions at once', () => {
  const read = (...parts: string[]) => readFileSync(join(__dirname, '..', '..', ...parts), 'utf8');

  it('every config change hands the sets to the session manager (index.ts)', () => {
    const main = read('main', 'index.ts');
    const sync = main.slice(
      main.indexOf('const syncConfigAfterMutation = async'),
      main.indexOf("ipcMain.handle('config.save'")
    );
    expect(sync).toContain('sessionManager.applyCacheWarmingModes(updatedConfig.configSets);');
  });

  it('the runner changes each cached session that reconcileCacheWarmingModes names', () => {
    const runner = read('main', 'claude', 'agent-runner.ts');
    const method = runner.slice(runner.indexOf('  applyCacheWarmingModes('));
    expect(method).toContain('for (const change of reconcileCacheWarmingModes(cached, sets)) {');
    expect(method).toContain('entry.session.setCacheWarmingMode(change.to);');
  });
});
