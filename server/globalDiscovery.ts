import { fetch as undiciFetch } from 'undici';
import type { ProxyAgent } from 'undici';
import { requestFxTwitter } from './fxClient.ts';
import { ensureNetworkProfile, notifyUpstreamFailure } from './proxyAutoDetect.ts';
import { STATUS_ID_RE } from './validation.ts';

const GOOGLE_NEWS_ORIGIN = 'https://news.google.com';
const GOOGLE_NEWS_RSS_SEARCH = `${GOOGLE_NEWS_ORIGIN}/rss/search`;
const GOOGLE_NEWS_BATCH_URL = `${GOOGLE_NEWS_ORIGIN}/_/DotsSplashUi/data/batchexecute`;

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const ALLOWED_X_HOSTS = new Set([
  'x.com',
  'www.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
]);

const ARTICLE_ID_RE = /^[A-Za-z0-9_-]{20,1400}$/;
const X_STATUS_PATH_RE = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d{5,25})$/;
const CJK_RE = /[\u4e00-\u9fff]/;

const RSS_CACHE_TTL_MS = 3 * 60 * 1000;
const MAX_RSS_CACHE_ENTRIES = 200;
const MAX_ARTICLE_CACHE_ENTRIES = 4000;
const DISCOVERY_TIMEOUT_MS = 6_000;
const BATCH_CHUNK_SIZE = 20;

export interface DiscoveredStatusRef {
  handle: string;
  statusId: string;
  url: string;
  articleId?: string;
}

export interface GlobalDiscoveryOptions {
  query: string;
  expandedTerms: string[];
  scope: 'all' | 'account';
  handle: string;
  maxResults: number;
  bypassCache?: boolean;
}

export interface GlobalDiscoveryResult {
  items: Array<Record<string, unknown>>;
  discoveredRefs: number;
  hydratedCount: number;
  discoverySource: string;
  queriesUsed: string[];
  elapsedMs: number;
  error: string | null;
}

interface RssCacheEntry {
  articleIds: string[];
  storedAt: number;
}

interface ArticleDecodeParams {
  articleId: string;
  aid: string;
  sg: string;
  ts: string;
}

const rssCache = new Map<string, RssCacheEntry>();
const decodedArticleCache = new Map<string, DiscoveredStatusRef>();

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, value);
  while (map.size > maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

function parseSafeXStatusUrl(rawUrl: string): DiscoveredStatusRef | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!ALLOWED_X_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    const match = X_STATUS_PATH_RE.exec(parsed.pathname);
    if (!match) return null;
    const handle = match[1];
    const statusId = match[2];
    if (!STATUS_ID_RE.test(statusId)) return null;
    return {
      handle,
      statusId,
      url: `https://x.com/${handle}/status/${statusId}`,
    };
  } catch {
    return null;
  }
}

function extractArticleIdsFromRss(xml: string): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/g;
  let itemMatch: RegExpExecArray | null;

  while ((itemMatch = itemRe.exec(xml)) !== null) {
    const block = itemMatch[1];
    const sourceMatch = /<source[^>]*url="([^"]+)"/i.exec(block);
    if (sourceMatch) {
      try {
        const sourceHost = new URL(sourceMatch[1]).hostname.toLowerCase();
        if (!ALLOWED_X_HOSTS.has(sourceHost)) {
          continue;
        }
      } catch {
        continue;
      }
    }

    const linkMatch = /<link>https:\/\/news\.google\.com\/rss\/articles\/([^?<]+)/.exec(block);
    const articleId = linkMatch?.[1]?.trim() ?? '';
    if (articleId && ARTICLE_ID_RE.test(articleId) && !seen.has(articleId)) {
      seen.add(articleId);
      ids.push(articleId);
    }
  }

  return ids;
}

