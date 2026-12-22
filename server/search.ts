import { listCachedStatusEntries } from './cache.ts';
import { getUpstreamActor, requestFxTwitter } from './fxClient.ts';
import { searchGlobalXDiscovery } from './globalDiscovery.ts';
import { isValidCursor } from './validation.ts';

export const DEFAULT_TRACKED_HANDLES = ['elonmusk', 'SpaceX', 'Tesla', 'grok', 'Starlink'] as const;

export type SearchScope = 'all' | 'account';
export type SearchSort = 'latest' | 'likes' | 'views';

export interface SearchOptions {
  query: string;
  scope: SearchScope;
  handle: string;
  pages: number;
  limit: number;
  includeReplies: boolean;
  onlyMedia: boolean;
  sort: SearchSort;
  bypassCache?: boolean;
}

export interface SearchMeta {
  searchMode: 'native' | 'global-discovery' | 'index';
  source: string;
  endpoint: string;
  scannedCount: number;
  totalMatches: number;
  replyMatchesHidden: number;
  accountsSearched: string[];
  expandedTerms: string[];
  discoverySource?: string;
  globalDiscoveredCount?: number;
  elapsedMs: number;
  fetchedAt: string;
  notice?: string;
}

export interface SearchExecutionResult {
  status: number;
  items: Array<Record<string, unknown>>;
  meta: SearchMeta;
  terms: string[];
  errorMessage?: string;
}

// Circuit breaker: avoid wasting time repeatedly retrying FxTwitter's /2/search while it returns 503.
const NATIVE_SEARCH_COOLDOWN_MS = 10 * 60 * 1000;
let nativeSearchDisabledUntil = 0;

// Common Chinese keyword -> English X term synonyms so Chinese queries match English tweets transparently.
const ZH_EN_SYNONYMS: Array<[string, string[]]> = [
  ['马斯克', ['elon musk', 'elonmusk', 'musk']],
  ['埃隆', ['elon']],
  ['埃龙', ['elon']],
  ['星舰', ['starship']],
  ['星链', ['starlink']],
  ['特斯拉', ['tesla']],
  ['推特', ['twitter', 'x.com']],
  ['火箭', ['rocket', 'falcon', 'starship', 'booster', 'launch']],
  ['助推器', ['booster', 'super heavy']],
  ['超重型', ['super heavy', 'booster']],
  ['捕获', ['caught', 'catch']],
  ['回收', ['caught', 'catch', 'reuse', 'reusable', 'reusability']],
  ['发射', ['launch', 'flight', 'liftoff', 'orbit']],
  ['轨道', ['orbit', 'orbital']],
  ['太空', ['space', 'spacex', 'orbit']],
  ['航天', ['space', 'spacex', 'nasa', 'starship']],
  ['火星', ['mars']],
  ['月球', ['moon', 'lunar']],
  ['卫星', ['satellite', 'starlink']],
  ['猎鹰', ['falcon']],
  ['龙飞船', ['dragon']],
  ['机器人', ['optimus', 'robot']],
  ['自动驾驶', ['fsd', 'autopilot', 'autonomous', 'robotaxi']],
  ['无人驾驶', ['fsd', 'robotaxi', 'autonomous', 'cybercab']],
  ['人工智能', ['ai', 'agi', 'grok', 'xai']],
  ['大模型', ['grok', 'llm', 'ai']],
  ['芯片', ['chip', 'ai5', 'ai6', 'terafab', 'compute']],
  ['脑机', ['neuralink']],
  ['狗狗币', ['doge']],
  ['效率部', ['doge']],
  ['政府效率', ['doge', 'government efficiency']],
  ['视频', ['video', 'watch', 'stream']],
  ['直播', ['live', 'stream', 'streaming']],
  ['股票', ['stock', 'share', 'shares', 'shareholder']],
  ['电池', ['battery', 'megapack', 'energy']],
  ['储能', ['megapack', 'powerwall', 'energy']],
  ['太阳能', ['solar', 'energy']],
  ['美国', ['america', 'us', 'usa', 'united states']],
  ['特朗普', ['trump']],
  ['设计', ['design']],
  ['产能', ['production', 'capacity', 'bandwidth', 'facility']],
  ['带宽', ['bandwidth', 'terabit', 'tb']],
];

