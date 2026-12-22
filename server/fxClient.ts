import { fetch as undiciFetch } from 'undici';
import type { ProxyAgent } from 'undici';
import { APP_CONFIG } from './config.ts';
import { readCache, writeCache } from './cache.ts';
import { ensureNetworkProfile, notifyUpstreamFailure } from './proxyAutoDetect.ts';
import { STATUS_ID_RE } from './validation.ts';

// Verified permanent numeric X user IDs to bypass FxTwitter edge-cached 404s on handles.
const knownUserIds = new Map<string, string>([
  ['elonmusk', '44196397'],
  ['spacex', '34743251'],
  ['tesla', '13298072'],
  ['grok', '1720665183188922368'],
  ['starlink', '1330170106501079041'],
]);

export function rememberUserFromPayload(payload: unknown): void {
  if (typeof payload !== 'object' || payload === null) return;
  const user = (payload as { user?: { screen_name?: unknown; id?: unknown } }).user;
  if (user && typeof user.screen_name === 'string' && typeof user.id === 'string' && STATUS_ID_RE.test(user.id)) {
    knownUserIds.set(user.screen_name.toLowerCase(), user.id);
  }
}

export function getUpstreamActor(handle: string): string {
  const knownId = knownUserIds.get(handle.toLowerCase());
  return knownId ? `id:${knownId}` : handle;
}

export interface FxRequestMeta {
  source: string;
  endpoint: string;
  httpStatus: number;
  cached: boolean;
  cacheTier: 'none' | 'memory' | 'disk';
  stale: boolean;
  fetchedAt: string;
  warning?: string;
}

export interface FxFetchResult {
  status: number;
  data: unknown;
  meta: FxRequestMeta;
}

async function fetchFromOrigin(
  baseUrl: string,
  upstreamPath: string,
  dispatcher: ProxyAgent | undefined,
  timeoutMs = APP_CONFIG.upstreamTimeoutMs
): Promise<{ status: number; parsed: unknown; origin: string; endpoint: string }> {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const targetUrl = new URL(`${normalizedBase}${upstreamPath}`);

  const response = await undiciFetch(targetUrl.toString(), {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'User-Agent': APP_CONFIG.userAgent,
    },
    dispatcher,
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = {
      code: response.status,
      message: 'FxTwitter 返回了非 JSON 响应',
    };
  }

  return {
    status: response.status,
    parsed,
    origin: targetUrl.origin,
    endpoint: targetUrl.pathname + targetUrl.search,
  };
}

export async function requestFxTwitter(
  upstreamPath: string,
  options: { bypassCache?: boolean; maxAttempts?: number; timeoutMs?: number } = {}
): Promise<FxFetchResult> {
  const bypassCache = Boolean(options.bypassCache);
  const maxAttempts = options.maxAttempts ?? 2;
  const timeoutMs = options.timeoutMs ?? APP_CONFIG.upstreamTimeoutMs;
  const cacheKey = `fx:${upstreamPath}`;

  if (!bypassCache) {
    const fresh = readCache(cacheKey, false);
    if (fresh) {
      return {
        status: fresh.entry.status,
        data: fresh.entry.payload,
        meta: {
          source: new URL(fresh.entry.origin).host,
          endpoint: fresh.entry.endpoint,
          httpStatus: fresh.entry.status,
          cached: true,
          cacheTier: fresh.tier,
          stale: false,
          fetchedAt: new Date(fresh.entry.storedAt).toISOString(),
        },
      };
    }
  }

  let network = await ensureNetworkProfile();
  let lastResult: { status: number; parsed: unknown; origin: string; endpoint: string } | null = null;
  let lastError: unknown = null;

  for (const baseUrl of APP_CONFIG.fxBaseUrls) {
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const res = await fetchFromOrigin(baseUrl, upstreamPath, network.dispatcher, timeoutMs);
        lastResult = res;

        if (res.status >= 200 && res.status < 300) {
          const saved = writeCache(cacheKey, res.status, res.endpoint, res.origin, res.parsed);
          return {
            status: res.status,
            data: res.parsed,
            meta: {
              source: new URL(res.origin).host,
              endpoint: res.endpoint,
              httpStatus: res.status,
              cached: false,
              cacheTier: 'none',
              stale: false,
              fetchedAt: new Date(saved.storedAt).toISOString(),
            },
          };
        }

        // Do not retry 404/400/503 on the same origin unless moving to next mirror
        if (res.status < 500 || res.status === 503) {
          break;
        }
        if (attempt + 1 < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, 220));
        }
      } catch (err) {
        lastError = err;
        if (attempt + 1 < maxAttempts) {
          // Automatically re-detect OS/local proxy (e.g., user just launched Clash/v2rayN) before retrying
          const reprobed = await notifyUpstreamFailure();
          if (reprobed) network = reprobed;
          await new Promise((resolve) => setTimeout(resolve, 180));
        }
      }
    }
  }

  // Serve last good cached snapshot (memory or disk) if all upstream attempts failed
  const stale = readCache(cacheKey, true);
  if (stale) {
    return {
      status: 200,
      data: stale.entry.payload,
      meta: {
        source: new URL(stale.entry.origin).host,
        endpoint: stale.entry.endpoint,
        httpStatus: 200,
        cached: true,
        cacheTier: stale.tier,
        stale: true,
        fetchedAt: new Date(stale.entry.storedAt).toISOString(),
        warning: '上游 FxTwitter 节点暂不可用，已展示最近一次缓存快照',
      },
    };
  }

  if (lastResult) {
    const basePayload =
      typeof lastResult.parsed === 'object' && lastResult.parsed !== null
        ? (lastResult.parsed as Record<string, unknown>)
        : { data: lastResult.parsed };

    const message =
      typeof basePayload.message === 'string' && basePayload.message
        ? basePayload.message
        : `FxTwitter 接口暂时返回异常（HTTP ${lastResult.status}），请稍后重试`;

    return {
      status: lastResult.status,
      data: {
        ...basePayload,
        message,
      },
      meta: {
        source: new URL(lastResult.origin).host,
        endpoint: lastResult.endpoint,
        httpStatus: lastResult.status,
        cached: false,
        cacheTier: 'none',
        stale: false,
        fetchedAt: new Date().toISOString(),
      },
    };
  }

  const isTimeout =
    lastError instanceof Error &&
    (lastError.name === 'TimeoutError' || lastError.name === 'AbortError');
  const errorMessage = isTimeout
    ? '连接 FxTwitter 上游超时（若部署在中国境内，请在环境变量配置 OUTBOUND_PROXY_URL 或 FXTWITTER_BASE_URLS 镜像地址）'
    : '暂时无法连接 FxTwitter 上游服务，请检查网络或代理配置后重试';

  return {
    status: isTimeout ? 504 : 502,
    data: {
      code: isTimeout ? 504 : 502,
      message: errorMessage,
    },
    meta: {
      source: APP_CONFIG.fxBaseUrls[0] ? new URL(APP_CONFIG.fxBaseUrls[0]).host : 'api.fxtwitter.com',
      endpoint: upstreamPath,
      httpStatus: isTimeout ? 504 : 502,
      cached: false,
      cacheTier: 'none',
      stale: false,
      fetchedAt: new Date().toISOString(),
    },
  };
}

