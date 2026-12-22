import { listCachedStatusEntries } from './cache.ts';
import { getUpstreamActor, requestFxTwitter } from './fxClient.ts';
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
  searchMode: 'native' | 'index';
  source: string;
  endpoint: string;
  scannedCount: number;
  totalMatches: number;
  accountsSearched: string[];
  elapsedMs: number;
  fetchedAt: string;
  notice?: string;
}

export interface SearchExecutionResult {
  status: number;
  items: Array<Record<string, unknown>>;
  meta: SearchMeta;
  terms: string[];
}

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
    return (Array.isArray(media.photos) && media.photos.length > 0) || (Array.isArray(media.videos) && media.videos.length > 0);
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
): Promise<Array<Record<string, unknown>>> {
  const actor = getUpstreamActor(handle);
  const collected: Array<Record<string, unknown>> = [];
  let cursor: string | null = null;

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

  return collected;
}

function extractItemsFromPayload(payload: unknown): Array<Record<string, unknown>> {
  if (typeof payload !== 'object' || payload === null) return [];
  const results = (payload as { results?: unknown }).results;
  if (!Array.isArray(results)) return [];
  return results.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null);
}

export async function executeSearch(options: SearchOptions): Promise<SearchExecutionResult> {
  const startedAt = Date.now();
  const terms = parseSearchTerms(options.query);
  const loweredTerms = terms.map((t) => t.toLowerCase());

  // 1. Try native FxTwitter /2/search first so global search automatically activates whenever upstream supports it.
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
  });

  if (nativeResult.status >= 200 && nativeResult.status < 300) {
    const nativeItems = extractItemsFromPayload(nativeResult.data);
    if (nativeItems.length > 0 || (typeof nativeResult.data === 'object' && nativeResult.data !== null && 'results' in nativeResult.data)) {
      let filtered = nativeItems;
      if (!options.includeReplies) {
        filtered = filtered.filter((item) => !item.replying_to);
      }
      if (options.onlyMedia) {
        filtered = filtered.filter(itemHasMedia);
      }

      if (options.sort === 'likes') {
        filtered.sort((a, b) => (Number(b.likes) || 0) - (Number(a.likes) || 0));
      } else if (options.sort === 'views') {
        filtered.sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0));
      } else {
        filtered.sort((a, b) => getTimestamp(b) - getTimestamp(a));
      }

      return {
        status: 200,
        items: filtered.slice(0, options.limit),
        terms,
        meta: {
          searchMode: 'native',
          source: nativeResult.meta.source,
          endpoint: nativeResult.meta.endpoint,
          scannedCount: nativeItems.length,
          totalMatches: filtered.length,
          accountsSearched: options.scope === 'account' ? [options.handle] : ['global'],
          elapsedMs: Date.now() - startedAt,
          fetchedAt: new Date().toISOString(),
        },
      };
    }
  }

  // 2. Fallback when FxTwitter /2/search returns 503: deep multi-account timeline + local disk snapshot search.
  const accountsToSearch =
    options.scope === 'account'
      ? [options.handle]
      : Array.from(new Set([...DEFAULT_TRACKED_HANDLES, options.handle]));

  const liveBatches = await Promise.all(
    accountsToSearch.map((acct) =>
      fetchAccountDeep(acct, options.scope === 'account' ? options.pages : Math.min(options.pages, 2), Boolean(options.bypassCache))
        .catch(() => [] as Array<Record<string, unknown>>)
    )
  );

  const uniqueMap = new Map<string, Record<string, unknown>>();
  for (const batch of liveBatches) {
    for (const item of batch) {
      const id = typeof item.id === 'string' ? item.id : '';
      if (id && !uniqueMap.has(id)) {
        uniqueMap.set(id, item);
      }
    }
  }

  // Also index previously cached disk/memory timeline snapshots
  const cachedSnapshots = listCachedStatusEntries();
  const targetHandleLower = options.handle.toLowerCase();
  for (const snapshot of cachedSnapshots) {
    const items = extractItemsFromPayload(snapshot.payload);
    for (const item of items) {
      const id = typeof item.id === 'string' ? item.id : '';
      if (!id || uniqueMap.has(id)) continue;

      if (options.scope === 'account') {
        const author = (item.author ?? {}) as Record<string, unknown>;
        const repostedBy = (item.reposted_by ?? {}) as Record<string, unknown>;
        const authorMatch = typeof author.screen_name === 'string' && author.screen_name.toLowerCase() === targetHandleLower;
        const repostMatch = typeof repostedBy.screen_name === 'string' && repostedBy.screen_name.toLowerCase() === targetHandleLower;
        if (!authorMatch && !repostMatch) continue;
      }

      uniqueMap.set(id, item);
    }
  }

  const allScanned = Array.from(uniqueMap.values());
  let matches = allScanned.filter((item) => {
    if (!options.includeReplies && item.replying_to) return false;
    if (options.onlyMedia && !itemHasMedia(item)) return false;

    const haystack = buildSearchableText(item);
    return loweredTerms.every((term) => haystack.includes(term));
  });

  if (options.sort === 'likes') {
    matches.sort((a, b) => (Number(b.likes) || 0) - (Number(a.likes) || 0));
  } else if (options.sort === 'views') {
    matches.sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0));
  } else {
    matches.sort((a, b) => getTimestamp(b) - getTimestamp(a));
  }

  const limited = matches.slice(0, options.limit);

  return {
    status: 200,
    items: limited,
    terms,
    meta: {
      searchMode: 'index',
      source: 'api.fxtwitter.com',
      endpoint: `/2/search -> fallback deep timeline (${accountsToSearch.length} accounts)`,
      scannedCount: allScanned.length,
      totalMatches: matches.length,
      accountsSearched: accountsToSearch,
      elapsedMs: Date.now() - startedAt,
      fetchedAt: new Date().toISOString(),
      notice:
        nativeResult.status === 503
          ? 'FxTwitter 全局搜索当前受上游限制（HTTP 503），已自动切换为跨账号深度时间线与本地快照检索'
          : '已启用跨账号深度时间线与本地快照检索',
    },
  };
}
