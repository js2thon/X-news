import type { Express, Request, Response } from 'express';
import { APP_CONFIG, getPublicConfigSummary } from './config.ts';
import { getCacheStats } from './cache.ts';
import {
  getUpstreamActor,
  normalizeStatusItem,
  rememberUserFromPayload,
  requestFxTwitter,
  sortAndDedupeStatuses,
} from './fxClient.ts';
import { handleMediaProxy } from './mediaProxy.ts';
import { getActiveNetworkStatus } from './proxyAutoDetect.ts';
import { createRateLimiter } from './rateLimiter.ts';
import { executeSearch } from './search.ts';
import { isValidCursor, isValidStatusId, normalizeHandle, parseBoundedInt } from './validation.ts';

async function handleHealth(_req: Request, res: Response): Promise<void> {
  const network = getActiveNetworkStatus();
  res.json({
    ok: true,
    service: 'musk-dispatch-service',
    timestamp: new Date().toISOString(),
    config: {
      ...getPublicConfigSummary(),
      outboundProxyConfigured: network.outboundProxyConfigured,
      networkMode: network.mode,
    },
    cache: getCacheStats(),
  });
}

async function handleProfile(req: Request, res: Response): Promise<void> {
  const handle = normalizeHandle(req.params.handle);
  if (!handle) {
    res.status(400).json({ code: 400, message: '无效的 X 用户名格式（仅支持 1-15 位字母、数字和下划线）' });
    return;
  }

  const bypassCache = req.query.refresh === '1';
  const actor = getUpstreamActor(handle);
  const result = await requestFxTwitter(`/2/profile/${actor}`, { bypassCache });

  if (result.status >= 200 && result.status < 300) {
    rememberUserFromPayload(result.data);
  }

  res.status(result.status).json({
    ...(typeof result.data === 'object' && result.data !== null ? result.data : { data: result.data }),
    meta: result.meta,
  });
}

async function handleStatuses(req: Request, res: Response, forceNormalized: boolean): Promise<void> {
  const handle = normalizeHandle(req.params.handle);
  if (!handle) {
    res.status(400).json({ code: 400, message: '无效的 X 用户名格式（仅支持 1-15 位字母、数字和下划线）' });
    return;
  }

  const requestedLimit = parseBoundedInt(
    typeof req.query.limit === 'string' ? req.query.limit : req.query.count,
    20,
    1,
    40
  );
  const withReplies =
    req.query.with_replies === 'true' ||
    req.query.with_replies === '1' ||
    req.query.includeReplies === 'true' ||
    req.query.includeReplies === '1';
  const sortMode = req.query.sort === 'timeline' ? 'timeline' : 'latest';
  const bypassCache = req.query.refresh === '1';
  const wantsRaw = !forceNormalized || req.query.raw === '1';

  const rawCursor = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : '';
  if (rawCursor.length > 0 && !isValidCursor(rawCursor)) {
    res.status(400).json({ code: 400, message: '无效的分页游标参数' });
    return;
  }

  const actor = getUpstreamActor(handle);
  const params = new URLSearchParams();
  // Request with_replies=true directly to avoid intermittent 500s on FxTwitter's non-replies route.
  params.set('count', String(withReplies ? requestedLimit : Math.min(Math.max(requestedLimit + 10, 25), 40)));
  params.set('with_replies', 'true');
  if (rawCursor) {
    params.set('cursor', rawCursor);
  }

  const result = await requestFxTwitter(`/2/profile/${actor}/statuses?${params.toString()}`, {
    bypassCache,
  });

  if (result.status < 200 || result.status >= 300 || typeof result.data !== 'object' || result.data === null) {
    res.status(result.status).json({
      ...(typeof result.data === 'object' && result.data !== null ? result.data : { data: result.data }),
      meta: result.meta,
    });
    return;
  }

  const payload = result.data as {
    code?: number;
    message?: string;
    results?: Array<Record<string, unknown>>;
    cursor?: { top?: string | null; bottom?: string | null };
  };

  let items = Array.isArray(payload.results) ? payload.results : [];
  if (!withReplies) {
    items = items.filter((item) => !item.replying_to);
  }

  items = sortAndDedupeStatuses(items, sortMode);
  if (forceNormalized || req.query.limit !== undefined) {
    items = items.slice(0, requestedLimit);
  }

  if (wantsRaw) {
    res.status(result.status).json({
      ...payload,
      results: items,
      meta: result.meta,
    });
    return;
  }

  res.status(result.status).json({
    code: payload.code ?? 200,
    handle,
    count: items.length,
    results: items.map(normalizeStatusItem),
    cursor: payload.cursor ?? { top: null, bottom: null },
    meta: result.meta,
  });
}