async function fetchRssArticleIds(
  searchQuery: string,
  locale: { hl: string; gl: string; ceid: string },
  dispatcher: ProxyAgent | undefined,
  bypassCache: boolean
): Promise<string[]> {
  const cacheKey = `${locale.ceid}:${searchQuery}`;
  if (!bypassCache) {
    const cached = rssCache.get(cacheKey);
    if (cached && Date.now() - cached.storedAt < RSS_CACHE_TTL_MS) {
      return cached.articleIds;
    }
  }

  const params = new URLSearchParams({
    q: searchQuery,
    hl: locale.hl,
    gl: locale.gl,
    ceid: locale.ceid,
  });

  const targetUrl = `${GOOGLE_NEWS_RSS_SEARCH}?${params.toString()}`;
  const response = await undiciFetch(targetUrl, {
    method: 'GET',
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'application/rss+xml, application/xml, text/xml;q=0.9',
      'Accept-Language': locale.hl === 'zh-CN' ? 'zh-CN,zh;q=0.9,en;q=0.5' : 'en-US,en;q=0.9',
    },
    dispatcher,
    signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`全站检索索引返回 HTTP ${response.status}`);
  }

  const xml = await response.text();
  const ids = extractArticleIdsFromRss(xml);
  setBounded(rssCache, cacheKey, { articleIds: ids, storedAt: Date.now() }, MAX_RSS_CACHE_ENTRIES);
  return ids;
}

async function fetchArticleDecodeParams(
  articleId: string,
  dispatcher: ProxyAgent | undefined
): Promise<{ params: ArticleDecodeParams | null; directRef: DiscoveredStatusRef | null }> {
  if (!ARTICLE_ID_RE.test(articleId)) {
    return { params: null, directRef: null };
  }

  try {
    const response = await undiciFetch(`${GOOGLE_NEWS_ORIGIN}/rss/articles/${articleId}?oc=5`, {
      method: 'GET',
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      dispatcher,
      signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
    });

    if (!response.ok) {
      return { params: null, directRef: null };
    }

    const html = await response.text();
    const sg = /data-n-a-sg="([^"]+)"/.exec(html)?.[1];
    const ts = /data-n-a-ts="([^"]+)"/.exec(html)?.[1];
    const aid = /data-n-a-id="([^"]+)"/.exec(html)?.[1] ?? articleId;

    if (sg && ts && /^\d+$/.test(ts)) {
      return { params: { articleId, aid, sg, ts }, directRef: null };
    }

    const directMatch = /https?:\/\/(?:x|twitter)\.com\/[A-Za-z0-9_]{1,15}\/status\/\d{5,25}/.exec(html);
    if (directMatch) {
      const ref = parseSafeXStatusUrl(directMatch[0]);
      if (ref) {
        return { params: null, directRef: { ...ref, articleId } };
      }
    }
  } catch {
    // Individual article decode failures are non-fatal
  }

  return { params: null, directRef: null };
}

async function batchDecodeArticles(
  paramsList: ArticleDecodeParams[],
  dispatcher: ProxyAgent | undefined
): Promise<DiscoveredStatusRef[]> {
  const decoded: DiscoveredStatusRef[] = [];

  for (let offset = 0; offset < paramsList.length; offset += BATCH_CHUNK_SIZE) {
    const chunk = paramsList.slice(offset, offset + BATCH_CHUNK_SIZE);
    const idByIndex = new Map<string, string>();

    const fReq = [
      chunk.map((item, idx) => {
        const rpcId = String(idx + 1);
        idByIndex.set(rpcId, item.articleId);
        const payload = JSON.stringify([
          'garturlreq',
          [
            ['X', 'X', ['X', 'X'], null, null, 1, 1, 'US:en', null, 1, null, null, null, null, null, 0, 1],
            'X',
            'X',
            1,
            [1, 1, 1],
            1,
            1,
            null,
            null,
            null,
            null,
            null,
            0,
            1,
          ],
          item.aid,
          Number(item.ts),
          item.sg,
        ]);
        return ['Fbv4je', payload, null, rpcId];
      }),
    ];

    try {
      const response = await undiciFetch(GOOGLE_NEWS_BATCH_URL, {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_UA,
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: `f.req=${encodeURIComponent(JSON.stringify(fReq))}`,
        dispatcher,
        signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
      });

      if (!response.ok) continue;
      const body = await response.text();
      const lines = body.split('\n');

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('[[')) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          continue;
        }
        if (!Array.isArray(parsed)) continue;

        for (const entry of parsed) {
          if (!Array.isArray(entry) || entry[0] !== 'wrb.fr' || entry[1] !== 'Fbv4je') continue;
          const innerStr = typeof entry[2] === 'string' ? entry[2] : null;
          const rpcIndex = entry[6] !== undefined ? String(entry[6]) : '';
          if (!innerStr) continue;

          let inner: unknown;
          try {
            inner = JSON.parse(innerStr);
          } catch {
            continue;
          }
          if (!Array.isArray(inner) || typeof inner[1] !== 'string') continue;

          const ref = parseSafeXStatusUrl(inner[1]);
          if (!ref) continue;

          const articleId = idByIndex.get(rpcIndex);
          const fullRef: DiscoveredStatusRef = articleId ? { ...ref, articleId } : ref;
          if (articleId) {
            setBounded(decodedArticleCache, articleId, fullRef, MAX_ARTICLE_CACHE_ENTRIES);
          }
          decoded.push(fullRef);
        }
      }
    } catch {
      // Non-fatal chunk error; keep other decoded chunks
    }
  }

  return decoded;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const run = async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx]);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => run()));
  return results;
}

