import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../renderer/store';
import type { PermissionRule } from '../../shared/permission-rules';

/**
 * The renderer's side of the permission rules.
 *
 * The main process owns the rules and answers a write with the list that is
 * in force. The store must mirror that answer and nothing else: it may never
 * show a list the main process is not enforcing — a rejected write that left
 * a "deny" on screen (while main still allows the tool) would be worse than
 * showing nothing.
 */

interface MockAnswer {
  success: boolean;
  applied: PermissionRule[];
  error?: string;
}

const sent: Array<Record<string, unknown>> = [];

/** The answer the next `config.setPermissionRules` call resolves with. */
let nextAnswer: MockAnswer | undefined;
/** Answers keyed by call order, for the overlapping-request test. */
let queuedAnswers: MockAnswer[] = [];

function installElectronApi(answers?: MockAnswer[]): void {
  queuedAnswers = answers ?? [];
  nextAnswer = undefined;

  (globalThis as unknown as { window: unknown }).window = {
    electronAPI: {
      config: {
        setPermissionRules: vi.fn(async () => {
          const answer = queuedAnswers.shift() ?? nextAnswer;
          if (!answer) throw new Error('no answer queued');
          return answer;
        }),
      },
      send: vi.fn((event: Record<string, unknown>) => {
        sent.push(event);
      }),
    },
  };
}

const flush = async (): Promise<void> => {
  // Let the promise chain of the store's write path settle: the writes are
  // serialized, so a queued one only starts after the previous answer landed.
  for (let i = 0; i < 12; i++) {
    await Promise.resolve();
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
};

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState());
  sent.length = 0;
  installElectronApi();
});

