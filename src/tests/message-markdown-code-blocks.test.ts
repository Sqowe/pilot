/**
 * Code blocks in rendered messages, through the real MessageMarkdown.
 *
 * react-markdown 9 no longer tells a `code` component whether it is inline,
 * and a fenced block that names no language carries no class. Telling the two
 * apart by the class drew such a block as inline code inside a bare <pre>:
 * no frame, no copy button, and a long line widened the whole chat. Every
 * block now goes through MessageMarkdown's `pre`, and the `code` component a
 * caller passes in (ContentBlockView's) sees inline code only.
 *
 * Texts appear as their keys: i18n is not initialised here.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageMarkdown } from '../renderer/components/MessageMarkdown';
import { normalizeLatexDelimiters } from '../renderer/utils/latex-delimiters';

const INLINE_MARK = 'data-inline-code';

// Stands in for ContentBlockView's `code` component, which handles inline code.
const INLINE_CODE_COMPONENTS = {
  code: ({ children }: { children?: unknown }) =>
    createElement('code', { [INLINE_MARK]: '' }, String(children)),
};

const render = (text: string, components?: Record<string, unknown>): string =>
  renderToStaticMarkup(
    createElement(MessageMarkdown, { normalizedText: normalizeLatexDelimiters(text), components })
  );

const count = (html: string, part: string): number => html.split(part).length - 1;

describe('MessageMarkdown code blocks', () => {
  it('draws a block that names a language once, highlighted, with no nested <pre>', () => {
    const html = render('```bash\necho "hello"\n```');
    expect(count(html, '<pre')).toBe(1);
    expect(html).toContain('class="code-block"');
    expect(html).toContain('hljs-');
    expect(html).toContain('>bash</span>');
  });

  it('draws a block that names no language as a code block of plain text', () => {
    const line =
      'Please open the settings and then click the button to save your changes, otherwise they are lost';
    const html = render('```\n' + line + '\n```', INLINE_CODE_COMPONENTS);
    expect(count(html, '<pre')).toBe(1);
    expect(html).toContain('class="code-block"');
    expect(html).toContain(`<code>${line}</code>`);
    // No guessed language: the prose is not coloured, and no language label is shown.
    expect(html).not.toContain('hljs-');
    expect(html).not.toContain('px-2 py-1 rounded bg-surface');
    expect(html).not.toContain(INLINE_MARK);
  });

  it('draws indented code and an empty fence as code blocks', () => {
    expect(render('Text\n\n    indented code\n')).toContain('<code>indented code</code>');
    expect(render('```\n```')).toContain('class="code-block"');
  });

  it('keeps the text of a block as text', () => {
    const html = render('```\n<script>alert(1)</script>\n```');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it("leaves inline code to the caller's code component", () => {
    const html = render('Run `npm test` now.', INLINE_CODE_COMPONENTS);
    expect(html).toContain(`<code ${INLINE_MARK}="">npm test</code>`);
    expect(html).not.toContain('code-block');
    expect(html).not.toContain('<pre');
  });

  it("does not hand a block to the caller's code component", () => {
    const html = render('```ts\nconst x = 1;\n```', INLINE_CODE_COMPONENTS);
    expect(html).toContain('class="code-block"');
    expect(html).not.toContain(INLINE_MARK);
  });

  it('leaves display math to KaTeX', () => {
    for (const text of ['$$\nx^2\n$$', '```math\nx^2\n```']) {
      const html = render(text);
      expect(html).toContain('class="katex-display"');
      expect(html).not.toContain('code-block');
    }
  });

  it('labels the toolbar buttons', () => {
    const html = render('```\nx\n```');
    expect(html).toContain('aria-label="messageCard.wrapCodeLines"');
    expect(html).toContain('aria-label="messageCard.copyCode"');
  });
});

// Server rendering reads the store's initial state (zustand's server snapshot is
// `getInitialState()`), so the choice is given the way a restart gives it: saved
// in localStorage, read when the store is created.
async function renderWithSavedChoice(saved: string | null, text: string): Promise<string> {
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: () => saved, setItem: () => undefined });
  const fresh = await import('../renderer/components/MessageMarkdown');
  return renderToStaticMarkup(createElement(fresh.MessageMarkdown, { normalizedText: text }));
}

describe('MessageMarkdown code block wrapping', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not wrap long lines by default', async () => {
    const html = await renderWithSavedChoice(null, '```\nlong line\n```');
    expect(html).toContain('<pre class="code-block">');
    expect(html).toContain('aria-pressed="false"');
  });

  it('wraps long lines in every block when the choice is on', async () => {
    const html = await renderWithSavedChoice('true', '```bash\none\n```\n\n```\ntwo\n```');
    expect(
      count(html, '<pre class="code-block whitespace-pre-wrap [overflow-wrap:anywhere]">')
    ).toBe(2);
    expect(count(html, 'aria-pressed="true"')).toBe(2);
  });
});