function extractHydratedStatus(payload: unknown): Record<string, unknown> | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const obj = payload as { status?: unknown; tweet?: unknown };
  const candidate =
    typeof obj.status === 'object' && obj.status !== null
      ? (obj.status as Record<string, unknown>)
      : typeof obj.tweet === 'object' && obj.tweet !== null
        ? (obj.tweet as Record<string, unknown>)
        : null;

  if (!candidate) return null;
  const id = typeof candidate.id === 'string' ? candidate.id : '';
  const author = candidate.author;
  if (!id || !STATUS_ID_RE.test(id) || typeof author !== 'object' || author === null) {
    return null;
  }
  return candidate;
}

async function hydrateStatusRef(
  ref: DiscoveredStatusRef,
  bypassCache: boolean
): Promise<Record<string, unknown> | null> {
  const primary = await requestFxTwitter(`/2/status/${encodeURIComponent(ref.statusId)}`, {
    bypassCache,
    maxAttempts: 1,
    timeoutMs: 6_500,
  });

  if (primary.status >= 200 && primary.status < 300) {
    const status = extractHydratedStatus(primary.data);
    if (status) return status;
  }

  // Fallback to handle/status/id route if /2/status/:id did not return canonical payload
  const fallback = await requestFxTwitter(
    `/${encodeURIComponent(ref.handle)}/status/${encodeURIComponent(ref.statusId)}`,
    {
      bypassCache,
      maxAttempts: 1,
      timeoutMs: 6_500,
    }
  );

  if (fallback.status >= 200 && fallback.status < 300) {
    return extractHydratedStatus(fallback.data);
  }

  return null;
}

function interleaveLists<T>(lists: T[][]): T[] {
  const out: T[] = [];
  const seen = new Set<T>();
  const maxLen = lists.reduce((max, list) => Math.max(max, list.length), 0);

  for (let i = 0; i < maxLen; i += 1) {
    for (const list of lists) {
      if (i < list.length) {
        const val = list[i];
        if (!seen.has(val)) {
          seen.add(val);
          out.push(val);
        }
      }
    }
  }
  return out;
}

function buildDiscoveryJobs(
  query: string,
  expandedTerms: string[],
  scope: 'all' | 'account',
  handle: string
): Array<{ q: string; locale: { hl: string; gl: string; ceid: string } }> {
  const sitePrefix = scope === 'account' ? `site:x.com/${handle}` : 'site:x.com';
  const hasCjk = CJK_RE.test(query);
  const jobs: Array<{ q: string; locale: { hl: string; gl: string; ceid: string } }> = [];

  if (hasCjk) {
    jobs.push({
      q: `${sitePrefix} ${query}`,
      locale: { hl: 'zh-CN', gl: 'CN', ceid: 'CN:zh-Hans' },
    });
    if (expandedTerms.length > 0) {
      // Pick the most specific English synonym term for broader global coverage
      const topEn = expandedTerms[0];
      const enTerm = topEn.includes(' ') ? `"${topEn}"` : topEn;
      jobs.push({
        q: `${sitePrefix} ${enTerm}`,
        locale: { hl: 'en-US', gl: 'US', ceid: 'US:en' },
      });
    }
  } else {
    jobs.push({
      q: `${sitePrefix} ${query}`,
      locale: { hl: 'en-US', gl: 'US', ceid: 'US:en' },
    });
  }

  return jobs;
}

