import { memo, useMemo } from 'react';
import type { ComponentPropsWithoutRef } from 'react';
import ReactMarkdown from 'react-markdown';
import type { ExtraProps } from 'react-markdown';
import remarkMath from 'remark-math';
import remarkGfm from 'remark-gfm';
import remarkCjkFriendly from 'remark-cjk-friendly';
import remarkCjkFriendlyGfmStrikethrough from 'remark-cjk-friendly-gfm-strikethrough';
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize';
import rehypeKatex from 'rehype-katex';
import { CodeBlock } from './message/CodeBlock';

// Hoisted to module scope to avoid re-creating arrays on every render
// remarkCjkFriendly fixes CommonMark emphasis parsing for CJK/Cyrillic scripts
// where **bold** adjacent to non-Latin characters fails to parse correctly.
// Text must first go through normalizeLatexDelimiters (utils/latex-delimiters.ts).
const REMARK_PLUGINS = [
  remarkMath,
  [remarkGfm, { singleTilde: false }],
  remarkCjkFriendly,
  remarkCjkFriendlyGfmStrikethrough,
] as const;

// Keeps the classes remark-math puts on <code> (`language-*` is allowed by default).
const SANITIZE_SCHEMA: SanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [['className', /^language-./, 'math-inline', 'math-display']],
  },
};
// rehypeSanitize runs BEFORE rehypeKatex, as rehype-katex's docs prescribe for
// untrusted input: the model's text is sanitized, then KaTeX (default
// `trust: false`) renders the math. Sanitizing after KaTeX strips its classes
// and MathML, and every formula shows three times, without spaces.
export const REHYPE_PLUGINS = [
  [rehypeSanitize, SANITIZE_SCHEMA],
  [rehypeKatex, { throwOnError: false, strict: false }],
] as const;

type HastElement = NonNullable<ExtraProps['node']>;
type HastContent = HastElement['children'][number];

const LANGUAGE_CLASS = /^language-([\w+#.-]+)$/;

function textOf(node: HastContent): string {
  if (node.type === 'text') return node.value;
  if (node.type === 'element') return node.children.map(textOf).join('');
  return '';
}

function languageOf(code: HastElement): string {
  const raw = code.properties.className;
  const classes = Array.isArray(raw)
    ? raw.map(String)
    : typeof raw === 'string'
      ? raw.split(' ')
      : [];
  for (const name of classes) {
    const match = LANGUAGE_CLASS.exec(name);
    if (match) return match[1];
  }
  return '';
}

/**
 * Draws every code block: fenced with or without a language, and indented.
 * react-markdown 9 no longer tells a `code` component whether it is inline,
 * and a fenced block that names no language carries no class, so a `code`
 * component cannot tell it from inline code. A block is the `code` inside a
 * `pre`; it is taken over here, and a `code` component passed in only ever
 * sees inline code. Math never gets here: rehype-katex has already replaced
 * its `pre`.
 */
function MarkdownPre({ node, children }: ComponentPropsWithoutRef<'pre'> & ExtraProps) {
  const code = node?.children.find(
    (child): child is HastElement => child.type === 'element' && child.tagName === 'code'
  );
  if (!code) return <pre>{children}</pre>;
  return <CodeBlock language={languageOf(code)}>{textOf(code).replace(/\n$/, '')}</CodeBlock>;
}

const DEFAULT_COMPONENTS = { pre: MarkdownPre };

export interface MessageMarkdownProps {
  normalizedText: string;
  isStreaming?: boolean;
  components?: Record<string, unknown>;
}

export const MessageMarkdown = memo(function MessageMarkdown({
  normalizedText,
  isStreaming,
  components,
}: MessageMarkdownProps) {
  const allComponents = useMemo(() => ({ ...DEFAULT_COMPONENTS, ...components }), [components]);
  return (
    <div className="prose-chat max-w-none text-text-primary">
      <ReactMarkdown
        remarkPlugins={
          REMARK_PLUGINS as unknown as Parameters<typeof ReactMarkdown>[0]['remarkPlugins']
        }
        rehypePlugins={
          REHYPE_PLUGINS as unknown as Parameters<typeof ReactMarkdown>[0]['rehypePlugins']
        }
        components={allComponents}
      >
        {normalizedText}
      </ReactMarkdown>
      {isStreaming && <span className="inline-block w-2 h-4 bg-accent ml-1 animate-pulse" />}
    </div>
  );
});
