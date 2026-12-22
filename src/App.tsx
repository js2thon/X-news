import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertCircle,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type {
  FeedTab,
  FxMeta,
  FxProfile,
  FxProfileResponse,
  FxStatus,
  FxStatusesResponse,
} from './types/fxtwitter';
import {
  formatCompactCount,
  formatExactCount,
  getStatusHasMedia,
  isSafeHttpUrl,
  sanitizeHandleInput,
} from './utils/formatters';
import { Avatar } from './components/Avatar';
import { VerifiedBadge } from './components/VerifiedBadge';
import { RichText } from './components/RichText';
import { StatusCard } from './components/StatusCard';
import { Sidebar } from './components/Sidebar';
import { JsonInspectorModal, LightboxModal } from './components/Modals';

const DEFAULT_HANDLE = 'elonmusk';
const PRESET_HANDLES = ['elonmusk', 'SpaceX', 'Tesla', 'grok', 'Starlink'];

const FEED_TABS: Array<{ id: FeedTab; label: string }> = [
  { id: 'all', label: '最新动态' },
  { id: 'original', label: '仅看原创' },
  { id: 'media', label: '视频图片' },
  { id: 'replies', label: '包含回复' },
];

interface JsonModalState {
  title: string;
  endpoint?: string;
  data: unknown;
}

