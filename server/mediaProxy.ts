import type { Request, Response } from 'express';
import { fetch as undiciFetch } from 'undici';
import { APP_CONFIG } from './config.ts';
import { ensureNetworkProfile, notifyUpstreamFailure } from './proxyAutoDetect.ts';
import { validateMediaProxyUrl } from './validation.ts';

const ALLOWED_CONTENT_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/x-mp4',
  'video/webm',
  'video/quicktime',
  'application/octet-stream',
];

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const RANGE_HEADER_RE = /^bytes=(?:\d+-\d*|-\d+)$/;
const MAX_REDIRECTS = 3;

function isAllowedContentType(contentType: string | null, hostname: string): boolean {
  if (!contentType) return false;
  const base = contentType.split(';')[0].trim().toLowerCase();
  if (base === 'application/octet-stream') {
    return hostname === 'video.twimg.com';
  }
  return ALLOWED_CONTENT_TYPES.includes(base);
}

function isVideoContentType(contentType: string | null, hostname: string): boolean {
  if (hostname === 'video.twimg.com') return true;
  if (!contentType) return false;
  return contentType.split(';')[0].trim().toLowerCase().startsWith('video/');
}

export async function handleMediaProxy(req: Request, res: Response): Promise<void> {
  if (!APP_CONFIG.mediaProxyEnabled) {
    res.status(403).json({ code: 403, message: '服务端媒体代理未启用' });
    return;
  }

  let currentUrl = validateMediaProxyUrl(req.query.url);
  if (!currentUrl) {
    res.status(400).json({ code: 400, message: '仅允许代理来自 X 官方媒体域名（twimg.com）的 HTTPS 资源' });
    return;
  }

  const isHead = req.method.toUpperCase() === 'HEAD';
  const requestHeaders: Record<string, string> = {
    'User-Agent': APP_CONFIG.userAgent,
    Accept: 'image/avif,image/webp,image/apng,image/*,video/mp4,video/*;q=0.9,*/*;q=0.8',
    'Accept-Encoding': 'identity',
  };

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string' && RANGE_HEADER_RE.test(rangeHeader.trim())) {
    requestHeaders.Range = rangeHeader.trim();
  }

  const abortController = new AbortController();
  let idleTimeoutId: ReturnType<typeof setTimeout> | null = null;

  const resetIdleTimeout = () => {
    if (idleTimeoutId) clearTimeout(idleTimeoutId);
    idleTimeoutId = setTimeout(() => abortController.abort(), APP_CONFIG.mediaTimeoutMs);
  };

  resetIdleTimeout();
  res.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  try {
    let network = await ensureNetworkProfile();
    let upstreamRes = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const candidate = await undiciFetch(currentUrl.toString(), {
        method: isHead ? 'HEAD' : 'GET',
        headers: requestHeaders,
        redirect: 'manual',
        dispatcher: network.dispatcher,
        signal: abortController.signal,
      }).catch(async (err) => {
        const reprobed = await notifyUpstreamFailure();
        if (reprobed && reprobed.proxyUrl !== network.proxyUrl) {
          network = reprobed;
          return undiciFetch(currentUrl!.toString(), {
            method: isHead ? 'HEAD' : 'GET',
            headers: requestHeaders,
            redirect: 'manual',
            dispatcher: network.dispatcher,
            signal: abortController.signal,
          });
        }
        throw err;
      });

      resetIdleTimeout();

      if (candidate.status >= 300 && candidate.status < 400) {
        const location = candidate.headers.get('location');
        if (!location || hop === MAX_REDIRECTS) {
          res.status(502).json({ code: 502, message: '媒体资源重定向异常' });
          return;
        }
        const resolvedRedirect = validateMediaProxyUrl(new URL(location, currentUrl).toString());
        if (!resolvedRedirect) {
          res.status(403).json({ code: 403, message: '已拦截跳转至非允许域名的媒体请求' });
          return;
        }
        currentUrl = resolvedRedirect;
        continue;
      }

      upstreamRes = candidate;
      break;
    }

    if (!upstreamRes) {
      res.status(502).json({ code: 502, message: '无法获取媒体资源' });
      return;
    }

    if (!upstreamRes.ok && upstreamRes.status !== 206) {
      res.status(upstreamRes.status).json({
        code: upstreamRes.status,
        message: '上游媒体资源暂不可用',
      });
      return;
    }

    const hostname = currentUrl.hostname.toLowerCase();
    const contentType = upstreamRes.headers.get('content-type');
    if (!isAllowedContentType(contentType, hostname)) {
      res.status(415).json({ code: 415, message: '不支持的媒体内容类型' });
      return;
    }

    const isVideo = isVideoContentType(contentType, hostname);
    const maxBytes = isVideo ? APP_CONFIG.mediaMaxBytes : Math.min(APP_CONFIG.mediaMaxBytes, MAX_IMAGE_BYTES);

    const declaredLengthRaw = upstreamRes.headers.get('content-length');
    const declaredLength = declaredLengthRaw ? Number.parseInt(declaredLengthRaw, 10) : NaN;
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      res.status(413).json({ code: 413, message: '媒体文件超出代理大小限制' });
      return;
    }

    res.status(upstreamRes.status);
    res.setHeader('Content-Type', contentType || (isVideo ? 'video/mp4' : 'application/octet-stream'));
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

    const passthroughHeaders = ['accept-ranges', 'content-range', 'etag', 'last-modified', 'content-length'];
    for (const headerName of passthroughHeaders) {
      const value = upstreamRes.headers.get(headerName);
      if (value) res.setHeader(headerName, value);
    }
    if (isVideo && !upstreamRes.headers.get('accept-ranges')) {
      res.setHeader('Accept-Ranges', 'bytes');
    }

    if (isHead || !upstreamRes.body) {
      res.end();
      return;
    }

    const reader = upstreamRes.body.getReader();
    let streamedBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      resetIdleTimeout();
      streamedBytes += value.byteLength;
      if (streamedBytes > maxBytes) {
        await reader.cancel();
        if (!res.headersSent) {
          res.status(413).json({ code: 413, message: '媒体流超出大小限制' });
        } else if (!res.writableEnded) {
          res.end();
        }
        return;
      }

      if (!res.write(Buffer.from(value))) {
        await new Promise<void>((resolve) => {
          res.once('drain', resolve);
        });
      }
    }

    if (!res.writableEnded) {
      res.end();
    }
  } catch (err) {
    if (!res.headersSent) {
      const isAbort = err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
      res.status(isAbort ? 504 : 502).json({
        code: isAbort ? 504 : 502,
        message: isAbort ? '拉取媒体资源超时' : '拉取媒体资源失败',
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  } finally {
    if (idleTimeoutId) clearTimeout(idleTimeoutId);
  }
}
