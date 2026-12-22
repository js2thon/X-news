import { useState } from 'react';
import {
  Bookmark,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  Heart,
  MessageCircle,
  Repeat2,
} from 'lucide-react';
import type { FxStatus } from '../types/fxtwitter';
import {
  formatCompactCount,
  formatExactCount,
  formatFullDateTime,
  formatLanguageLabel,
  formatRelativeTime,
  getReplyScreenName,
  getStatusKindLabel,
  isSafeHttpUrl,
} from '../utils/formatters';
import { Avatar } from './Avatar';
import { MediaGallery } from './MediaGallery';
import { RichText } from './RichText';
import { VerifiedBadge } from './VerifiedBadge';

interface StatusCardProps {
  status: FxStatus;
  isLead?: boolean;
  highlightTerms?: string[];
  onOpenImage: (url: string, alt: string) => void;
  onInspectJson: (status: FxStatus) => void;
}

export function StatusCard({
  status,
  isLead = false,
  highlightTerms = [],
  onOpenImage,
  onInspectJson,
}: StatusCardProps) {
  const [copied, setCopied] = useState(false);

  const kindLabel = getStatusKindLabel(status);
  const relativeTime = formatRelativeTime(status.created_at, status.created_timestamp);
  const fullTime = formatFullDateTime(status.created_at, status.created_timestamp);
  const langLabel = formatLanguageLabel(status.lang);
  const replyTarget = getReplyScreenName(status.replying_to);
  const safePostUrl = isSafeHttpUrl(status.url) ? status.url : `https://x.com/i/web/status/${encodeURIComponent(status.id)}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(safePostUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission failures gracefully
    }
  };

  return (
    <article
      className={`${
        isLead
          ? 'py-8 border-b border-[#D0D0CA]'
          : 'py-7 border-b border-[#E6E6E2]'
      } transition-colors`}
    >
      {/* Quiet unboxed metadata line */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[#6B6B66] mb-3.5">
        {isLead && (
          <>
            <span className="font-semibold text-[#1E3A8A]">最新一条</span>
            <span aria-hidden="true">·</span>
          </>
        )}
        <span className="font-medium text-[#3F3F3B]">{kindLabel}</span>
        {status.reposted_by && (
          <>
            <span aria-hidden="true">·</span>
            <span>由 {status.reposted_by.name} 转发</span>
          </>
        )}
        {replyTarget && (
          <>
            <span aria-hidden="true">·</span>
            <span>回复 @{replyTarget}</span>
          </>
        )}
        <span aria-hidden="true">·</span>
        <time dateTime={status.created_at} title={fullTime} className="font-mono tabular-nums">
          {relativeTime}
        </time>
        {langLabel && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{langLabel}</span>
          </>
        )}
      </div>

      {/* Author lockup */}
      <div className="flex items-center gap-3 mb-4">
        <Avatar src={status.author.avatar_url} name={status.author.name} size={isLead ? 'md' : 'md'} />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <a
              href={isSafeHttpUrl(status.author.url) ? status.author.url : `https://x.com/${encodeURIComponent(status.author.screen_name)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-[15px] text-[#111110] hover:text-[#1E3A8A] transition-colors truncate"
            >
              {status.author.name}
            </a>
            <VerifiedBadge verification={status.author.verification} size={15} />
          </div>
          <div className="text-[13px] text-[#6B6B66] truncate">
            @{status.author.screen_name}
          </div>
        </div>
      </div>

      {/* Main prose */}
      <RichText
        text={status.text}
        rawText={status.raw_text}
        highlightTerms={highlightTerms}
        className={
          isLead
            ? 'font-display text-[20px] sm:text-[22px] leading-[1.6] text-[#111110] max-w-[68ch]'
            : 'text-[15.5px] leading-[1.72] text-[#1A1A18] max-w-[70ch]'
        }
      />

      {/* Primary media */}
      <MediaGallery media={status.media} onOpenImage={onOpenImage} />

      {/* Quoted status (hairline box on subtle neutral surface, no thick left bar) */}
      {status.quote && (
        <div className="mt-4 rounded-xl bg-[#F7F7F5] border border-[#E6E6E2] p-4 sm:p-5">
          <div className="flex items-center gap-2.5 mb-2.5 min-w-0">
            <Avatar src={status.quote.author.avatar_url} name={status.quote.author.name} size="sm" />
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0 text-[13px]">
              <a
                href={
                  isSafeHttpUrl(status.quote.author.url)
                    ? status.quote.author.url
                    : `https://x.com/${encodeURIComponent(status.quote.author.screen_name)}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-[#111110] hover:text-[#1E3A8A] transition-colors truncate"
              >
                {status.quote.author.name}
              </a>
              <VerifiedBadge verification={status.quote.author.verification} size={13} />
              <span className="text-[#6B6B66] truncate">@{status.quote.author.screen_name}</span>
              <span className="text-[#9E9E98]" aria-hidden="true">·</span>
              <span className="text-[#6B6B66] font-mono tabular-nums text-[12px]">
                {formatRelativeTime(status.quote.created_at, status.quote.created_timestamp)}
              </span>
            </div>
          </div>

          <RichText
            text={status.quote.text}
            rawText={status.quote.raw_text}
            highlightTerms={highlightTerms}
            className="text-[14px] leading-[1.68] text-[#2A2A27]"
          />

          <MediaGallery media={status.quote.media} compact onOpenImage={onOpenImage} />

          {isSafeHttpUrl(status.quote.url) && (
            <div className="mt-3 flex items-center gap-4 text-[12px] text-[#6B6B66]">
              <span className="font-mono tabular-nums">
                {formatCompactCount(status.quote.likes)} 赞
              </span>
              {typeof status.quote.views === 'number' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {formatCompactCount(status.quote.views)} 浏览
                  </span>
                </>
              )}
              <a
                href={status.quote.url}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-auto inline-flex items-center gap-1 text-[#1E3A8A] hover:underline whitespace-nowrap shrink-0"
              >
                原帖
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
          )}
        </div>
      )}

      {/* Community Note if present */}
      {status.community_note?.text && (
        <div className="mt-4 rounded-lg bg-[#F4F6FA] border border-[#D7E0F2] p-3.5 text-[13px] leading-relaxed text-[#283554]">
          <div className="font-semibold mb-1 text-[#1E3A8A]">社区补充说明</div>
          <p className="whitespace-pre-wrap">{status.community_note.text}</p>
        </div>
      )}

      {/* Metrics & functional actions */}
      <div className="mt-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
        <div
          className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[12.5px] text-[#5C5C58] font-mono tabular-nums"
          aria-label="互动数据"
        >
          <span className="inline-flex items-center gap-1.5" title={`回复 ${formatExactCount(status.replies)}`}>
            <MessageCircle className="w-3.5 h-3.5 text-[#787873]" aria-hidden="true" />
            {formatCompactCount(status.replies)}
          </span>
          <span className="inline-flex items-center gap-1.5" title={`转发 ${formatExactCount(status.reposts)}`}>
            <Repeat2 className="w-3.5 h-3.5 text-[#787873]" aria-hidden="true" />
            {formatCompactCount(status.reposts)}
          </span>
          <span className="inline-flex items-center gap-1.5" title={`点赞 ${formatExactCount(status.likes)}`}>
            <Heart className="w-3.5 h-3.5 text-[#787873]" aria-hidden="true" />
            {formatCompactCount(status.likes)}
          </span>
          <span className="inline-flex items-center gap-1.5" title={`收藏 ${formatExactCount(status.bookmarks)}`}>
            <Bookmark className="w-3.5 h-3.5 text-[#787873]" aria-hidden="true" />
            {formatCompactCount(status.bookmarks)}
          </span>
          {typeof status.views === 'number' && (
            <span className="inline-flex items-center gap-1.5" title={`浏览 ${formatExactCount(status.views)}`}>
              <Eye className="w-3.5 h-3.5 text-[#787873]" aria-hidden="true" />
              {formatCompactCount(status.views)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-4 text-[12.5px]">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 text-[#5C5C58] hover:text-[#111110] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#1E3A8A]" aria-hidden="true" />
                <span className="text-[#1E3A8A]">已复制</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                复制链接
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onInspectJson(status)}
            className="inline-flex items-center gap-1 text-[#5C5C58] hover:text-[#111110] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
            查看 JSON
          </button>

          <a
            href={safePostUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[#1E3A8A] hover:underline whitespace-nowrap shrink-0"
          >
            在 X 查看
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
        </div>
      </div>
    </article>
  );
}
