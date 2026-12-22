import { useState } from 'react';
import { Code2, Download, ExternalLink } from 'lucide-react';
import type { FxMeta, FxProfile, FxStatus } from '../types/fxtwitter';
import {
  formatCompactCount,
  formatFullDateTime,
  formatJoinedDate,
  getStatusHasMedia,
  getStatusKindLabel,
  isSafeHttpUrl,
  toProxyMediaUrl,
} from '../utils/formatters';

interface SidebarProps {
  profile: FxProfile | null;
  statuses: FxStatus[];
  feedMeta: FxMeta | null;
  profileMeta: FxMeta | null;
  onInspectFeedJson: () => void;
  onInspectProfileJson: () => void;
}

function downloadBlob(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function Sidebar({
  profile,
  statuses,
  feedMeta,
  profileMeta,
  onInspectFeedJson,
  onInspectProfileJson,
}: SidebarProps) {
  const [bannerFailed, setBannerFailed] = useState(false);

  const originalCount = statuses.filter((s) => !s.reposted_by && !s.replying_to).length;
  const repostCount = statuses.filter((s) => Boolean(s.reposted_by)).length;
  const quoteCount = statuses.filter((s) => Boolean(s.quote)).length;
  const mediaCount = statuses.filter((s) => getStatusHasMedia(s)).length;
  const totalLikes = statuses.reduce((sum, s) => sum + (s.likes ?? 0), 0);
  const totalViews = statuses.reduce((sum, s) => sum + (s.views ?? 0), 0);

  const safeBanner = toProxyMediaUrl(profile?.banner_url);
  const handleSlug = profile?.screen_name || 'elonmusk';

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      account: handleSlug,
      count: statuses.length,
      items: statuses,
    };
    downloadBlob(JSON.stringify(payload, null, 2), `${handleSlug}-tweets.json`, 'application/json;charset=utf-8');
  };

  const handleExportMarkdown = () => {
    const lines: string[] = [
      `# @${handleSlug} 最新 X 动态汇总`,
      '',
      `> 导出时间：${formatFullDateTime(new Date().toISOString())} · 共 ${statuses.length} 条`,
      '',
    ];
    statuses.forEach((s, idx) => {
      lines.push(`## ${idx + 1}. ${s.author.name}（@${s.author.screen_name}）· ${getStatusKindLabel(s)}`);
      lines.push('');
      lines.push(`- 发布时间：${formatFullDateTime(s.created_at, s.created_timestamp)}`);
      lines.push(`- 原帖链接：${s.url}`);
      lines.push(`- 互动数据：${formatCompactCount(s.likes)} 赞 / ${formatCompactCount(s.reposts)} 转发 / ${formatCompactCount(s.replies)} 回复 / ${formatCompactCount(s.views)} 浏览`);
      lines.push('');
      if (s.text) {
        lines.push(s.text);
        lines.push('');
      }
      if (s.quote?.text) {
        lines.push(`> 引用 @${s.quote.author.screen_name}：${s.quote.text.replace(/\n+/g, ' ')}`);
        lines.push('');
      }
    });
    downloadBlob(lines.join('\n'), `${handleSlug}-tweets.md`, 'text/markdown;charset=utf-8');
  };

  const cacheLabel = feedMeta?.stale
    ? '离线快照'
    : feedMeta?.cacheTier === 'disk'
      ? '磁盘缓存'
      : feedMeta?.cacheTier === 'memory'
        ? '内存缓存'
        : '实时拉取';

  return (
    <aside className="space-y-8 lg:sticky lg:top-20">
      {/* Account snapshot */}
      {profile && (
        <section className="pb-8 border-b border-[#E6E6E2]">
          <h2 className="font-display text-[17px] font-semibold text-[#111110] mb-4">
            账号档案
          </h2>
          {safeBanner && !bannerFailed && (
            <div className="mb-4 overflow-hidden rounded-lg border border-[#E6E6E2] bg-[#F4F4F0] aspect-[3/1]">
              <img
                src={safeBanner}
                alt={`${profile.name} 主页横幅`}
                referrerPolicy="no-referrer"
                onError={() => setBannerFailed(true)}
                className="w-full h-full object-cover"
              />
            </div>
          )}
          <dl className="divide-y divide-[#EFEFEB] text-[13px]">
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-[#6B6B66]">加入时间</dt>
              <dd className="text-[#111110] font-medium tabular-nums">
                {formatJoinedDate(profile.joined)}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-[#6B6B66]">累计获赞/点赞</dt>
              <dd className="text-[#111110] font-mono tabular-nums">
                {formatCompactCount(profile.likes)}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-[#6B6B66]">账号 ID</dt>
              <dd className="text-[#111110] font-mono tabular-nums">{profile.id}</dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-[#6B6B66]">主页地址</dt>
              <dd>
                <a
                  href={isSafeHttpUrl(profile.url) ? profile.url : `https://x.com/${encodeURIComponent(profile.screen_name)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#1E3A8A] hover:underline"
                >
                  x.com/{profile.screen_name}
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              </dd>
            </div>
          </dl>
        </section>
      )}

      {/* Loaded batch summary */}
      {statuses.length > 0 && (
        <section className="pb-8 border-b border-[#E6E6E2]">
          <h2 className="font-display text-[17px] font-semibold text-[#111110] mb-1">
            当前列表统计
          </h2>
          <p className="text-[12.5px] text-[#6B6B66] mb-4">
            基于已加载的 <span className="font-mono tabular-nums text-[#111110]">{statuses.length}</span> 条真实动态汇总
          </p>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-[13px]">
            <div>
              <dt className="text-[#6B6B66] text-[12px]">原创</dt>
              <dd className="mt-0.5 text-[20px] font-semibold text-[#111110] font-mono tabular-nums">
                {originalCount}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B6B66] text-[12px]">转发</dt>
              <dd className="mt-0.5 text-[20px] font-semibold text-[#111110] font-mono tabular-nums">
                {repostCount}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B6B66] text-[12px]">引用</dt>
              <dd className="mt-0.5 text-[20px] font-semibold text-[#111110] font-mono tabular-nums">
                {quoteCount}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B6B66] text-[12px]">含图片/视频</dt>
              <dd className="mt-0.5 text-[20px] font-semibold text-[#111110] font-mono tabular-nums">
                {mediaCount}
              </dd>
            </div>
          </dl>
          <div className="mt-5 pt-4 border-t border-[#EFEFEB] space-y-2 text-[12.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#6B6B66]">累计点赞</span>
              <span className="font-mono tabular-nums text-[#111110]">
                {formatCompactCount(totalLikes)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#6B6B66]">累计浏览</span>
              <span className="font-mono tabular-nums text-[#111110]">
                {formatCompactCount(totalViews)}
              </span>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleExportMarkdown}
              className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-md border border-[#E6E6E2] bg-white hover:bg-[#F7F7F5] text-[12px] font-medium text-[#111110] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              导出 MD
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-md border border-[#E6E6E2] bg-white hover:bg-[#F7F7F5] text-[12px] font-medium text-[#111110] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              导出 JSON
            </button>
          </div>
        </section>
      )}

      {/* Engineered API Reference */}
      <section>
        <h2 className="font-display text-[17px] font-semibold text-[#111110] mb-3">
          服务与接口
        </h2>
        <p className="text-[13px] leading-relaxed text-[#5C5C58] mb-4">
          接口数据与图片/视频流均通过本服务代理转发，内置内存与磁盘双层缓存及上游多节点切换，适配中国境内直连浏览。
        </p>

        <div className="space-y-3 text-[12px]">
          <div className="p-3 rounded-lg bg-[#F7F7F5] border border-[#E6E6E2]">
            <div className="text-[#6B6B66] mb-1">标准集成接口</div>
            <div className="font-mono text-[#111110] break-all">
              GET /api/v1/tweets/{handleSlug}?limit=10
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[#F7F7F5] border border-[#E6E6E2]">
            <div className="text-[#6B6B66] mb-1">关键词检索接口</div>
            <div className="font-mono text-[#111110] break-all">
              GET /api/v1/search?q=Starship&amp;scope=all
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[#F7F7F5] border border-[#E6E6E2]">
            <div className="text-[#6B6B66] mb-1">媒体流代理接口</div>
            <div className="font-mono text-[#111110] break-all">
              GET /api/v1/media-proxy?url=...
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[#F7F7F5] border border-[#E6E6E2]">
            <div className="text-[#6B6B66] mb-1">本次上游路由</div>
            <div className="font-mono text-[#111110] break-all">
              {feedMeta?.endpoint || profileMeta?.endpoint || `/2/profile/${handleSlug}/statuses`}
            </div>
          </div>
        </div>

        {feedMeta?.fetchedAt && (
          <p className="mt-3 text-[12px] text-[#6B6B66] font-mono tabular-nums">
            同步：{formatFullDateTime(feedMeta.fetchedAt)} · {cacheLabel}
          </p>
        )}

        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            onClick={onInspectFeedJson}
            disabled={statuses.length === 0}
            className="inline-flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-md border border-[#E6E6E2] bg-white hover:bg-[#F7F7F5] disabled:opacity-50 disabled:cursor-not-allowed text-[12.5px] font-medium text-[#111110] transition-colors cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
            查看动态列表原始 JSON
          </button>
          <button
            type="button"
            onClick={onInspectProfileJson}
            disabled={!profile}
            className="inline-flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-md border border-[#E6E6E2] bg-white hover:bg-[#F7F7F5] disabled:opacity-50 disabled:cursor-not-allowed text-[12.5px] font-medium text-[#111110] transition-colors cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
            查看账号档案原始 JSON
          </button>
        </div>
      </section>
    </aside>
  );
}
