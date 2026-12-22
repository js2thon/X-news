import { APP_CONFIG } from './config.ts';

export const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
export const STATUS_ID_RE = /^\d{1,25}$/;
export const CURSOR_RE = /^[A-Za-z0-9_\-=+/]{1,256}$/;

const ALLOWED_MEDIA_HOST_SET = new Set<string>(APP_CONFIG.allowedMediaHosts);

export function normalizeHandle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^@+/, '');
  if (!HANDLE_RE.test(cleaned)) return null;
  return cleaned;
}

export function isValidStatusId(raw: unknown): raw is string {
  return typeof raw === 'string' && STATUS_ID_RE.test(raw.trim());
}

export function isValidCursor(raw: unknown): raw is string {
  return typeof raw === 'string' && CURSOR_RE.test(raw.trim());
}

export function parseBoundedInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== 'string') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

export function validateMediaProxyUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_MEDIA_HOST_SET.has(host)) return null;

  return parsed;
}
