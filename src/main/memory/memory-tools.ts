import { Type } from 'typebox';
import type { MemoryService } from './memory-service';
import type {
  CoreMemoryCategory,
  MemoryReadResult,
  MemorySearchResult,
  MemoryToolDefinition,
} from './memory-types';

function formatSearchResult(result: MemorySearchResult): string {
  const lines = [
    `- id: ${result.id}`,
    `  type: ${result.kind}`,
    `  title: ${result.title}`,
    `  summary: ${result.summary}`,
  ];
  if (result.workspaceKey) {
    lines.push(`  workspace: ${result.workspaceKey}`);
  }
  if (result.sessionTitle) {
    lines.push(`  session: ${result.sessionTitle}`);
  }
  if (result.sourceFile) {
    lines.push(`  file: ${result.sourceFile}`);
  }
  return lines.join('\n');
}

function formatReadResult(result: MemoryReadResult): string {
  const lines = [
    `id: ${result.id}`,
    `type: ${result.kind}`,
    `title: ${result.title}`,
    `summary: ${result.summary}`,
  ];
  if (result.workspaceKey) {
    lines.push(`workspace: ${result.workspaceKey}`);
  }
  if (result.sessionTitle) {
    lines.push(`session: ${result.sessionTitle}`);
  }
  if (result.sourceFile) {
    lines.push(`file: ${result.sourceFile}`);
  }
  if (result.details) {
    lines.push(`details:\n${result.details}`);
  }
  if (result.rawText) {
    lines.push(`raw_text:\n${result.rawText}`);
  }
  if (result.rawSession?.length) {
    lines.push(`raw_session_json:\n${JSON.stringify(result.rawSession, null, 2)}`);
  }
  if (result.sourceExcerpt) {
    lines.push(`source_excerpt:\n${result.sourceExcerpt}`);
  }
  return lines.join('\n\n');
}

export function createMemoryTools(memoryService: MemoryService): MemoryToolDefinition[] {
  const searchTool: MemoryToolDefinition = {
    name: 'memory_search',
    label: 'memory_search',
    description:
      'Search long-term memory across global core memory and unified experience memory with source provenance.',
    parameters: Type.Object({
      query: Type.String({ minLength: 1, description: 'What you want to remember or look up.' }),
      scope: Type.Optional(
        Type.Union([Type.Literal('workspace'), Type.Literal('global'), Type.Literal('all')])
      ),
      workspace: Type.Optional(
        Type.String({
          description: 'Absolute workspace path. Omit to use the current workspace when available.',
        })
      ),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })),
    }),
    async execute(_toolCallId, params) {
      const result = memoryService.search({
        query: String((params as { query: string }).query || ''),
        cwd:
          typeof (params as { workspace?: string }).workspace === 'string'
            ? (params as { workspace?: string }).workspace
            : undefined,
        scope:
          typeof (params as { scope?: string }).scope === 'string'
            ? ((params as { scope?: 'workspace' | 'global' | 'all' }).scope as
                | 'workspace'
                | 'global'
                | 'all')
            : undefined,
        limit:
          typeof (params as { limit?: number }).limit === 'number'
            ? (params as { limit?: number }).limit
            : undefined,
      });

      const text =
        result.length > 0
          ? [`Found ${result.length} memory result(s):`, ...result.map(formatSearchResult)].join(
              '\n\n'
            )
          : 'No relevant memory found.';
      return {
        content: [{ type: 'text' as const, text }],
        details: undefined as unknown,
      };
    },
  };

  const readTool: MemoryToolDefinition = {
    name: 'memory_read',
    label: 'memory_read',
    description: 'Read a memory item returned by memory_search in full detail.',
    parameters: Type.Object({
      id: Type.String({ minLength: 1, description: 'The id returned by memory_search.' }),
    }),
    async execute(_toolCallId, params) {
      const result = memoryService.read(String((params as { id: string }).id || ''));
      const text = result ? formatReadResult(result) : 'Memory item not found.';
      return {
        content: [{ type: 'text' as const, text }],
        details: undefined as unknown,
      };
    },
  };

  return [searchTool, readTool];
}

/**
 * Longest text one `memory_save` call may store — the limit the Memory settings apply to an
 * edited entry (`memory.updateCoreEntry` in src/main/index.ts). An entry is a fact, not a
 * document.
 */
export const MAX_CORE_ENTRY_LENGTH = 1000;

