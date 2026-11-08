import { describe, expect, it, vi } from 'vitest';

/**
 * memory_save and memory_forget — the agent's way to change core memory when the user asks it
 * to remember or to forget something — and the memory extension that hands them to a session.
 * The service behind them is tested in memory-service.test.ts.
 */
import { MAX_CORE_ENTRY_LENGTH, createCoreMemoryWriteTools } from '../../main/memory/memory-tools';
import { MemoryExtension } from '../../main/memory/memory-extension';
import type { CoreEntrySaveResult, MemoryService } from '../../main/memory/memory-service';
import type { MemoryToolDefinition } from '../../main/memory/memory-types';

function fakeService() {
  return {
    saveCoreEntry: vi.fn(
      (): CoreEntrySaveResult => ({
        status: 'saved',
        savedKey: 'preferences.disliked_films',
        pushedOut: [],
        pushedOutElsewhere: 0,
      })
    ),
    forgetCoreEntry: vi.fn(() => true),
  };
}

async function run(tool: MemoryToolDefinition, params: Record<string, unknown>): Promise<string> {
  const execute = tool.execute as unknown as (
    id: string,
    params: Record<string, unknown>
  ) => Promise<{ content: Array<{ text: string }> }>;
  const result = await execute('call-1', params);
  return result.content.map((block) => block.text).join('\n');
}

/** The two tools for a session in `/repo/tv` — or in `cwd`, which may be undefined. */
function tools(service = fakeService(), ...cwd: [string | undefined] | []) {
  const [save, forget] = createCoreMemoryWriteTools(service, cwd.length ? cwd[0] : '/repo/tv');
  return { service, save, forget };
}

describe('memory_save', () => {
  it('is named, described and constrained for the model', () => {
    const { save } = tools();
    expect(save.name).toBe('memory_save');
    expect(save.description).toContain('only way to change memory');
    expect(save.description).toContain('never');
    const schema = save.parameters as unknown as {
      properties: Record<string, { pattern?: string; maxLength?: number; anyOf?: unknown[] }>;
      required: string[];
    };
    expect(schema.required).toEqual(['category', 'key', 'value']);
    expect(schema.properties.key.pattern).toBe('^[a-z0-9_]+$');
    expect(schema.properties.value.maxLength).toBe(MAX_CORE_ENTRY_LENGTH);
    expect(schema.properties.category.anyOf).toHaveLength(4);
  });

  it("saves to the session's workspace and says under which key", async () => {
    const { service, save } = tools();
    const text = await run(save, {
      category: 'preferences',
      key: 'disliked_films',
      value: 'Did not like Amélie.',
    });
    expect(service.saveCoreEntry).toHaveBeenCalledWith({
      category: 'preferences',
      key: 'disliked_films',
      value: 'Did not like Amélie.',
      sourceWorkspace: '/repo/tv',
    });
    expect(text).toBe('Saved to core memory as preferences.disliked_films.');
  });

  it('names the entries that had to make room, and asks to tell the user', async () => {
    const service = fakeService();
    service.saveCoreEntry.mockReturnValue({
      status: 'saved',
      savedKey: 'interests.chess',
      pushedOut: ['interests.go', 'skills.knitting'],
      pushedOutElsewhere: 0,
    });
    const text = await run(tools(service).save, {
      category: 'interests',
      key: 'chess',
      value: 'x',
    });
    expect(text).toBe(
      'Saved to core memory as interests.chess. To make room, memory dropped: interests.go, skills.knitting. Tell the user.'
    );
  });

  it('refuses a key of another folder or chat, and counts what it pushed out there', async () => {
    const service = fakeService();
    service.saveCoreEntry.mockReturnValueOnce({
      status: 'not-visible',
      savedKey: null,
      pushedOut: [],
      pushedOutElsewhere: 0,
    });
    expect(await run(tools(service).save, { category: 'identity', key: 'name', value: 'x' })).toBe(
      'Not saved: an entry under this key belongs to another folder or chat, which this chat ' +
        'cannot see. Choose another key.'
    );
    service.saveCoreEntry.mockReturnValueOnce({
      status: 'saved',
      savedKey: 'interests.chess',
      pushedOut: [],
      pushedOutElsewhere: 2,
    });
    const text = await run(tools(service).save, {
      category: 'interests',
      key: 'chess',
      value: 'x',
    });
    expect(text).toBe(
      'Saved to core memory as interests.chess. To make room, memory also dropped 2 entries ' +
        'of other folders or chats. Tell the user.'
    );
  });

  it('says when the key or the category is not valid', async () => {
    const service = fakeService();
    service.saveCoreEntry.mockReturnValueOnce({
      status: 'invalid',
      savedKey: null,
      pushedOut: [],
      pushedOutElsewhere: 0,
    });
    expect(await run(tools(service).save, { category: 'admin', key: 'x', value: 'v' })).toBe(
      'Nothing saved: the category must be identity, preferences, skills or interests, and the ' +
        'key snake_case of at most 64 characters.'
    );
  });

  it('says when nothing was saved, and when saving failed', async () => {
    const service = fakeService();
    service.saveCoreEntry.mockReturnValueOnce({
      status: 'empty',
      savedKey: null,
      pushedOut: [],
      pushedOutElsewhere: 0,
    });
    expect(await run(tools(service).save, { category: 'identity', key: 'k', value: ' ' })).toBe(
      'Nothing saved: the key or the text is empty.'
    );
    service.saveCoreEntry.mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    expect(await run(tools(service).save, { category: 'identity', key: 'k', value: 'v' })).toBe(
      'Could not save to core memory: disk full'
    );
  });

  it('cuts a text longer than the limit, should one reach the tool unchecked', async () => {
    const { service, save } = tools();
    await run(save, {
      category: 'identity',
      key: 'k',
      value: 'x'.repeat(MAX_CORE_ENTRY_LENGTH + 50),
    });
    const saved = service.saveCoreEntry.mock.calls[0] as unknown as [{ value: string }];
    expect(saved[0].value).toHaveLength(MAX_CORE_ENTRY_LENGTH);
  });

  it('saves as global memory in a chat without a folder', async () => {
    for (const cwd of [undefined, '', '   ']) {
      const { service, save } = tools(fakeService(), cwd);
      await run(save, { category: 'identity', key: 'name', value: 'Mike' });
      expect(service.saveCoreEntry).toHaveBeenCalledWith(
        expect.objectContaining({ sourceWorkspace: null })
      );
    }
  });
});