async function handleMedia(req: Request, res: Response): Promise<void> {
  const handle = normalizeHandle(req.params.handle);
  if (!handle) {
    res.status(400).json({ code: 400, message: '无效的 X 用户名格式（仅支持 1-15 位字母、数字和下划线）' });
    return;
  }

  const bypassCache = req.query.refresh === '1';
  const rawCursor = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : '';
  if (rawCursor.length > 0 && !isValidCursor(rawCursor)) {
    res.status(400).json({ code: 400, message: '无效的分页游标参数' });
    return;
  }

  const actor = getUpstreamActor(handle);
  const qs = rawCursor ? `?cursor=${encodeURIComponent(rawCursor)}` : '';
  const result = await requestFxTwitter(`/2/profile/${actor}/media${qs}`, { bypassCache });

  res.status(result.status).json({
    ...(typeof result.data === 'object' && result.data !== null ? result.data : { data: result.data }),
    meta: result.meta,
  });
}

async function handleSingleStatus(req: Request, res: Response): Promise<void> {
  const handle = normalizeHandle(req.params.handle);
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  if (!handle || !isValidStatusId(id)) {
    res.status(400).json({ code: 400, message: '无效的用户名或推文 ID' });
    return;
  }

  const bypassCache = req.query.refresh === '1';
  const result = await requestFxTwitter(`/${encodeURIComponent(handle)}/status/${encodeURIComponent(id)}`, {
    bypassCache,
  });

  res.status(result.status).json({
    ...(typeof result.data === 'object' && result.data !== null ? result.data : { data: result.data }),
    meta: result.meta,
  });
}

async function handleSearch(req: Request, res: Response, forceNormalized: boolean): Promise<void> {
  const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!rawQuery || rawQuery.length > 120) {
    res.status(400).json({ code: 400, message: '请输入 1-120 个字符的检索关键词' });
    return;
  }

  const scope = req.query.scope === 'account' ? 'account' : 'all';
  const handle = normalizeHandle(typeof req.query.handle === 'string' ? req.query.handle : 'elonmusk');
  if (!handle) {
    res.status(400).json({ code: 400, message: '无效的 X 用户名格式' });
    return;
  }

  const pages = parseBoundedInt(req.query.pages, scope === 'account' ? 3 : 2, 1, 5);
  const limit = parseBoundedInt(req.query.limit, 30, 1, 100);
  const includeReplies = req.query.includeReplies === 'true' || req.query.includeReplies === '1';
  const onlyMedia = req.query.onlyMedia === 'true' || req.query.onlyMedia === '1';
  const sort =
    req.query.sort === 'likes' ? 'likes' : req.query.sort === 'views' ? 'views' : 'latest';
  const bypassCache = req.query.refresh === '1';
  const wantsRaw = !forceNormalized || req.query.raw === '1';

  const result = await executeSearch({
    query: rawQuery,
    scope,
    handle,
    pages,
    limit,
    includeReplies,
    onlyMedia,
    sort,
    bypassCache,
  });

  res.status(result.status).json({
    code: result.status,
    ...(result.errorMessage ? { message: result.errorMessage } : {}),
    query: rawQuery,
    terms: result.terms,
    count: result.items.length,
    results: wantsRaw ? result.items : result.items.map(normalizeStatusItem),
    meta: result.meta,
  });
}

async function handleTrends(req: Request, res: Response): Promise<void> {
  const bypassCache = req.query.refresh === '1';
  const result = await requestFxTwitter('/2/trends', { bypassCache });
  res.status(result.status).json({
    ...(typeof result.data === 'object' && result.data !== null ? result.data : { data: result.data }),
    meta: result.meta,
  });
}

export function registerApiRoutes(app: Express): void {
  const apiLimiter = createRateLimiter(APP_CONFIG.rateLimitApiPerMin, 'api');
  const mediaLimiter = createRateLimiter(APP_CONFIG.rateLimitMediaPerMin, 'media');

  // Health & operational summary (safe public config only, never leaks proxy credentials)
  app.get('/api/health', handleHealth);
  app.get('/api/v1/health', handleHealth);

  // Versioned engineering API
  app.get('/api/v1/profile/:handle', apiLimiter, handleProfile);
  app.get('/api/v1/tweets/:handle', apiLimiter, (req, res) => handleStatuses(req, res, true));
  app.get('/api/v1/media/:handle', apiLimiter, handleMedia);
  app.get('/api/v1/status/:handle/:id', apiLimiter, handleSingleStatus);
  app.get('/api/v1/search', apiLimiter, (req, res) => handleSearch(req, res, true));
  app.get('/api/v1/trends', apiLimiter, handleTrends);
  app.get('/api/v1/media-proxy', mediaLimiter, handleMediaProxy);

  // Legacy / UI routes (return full raw FxTwitter payload + meta)
  app.get('/api/profile/:handle', apiLimiter, handleProfile);
  app.get('/api/statuses/:handle', apiLimiter, (req, res) => handleStatuses(req, res, false));
  app.get('/api/media/:handle', apiLimiter, handleMedia);
  app.get('/api/status/:handle/:id', apiLimiter, handleSingleStatus);
  app.get('/api/search', apiLimiter, (req, res) => handleSearch(req, res, false));
  app.get('/api/trends', apiLimiter, handleTrends);
  app.get('/api/media-proxy', mediaLimiter, handleMediaProxy);
}
