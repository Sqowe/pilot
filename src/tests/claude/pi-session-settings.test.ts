import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createAgentSession,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createPiResourceLoader } from '../../main/claude/pi-resource-loader';
import { piSessionSettings } from '../../main/claude/pi-session-settings';

/**
 * pi keeps a provider's prompt cache warm by repeating the session's last request with a
 * one-token answer before the cache expires — a paid request each time. Since pi 1.5.1 its
 * default ('idle') goes on for up to 30 minutes after the answer, for every cached session,
 * and the app shows none of these requests. The runner therefore creates every session with
 * `cacheWarming: 'streaming'` (pi-session-settings.ts).
 *
 * This runs a real pi session on pi-ai's faux provider (offline) with fake timers: a model
 * priced like Claude Opus 5.5, with its cache lifetime, and a ~120K-token prompt — enough
 * that pi judges a repeat worth paying for. The control case shows the setup does make pi
 * repeat the request; the guarded case shows the runner's settings stop it once the answer
 * is in.
 */

const COMPACTION = { enabled: true, reserveTokens: 16_384, keepRecentTokens: 20_000 };
// Claude Opus 5.5 in pi 1.8.0's catalogue: $ per million tokens, cache lifetime in seconds.
const COST = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };
const PROMPT_CACHE = { short: 300, long: 3600 };
const PROMPT = 'lorem ipsum dolor '.repeat(27_000);

let root: string;
let previousOffline: string | undefined;
let providerCount = 0;

beforeAll(() => {
  previousOffline = process.env.PI_OFFLINE;
  process.env.PI_OFFLINE = '1';
  root = mkdtempSync(join(tmpdir(), 'pi-session-settings-'));
  mkdirSync(join(root, 'ws'), { recursive: true });
});

afterAll(() => {
  if (previousOffline === undefined) delete process.env.PI_OFFLINE;
  else process.env.PI_OFFLINE = previousOffline;
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

/** Model requests the session makes for one prompt, and after 31 idle minutes. */
async function requestsBeforeAndAfterIdle(
  settings: Parameters<typeof SettingsManager.inMemory>[0]
): Promise<{ afterAnswer: number; afterIdle: number }> {
  const modelRuntime = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false });
  const faux = fauxProvider({
    provider: `faux-cache-warming-${++providerCount}`,
    models: [{ id: 'faux-claude', contextWindow: 1_000_000, maxTokens: 8000, cost: COST }],
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const cwd = join(root, 'ws');
  const { session } = await createAgentSession({
    model: { ...faux.getModel(), promptCache: PROMPT_CACHE },
    thinkingLevel: 'off',
    modelRuntime,
    noTools: 'builtin',
    customTools: [],
    sessionManager: SessionManager.inMemory(),
    settingsManager: SettingsManager.inMemory(settings),
    resourceLoader: await createPiResourceLoader({
      cwd,
      agentDir: join(root, 'agent'),
      additionalSkillPaths: [],
      appendSystemPrompt: undefined,
    }),
    cwd,
  });
  try {
    faux.setResponses([
      fauxAssistantMessage('done'),
      ...Array.from({ length: 10 }, () => fauxAssistantMessage('warm')),
    ]);
    await session.prompt(PROMPT);
    const afterAnswer = faux.state.callCount;
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    return { afterAnswer, afterIdle: faux.state.callCount };
  } finally {
    session.dispose();
  }
}

describe('pi cache warming in the sessions the runner creates', () => {
  it('control: with cacheWarming "idle" pi repeats the request after the answer', async () => {
    const { afterAnswer, afterIdle } = await requestsBeforeAndAfterIdle({
      ...piSessionSettings(COMPACTION),
      cacheWarming: 'idle',
    });

    expect(afterAnswer).toBe(1);
    expect(afterIdle).toBeGreaterThan(afterAnswer);
  });

  it("the runner's settings send no request once the answer is in", async () => {
    const { afterAnswer, afterIdle } = await requestsBeforeAndAfterIdle(
      piSessionSettings(COMPACTION)
    );

    expect(afterAnswer).toBe(1);
    expect(afterIdle).toBe(afterAnswer);
  });

  it('the agent runner creates its sessions with these settings', () => {
    const runnerPath = join(__dirname, '..', '..', 'main', 'claude', 'agent-runner.ts');
    const source = readFileSync(runnerPath, 'utf8');

    expect(source).toContain('settingsManager: PiSettingsManager.inMemory(piSessionSettings(');
  });
});
