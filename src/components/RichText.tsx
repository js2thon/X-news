import type { ReactNode } from 'react';
import type { FxRawText } from '../types/fxtwitter';
import { isSafeHttpUrl } from '../utils/formatters';

interface RichTextProps {
  text: string;
  rawText?: FxRawText;
  className?: string;
  highlightTerms?: string[];
}

const TOKEN_RE = /(https?:\/\/[^\s<>"']+|@[A-Za-z0-9_]{1,15}|#[A-Za-z0-9_\u4e00-\u9fa5]+|\$[A-Za-z]{1,6})/g;

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedSegment(segment: string, terms: string[], keyPrefix: string): ReactNode {
  const validTerms = terms.filter((t) => t.trim().length > 0).map((t) => t.trim());
  if (validTerms.length === 0 || !segment) return segment;

  const sortedTerms = [...validTerms].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(${sortedTerms.map(escapeRegExp).join('|')})`, 'gi');
  const parts = segment.split(pattern);
  if (parts.length === 1) return segment;

  const loweredSet = new Set(validTerms.map((t) => t.toLowerCase()));
  return parts.map((part, idx) =>
    loweredSet.has(part.toLowerCase()) ? (
      <mark
        key={`${keyPrefix}-h-${idx}`}
        className="bg-[#1E3A8A]/12 text-[#111110] rounded-[2px] px-[2px] font-medium"
      >
        {part}
      </mark>
    ) : (
      part
    )
  );
}

function renderPlainTokens(content: string, keyPrefix: string, highlightTerms: string[]): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const regex = new RegExp(TOKEN_RE.source, 'g');

  while ((match = regex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(
        renderHighlightedSegment(content.slice(lastIndex, match.index), highlightTerms, `${keyPrefix}-p-${lastIndex}`)
      );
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
        nodes.push(renderHighlightedSegment(token, highlightTerms, key));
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
          {renderHighlightedSegment(token, highlightTerms, key)}
        </span>
      );
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < content.length) {
    nodes.push(
      renderHighlightedSegment(content.slice(lastIndex), highlightTerms, `${keyPrefix}-tail`)
    );
  }
  return nodes;
}

export function RichText({ text, rawText, className = '', highlightTerms = [] }: RichTextProps) {
  const effectiveText = text || rawText?.text || '';
  if (!effectiveText.trim()) return null;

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
        nodes.push(
          renderHighlightedSegment(codePoints.slice(cursor, start).join(''), highlightTerms, `f-${cursor}`)
        );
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
        nodes.push(renderHighlightedSegment(sliceText, highlightTerms, key));
      }

      cursor = Math.min(end, endLimit);
    }

    if (cursor < endLimit) {
      nodes.push(
        renderHighlightedSegment(codePoints.slice(cursor, endLimit).join(''), highlightTerms, 'f-tail')
      );
    }

    return <p className={`whitespace-pre-wrap break-words ${className}`}>{nodes}</p>;
  }

  return (
    <p className={`whitespace-pre-wrap break-words ${className}`}>
      {renderPlainTokens(effectiveText, 'rt', highlightTerms)}
    </p>
  );
}
