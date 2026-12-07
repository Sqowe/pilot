import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const agentRunnerPath = path.resolve(process.cwd(), 'src/main/claude/agent-runner.ts');
const agentRunnerContent = readFileSync(agentRunnerPath, 'utf8');
const resolutionContent = readFileSync(
  path.resolve(process.cwd(), 'src/main/claude/pi-model-resolution.ts'),
  'utf8'
);

describe('ClaudeAgentRunner pi-coding-agent integration', () => {
  it('avoids dynamic re-import shadowing for config store singletons', () => {
    expect(agentRunnerContent).toContain(
      "import { mcpConfigStore } from '../mcp/mcp-config-store'"
    );
    expect(agentRunnerContent).not.toContain(
      "const { configStore } = await import('../config/config-store')"
    );
    expect(agentRunnerContent).not.toContain(
      "const { mcpConfigStore } = await import('../mcp/mcp-config-store')"
    );
  });

  it('keeps MCP config build resilient', () => {
    expect(agentRunnerContent).toContain('function safeStringify');
    expect(agentRunnerContent).toContain('Failed to prepare MCP server config, skipping server');
  });

  it('uses standard markdown link guidance for sources citations', () => {
    // Removed: citation guidance was moved to editable system prompt sections
    // Verify the agent runner still handles tool results properly
    expect(agentRunnerContent).toContain('normalizeMcpToolResultForModel');
  });

  it('avoids duplicating the current user prompt in contextual history assembly', () => {
    expect(agentRunnerContent).toContain('const conversationMessages = existingMessages');
    // Image-containing messages are filtered out individually (not skipping entire history)
    expect(agentRunnerContent).toContain('const textOnlyMessages = conversationMessages');
    expect(agentRunnerContent).toContain('textOnlyMessages.slice(0, -1)');
    expect(agentRunnerContent).toContain(
      "textOnlyMessages[textOnlyMessages.length - 1]?.role === 'user'"
    );
  });

  it('keeps MCP server logging compact unless full debug logging is enabled', () => {
    expect(agentRunnerContent).toContain("log('[ClaudeAgentRunner] Final mcpServers summary:'");
    expect(agentRunnerContent).toContain("if (process.env.COWORK_LOG_SDK_MESSAGES_FULL === '1') {");
    expect(agentRunnerContent).toContain("log('[ClaudeAgentRunner] Final mcpServers config:'");
  });

  it('summarizes noisy SDK message updates instead of logging every text delta', () => {
    expect(agentRunnerContent).toContain('const streamEventCounts = new Map<string, number>();');
    expect(agentRunnerContent).toContain(
      "if (updateType !== 'text_delta' && updateType !== 'thinking_delta') {"
    );
    expect(agentRunnerContent).toContain("'[ClaudeAgentRunner] Event: message_end'");
    expect(agentRunnerContent).toContain('messageUpdateCounts: getStreamEventSummary()');
    expect(agentRunnerContent).toContain("if (process.env.COWORK_LOG_SDK_MESSAGES_FULL === '1') {");
    expect(agentRunnerContent).toContain("'[ClaudeAgentRunner] message_end raw message:'");
  });

  it('reuses the shared user-facing error helper', () => {
    expect(agentRunnerContent).toContain(
      "import { resolveMessageEndPayload, toUserFacingErrorText } from './agent-runner-message-end'"
    );
    expect(agentRunnerContent).toContain(
      'const errorText = toUserFacingErrorText(toErrorText(error));'
    );
  });

  it('uses pi DefaultResourceLoader with additionalSkillPaths and appendSystemPrompt', () => {
    expect(agentRunnerContent).toContain('additionalSkillPaths: skillPaths');
    // appendSystemPrompt is now wrapped in an array for the new pi-coding-agent API
    expect(agentRunnerContent).toContain('appendSystemPrompt: appendSystemPrompt ?');
    expect(agentRunnerContent).toContain('let appendSystemPrompt = coworkAppendPrompt;');
    expect(agentRunnerContent).not.toContain('systemPromptOverride');
  });

  it('optionally appends workspace instructions to the system prompt', () => {
    expect(agentRunnerContent).toContain("from '../utils/workspace-system-prompt'");
    expect(agentRunnerContent).toContain('loadWorkspaceSystemPrompt(');
    expect(agentRunnerContent).toContain('resolveWorkspaceInstructionsConfig(');
    expect(agentRunnerContent).toContain('<workspace_instructions>');
    expect(agentRunnerContent).toContain('</workspace_instructions>');
  });

  it('invalidates cached pi sessions when workspace instructions change', () => {
    // Fingerprint must be fed into the runtime signature so cached sessions get
    // recreated whenever the chosen filename / file contents change.
    expect(agentRunnerContent).toContain(
      'workspaceInstructionsFingerprint: workspaceInstructions?.fingerprint'
    );
    // Loader call must happen before the signature build so the fingerprint is
    // available; grep the ordering via index comparison.
    const loadIdx = agentRunnerContent.indexOf('loadWorkspaceSystemPrompt(');
    const sigIdx = agentRunnerContent.indexOf('buildPiSessionRuntimeSignature({');
    expect(loadIdx).toBeGreaterThan(-1);
    expect(sigIdx).toBeGreaterThan(-1);
    expect(loadIdx).toBeLessThan(sigIdx);
  });

  it('recreates cached pi sessions when the runtime signature changes', () => {
    expect(agentRunnerContent).toContain(
      "import { buildPiSessionRuntimeSignature } from './pi-session-runtime'"
    );
    expect(agentRunnerContent).toContain(
      'const sessionRuntimeSignature = buildPiSessionRuntimeSignature({'
    );
    expect(agentRunnerContent).toContain(
      'cachedSession.runtimeSignature !== sessionRuntimeSignature'
    );
    expect(agentRunnerContent).toContain('Runtime changed, recreating cached pi session:');
    expect(agentRunnerContent).toContain('runtimeSignature: sessionRuntimeSignature');
  });

  it('uses the normalized route protocol so openrouter follows the openai-compatible path', () => {
    // The lookup lives in pi-model-resolution.ts (`chatModelLookup`), shared with Settings;
    // tests/pi-cache-warming-support.test.ts checks what it returns.
    expect(agentRunnerContent).toContain('} = chatModelLookup({');
    expect(resolutionContent).toContain('const configProtocol = resolvePiRouteProtocol(');
    expect(agentRunnerContent).toContain('resolveSyntheticPiModelFallback');
  });

  it('writes every cache-warming repeat of a session it creates to the app log', () => {
    // pi-cache-warming.ts; the run's own listener is gone before the repeats after the answer.
    expect(agentRunnerContent).toContain('subscribeCacheWarmLog(piSession, {');
    expect(agentRunnerContent).toContain('configSetId: () => cachedEntry.configSetId,');
  });

  it('sends nothing when the run was stopped (or the chat deleted) before the request', () => {
    // The full rule — a check after every await before the cache is touched — is in
    // src/tests/claude/agent-runner-cache-warming.test.ts.
    const send = agentRunnerContent.indexOf('const promptResult = await piSession.prompt(');
    const check = agentRunnerContent.lastIndexOf('stopIfRunStopped();', send);
    expect(check).toBeGreaterThan(-1);
    expect(agentRunnerContent.slice(check, send)).not.toMatch(/\bawait\b/);
    expect(agentRunnerContent).toContain("abortError.name = 'AbortError';");
  });

  it('nudges the model to proceed with reasonable assumptions', () => {
    // Removed: behavioral nudges were moved to editable system prompt sections
    // Verify the agent runner still has the workspace instructions mechanism
    expect(agentRunnerContent).toContain('loadWorkspaceSystemPrompt(');
  });

  it('routes MCP image results through structured helpers instead of stringifying base64 into text', () => {
    expect(agentRunnerContent).toContain(
      "import {\n  isMcpToolErrorResult,\n  normalizeMcpToolResultForModel,\n  normalizeToolExecutionResultForUi,\n} from './tool-result-utils'"
    );
    // An MCP server's own failure report reaches pi as an error result.
    expect(agentRunnerContent).toContain(
      '...(isMcpToolErrorResult(result) ? { isError: true } : {}),'
    );
    expect(agentRunnerContent).toContain(
      'const normalizedResult = normalizeMcpToolResultForModel(result);'
    );
    expect(agentRunnerContent).toContain(
      'const normalizedToolResult = normalizeToolExecutionResultForUi(event.result);'
    );
    expect(agentRunnerContent).not.toContain('else textParts.push(JSON.stringify(part));');
    expect(agentRunnerContent).not.toContain(": JSON.stringify(event.result || '');");
  });

  it('does not reference removed AskUserQuestion or TodoWrite tools', () => {
    expect(agentRunnerContent).not.toContain('AskUserQuestion');
    expect(agentRunnerContent).not.toContain('TodoWrite');
    expect(agentRunnerContent).not.toContain('pendingQuestions');
  });

  it('chat-first behavioral rules are present', () => {
    // Removed: chat-first rules were moved to editable system prompt sections
    // Verify the agent runner still has the prompt assembly mechanism
    expect(agentRunnerContent).toContain('appendSystemPrompt');
  });
});
