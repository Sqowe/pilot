/**
 * Chat Export — Shared Types, Options, and Filtering
 *
 * Extracted from export-markdown.ts so all serializers (markdown, HTML→DOCX,
 * HTML→PDF) share identical types and message-inclusion logic.
 *
 * The message/content types are NOT declared here: they live in
 * `src/shared/chat-content-types.ts`, shared with the renderer, so the two
 * copies cannot drift apart (they did — see that file's header).
 */

// ---------------------------------------------------------------------------
// Shared content/message types (single source of truth)
// ---------------------------------------------------------------------------

export type {
  ContentBlock,
  FileAttachmentContent,
  ImageContent,
  MessageRole,
  TextContent,
  ThinkingContent,
  ToolResultContent,
  ToolResultImage,
  ToolUseContent,
} from '../../shared/chat-content-types';

import type {
  ChatMessage,
  ChatSessionSummary,
  ContentBlock,
  TextContent,
} from '../../shared/chat-content-types';

/** A chat message as the exporters see it. */
export type Message = ChatMessage;

/** A session as the exporters see it (the renderer's session has more fields). */
export type Session = ChatSessionSummary;

// ---------------------------------------------------------------------------
// Export options
// ---------------------------------------------------------------------------

export interface ExportOptions {
  includeToolCalls: boolean;
  includeThinking: boolean;
  includeTimestamps: boolean;
  includeTokenUsage: boolean;
  imageHandling: 'skip' | 'placeholder' | 'inline';
}

export type ExportFormat = 'md' | 'docx' | 'pdf';

export interface ExportRequest {
  sessionId: string;
  messageIds?: string[];
  options?: Partial<ExportOptions>;
  /** Preferred export format. When provided, the save dialog pre-selects this
   * format's filter and the extension is enforced if the user omits one.
   * Defaults to 'md' if not specified. */
  format?: ExportFormat;
}

export interface ExportResult {
  success: boolean;
  path?: string;
  error?: string;
}

export const DEFAULT_OPTIONS: ExportOptions = {
  includeToolCalls: false,
  includeThinking: false,
  includeTimestamps: false,
  includeTokenUsage: false,
  imageHandling: 'placeholder',
};

// ---------------------------------------------------------------------------
// Inline images
// ---------------------------------------------------------------------------

/**
 * MIME types the exporters may embed as inline data-URI images.
 * SVG and other script-capable types are deliberately excluded — SVG can carry
 * scripts that execute in some consumers (browsers, DOCX renderers) even when
 * JS is disabled at the outer level.
 */
const SAFE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
]);

/**
 * Strict base64 — rejects quotes, spaces and anything else that could break
 * out of an HTML attribute or a markdown link.
 *
 * A payload with a line break in it is rejected explicitly: the pattern
 * anchors alone do not say "no control characters", and a data URI carrying
 * a newline is not something to interpolate into markup.
 */
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * The largest inline payload (in base64 characters) the exporters embed.
 *
 * A tool can return a large image; copying it into the HTML and the
 * markdown doubles it and holds it in memory. Past this size the image is
 * left out and a placeholder is written instead.
 */
const MAX_INLINE_IMAGE_BASE64 = 10 * 1024 * 1024;

/**
 * The bytes each allowed MIME type must start with.
 *
 * A declared MIME type alone is not a guarantee: a payload that is really an
 * SVG (script-capable) but labelled `image/png` would otherwise be embedded
 * into a DOCX or PDF, where a consumer may sniff the content. The check makes
 * the "no script-capable content" claim real.
 *
 * Each entry lists the byte offsets that must match. WebP needs two: the
 * RIFF container is shared with WAV and AVI, the `WEBP` fourcc at bytes 8..11
 * is what tells them apart.
 */
const IMAGE_MAGIC: Record<string, Array<{ offset: number; hex: string }>> = {
  'image/png': [{ offset: 0, hex: '89504e47' }],
  'image/jpeg': [{ offset: 0, hex: 'ffd8ff' }],
  'image/jpg': [{ offset: 0, hex: 'ffd8ff' }],
  'image/gif': [{ offset: 0, hex: '47494638' }],
  'image/webp': [
    { offset: 0, hex: '52494646' },
    { offset: 8, hex: '57454250' },
  ],
};