function FeedSkeleton() {
  return (
    <div className="divide-y divide-[#E6E6E2]" aria-busy="true" aria-label="正在加载动态">
      {[0, 1, 2].map((item) => (
        <div key={item} className="py-7 animate-pulse">
          <div className="h-3 w-40 rounded bg-[#EFEFEB] mb-4" />
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-full bg-[#EFEFEB]" />
            <div className="space-y-2">
              <div className="h-3.5 w-28 rounded bg-[#EFEFEB]" />
              <div className="h-3 w-20 rounded bg-[#EFEFEB]" />
            </div>
          </div>
          <div className="space-y-2.5 max-w-2xl">
            <div className="h-4 w-full rounded bg-[#EFEFEB]" />
            <div className="h-4 w-5/6 rounded bg-[#EFEFEB]" />
            <div className="h-4 w-2/3 rounded bg-[#EFEFEB]" />
          </div>
          {item === 0 && <div className="mt-5 h-56 w-full rounded-lg bg-[#F2F2EE]" />}
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const [activeHandle, setActiveHandle] = useState<string>(DEFAULT_HANDLE);
  const [handleInput, setHandleInput] = useState<string>(DEFAULT_HANDLE);
  const [activeTab, setActiveTab] = useState<FeedTab>('all');
  const [keyword, setKeyword] = useState<string>('');

  const [profile, setProfile] = useState<FxProfile | null>(null);
  const [profileMeta, setProfileMeta] = useState<FxMeta | null>(null);
  const [statuses, setStatuses] = useState<FxStatus[]>([]);
  const [feedMeta, setFeedMeta] = useState<FxMeta | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [lightboxImage, setLightboxImage] = useState<{ url: string; alt: string } | null>(null);
  const [jsonModal, setJsonModal] = useState<JsonModalState | null>(null);

  const rawProfilePayloadRef = useRef<unknown>(null);
  const rawFeedPayloadRef = useRef<unknown>(null);
  const requestIdRef = useRef<number>(0);

  const includeReplies = activeTab === 'replies';
  const isMediaTab = activeTab === 'media';

  const fetchAccountData = useCallback(
    async (handle: string, mode: { withReplies: boolean; mediaOnly: boolean }, bypassCache = false) => {
      const currentReqId = ++requestIdRef.current;
      if (bypassCache) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      const refreshParam = bypassCache ? '&refresh=1' : '';
      const profileQuery = bypassCache ? '?refresh=1' : '';
      const feedUrl = mode.mediaOnly
        ? `/api/media/${encodeURIComponent(handle)}${profileQuery}`
        : `/api/statuses/${encodeURIComponent(handle)}?count=20${
            mode.withReplies ? '&with_replies=true' : ''
          }${refreshParam}`;

      try {
        const [profileRes, statusesRes] = await Promise.all([
          fetch(`/api/profile/${encodeURIComponent(handle)}${profileQuery}`),
          fetch(feedUrl),
        ]);

        const profileJson = (await profileRes.json()) as FxProfileResponse;
        const statusesJson = (await statusesRes.json()) as FxStatusesResponse;

        if (currentReqId !== requestIdRef.current) return;

        if (!statusesRes.ok || !Array.isArray(statusesJson.results)) {
          throw new Error(statusesJson.message || `获取 @${handle} 最新动态失败（HTTP ${statusesRes.status}）`);
        }

        if (profileRes.ok && profileJson.user) {
          setProfile(profileJson.user);
          setProfileMeta(profileJson.meta ?? null);
          rawProfilePayloadRef.current = profileJson;
        } else if (statusesJson.results.length > 0 && !statusesJson.results[0].reposted_by) {
          setProfile(statusesJson.results[0].author);
          setProfileMeta(null);
          rawProfilePayloadRef.current = profileJson;
        } else {
          setProfile(null);
          setProfileMeta(profileJson.meta ?? null);
        }

        setStatuses(statusesJson.results);
        setFeedMeta(statusesJson.meta ?? null);
        setNextCursor(statusesJson.cursor?.bottom ?? null);
        rawFeedPayloadRef.current = statusesJson;
      } catch (err) {
        if (currentReqId !== requestIdRef.current) return;
        const message = err instanceof Error ? err.message : '请求 FxTwitter 接口失败，请稍后重试';
        setError(message);
        if (!bypassCache) {
          setStatuses([]);
          setNextCursor(null);
        }
      } finally {
        if (currentReqId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    void fetchAccountData(activeHandle, { withReplies: includeReplies, mediaOnly: isMediaTab }, false);
  }, [activeHandle, includeReplies, isMediaTab, fetchAccountData]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);

    const loadMoreUrl = isMediaTab
      ? `/api/media/${encodeURIComponent(activeHandle)}?cursor=${encodeURIComponent(nextCursor)}`
      : `/api/statuses/${encodeURIComponent(activeHandle)}?count=20${
          includeReplies ? '&with_replies=true' : ''
        }&cursor=${encodeURIComponent(nextCursor)}`;

    try {
      const res = await fetch(loadMoreUrl);
      const data = (await res.json()) as FxStatusesResponse;

      if (!res.ok || !Array.isArray(data.results)) {
        throw new Error(data.message || '加载更多动态失败，请稍后重试');
      }

      setStatuses((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const uniqueNew = data.results!.filter((item) => !seen.has(item.id));
        return [...prev, ...uniqueNew];
      });
      setNextCursor(data.cursor?.bottom ?? null);
      if (data.meta) setFeedMeta(data.meta);
      rawFeedPayloadRef.current = data;
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载更多动态失败');
    } finally {
      setLoadingMore(false);
    }
  };

  const handleSwitchHandle = (target: string) => {
    const cleaned = sanitizeHandleInput(target);
    if (!cleaned) return;
    setHandleInput(cleaned);
    setKeyword('');
    if (cleaned.toLowerCase() === activeHandle.toLowerCase()) {
      void fetchAccountData(activeHandle, { withReplies: includeReplies, mediaOnly: isMediaTab }, true);
    } else {
      setActiveHandle(cleaned);
    }
  };

  const handleAccountSubmit = (e: FormEvent) => {
    e.preventDefault();
    handleSwitchHandle(handleInput);
  };

  const filteredStatuses = useMemo(() => {
    const trimmedKeyword = keyword.trim().toLowerCase();

    return statuses.filter((status) => {
      if (activeTab === 'original' && (status.reposted_by || status.replying_to)) {
        return false;
      }
      if (activeTab === 'media' && !getStatusHasMedia(status)) {
        return false;
      }
      if (trimmedKeyword) {
        const haystack = [
          status.text,
          status.author.name,
          status.author.screen_name,
          status.quote?.text ?? '',
          status.quote?.author.name ?? '',
          status.quote?.author.screen_name ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(trimmedKeyword)) return false;
      }
      return true;
    });
  }, [statuses, activeTab, keyword]);

  const handleTabChange = (tab: FeedTab) => {
    setActiveTab(tab);
  };

  const handleRefresh = () => {
    void fetchAccountData(activeHandle, { withReplies: includeReplies, mediaOnly: isMediaTab }, true);
  };

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#111110]">
      {/* Strict 3-zone top bar */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-sm border-b border-[#E6E6E2]">
        <div className="max-w-[1180px] h-full mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              handleSwitchHandle(DEFAULT_HANDLE);
              setActiveTab('all');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="font-display text-[19px] font-semibold tracking-tight text-[#111110] whitespace-nowrap shrink-0"
          >
            马斯克动态志
          </a>

          <nav className="hidden md:flex items-center gap-7" aria-label="内容筛选">
            {FEED_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleTabChange(tab.id)}
                  className={`relative h-14 inline-flex items-center text-[13.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'text-[#111110]'
                      : 'text-[#6B6B66] hover:text-[#111110]'
                  }`}
                >
                  {tab.label}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#1E3A8A]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading || refreshing}
            className="inline-flex items-center gap-1.5 py-2 px-4 rounded-md bg-[#111110] hover:bg-[#2A2A27] disabled:opacity-60 text-white text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            刷新动态
          </button>
        </div>
      </header>

      <main id="top" className="flex-1 w-full max-w-[1180px] mx-auto px-4 sm:px-6 lg:px-8">
        {/* Editorial Account Masthead */}
        <section className="pt-10 pb-8 border-b border-[#E6E6E2]">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="flex items-start gap-5 min-w-0">
              <Avatar
                src={profile?.avatar_url}
                name={profile?.name || activeHandle}
                size="xl"
              />
              <div className="min-w-0 pt-0.5">
                <div className="text-[12px] text-[#6B6B66] mb-1.5 flex items-center gap-2">
                  <span>FxTwitter 实时订阅</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">@{profile?.screen_name || activeHandle}</span>
                </div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h1 className="font-display text-[clamp(1.75rem,3vw,2.5rem)] leading-[1.15] font-semibold tracking-tight text-[#111110] text-balance">
                    {profile?.name || `@${activeHandle}`}
                  </h1>
                  <VerifiedBadge verification={profile?.verification} size={20} />
                </div>
                {profile?.description && (
                  <RichText
                    text={profile.description}
                    className="mt-2.5 text-[14.5px] leading-relaxed text-[#4A4A46] max-w-xl"
                  />
                )}
              </div>
            </div>

            {profile && (
              <a
                href={
                  isSafeHttpUrl(profile.url)
                    ? profile.url
                    : `https://x.com/${encodeURIComponent(profile.screen_name)}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="self-start md:self-end text-[13px] font-medium text-[#1E3A8A] hover:underline underline-offset-4 whitespace-nowrap shrink-0"
              >
                前往 X 主页 →
              </a>
            )}
          </div>

          {/* Unboxed 4-column tabular metrics strip */}
          <dl className="mt-8 pt-6 border-t border-[#EFEFEB] grid grid-cols-2 sm:grid-cols-4 gap-6">
            <div>
              <dt className="text-[12px] text-[#6B6B66]">关注者</dt>
              <dd
                className="mt-1 font-mono tabular-nums text-[22px] sm:text-[24px] font-medium text-[#111110]"
                title={formatExactCount(profile?.followers)}
              >
                {profile ? formatCompactCount(profile.followers) : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#6B6B66]">正在关注</dt>
              <dd
                className="mt-1 font-mono tabular-nums text-[22px] sm:text-[24px] font-medium text-[#111110]"
                title={formatExactCount(profile?.following)}
              >
                {profile ? formatCompactCount(profile.following) : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#6B6B66]">总发帖数</dt>
              <dd
                className="mt-1 font-mono tabular-nums text-[22px] sm:text-[24px] font-medium text-[#111110]"
                title={formatExactCount(profile?.statuses)}
              >
                {profile ? formatCompactCount(profile.statuses) : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[#6B6B66]">媒体帖数</dt>
              <dd
                className="mt-1 font-mono tabular-nums text-[22px] sm:text-[24px] font-medium text-[#111110]"
                title={formatExactCount(profile?.media_count)}
              >
                {profile ? formatCompactCount(profile.media_count) : '—'}
              </dd>
            </div>
          </dl>
        </section>

        {/* Utility Toolbar: account presets, custom handle lookup, keyword filter */}
        <section className="py-5 border-b border-[#E6E6E2] flex flex-col gap-4">
          {/* Mobile filter segmented control */}
          <div className="flex md:hidden items-center gap-1 p-1 bg-[#F4F4F0] rounded-lg overflow-x-auto">
            {FEED_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleTabChange(tab.id)}
                  className={`flex-1 min-w-fit px-3 py-1.5 text-[12.5px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-white text-[#111110] shadow-xs'
                      : 'text-[#6B6B66] hover:text-[#111110]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12px] text-[#6B6B66] mr-1.5 whitespace-nowrap">快速切换</span>
              <div className="flex items-center gap-1 p-1 bg-[#F4F4F0] rounded-lg overflow-x-auto">
                {PRESET_HANDLES.map((handle) => {
                  const isCurrent = handle.toLowerCase() === activeHandle.toLowerCase();
                  return (
                    <button
                      key={handle}
                      type="button"
                      onClick={() => handleSwitchHandle(handle)}
                      className={`px-3 py-1.5 text-[12.5px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isCurrent
                          ? 'bg-white text-[#111110] shadow-xs'
                          : 'text-[#5C5C58] hover:text-[#111110]'
                      }`}
                    >
                      @{handle}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <form onSubmit={handleAccountSubmit} className="flex items-center gap-2">
                <label htmlFor="handle-input" className="sr-only">
                  输入任意 X 用户名
                </label>
                <div className="relative flex-1 sm:w-44">
                  <span
                    aria-hidden="true"
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-[#787873] font-mono"
                  >
                    @
                  </span>
                  <input
                    id="handle-input"
                    type="text"
                    value={handleInput}
                    onChange={(e) => setHandleInput(e.target.value)}
                    placeholder="elonmusk"
                    maxLength={16}
                    className="w-full h-9 pl-7 pr-3 rounded-md border border-[#D8D8D2] bg-white text-[13px] text-[#111110] placeholder:text-[#9E9E98] focus:border-[#1E3A8A] focus:outline-none transition-colors"
                  />
                </div>
                <button
                  type="submit"
                  className="h-9 px-3.5 rounded-md border border-[#D8D8D2] bg-[#FAFAFA] hover:bg-[#F0F0EC] text-[13px] font-medium text-[#111110] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  查看
                </button>
              </form>

              <div className="relative sm:w-52">
                <label htmlFor="keyword-filter" className="sr-only">
                  搜索当前列表关键词
                </label>
                <Search
                  className="w-3.5 h-3.5 text-[#787873] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="keyword-filter"
                  type="text"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="筛选已加载内容..."
                  className="w-full h-9 pl-8 pr-8 rounded-md border border-[#D8D8D2] bg-white text-[13px] text-[#111110] placeholder:text-[#9E9E98] focus:border-[#1E3A8A] focus:outline-none transition-colors"
                />
                {keyword && (
                  <button
                    type="button"
                    onClick={() => setKeyword('')}
                    aria-label="清空搜索"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#787873] hover:text-[#111110] p-0.5 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Main 2-column reading canvas */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_310px] gap-10 lg:gap-14 py-2 pb-16 items-start">
          <div className="min-w-0">
            {error && (
              <div
                role="alert"
                className="my-6 p-4 rounded-lg border border-[#E5C7C7] bg-[#FDF6F6] text-[#6E1F1F] flex items-start justify-between gap-4"
              >
                <div className="flex items-start gap-2.5 text-[13.5px] leading-relaxed">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
                <button
                  type="button"
                  onClick={handleRefresh}
                  className="px-3 py-1.5 rounded-md bg-white border border-[#DEC0C0] text-[12.5px] font-medium text-[#6E1F1F] hover:bg-[#F9EDED] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  重试
                </button>
              </div>
            )}

            {feedMeta?.stale && !error && (
              <div className="mt-5 p-3.5 rounded-lg border border-[#E3DAC1] bg-[#FCF9F0] text-[#5C4B1B] flex items-center justify-between gap-4 text-[13px]">
                <span>{feedMeta.warning || '上游接口暂时不可用，当前显示最近缓存快照。'}</span>
                <button
                  type="button"
                  onClick={handleRefresh}
                  className="px-2.5 py-1 rounded border border-[#D4C59B] bg-white text-[12px] font-medium text-[#5C4B1B] hover:bg-[#F7F1DF] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  重新同步
                </button>
              </div>
            )}

            {loading ? (
              <FeedSkeleton />
            ) : filteredStatuses.length === 0 ? (
              <div className="py-16 text-center border-b border-[#E6E6E2]">
                <p className="font-display text-[18px] text-[#111110] mb-2">
                  {statuses.length === 0 ? '暂无可展示的动态' : '没有匹配的筛选结果'}
                </p>
                <p className="text-[13.5px] text-[#6B6B66] mb-5">
                  {statuses.length === 0
                    ? '请检查账号名称是否正确，或点击刷新重新请求 FxTwitter 接口。'
                    : '可以切换顶部分类标签，或清空关键词重新查看。'}
                </p>
                {(keyword || activeTab !== 'all') && statuses.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setKeyword('');
                      setActiveTab('all');
                    }}
                    className="px-4 py-2 rounded-md border border-[#D8D8D2] bg-white hover:bg-[#F7F7F5] text-[13px] font-medium text-[#111110] transition-colors cursor-pointer"
                  >
                    重置筛选条件
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleRefresh}
                    className="px-4 py-2 rounded-md bg-[#111110] hover:bg-[#2A2A27] text-white text-[13px] font-medium transition-colors cursor-pointer"
                  >
                    重新获取
                  </button>
                )}
              </div>
            ) : (
              <div>
                <div className="pt-4 pb-1 flex items-center justify-between text-[12px] text-[#6B6B66]">
                  <span>
                    当前显示 <span className="font-mono tabular-nums text-[#111110]">{filteredStatuses.length}</span> 条动态
                    {keyword.trim() ? `（筛选词：${keyword.trim()}）` : ''}
                  </span>
                  {refreshing && <span className="text-[#1E3A8A]">正在更新...</span>}
                </div>

                {filteredStatuses.map((status, index) => (
                  <StatusCard
                    key={status.id}
                    status={status}
                    isLead={index === 0 && !keyword.trim()}
                    onOpenImage={(url, alt) => setLightboxImage({ url, alt })}
                    onInspectJson={(item) =>
                      setJsonModal({
                        title: `动态原始数据 · @${item.author.screen_name}`,
                        endpoint: `/2/profile/${activeHandle}/statuses (id: ${item.id})`,
                        data: item,
                      })
                    }
                  />
                ))}

                {nextCursor && (
                  <div className="pt-8 pb-4 flex justify-center">
                    <button
                      type="button"
                      onClick={handleLoadMore}
                      disabled={loadingMore}
                      className="inline-flex items-center gap-2 py-2.5 px-6 rounded-md border border-[#D0D0CA] bg-white hover:bg-[#F7F7F5] disabled:opacity-60 text-[13.5px] font-medium text-[#111110] transition-colors cursor-pointer"
                    >
                      {loadingMore && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                      {loadingMore ? '正在加载更多...' : '加载更多历史动态'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="pt-6 lg:pt-8 lg:pl-8 lg:border-l lg:border-[#E6E6E2]">
            <Sidebar
              profile={profile}
              statuses={statuses}
              feedMeta={feedMeta}
              profileMeta={profileMeta}
              onInspectFeedJson={() =>
                setJsonModal({
                  title: `动态列表接口响应 · @${activeHandle}`,
                  endpoint: feedMeta?.endpoint,
                  data: rawFeedPayloadRef.current,
                })
              }
              onInspectProfileJson={() =>
                setJsonModal({
                  title: `账号档案接口响应 · @${activeHandle}`,
                  endpoint: profileMeta?.endpoint,
                  data: rawProfilePayloadRef.current,
                })
              }
            />
          </div>
        </div>
      </main>

      <footer className="border-t border-[#E6E6E2] bg-[#FAFAFA]">
        <div className="max-w-[1180px] mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-[12.5px] text-[#6B6B66]">
          <p>马斯克动态志 · 实时内容来自公开 FxTwitter v2 接口（api.fxtwitter.com）</p>
          <a
            href={`https://x.com/${encodeURIComponent(activeHandle)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#1E3A8A] hover:underline whitespace-nowrap"
          >
            在 X 上关注 @{activeHandle}
          </a>
        </div>
      </footer>

      <LightboxModal image={lightboxImage} onClose={() => setLightboxImage(null)} />
      <JsonInspectorModal
        title={jsonModal?.title ?? ''}
        endpoint={jsonModal?.endpoint}
        data={jsonModal?.data ?? null}
        onClose={() => setJsonModal(null)}
      />
    </div>
  );
}