export interface NormalizedTweet {
  id: string;
  url: string;
  kind: 'original' | 'repost' | 'quote' | 'reply';
  createdAt: string;
  createdTimestamp: number | null;
  author: {
    id: string;
    name: string;
    screenName: string;
    avatarUrl: string | null;
    verified: boolean;
  };
  repostedBy: string | null;
  replyingTo: string | null;
  text: string;
  lang: string | null;
  metrics: {
    replies: number;
    reposts: number;
    likes: number;
    bookmarks: number;
    views: number | null;
  };
  mediaCount: {
    photos: number;
    videos: number;
  };
  hasQuote: boolean;
}

export function normalizeStatusItem(raw: Record<string, unknown>): NormalizedTweet {
  const author = (raw.author ?? {}) as Record<string, unknown>;
  const verification = (author.verification ?? {}) as Record<string, unknown>;
  const media = (raw.media ?? {}) as { photos?: unknown[]; videos?: unknown[] };
  const repostedBy = raw.reposted_by as { screen_name?: string } | null | undefined;
  const replyingTo = raw.replying_to as string | { screen_name?: string } | null | undefined;
  const quote = raw.quote as Record<string, unknown> | null | undefined;

  const kind: NormalizedTweet['kind'] = repostedBy
    ? 'repost'
    : replyingTo
      ? 'reply'
      : quote
        ? 'quote'
        : 'original';

  return {
    id: typeof raw.id === 'string' ? raw.id : '',
    url: typeof raw.url === 'string' ? raw.url : '',
    kind,
    createdAt: typeof raw.created_at === 'string' ? raw.created_at : '',
    createdTimestamp: typeof raw.created_timestamp === 'number' ? raw.created_timestamp : null,
    author: {
      id: typeof author.id === 'string' ? author.id : '',
      name: typeof author.name === 'string' ? author.name : '',
      screenName: typeof author.screen_name === 'string' ? author.screen_name : '',
      avatarUrl: typeof author.avatar_url === 'string' ? author.avatar_url : null,
      verified: Boolean(verification.verified),
    },
    repostedBy: repostedBy?.screen_name ?? null,
    replyingTo: typeof replyingTo === 'string' ? replyingTo : replyingTo?.screen_name ?? null,
    text: typeof raw.text === 'string' ? raw.text : '',
    lang: typeof raw.lang === 'string' ? raw.lang : null,
    metrics: {
      replies: typeof raw.replies === 'number' ? raw.replies : 0,
      reposts: typeof raw.reposts === 'number' ? raw.reposts : 0,
      likes: typeof raw.likes === 'number' ? raw.likes : 0,
      bookmarks: typeof raw.bookmarks === 'number' ? raw.bookmarks : 0,
      views: typeof raw.views === 'number' ? raw.views : null,
    },
    mediaCount: {
      photos: Array.isArray(media.photos) ? media.photos.length : 0,
      videos: Array.isArray(media.videos) ? media.videos.length : 0,
    },
    hasQuote: Boolean(quote),
  };
}

export function sortAndDedupeStatuses(
  items: Array<Record<string, unknown>>,
  sortMode: 'latest' | 'timeline'
): Array<Record<string, unknown>> {
  const seen = new Set<string>();
  const unique: Array<Record<string, unknown>> = [];

  for (const item of items) {
    const id = typeof item.id === 'string' ? item.id : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(item);
  }

  if (sortMode === 'latest') {
    unique.sort((a, b) => {
      const ta = typeof a.created_timestamp === 'number' ? a.created_timestamp : Date.parse(String(a.created_at || '')) / 1000;
      const tb = typeof b.created_timestamp === 'number' ? b.created_timestamp : Date.parse(String(b.created_at || '')) / 1000;
      return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
    });
  }

  return unique;
}