describe('memory_forget', () => {
  it('removes the entry by the key the memory block shows, in the session workspace', async () => {
    const { service, forget } = tools();
    expect(forget.name).toBe('memory_forget');
    const text = await run(forget, { key: ' preferences.disliked_films ' });
    expect(service.forgetCoreEntry).toHaveBeenCalledWith(
      ' preferences.disliked_films ',
      '/repo/tv'
    );
    expect(text).toBe('Removed preferences.disliked_films from core memory.');
  });

  it('forgets as a chat without a folder when the session has none', async () => {
    const { service, forget } = tools(fakeService(), undefined);
    await run(forget, { key: 'preferences.x' });
    expect(service.forgetCoreEntry).toHaveBeenCalledWith('preferences.x', null);
  });

  it('says when there is no such entry here, and when removing failed', async () => {
    const service = fakeService();
    service.forgetCoreEntry.mockReturnValueOnce(false);
    expect(await run(tools(service).forget, { key: 'preferences.none' })).toBe(
      'No core memory entry preferences.none is visible here; nothing removed.'
    );
    service.forgetCoreEntry.mockImplementationOnce(() => {
      throw new Error('locked');
    });
    expect(await run(tools(service).forget, { key: 'preferences.x' })).toBe(
      'Could not change core memory: locked'
    );
  });
});

describe('the memory extension', () => {
  function extension(enabled: boolean) {
    const service = {
      isEnabled: vi.fn(() => enabled),
      buildPromptPrefix: vi.fn(async () => '<memory_context>…</memory_context>'),
      saveCoreEntry: vi.fn(),
      forgetCoreEntry: vi.fn(),
    };
    return new MemoryExtension(service as unknown as MemoryService);
  }

  const session = (memoryEnabled: boolean) =>
    ({ id: 's1', cwd: '/repo/tv', memoryEnabled }) as unknown as Parameters<
      NonNullable<MemoryExtension['beforeSessionRun']>
    >[0]['session'];

  const context = (memoryEnabled: boolean) => ({
    session: session(memoryEnabled),
    prompt: 'remember this',
    existingMessages: [],
    isColdStart: true,
  });

  it('gives a session with memory on the chat search and the two memory tools', async () => {
    const result = await extension(true).beforeSessionRun(context(true));
    expect(result?.customTools?.map((tool) => tool.name)).toEqual([
      'search_workspace_chats',
      'read_workspace_chat',
      'memory_save',
      'memory_forget',
    ]);
  });

  it('gives nothing when memory is off, for the app or for the chat', async () => {
    expect(await extension(false).beforeSessionRun(context(true))).toBeUndefined();
    expect(await extension(true).beforeSessionRun(context(false))).toBeUndefined();
  });
});