function textResult(text: string) {
  return { content: [{ type: 'text' as const, text }], details: undefined as unknown };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * `memory_save` and `memory_forget`: the agent's way to change core memory when the user asks
 * it to remember or to forget something. Before these existed the agent had none, and one
 * rewrote the memory file with a script — a change the store then overwrote. Both go through
 * the memory service, so the store that owns the file makes the change.
 *
 * Neither has a permission rule of its own, so each call asks by default, and the dialog
 * shows what would be saved or removed. Entries belong to the session's workspace, as
 * extracted ones do.
 */
export function createCoreMemoryWriteTools(
  memoryService: Pick<MemoryService, 'saveCoreEntry' | 'forgetCoreEntry'>,
  sessionCwd?: string
): MemoryToolDefinition[] {
  const workspace = sessionCwd?.trim() ? sessionCwd : null;

  const saveTool: MemoryToolDefinition = {
    name: 'memory_save',
    label: 'memory_save',
    description: [
      'Save a fact about the user to long-term core memory, when the user explicitly asks you',
      'to remember something, or to correct an entry shown in <core_memory>.',
      'Core memory is also updated automatically from the conversation after each reply, so',
      'do not save on your own initiative. This tool is the only way to change memory: never',
      'read or edit the memory files on disk — the app keeps memory in its own store and',
      'overwrites them. Memory holds a limited number of entries; the result says if an old',
      'one had to make room, and you should tell the user which.',
    ].join(' '),
    parameters: Type.Object({
      category: Type.Union(
        [
          Type.Literal('identity'),
          Type.Literal('preferences'),
          Type.Literal('skills'),
          Type.Literal('interests'),
        ],
        { description: 'Which part of the profile the fact belongs to.' }
      ),
      key: Type.String({
        minLength: 1,
        maxLength: 64,
        pattern: '^[a-z0-9_]+$',
        description:
          'A short snake_case name for the fact, e.g. "disliked_films". Saving under an existing key replaces that entry.',
      }),
      value: Type.String({
        minLength: 1,
        maxLength: MAX_CORE_ENTRY_LENGTH,
        description: 'The fact itself, in one or a few sentences.',
      }),
    }),
    async execute(_toolCallId, params) {
      const { category, key, value } = params as {
        category: CoreMemoryCategory;
        key: string;
        value: string;
      };
      try {
        const saved = memoryService.saveCoreEntry({
          category,
          key,
          value: value.slice(0, MAX_CORE_ENTRY_LENGTH),
          sourceWorkspace: workspace,
        });
        if (saved.status === 'not-visible') {
          return textResult(
            `Not saved: an entry under this key belongs to another folder or chat, which this ` +
              `chat cannot see. Choose another key.`
          );
        }
        if (saved.status === 'invalid') {
          return textResult(
            'Nothing saved: the category must be identity, preferences, skills or interests, ' +
              'and the key snake_case of at most 64 characters.'
          );
        }
        if (saved.status !== 'saved' || !saved.savedKey) {
          return textResult('Nothing saved: the key or the text is empty.');
        }
        const room: string[] = [];
        if (saved.pushedOut.length) {
          room.push(`To make room, memory dropped: ${saved.pushedOut.join(', ')}.`);
        }
        if (saved.pushedOutElsewhere) {
          room.push(
            `To make room, memory also dropped ${saved.pushedOutElsewhere} ` +
              `${saved.pushedOutElsewhere === 1 ? 'entry' : 'entries'} of other folders or chats.`
          );
        }
        const tell = room.length ? ` ${room.join(' ')} Tell the user.` : '';
        return textResult(`Saved to core memory as ${saved.savedKey}.${tell}`);
      } catch (error) {
        return textResult(`Could not save to core memory: ${errorText(error)}`);
      }
    },
  };

  const forgetTool: MemoryToolDefinition = {
    name: 'memory_forget',
    label: 'memory_forget',
    description: [
      'Remove an entry from long-term core memory, when the user asks you to forget something',
      'or to undo an entry. `key` is the entry key exactly as <core_memory> shows it, e.g.',
      '"preferences.disliked_films". Never edit the memory files on disk instead.',
    ].join(' '),
    parameters: Type.Object({
      key: Type.String({
        minLength: 1,
        maxLength: 200,
        description: 'The entry key as shown in <core_memory>.',
      }),
    }),
    async execute(_toolCallId, params) {
      const { key } = params as { key: string };
      try {
        return textResult(
          memoryService.forgetCoreEntry(key, workspace)
            ? `Removed ${key.trim()} from core memory.`
            : `No core memory entry ${key.trim()} is visible here; nothing removed.`
        );
      } catch (error) {
        return textResult(`Could not change core memory: ${errorText(error)}`);
      }
    },
  };

  return [saveTool, forgetTool];
}
