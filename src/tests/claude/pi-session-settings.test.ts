import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  type AgentSession,
  createAgentSession,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import {
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai';
import { Type } from 'typebox';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createPiResourceLoader } from '../../main/claude/pi-resource-loader';
import { piSessionSettings } from '../../main/claude/pi-session-settings';

/**
 * pi keeps a provider's prompt cache warm by repeating the session's last request with a
 * one-token answer before the cache expires — a paid request each time. The mode is a choice
 * per Model Set: 'off' never repeats, 'streaming' (the default) only while an answer is being
 * produced, 'idle' also for up to 30 minutes after it (pi's own default since 1.5.1). The
 * runner creates a session with its set's mode (pi-session-settings.ts) and changes the mode
 * of a cached one with `setCacheWarmingMode()`.
 *
 * Each case runs a real pi session on pi-ai's faux provider (offline) with fake timers: a model
 * priced like Claude Opus 5.5, with its cache lifetime, and a ~120K-token prompt — enough that
 * pi judges a repeat worth paying for. A repeat is told apart from the agent's own requests by
 * its one-token output cap. A "long" answer holds the run open for 6 minutes with a tool that
 * waits, past the first repeat (at 270 s), so 'streaming' has a chance to repeat.
 */

const COMPACTION = { enabled: true, reserveTokens: 16_384, keepRecentTokens: 20_000 };
// Claude Opus 5.5 in pi 1.8.0's catalogue: $ per million tokens, cache lifetime in seconds.
const COST = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };
const PROMPT_CACHE = { short: 300, long: 3600 };
const PROMPT = 'lorem ipsum dolor '.repeat(27_000);
const TOOL_WAIT_MS = 6 * 60_000;
const IDLE_MS = 31 * 60_000;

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

/** A tool that holds the run open, so the answer takes longer than the first repeat. */
const waitTool = {
  name: 'wait',
  label: 'wait',
  description: 'Wait for six minutes',
  parameters: Type.Object({}),
  execute: async () => {
    await new Promise((resolve) => setTimeout(resolve, TOOL_WAIT_MS));
    return { content: [{ type: 'text' as const, text: 'waited' }], details: {} };
  },
} as unknown as ToolDefinition;

interface Requests {
  /** The agent's own model requests. */
  agent: number;
  /** Repeats while the answer was being produced. */
  repeatsDuringAnswer: number;
  /** Repeats in the 31 minutes after it. */
  repeatsAfterAnswer: number;
}

/**
 * One prompt on a real pi session with these settings, then 31 idle minutes. `afterAnswer`
 * runs on the session once the answer is in — where the runner would change its mode.
 */
async function countRequests(
  settings: Parameters<typeof SettingsManager.inMemory>[0],
  options: { longAnswer?: boolean; afterAnswer?: (session: AgentSession) => void } = {}
): Promise<Requests> {
  const modelRuntime = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false });
  const faux = fauxProvider({
    provider: `faux-cache-warming-${++providerCount}`,
    models: [{ id: 'faux-claude', contextWindow: 1_000_000, maxTokens: 8000, cost: COST }],
  });
  modelRuntime.registerNativeProvider(faux.provider);

  const requests: Requests = { agent: 0, repeatsDuringAnswer: 0, repeatsAfterAnswer: 0 };
  let answered = false;
  const respond: FauxResponseFactory = (context, requestOptions) => {
    // pi caps a repeat at one output token (`getCacheWarmingRequestOptions`).
    if (requestOptions?.maxTokens === 1) {
      if (answered) requests.repeatsAfterAnswer += 1;
      else requests.repeatsDuringAnswer += 1;
      return fauxAssistantMessage('warm');
    }
    requests.agent += 1;
    const last = context.messages[context.messages.length - 1];
    if (options.longAnswer && last?.role !== 'toolResult') {
      return fauxAssistantMessage(fauxToolCall('wait', {}), { stopReason: 'toolUse' });
    }
    return fauxAssistantMessage('done');
  };
  faux.setResponses(Array.from({ length: 40 }, () => respond));

  const cwd = join(root, 'ws');
  const { session } = await createAgentSession({
    model: { ...faux.getModel(), promptCache: PROMPT_CACHE },
    thinkingLevel: 'off',
    modelRuntime,
    noTools: 'builtin',
    customTools: options.longAnswer ? [waitTool] : [],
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
    const prompting = session.prompt(PROMPT);
    if (options.longAnswer) await vi.advanceTimersByTimeAsync(TOOL_WAIT_MS + 1_000);
    await prompting;
    answered = true;
    options.afterAnswer?.(session);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    return requests;
  } finally {
    session.dispose();
  }
}

describe('pi cache warming in the sessions the runner creates, per mode', () => {
  it("'idle' (control): pi repeats the request after the answer", async () => {
    const requests = await countRequests(piSessionSettings(COMPACTION, 'idle'));

    expect(requests.agent).toBe(1);
    expect(requests.repeatsAfterAnswer).toBeGreaterThan(0);
  });

  it("'streaming': repeats while a long answer runs, none after it", async () => {
    const requests = await countRequests(piSessionSettings(COMPACTION, 'streaming'), {
      longAnswer: true,
    });

    expect(requests.agent).toBe(2);
    expect(requests.repeatsDuringAnswer).toBeGreaterThan(0);
    expect(requests.repeatsAfterAnswer).toBe(0);
  });

  it("'off': no repeat during a long answer or after it", async () => {
    const requests = await countRequests(piSessionSettings(COMPACTION, 'off'), {
      longAnswer: true,
    });

    expect(requests.agent).toBe(2);
    expect(requests.repeatsDuringAnswer).toBe(0);
    expect(requests.repeatsAfterAnswer).toBe(0);
  });

  it("a set without a mode runs 'streaming': nothing once the answer is in", async () => {
    const requests = await countRequests(piSessionSettings(COMPACTION));

    expect(requests.agent).toBe(1);
    expect(requests.repeatsAfterAnswer).toBe(0);
  });
});

describe('changing the mode of a live session (what the runner does for a cached one)', () => {
  it.each(['streaming', 'off'] as const)(
    "'idle' → '%s' after the answer stops the repeats already scheduled",
    async (mode) => {
      const requests = await countRequests(piSessionSettings(COMPACTION, 'idle'), {
        afterAnswer: (session) => session.setCacheWarmingMode(mode),
      });

      expect(requests.agent).toBe(1);
      expect(requests.repeatsAfterAnswer).toBe(0);
    }
  );
});

describe('the agent runner', () => {
  const source = readFileSync(
    join(__dirname, '..', '..', 'main', 'claude', 'agent-runner.ts'),
    'utf8'
  );

  it("creates its sessions with these settings and the active set's mode", () => {
    expect(source).toMatch(
      /settingsManager: PiSettingsManager\.inMemory\(\s*piSessionSettings\(compactionSettings, cacheWarming\)\s*\)/
    );
    expect(source).toContain(
      'const cacheWarming = normalizeCacheWarmingMode(allConfig.cacheWarming);'
    );
  });

  it('changes the mode of a cached session in place', () => {
    expect(source).toContain('entry.session.setCacheWarmingMode(mode);');
    expect(source).toContain('entry.session.setCacheWarmingMode(change.to);');
  });
});
