/**
 * @module shared/chat-content-types
 *
 * The canonical chat content types, shared by the renderer and the main process.
 *
 * Why this file exists: the chat-export serializers in the main process used to
 * re-declare the renderer's content-block interfaces. The copies drifted —
 * `tool_result.images` (images a tool returned) and
 * `file_attachment.inlineDataBase64` (a pasted file's bytes) were missing from
 * the main-process copy, so the exporters could not render them even though the
 * data was in the messages they were handed. One declaration, one place to
 * change.
 *
 * Both processes may import this file. It holds types only, so it erases at
 * compile time and creates no runtime dependency between the two layers.
 */

import type { TokenUsage } from './token-usage';

// ---------------------------------------------------------------------------
// Content blocks
// ---------------------------------------------------------------------------

export interface TextContent {
  type: 'text';
  text: string;
}

export interface ThinkingContent {
  type: 'thinking';
  thinking: string;
}

export interface ToolUseContent {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** An image a tool returned, base64-encoded. */
export interface ToolResultImage {
  /** Base64 payload, without a data-URI prefix. */
  data: string;
  /** MIME type, e.g. `image/png`. */
  mimeType: string;
}

export interface ToolResultContent {
  type: 'tool_result';
  toolUseId: string;
  content: string;
  isError?: boolean;
  /** Images the tool produced (screenshots, generated pictures). */
  images?: ToolResultImage[];
}

export interface ImageContent {
  type: 'image';
  source: {
    type: 'base64';
    /**
     * MIME type of the payload. Kept as `string` rather than a closed union:
     * the value comes from stored messages, and the app validates it against
     * a MIME whitelist where it renders (see `ALLOWED_IMAGE_TYPES` in the
     * renderer, `SAFE_IMAGE_MIMES` in the HTML exporter).
     */
    media_type: string;
    data: string;
  };
}

export interface FileAttachmentContent {
  type: 'file_attachment';
  filename: string;
  /** Path relative to the session folder, e.g. `.tmp/report.pdf`. */
  relativePath: string;
  size: number;
  mimeType?: string;
  /**
   * Base64 bytes of a pasted file. Present only between the renderer and the
   * main process: the session manager writes the bytes into the session's
   * `.tmp` folder and drops this field before the message is stored.
   */
  inlineDataBase64?: string;
}

export type ContentBlock =
  | TextContent
  | ThinkingContent
  | ToolUseContent
  | ToolResultContent
  | ImageContent
  | FileAttachmentContent;

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

export type MessageRole = 'user' | 'assistant' | 'system';

/** The fields every process agrees on for a chat message. */
export interface ChatMessage {
  id: string;
  sessionId: string;
  role: MessageRole;
  content: ContentBlock[];
  timestamp: number;
  tokenUsage?: TokenUsage;
  executionTimeMs?: number;
}

/** The fields every process agrees on for a session. */
export interface ChatSessionSummary {
  id: string;
  title: string;
  model?: string;
  createdAt: number;
}
