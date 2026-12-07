// Code block with syntax highlighting (highlight.js), a line-wrap toggle and a copy button
import { useState, useMemo, memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Check, WrapText } from 'lucide-react';
import hljs from 'highlight.js';
import { useAppStore } from '../../store';
import { useCodeBlockWrap } from '../../store/selectors';

// Sanitize highlight.js output - only allow highlight span tags
const sanitizeHighlight = (html: string): string =>
  html.replace(/<(?!\/?span(?:\s+class="hljs-[^"]*")?\s*\/?>)[^>]*>/g, (match) =>
    match.replace(/</g, '&lt;').replace(/>/g, '&gt;')
  );

// Wrapping keeps indentation and line breaks, and also breaks long runs with
// no spaces (paths, URLs) at the edge. It is visual only: copying gives the
// original lines.
const WRAP_CLASSES = 'whitespace-pre-wrap [overflow-wrap:anywhere]';

interface CodeBlockProps {
  /** The language the block names; empty when it names none. */
  language: string;
  children: string;
}

export const CodeBlock = memo(function CodeBlock({ language, children }: CodeBlockProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const wrap = useCodeBlockWrap();
  const setWrap = useAppStore((s) => s.setCodeBlockWrap);

  const highlightedHtml = useMemo(() => {
    // A block that names no language is plain text. Guessing one colours
    // ordinary prose as code: highlightAuto takes an English sentence for LiveCode.
    if (!language) return null;
    try {
      const lang = language.toLowerCase();
      let result: string;
      if (hljs.getLanguage(lang)) {
        result = hljs.highlight(children, { language: lang }).value;
      } else {
        result = hljs.highlightAuto(children).value;
      }
      return sanitizeHighlight(result);
    } catch {
      return null;
    }
  }, [children, language]);

  const handleCopy = async () => {
    try {
      await window.electronAPI.clipboard.writeText(children);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard write can fail if focus is lost or permission denied
    }
  };

  const wrapLabel = t('messageCard.wrapCodeLines');
  const copyLabel = t('messageCard.copyCode');

  return (
    <div className="relative group my-3">
      <div className="absolute top-2 right-2 flex items-center gap-2 font-mono opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
        {language && (
          <span className="text-xs text-text-muted px-2 py-1 rounded bg-surface">{language}</span>
        )}
        <button
          type="button"
          onClick={() => setWrap(!wrap)}
          aria-pressed={wrap}
          aria-label={wrapLabel}
          title={wrapLabel}
          className="w-7 h-7 flex items-center justify-center rounded bg-surface hover:bg-surface-hover transition-colors"
        >
          <WrapText className={`w-3.5 h-3.5 ${wrap ? 'text-accent' : 'text-text-muted'}`} />
        </button>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={copyLabel}
          title={copyLabel}
          className="w-7 h-7 flex items-center justify-center rounded bg-surface hover:bg-surface-hover transition-colors"
        >
          {copied ? (
            <Check className="w-3.5 h-3.5 text-success" />
          ) : (
            <Copy className="w-3.5 h-3.5 text-text-muted" />
          )}
        </button>
      </div>
      <pre className={wrap ? `code-block ${WRAP_CLASSES}` : 'code-block'}>
        {highlightedHtml ? (
          // highlight.js sanitizes and escapes input before injecting span tokens
          <code dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
        ) : (
          <code>{children}</code>
        )}
      </pre>
    </div>
  );
});