export async function searchGlobalXDiscovery(
  options: GlobalDiscoveryOptions
): Promise<GlobalDiscoveryResult> {
  const startedAt = Date.now();
  const network = await ensureNetworkProfile();
  const bypassCache = Boolean(options.bypassCache);
  const jobs = buildDiscoveryJobs(options.query, options.expandedTerms, options.scope, options.handle);
  const targetCandidateCount = Math.min(Math.max(options.maxResults, 18), 28);

  let rssLists: string[][] = [];
  let rssError: string | null = null;

  try {
    rssLists = await Promise.all(
      jobs.map((job) =>
        fetchRssArticleIds(job.q, job.locale, network.dispatcher, bypassCache).catch((err) => {
          if (!rssError) {
            rssError = err instanceof Error ? err.message : '全站检索连接失败';
          }
          return [] as string[];
        })
      )
    );
  } catch (err) {
    rssError = err instanceof Error ? err.message : '全站检索连接失败';
    notifyUpstreamFailure();
  }

  const allArticleIds = interleaveLists(rssLists).slice(0, targetCandidateCount);

  if (allArticleIds.length === 0) {
    if (rssError) {
      notifyUpstreamFailure();
    }
    return {
      items: [],
      discoveredRefs: 0,
      hydratedCount: 0,
      discoverySource: 'Google News X 索引 + FxTwitter 详情补全',
      queriesUsed: jobs.map((j) => j.q),
      elapsedMs: Date.now() - startedAt,
      error: rssError,
    };
  }

  // Split cached vs uncached article IDs
  const cachedRefs: DiscoveredStatusRef[] = [];
  const uncachedIds: string[] = [];

  for (const id of allArticleIds) {
    const cached = decodedArticleCache.get(id);
    if (cached) {
      cachedRefs.push(cached);
    } else {
      uncachedIds.push(id);
    }
  }

  const paramsResults = await mapWithConcurrency(uncachedIds, 8, (id) =>
    fetchArticleDecodeParams(id, network.dispatcher)
  );

  const directRefs: DiscoveredStatusRef[] = [];
  const toBatchDecode: ArticleDecodeParams[] = [];

  for (const res of paramsResults) {
    if (res.directRef) {
      if (res.directRef.articleId) {
        setBounded(decodedArticleCache, res.directRef.articleId, res.directRef, MAX_ARTICLE_CACHE_ENTRIES);
      }
      directRefs.push(res.directRef);
    } else if (res.params) {
      toBatchDecode.push(res.params);
    }
  }

  const batchDecodedRefs =
    toBatchDecode.length > 0 ? await batchDecodeArticles(toBatchDecode, network.dispatcher) : [];

  // Dedupe discovered refs by statusId, keeping discovery order
  const uniqueRefMap = new Map<string, DiscoveredStatusRef>();
  for (const ref of [...cachedRefs, ...directRefs, ...batchDecodedRefs]) {
    if (!uniqueRefMap.has(ref.statusId)) {
      if (options.scope === 'account' && ref.handle.toLowerCase() !== options.handle.toLowerCase()) {
        continue;
      }
      uniqueRefMap.set(ref.statusId, ref);
    }
  }

  const uniqueRefs = Array.from(uniqueRefMap.values());

  // Hydrate discovered X status IDs in parallel via FxTwitter API (backed by L1/L2 cache!)
  const hydratedMaybe = await mapWithConcurrency(uniqueRefs, 8, (ref) =>
    hydrateStatusRef(ref, bypassCache).catch(() => null)
  );

  const hydratedMap = new Map<string, Record<string, unknown>>();
  for (const item of hydratedMaybe) {
    if (!item) continue;
    const id = typeof item.id === 'string' ? item.id : '';
    if (id && !hydratedMap.has(id)) {
      hydratedMap.set(id, item);
    }
  }

  const hydratedItems = Array.from(hydratedMap.values());

  return {
    items: hydratedItems,
    discoveredRefs: uniqueRefs.length,
    hydratedCount: hydratedItems.length,
    discoverySource: 'Google News X 索引 + FxTwitter 详情补全',
    queriesUsed: jobs.map((j) => j.q),
    elapsedMs: Date.now() - startedAt,
    error: hydratedItems.length === 0 ? rssError : null,
  };
}