export function parseSearchTerms(rawQuery: string): string[] {
  const terms: string[] = [];
  const phraseRe = /"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;

  while ((match = phraseRe.exec(rawQuery)) !== null) {
    const token = (match[1] ?? match[2] ?? '').trim();
    if (token.length > 0 && terms.length < 10) {
      terms.push(token);
    }
  }
  return terms;
}

interface TermGroup {
  original: string;
  candidates: string[];
  expanded: string[];
}

function buildTermGroups(terms: string[]): TermGroup[] {
  return terms.map((term) => {
    const lower = term.toLowerCase();
    const candidates = new Set<string>([lower]);
    const expanded: string[] = [];

    for (const [zhKey, enList] of ZH_EN_SYNONYMS) {
      if (lower === zhKey || (lower.length >= 2 && lower.includes(zhKey))) {
        for (const en of enList) {
          const norm = en.toLowerCase();
          if (!candidates.has(norm)) {
            candidates.add(norm);
            expanded.push(en);
          }
        }
      }
    }

    return {
      original: term,
      candidates: Array.from(candidates),
      expanded,
    };
  });
}

function buildSearchableText(item: Record<string, unknown>): string {
  const author = (item.author ?? {}) as Record<string, unknown>;
  const quote = (item.quote ?? null) as Record<string, unknown> | null;
  const quoteAuthor = (quote?.author ?? {}) as Record<string, unknown>;
  const rawText = (item.raw_text ?? {}) as Record<string, unknown>;
  const repostedBy = (item.reposted_by ?? {}) as Record<string, unknown>;

  return [
    typeof item.text === 'string' ? item.text : '',
    typeof rawText.text === 'string' ? rawText.text : '',
    typeof author.name === 'string' ? author.name : '',
    typeof author.screen_name === 'string' ? author.screen_name : '',
    typeof repostedBy.name === 'string' ? repostedBy.name : '',
    typeof repostedBy.screen_name === 'string' ? repostedBy.screen_name : '',
    typeof quote?.text === 'string' ? quote.text : '',
    typeof quoteAuthor.name === 'string' ? quoteAuthor.name : '',
    typeof quoteAuthor.screen_name === 'string' ? quoteAuthor.screen_name : '',
  ]
    .join('\n')
    .toLowerCase();
}

function itemHasMedia(item: Record<string, unknown>): boolean {
  const check = (node: Record<string, unknown> | null | undefined) => {
    const media = (node?.media ?? {}) as { photos?: unknown[]; videos?: unknown[] };
    return (
      (Array.isArray(media.photos) && media.photos.length > 0) ||
      (Array.isArray(media.videos) && media.videos.length > 0)
    );
  };
  return check(item) || check((item.quote ?? null) as Record<string, unknown> | null);
}

function getTimestamp(item: Record<string, unknown>): number {
  if (typeof item.created_timestamp === 'number' && Number.isFinite(item.created_timestamp)) {
    return item.created_timestamp;
  }
  const parsed = Date.parse(String(item.created_at || ''));
  return Number.isFinite(parsed) ? parsed / 1000 : 0;
}

async function fetchAccountDeep(
  handle: string,
  pages: number,
  bypassCache: boolean
): Promise<{ items: Array<Record<string, unknown>>; lastError: string | null }> {
  const actor = getUpstreamActor(handle);
  const collected: Array<Record<string, unknown>> = [];
  let cursor: string | null = null;
  let lastError: string | null = null;

  for (let page = 0; page < pages; page += 1) {
    const params = new URLSearchParams();
    params.set('count', '30');
    params.set('with_replies', 'true');
    if (cursor) {
      params.set('cursor', cursor);
    }

    const res = await requestFxTwitter(`/2/profile/${actor}/statuses?${params.toString()}`, {
      bypassCache: bypassCache && page === 0,
    });

    if (res.status < 200 || res.status >= 300 || typeof res.data !== 'object' || res.data === null) {
      const msg =
        typeof res.data === 'object' && res.data !== null && 'message' in res.data
          ? String((res.data as { message?: unknown }).message ?? '')
          : `HTTP ${res.status}`;
      lastError = msg || `HTTP ${res.status}`;
      break;
    }

    const payload = res.data as {
      results?: Array<Record<string, unknown>>;
      cursor?: { bottom?: string | null };
    };

    if (Array.isArray(payload.results)) {
      collected.push(...payload.results);
    }

    const next = payload.cursor?.bottom;
    if (typeof next === 'string' && next.trim() && isValidCursor(next.trim()) && next !== cursor) {
      cursor = next.trim();
    } else {
      break;
    }
  }

  return { items: collected, lastError };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runWorker = async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx]);
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

