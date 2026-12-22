import type { FormEvent } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import type { FxSearchMeta, FxTrendItem } from '../types/fxtwitter';

export type SearchScope = 'all' | 'account';
export type SearchSort = 'latest' | 'likes' | 'views';

interface SearchPanelProps {
  query: string;
  onQueryChange: (val: string) => void;
  scope: SearchScope;
  onScopeChange: (val: SearchScope) => void;
  sort: SearchSort;
  onSortChange: (val: SearchSort) => void;
  includeReplies: boolean;
  onIncludeRepliesChange: (val: boolean) => void;
  onlyMedia: boolean;
  onOnlyMediaChange: (val: boolean) => void;
  activeHandle: string;
  searching: boolean;
  searchMeta: FxSearchMeta | null;
  trends: FxTrendItem[];
  onSubmit: (overrideQuery?: string) => void;
}

const SUGGESTED_KEYWORDS = ['Starship', 'Starlink', 'Booster', 'Tesla', 'Grok', 'DOGE'];

export function SearchPanel({
  query,
  onQueryChange,
  scope,
  onScopeChange,
  sort,
  onSortChange,
  includeReplies,
  onIncludeRepliesChange,
  onlyMedia,
  onOnlyMediaChange,
  activeHandle,
  searching,
  searchMeta,
  trends,
  onSubmit,
}: SearchPanelProps) {
  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };

  return (
    <section className="py-7 border-b border-[#E6E6E2] space-y-5">
      <div>
        <h2 className="font-display text-[22px] font-semibold text-[#111110]">
          全站关键词检索 X 动态
        </h2>
        <p className="mt-1 text-[13.5px] text-[#6B6B66]">
          支持检索全网任意 X 账号的公开动态（支持中英文、空格多关键词与双引号精确短语如 <span className="font-mono text-[#3F3F3B]">&quot;Super Heavy&quot;</span>），并由 FxTwitter 自动补全头像、互动数据与高清媒体。
        </p>
      </div>

      <form onSubmit={handleFormSubmit} className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 text-[#787873] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="输入中/英文关键词，如 星舰、Starship、马斯克、Tesla..."
            maxLength={120}
            aria-label="检索关键词"
            className="w-full h-11 pl-10 pr-9 rounded-md border border-[#D0D0CA] bg-white text-[14.5px] text-[#111110] placeholder:text-[#9E9E98] focus:border-[#1E3A8A] focus:outline-none transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              aria-label="清空关键词"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#787873] hover:text-[#111110] p-1 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={searching || !query.trim()}
          className="h-11 px-6 rounded-md bg-[#111110] hover:bg-[#2A2A27] disabled:opacity-50 text-white text-[13.5px] font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          {searching && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
          {searching ? '检索中...' : '检索'}
        </button>
      </form>

      {/* Search options */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-[13px]">
        <div className="flex items-center gap-1 p-1 bg-[#F4F4F0] rounded-lg">
          <button
            type="button"
            onClick={() => onScopeChange('all')}
            className={`px-3 py-1.5 text-[12.5px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              scope === 'all' ? 'bg-white text-[#111110] shadow-xs' : 'text-[#5C5C58] hover:text-[#111110]'
            }`}
          >
            全站 X 动态
          </button>
          <button
            type="button"
            onClick={() => onScopeChange('account')}
            className={`px-3 py-1.5 text-[12.5px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              scope === 'account' ? 'bg-white text-[#111110] shadow-xs' : 'text-[#5C5C58] hover:text-[#111110]'
            }`}
          >
            仅 @{activeHandle}
          </button>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#F4F4F0] rounded-lg">
          {(
            [
              { id: 'latest', label: '最新优先' },
              { id: 'likes', label: '最多点赞' },
              { id: 'views', label: '最多浏览' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onSortChange(opt.id)}
              className={`px-3 py-1.5 text-[12.5px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                sort === opt.id ? 'bg-white text-[#111110] shadow-xs' : 'text-[#5C5C58] hover:text-[#111110]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-1.5 text-[#3F3F3B] cursor-pointer select-none whitespace-nowrap">
          <input
            type="checkbox"
            checked={includeReplies}
            onChange={(e) => onIncludeRepliesChange(e.target.checked)}
            className="accent-[#1E3A8A] w-3.5 h-3.5"
          />
          包含回复
        </label>

        <label className="inline-flex items-center gap-1.5 text-[#3F3F3B] cursor-pointer select-none whitespace-nowrap">
          <input
            type="checkbox"
            checked={onlyMedia}
            onChange={(e) => onOnlyMediaChange(e.target.checked)}
            className="accent-[#1E3A8A] w-3.5 h-3.5"
          />
          仅含图片/视频
        </label>
      </div>

      {/* Quiet clickable quick keywords */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-[#6B6B66]">
        <span className="shrink-0">常用词：</span>
        {SUGGESTED_KEYWORDS.map((word) => (
          <button
            key={word}
            type="button"
            onClick={() => {
              onQueryChange(word);
              onSubmit(word);
            }}
            className="text-[#1E3A8A] hover:underline underline-offset-4 whitespace-nowrap cursor-pointer"
          >
            {word}
          </button>
        ))}
        {trends.length > 0 && (
          <>
            <span className="text-[#C8C8C2] mx-1" aria-hidden="true">|</span>
            <span className="shrink-0">X 热搜：</span>
            {trends.slice(0, 4).map((trend) => (
              <button
                key={trend.name}
                type="button"
                onClick={() => {
                  onQueryChange(trend.name);
                  onSubmit(trend.name);
                }}
                className="text-[#3F3F3B] hover:text-[#1E3A8A] hover:underline underline-offset-4 whitespace-nowrap cursor-pointer"
              >
                {trend.name}
              </button>
            ))}
          </>
        )}
      </div>

      {/* Honest result summary */}
      {searchMeta && (
        <div className="pt-3 border-t border-[#EFEFEB] space-y-2 text-[12.5px] text-[#5C5C58]">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono tabular-nums">
            <span>
              匹配 <strong className="text-[#111110] font-semibold">{searchMeta.totalMatches}</strong> 条
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {searchMeta.searchMode === 'global-discovery'
                ? `全站发现 · 覆盖 ${searchMeta.accountsSearched.length} 个真实 X 账号 / ${searchMeta.scannedCount} 条动态`
                : `已扫描 ${searchMeta.accountsSearched.length} 个范围 / ${searchMeta.scannedCount} 条真实动态`}
            </span>
            <span aria-hidden="true">·</span>
            <span>{(searchMeta.elapsedMs / 1000).toFixed(2)}s</span>
          </div>
          {searchMeta.searchMode === 'global-discovery' && searchMeta.accountsSearched.length > 0 && (
            <p className="text-[#6B6B66]">
              涉及账号：
              <span className="font-mono text-[#3F3F3B]">
                {searchMeta.accountsSearched.slice(0, 8).map((h) => `@${h}`).join(' · ')}
                {searchMeta.accountsSearched.length > 8 ? ` 等 ${searchMeta.accountsSearched.length} 个` : ''}
              </span>
            </p>
          )}
          {searchMeta.notice && (
            <p className="text-[#6B5720]">{searchMeta.notice}</p>
          )}
          {!includeReplies && (searchMeta.replyMatchesHidden ?? 0) > 0 && (
            <div className="flex items-center gap-2 text-[#3F3F3B]">
              <span>另有 <strong className="font-mono tabular-nums">{searchMeta.replyMatchesHidden}</strong> 条匹配回复未显示</span>
              <button
                type="button"
                onClick={() => onIncludeRepliesChange(true)}
                className="text-[#1E3A8A] hover:underline underline-offset-4 cursor-pointer"
              >
                立即显示回复
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
