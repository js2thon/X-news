import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

function parseBaseUrls(raw: string | undefined): string[] {
  const candidates = (raw || 'https://api.fxtwitter.com')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const valid: string[] = [];
  for (const candidate of candidates) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && parsed.hostname === 'localhost')) {
        valid.push(parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname));
      }
    } catch {
      // Ignore malformed entries
    }
  }
  return valid.length > 0 ? valid : ['https://api.fxtwitter.com'];
}

function parseProxyUrl(raw: string | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

const rawProxy =
  process.env.OUTBOUND_PROXY_URL ||
  process.env.HTTPS_PROXY ||
  process.env.https_proxy ||
  process.env.HTTP_PROXY ||
  process.env.http_proxy;

const resolvedCacheDir = process.env.CACHE_DIR
  ? path.resolve(process.env.CACHE_DIR)
  : path.join(PROJECT_ROOT, 'data', 'fx-cache');

export const APP_CONFIG = {
  port: parsePositiveInt(process.env.PORT, 3000, 1, 65535),
  isProd: process.env.NODE_ENV === 'production',
  projectRoot: PROJECT_ROOT,
  fxBaseUrls: parseBaseUrls(process.env.FXTWITTER_BASE_URLS),
  outboundProxyUrl: parseProxyUrl(rawProxy),
  userAgent: process.env.FXTWITTER_USER_AGENT?.trim() || 'MuskDispatchReader/2.0 (+https://api.fxtwitter.com)',
  upstreamTimeoutMs: parsePositiveInt(process.env.UPSTREAM_TIMEOUT_MS, 10_000, 2_000, 30_000),
  cacheTtlMs: parsePositiveInt(process.env.CACHE_TTL_MS, 30_000, 5_000, 3_600_000),
  staleTtlMs: parsePositiveInt(process.env.STALE_TTL_MS, 24 * 60 * 60 * 1000, 60_000, 7 * 24 * 60 * 60 * 1000),
  maxMemoryCacheEntries: 150,
  cacheDir: resolvedCacheDir,
  mediaProxyEnabled: process.env.MEDIA_PROXY_ENABLED !== 'false',
  mediaMaxBytes: parsePositiveInt(process.env.MEDIA_MAX_BYTES, 250 * 1024 * 1024, 1024 * 1024, 500 * 1024 * 1024),
  mediaTimeoutMs: parsePositiveInt(process.env.MEDIA_TIMEOUT_MS, 25_000, 3_000, 120_000),
  rateLimitApiPerMin: parsePositiveInt(process.env.RATE_LIMIT_PER_MIN, 120, 10, 2_000),
  rateLimitMediaPerMin: parsePositiveInt(process.env.RATE_LIMIT_MEDIA_PER_MIN, 300, 30, 5_000),
  allowedMediaHosts: ['pbs.twimg.com', 'video.twimg.com', 'abs.twimg.com'] as const,
};

export function getPublicConfigSummary() {
  return {
    upstreamCount: APP_CONFIG.fxBaseUrls.length,
    upstreamOrigins: APP_CONFIG.fxBaseUrls.map((u) => {
      try {
        return new URL(u).origin;
      } catch {
        return 'custom';
      }
    }),
    outboundProxyConfigured: Boolean(APP_CONFIG.outboundProxyUrl),
    mediaProxyEnabled: APP_CONFIG.mediaProxyEnabled,
    cacheTtlSeconds: Math.round(APP_CONFIG.cacheTtlMs / 1000),
    staleFallbackHours: Math.round(APP_CONFIG.staleTtlMs / 3_600_000),
    rateLimitPerMinute: APP_CONFIG.rateLimitApiPerMin,
  };
}