describe('updateSettings — permission rules', () => {
  it('writes the list the main process says is in force', async () => {
    installElectronApi([{ success: true, applied: [{ tool: 'read', action: 'ask' }] }]);

    useAppStore.getState().updateSettings({
      permissionRules: [{ tool: 'read', action: 'ask' }],
    });
    await flush();

    expect(useAppStore.getState().settings.permissionRules).toEqual([
      { tool: 'read', action: 'ask' },
    ]);
  });

  it('does not put the requested list on screen before the main process answers', async () => {
    installElectronApi([{ success: true, applied: [{ tool: 'read', action: 'ask' }] }]);

    useAppStore.getState().updateSettings({
      permissionRules: [{ tool: 'read', action: 'ask' }],
    });

    // Synchronously after the call: the old list is still shown. The store
    // mirrors the enforced set, not the wish.
    expect(useAppStore.getState().settings.permissionRules).toEqual(
      useAppStore.getInitialState().settings.permissionRules
    );

    await flush();
    expect(useAppStore.getState().settings.permissionRules).toEqual([
      { tool: 'read', action: 'ask' },
    ]);
  });

  it('shows the enforced list when the write is rejected', async () => {
    // The main process kept its own (more permissive) rules and answers with
    // them. The store must show exactly those — not the list that was asked
    // for, and not the stale one it had before.
    const enforced: PermissionRule[] = [{ tool: 'read', action: 'allow' }];
    installElectronApi([
      { success: false, applied: enforced, error: 'The payload holds no usable rule.' },
    ]);

    useAppStore.getState().updateSettings({ permissionRules: [] });
    await flush();

    expect(useAppStore.getState().settings.permissionRules).toEqual(enforced);
  });

  it('keeps the previous list when the main process gives no usable answer', async () => {
    const before = useAppStore.getState().settings.permissionRules;
    installElectronApi();
    const bridge = (globalThis as unknown as { window: { electronAPI: Record<string, unknown> } })
      .window.electronAPI as { config: Record<string, unknown> };
    bridge.config.setPermissionRules = vi.fn(async () => ({ success: true }));

    useAppStore.getState().updateSettings({
      permissionRules: [{ tool: 'read', action: 'ask' }],
    });
    await flush();

    expect(useAppStore.getState().settings.permissionRules).toEqual(before);
  });

  it('keeps the previous list when the call fails outright', async () => {
    const before = useAppStore.getState().settings.permissionRules;
    const bridge = (globalThis as unknown as { window: { electronAPI: Record<string, unknown> } })
      .window.electronAPI as { config: Record<string, unknown> };
    bridge.config.setPermissionRules = vi.fn(async () => {
      throw new Error('bridge is gone');
    });

    useAppStore.getState().updateSettings({
      permissionRules: [{ tool: 'read', action: 'ask' }],
    });
    await flush();

    expect(useAppStore.getState().settings.permissionRules).toEqual(before);
  });

  it('serializes overlapping writes, so the last one wins', async () => {
    const first: PermissionRule[] = [{ tool: 'read', action: 'deny' }];
    const second: PermissionRule[] = [{ tool: 'write', action: 'ask' }];

    // The first call stays in flight; the second must wait for it — the main
    // process applies the rules in arrival order, so an overlap could leave
    // the interface showing a list the process is not enforcing.
    let resolveFirst: (answer: MockAnswer) => void = () => {};
    const setPermissionRules = vi.fn((rules: unknown) => {
      if (rules === first) {
        return new Promise<MockAnswer>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve<MockAnswer>({ success: true, applied: second });
    });
    (globalThis as unknown as { window: { electronAPI: unknown } }).window.electronAPI = {
      config: { setPermissionRules },
      send: vi.fn(),
    };

    useAppStore.getState().updateSettings({ permissionRules: first });
    useAppStore.getState().updateSettings({ permissionRules: second });
    await flush();

    // The second write has not left yet.
    expect(setPermissionRules).toHaveBeenCalledTimes(1);

    resolveFirst({ success: true, applied: first });
    await flush();

    expect(setPermissionRules).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().settings.permissionRules).toEqual(second);
  });

  it('sends the other settings keys, but never the rules', async () => {
    installElectronApi([{ success: true, applied: [{ tool: 'read', action: 'ask' }] }]);

    useAppStore.getState().updateSettings({
      permissionRules: [{ tool: 'read', action: 'ask' }],
      theme: 'dark',
    });
    await flush();

    expect(sent).toHaveLength(1);
    const payload = sent[0].payload as Record<string, unknown>;
    expect(payload).toEqual({ theme: 'dark' });
    expect(payload).not.toHaveProperty('permissionRules');
  });

  it('tells the user when the write was refused', async () => {
    installElectronApi([
      {
        success: false,
        applied: [{ tool: 'read', action: 'allow' }],
        error: 'The permission rules payload holds no usable rule.',
      },
    ]);

    useAppStore.getState().updateSettings({ permissionRules: [] });
    await flush();

    // A rule that was refused must not look like it took effect.
    const notice = useAppStore.getState().globalNotice;
    expect(notice?.type).toBe('error');
    expect(notice?.messageKey).toBe('settings.permissionRulesFailed');
    expect(notice?.messageValues?.error).toContain('no usable rule');
  });

  it('applies the other settings keys to the store right away', async () => {
    installElectronApi([{ success: true, applied: [{ tool: 'read', action: 'ask' }] }]);

    useAppStore.getState().updateSettings({
      permissionRules: [{ tool: 'read', action: 'ask' }],
      theme: 'dark',
    });

    // The other keys do not wait for the rules' answer.
    expect(useAppStore.getState().settings.theme).toBe('dark');

    await flush();
    expect(useAppStore.getState().settings.theme).toBe('dark');
    expect(useAppStore.getState().settings.permissionRules).toEqual([
      { tool: 'read', action: 'ask' },
    ]);
  });

  it('does not send the rules through the generic settings channel', async () => {
    installElectronApi([{ success: true, applied: [{ tool: 'read', action: 'ask' }] }]);

    useAppStore.getState().updateSettings({
      permissionRules: [{ tool: 'read', action: 'ask' }],
    });
    await flush();

    for (const event of sent) {
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      expect(payload).not.toHaveProperty('permissionRules');
    }
  });
});
