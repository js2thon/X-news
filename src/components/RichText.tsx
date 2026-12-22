import type { ReactNode } from 'react';
import type { FxRawText } from '../types/fxtwitter';
import { isSafeHttpUrl } from '../utils/formatters';

interface RichTextProps {
  text: string;
  rawText?: FxRawText;
  className?: string;
}

const TOKEN_RE = /(https?:\/\/[^\s<>"']+|@[A-Za-z0-9_]{1,15}|#[A-Za-z0-9_\u4e00-\u9fa5]+|\$[A-Za-z]{1,6})/g;

function renderPlainTokens(content: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const regex = new RegExp(TOKEN_RE.source, 'g');

  while ((match = regex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(content.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${match.index}`;

    if (token.startsWith('http://') || token.startsWith('https://')) {
      const trailingPunct = /[.,!?;:)\]]+$/.exec(token)?.[0] ?? '';
      const cleanUrl = trailingPunct ? token.slice(0, -trailingPunct.length) : token;
      if (isSafeHttpUrl(cleanUrl)) {
        const display = cleanUrl.replace(/^https?:\/\//i, '').replace(/\/$/, '');
        nodes.push(
          <a
            key={key}
            href={cleanUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="text-[#1E3A8A] underline decoration-[#1E3A8A]/30 underline-offset-[3px] hover:decoration-[#1E3A8A] transition-colors break-all"
          >
            {display.length > 42 ? `${display.slice(0, 42)}…` : display}
          </a>
        );
        if (trailingPunct) nodes.push(trailingPunct);
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('@')) {
      const handle = token.slice(1);
      nodes.push(
        <a
          key={key}
          href={`https://x.com/${encodeURIComponent(handle)}`}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="text-[#1E3A8A] hover:underline underline-offset-[3px] transition-colors"
        >
          {token}
        </a>
      );
    } else if (token.startsWith('#')) {
      const tag = token.slice(1);
      nodes.push(
        <a
          key={key}
          href={`https://x.com/hashtag/${encodeURIComponent(tag)}`}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="text-[#1E3A8A] hover:underline underline-offset-[3px] transition-colors"
        >
          {token}
        </a>
      );
    } else {
      nodes.push(
        <span key={key} className="font-medium text-[#111110]">
          {token}
        </span>
      );
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < content.length) {
    nodes.push(content.slice(lastIndex));
  }
  return nodes;
}

export function RichText({ text, rawText, className = '' }: RichTextProps) {
  const effectiveText = text || rawText?.text || '';
  if (!effectiveText.trim()) return null;

  // Use safe facet-aware replacement when rawText text matches cleanly; fallback to token parsing.
  const facets = rawText?.facets?.filter((f) => f.type !== 'media' && Array.isArray(f.indices)) ?? [];

  if (rawText?.text && facets.length > 0 && text === '') {
    const codePoints = Array.from(rawText.text);
    const sorted = [...facets].sort((a, b) => (a.indices?.[0] ?? 0) - (b.indices?.[0] ?? 0));
    const endLimit = rawText.display_text_range?.[1] ?? codePoints.length;
    const nodes: ReactNode[] = [];
    let cursor = 0;

    for (const facet of sorted) {
      const start = facet.indices?.[0] ?? 0;
      const end = facet.indices?.[1] ?? 0;
      if (start < cursor || start >= endLimit) continue;

      if (start > cursor) {
        nodes.push(codePoints.slice(cursor, start).join(''));
      }

      const sliceText = codePoints.slice(start, Math.min(end, endLimit)).join('');
      const key = `facet-${start}-${end}`;

      if (facet.type === 'url' && isSafeHttpUrl(facet.replacement || facet.original)) {
        const href = (facet.replacement || facet.original) as string;
        nodes.push(
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="text-[#1E3A8A] underline decoration-[#1E3A8A]/30 underline-offset-[3px] hover:decoration-[#1E3A8A] transition-colors break-all"
          >
            {facet.display || sliceText}
          </a>
        );
      } else if (facet.type === 'mention' && facet.original) {
        nodes.push(
          <a
            key={key}
            href={`https://x.com/${encodeURIComponent(facet.original)}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="text-[#1E3A8A] hover:underline underline-offset-[3px] transition-colors"
          >
            {sliceText}
          </a>
        );
      } else {
        nodes.push(sliceText);
      }

      cursor = Math.min(end, endLimit);
    }

    if (cursor < endLimit) {
      nodes.push(codePoints.slice(cursor, endLimit).join(''));
    }

    return <p className={`whitespace-pre-wrap break-words ${className}`}>{nodes}</p>;
  }

  return (
    <p className={`whitespace-pre-wrap break-words ${className}`}>
      {renderPlainTokens(effectiveText, 'rt')}
    </p>
  );
}