function extractItemsFromPayload(payload: unknown): Array<Record<string, unknown>> {
  if (typeof payload !== 'object' || payload === null) return [];
  const results = (payload as { results?: unknown }).results;
  if (!Array.isArray(results)) return [];
  return results.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null);
}

function sortItems(items: Array<Record<string, unknown>>, sort: SearchSort): void {
  if (sort === 'likes') {
    items.sort((a, b) => (Number(b.likes) || 0) - (Number(a.likes) || 0));
  } else if (sort === 'views') {
    items.sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0));
  } else {
    items.sort((a, b) => getTimestamp(b) - getTimestamp(a));
  }
}

export async function executeSearch(options: SearchOptions): Promise<SearchExecutionResult> {
  const startedAt = Date.now();
  const terms = parseSearchTerms(options.query);
  const termGroups = buildTermGroups(terms);
  const expandedTerms = Array.from(new Set(termGroups.flatMap((g) => g.expanded)));
  const highlightTerms = Array.from(new Set([...terms, ...expandedTerms]));

  // 1. Try native FxTwitter /2/search first when circuit breaker is closed.
  let nativeStatus: number | null = null;
  if (Date.now() >= nativeSearchDisabledUntil || options.bypassCache) {
    const nativeQuery =
      options.scope === 'account' && !options.query.toLowerCase().includes('from:')
        ? `from:${options.handle} ${options.query}`
        : options.query;
    const nativeParams = new URLSearchParams({
      q: nativeQuery,
      count: String(Math.min(options.limit, 40)),
      feed: options.sort === 'latest' ? 'latest' : 'top',
    });

    const nativeResult = await requestFxTwitter(`/2/search?${nativeParams.toString()}`, {
      bypassCache: options.bypassCache,
      maxAttempts: 1,
      timeoutMs: 3_500,
    });
    nativeStatus = nativeResult.status;

    if (nativeResult.status === 503) {
      nativeSearchDisabledUntil = Date.now() + NATIVE_SEARCH_COOLDOWN_MS;
    } else if (nativeResult.status >= 200 && nativeResult.status < 300) {
      nativeSearchDisabledUntil = 0;
      const nativeItems = extractItemsFromPayload(nativeResult.data);
      if (
        nativeItems.length > 0 ||
        (typeof nativeResult.data === 'object' && nativeResult.data !== null && 'results' in nativeResult.data)
      ) {
        let filtered = nativeItems;
        let replyMatchesHidden = 0;
        if (!options.includeReplies) {
          replyMatchesHidden = filtered.filter((item) => Boolean(item.replying_to)).length;
          filtered = filtered.filter((item) => !item.replying_to);
        }
        if (options.onlyMedia) {
          filtered = filtered.filter(itemHasMedia);
        }

        sortItems(filtered, options.sort);

        return {
          status: 200,
          items: filtered.slice(0, options.limit),
          terms: highlightTerms,
          meta: {
            searchMode: 'native',
            source: nativeResult.meta.source,
            endpoint: nativeResult.meta.endpoint,
            scannedCount: nativeItems.length,
            totalMatches: filtered.length,
            replyMatchesHidden,
            accountsSearched: options.scope === 'account' ? [options.handle] : ['global'],
            expandedTerms,
            elapsedMs: Date.now() - startedAt,
            fetchedAt: new Date().toISOString(),
          },
        };
      }
    }
  } else {
    nativeStatus = 503;
  }

  // 2. True global X discovery (key-free) + FxTwitter hydration, paired with instant local snapshot index.
  const globalPromise = searchGlobalXDiscovery({
    query: options.query,
    expandedTerms,
    scope: options.scope,
    handle: options.handle,
    maxResults: Math.min(Math.max(options.limit, 20), 28),
    bypassCache: options.bypassCache,
  }).catch((err) => ({
    items: [] as Array<Record<string, unknown>>,
    discoveredRefs: 0,
    hydratedCount: 0,
    discoverySource: 'Google News X 索引 + FxTwitter 详情补全',
    queriesUsed: [] as string[],
    elapsedMs: 0,
    error: err instanceof Error ? err.message : '全站检索失败',
  }));

  // For single-account scope, also fetch the account's live timeline concurrently for immediate recency coverage.
  const accountLivePromise =
    options.scope === 'account'
      ? fetchAccountDeep(options.handle, options.pages, Boolean(options.bypassCache)).catch((err) => ({
          items: [] as Array<Record<string, unknown>>,
          lastError: err instanceof Error ? err.message : '请求失败',
        }))
      : null;

  const [globalResult, accountLive] = await Promise.all([
    globalPromise,
    accountLivePromise ?? Promise.resolve(null),
  ]);

  const globalItemIds = new Set<string>();
  const uniqueMap = new Map<string, Record<string, unknown>>();
  let firstError: string | null = globalResult.error;

  for (const item of globalResult.items) {
    const id = typeof item.id === 'string' ? item.id : '';
    if (id && !uniqueMap.has(id)) {
      uniqueMap.set(id, item);
      globalItemIds.add(id);
    }
  }

  // Merge single-account live timeline when searching one handle
  if (accountLive) {
    if (!firstError && accountLive.lastError) {
      firstError = accountLive.lastError;
    }
    for (const item of accountLive.items) {
      const id = typeof item.id === 'string' ? item.id : '';
      if (id && !uniqueMap.has(id)) {
        uniqueMap.set(id, item);
      }
    }
  }

  // Also index previously cached disk/memory timeline snapshots (instant, zero network cost)
  const cachedSnapshots = listCachedStatusEntries();
  const targetHandleLower = options.handle.toLowerCase();
  const localPool: Array<Record<string, unknown>> = [];
  const seenLocalIds = new Set<string>();

  for (const snapshot of cachedSnapshots) {
    const items = extractItemsFromPayload(snapshot.payload);
    for (const item of items) {
      const id = typeof item.id === 'string' ? item.id : '';
      if (!id || uniqueMap.has(id) || seenLocalIds.has(id)) continue;

      if (options.scope === 'account') {
        const author = (item.author ?? {}) as Record<string, unknown>;
        const repostedBy = (item.reposted_by ?? {}) as Record<string, unknown>;
        const authorMatch =
          typeof author.screen_name === 'string' && author.screen_name.toLowerCase() === targetHandleLower;
        const repostMatch =
          typeof repostedBy.screen_name === 'string' && repostedBy.screen_name.toLowerCase() === targetHandleLower;
        if (!authorMatch && !repostMatch) continue;
      }

      seenLocalIds.add(id);
      localPool.push(item);
      uniqueMap.set(id, item);
    }
  }

  // Track which items came from account timeline or local snapshots (need keyword filter)
  const trackedAccountsSearched = new Set<string>(
    options.scope === 'account' ? [options.handle] : []
  );

  // 3. Fallback to live tracked timelines when global discovery returned very few results in site-wide mode.
  let usedTrackedFallback = false;
  if (options.scope === 'all' && globalResult.items.length < 5) {
    usedTrackedFallback = true;
    const accountsToSearch = Array.from(new Set([...DEFAULT_TRACKED_HANDLES, options.handle]));
    for (const acct of accountsToSearch) {
      trackedAccountsSearched.add(acct);
    }

    const liveBatches = await mapWithConcurrency(
      accountsToSearch,
      4,
      (acct) =>
        fetchAccountDeep(acct, 1, Boolean(options.bypassCache)).catch((err) => ({
          items: [] as Array<Record<string, unknown>>,
          lastError: err instanceof Error ? err.message : '请求失败',
        }))
    );

    for (const batch of liveBatches) {
      if (!firstError && batch.lastError) {
        firstError = batch.lastError;
      }
      for (const item of batch.items) {
        const id = typeof item.id === 'string' ? item.id : '';
        if (id && !uniqueMap.has(id)) {
          uniqueMap.set(id, item);
        }
      }
    }
  }

  const allScanned = Array.from(uniqueMap.values());

  // Surface a real diagnostic error when zero posts could be scanned at all (e.g. broken local proxy/network)
  if (allScanned.length === 0) {
    const reason = firstError
      ? `（原因：${firstError}）`
      : '（请确认本地网络或代理客户端已开启，例如 Clash 7890/7897 或 v2rayN 10809）';
    return {
      status: 502,
      items: [],
      terms: highlightTerms,
      errorMessage: `未能拉取到任何 X 动态用于检索${reason}`,
      meta: {
        searchMode: 'index',
        source: 'api.fxtwitter.com',
        endpoint: `/2/search -> global discovery + timeline (0 scanned)`,
        scannedCount: 0,
        totalMatches: 0,
        replyMatchesHidden: 0,
        accountsSearched: Array.from(trackedAccountsSearched),
        expandedTerms,
        elapsedMs: Date.now() - startedAt,
        fetchedAt: new Date().toISOString(),
        notice: '当前无法连接到全站检索索引与 FxTwitter 上游，且本地尚无可用缓存快照',
      },
    };
  }

  let replyMatchesHidden = 0;
  const matches: Array<Record<string, unknown>> = [];
  const matchedHandles = new Set<string>();

  for (const item of allScanned) {
    if (options.onlyMedia && !itemHasMedia(item)) continue;

    const id = typeof item.id === 'string' ? item.id : '';
    const isGlobalHit = id !== '' && globalItemIds.has(id);

    // Global discovery items were already matched by the external X full-text search index.
    // Local snapshot / timeline items are filtered strictly against query term groups.
    if (!isGlobalHit) {
      const haystack = buildSearchableText(item);
      const matched = termGroups.every((group) =>
        group.candidates.some((cand) => haystack.includes(cand))
      );
      if (!matched) continue;
    }

    if (!options.includeReplies && item.replying_to) {
      replyMatchesHidden += 1;
      continue;
    }

    matches.push(item);
    const author = (item.author ?? {}) as Record<string, unknown>;
    if (typeof author.screen_name === 'string' && author.screen_name) {
      matchedHandles.add(author.screen_name);
    }
  }

  sortItems(matches, options.sort);
  const limited = matches.slice(0, options.limit);

  const usedGlobalMode = globalResult.items.length > 0;
  const noticeParts: string[] = [];

  if (usedGlobalMode) {
    noticeParts.push(
      `已通过全站 X 检索索引发现 ${globalResult.hydratedCount} 条跨账号真实动态并由 FxTwitter 补全详情${
        usedTrackedFallback ? '（同时补充了关注账号实时动态）' : ''
      }`
    );
  } else if (nativeStatus === 503) {
    noticeParts.push('FxTwitter 全局搜索当前受上游限制（HTTP 503），且全站索引暂未返回结果，已自动切换为跨账号深度时间线与本地快照检索');
  } else {
    noticeParts.push('已启用跨账号深度时间线与本地快照检索');
  }

  if (expandedTerms.length > 0) {
    noticeParts.push(`已自动关联英文关键词：${expandedTerms.slice(0, 6).join(' / ')}`);
  }

  const accountsSearched = usedGlobalMode
    ? Array.from(matchedHandles)
    : options.scope === 'account'
      ? [options.handle]
      : Array.from(trackedAccountsSearched);

  return {
    status: 200,
    items: limited,
    terms: highlightTerms,
    meta: {
      searchMode: usedGlobalMode ? 'global-discovery' : 'index',
      source: usedGlobalMode ? 'Google News X + api.fxtwitter.com' : 'api.fxtwitter.com',
      endpoint: usedGlobalMode
        ? `global-discovery (${globalResult.discoveredRefs} refs -> ${globalResult.hydratedCount} hydrated)`
        : `/2/search -> fallback deep timeline (${accountsSearched.length} accounts)`,
      scannedCount: usedGlobalMode
        ? globalResult.hydratedCount + localPool.length
        : allScanned.length,
      totalMatches: matches.length,
      replyMatchesHidden,
      accountsSearched,
      expandedTerms,
      discoverySource: usedGlobalMode ? globalResult.discoverySource : undefined,
      globalDiscoveredCount: globalResult.hydratedCount,
      elapsedMs: Date.now() - startedAt,
      fetchedAt: new Date().toISOString(),
      notice: noticeParts.join('；'),
    },
  };
}