/** The first twelve bytes of a base64 payload, as hex. */
function base64MagicHex(data: string): string {
  try {
    const bytes = Buffer.from(data.slice(0, 16), 'base64');
    return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return '';
  }
}

/**
 * Whether an image may be embedded inline in an exported document.
 *
 * Both the attached-image block and the images a tool returned go through
 * this: the MIME type must be a known-safe raster type, the payload must be
 * base64 of a valid length, the bytes must match the declared type, and the
 * payload must be small enough to embed. Every field is type-checked — a
 * stored message can hold anything, and a malformed one must not abort the
 * whole export.
 */
export function isSafeInlineImage(mimeType: unknown, data: unknown): boolean {
  if (typeof mimeType !== 'string' || typeof data !== 'string') return false;
  if (!mimeType || !data) return false;
  if (data.length > MAX_INLINE_IMAGE_BASE64) return false;
  // A payload with a line break in it is rejected explicitly: the pattern
  // anchors alone do not say "no control characters", and a data URI
  // carrying a newline is not something to interpolate into markup.
  if (/[\r\n]/.test(data)) return false;
  if (!BASE64_RE.test(data)) return false;

  // Base64 comes in groups of four characters. The padding may be missing —
  // encoders that omit it are common — but a remainder of one character
  // cannot be produced by any input.
  const unpadded = data.replace(/=+$/, '');
  const remainder = unpadded.length % 4;
  if (remainder === 1) return false;

  const mime = mimeType.toLowerCase();
  if (!SAFE_IMAGE_MIMES.has(mime)) return false;
  const expected = IMAGE_MAGIC[mime];
  if (!expected) return false;

  // Decode with the padding restored, so an unpadded payload still yields
  // its leading bytes.
  const padded = unpadded + '='.repeat((4 - remainder) % 4);
  const actual = base64MagicHex(padded);
  return expected.every(
    ({ offset, hex }) => actual.slice(offset * 2, offset * 2 + hex.length) === hex
  );
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/**
 * Sanitize a string for use as a filename.
 * Preserves unicode letters (Chinese, etc.) but removes dangerous chars.
 * Also guards against Windows reserved device names and empty results.
 */
export function sanitizeFilename(str: string): string {
  const unsafe = new Set('<>:"/\\|?*'.split(''));
  const cleaned = Array.from(str)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      if (code <= 0x1f) return false; // control characters
      if (unsafe.has(ch)) return false;
      return true;
    })
    .join('');
  let result = cleaned
    .trim()
    .replace(/\s+/g, '-')
    // Strip trailing dots and spaces (invalid on Windows)
    .replace(/[. ]+$/, '')
    .slice(0, 100);

  // Fallback if sanitization produces an empty string
  if (!result) return 'chat';

  // Guard Windows reserved device names (case-insensitive).
  // Both bare names (CON) and names with extensions (CON.txt, LPT1.pdf) are
  // reserved on Windows and will fail to open/write.
  const RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;
  if (RESERVED.test(result)) {
    result = `_${result}`;
  }

  return result;
}

/**
 * Format file size for display.
 */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Returns true if a content block produces visible output under the given options.
 * Used to skip messages that are entirely invisible (e.g. tool-only turns when
 * includeToolCalls is off).
 */
export function blockIsVisible(block: ContentBlock, options: ExportOptions): boolean {
  switch (block.type) {
    case 'text':
      return Boolean((block as TextContent).text.trim());
    case 'thinking':
      return options.includeThinking;
    case 'tool_use':
    case 'tool_result':
      return options.includeToolCalls;
    case 'image':
      return options.imageHandling !== 'skip';
    case 'file_attachment':
      return true;
    default:
      return false;
  }
}

/**
 * Filter a raw message list down to exportable messages:
 * - no partial/streaming messages
 * - no system messages
 * - at least one visible block under the given options
 */
export function filterExportableMessages(messages: Message[], options: ExportOptions): Message[] {
  return messages.filter((msg) => {
    if (msg.id.startsWith('partial-')) return false;
    if (msg.role === 'system') return false;
    const blocks = Array.isArray(msg.content) ? msg.content : [];
    return blocks.some((b) => blockIsVisible(b, options));
  });
}
