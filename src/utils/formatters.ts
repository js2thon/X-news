import type { FxStatus, FxVideo } from '../types/fxtwitter';

const PROXY_MEDIA_HOSTS = new Set(['pbs.twimg.com', 'video.twimg.com', 'abs.twimg.com']);

export function isSafeHttpUrl(raw: string | null | undefined): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function toProxyMediaUrl(raw: string | null | undefined): string | null {
  if (!isSafeHttpUrl(raw)) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' && PROXY_MEDIA_HOSTS.has(parsed.hostname.toLowerCase())) {
      return `/api/v1/media-proxy?url=${encodeURIComponent(parsed.toString())}`;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function upgradeAvatarUrl(url: string | null | undefined): string | null {
  if (!isSafeHttpUrl(url)) return null;
  if (url.includes('pbs.twimg.com/profile_images/')) {
    return url.replace(/_normal(\.(?:jpg|jpeg|png|webp))(?:\?|$)/i, '_400x400$1');
  }
  return url;
}

export function formatCompactCount(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value >= 100_000_000) {
    return `${(value / 100_000_000).toFixed(value >= 1_000_000_000 ? 1 : 2).replace(/\.0+$/, '')}亿`;
  }
  if (value >= 10_000) {
    const wan = value / 10_000;
    return `${wan >= 100 ? Math.round(wan) : wan.toFixed(1).replace(/\.0$/, '')}万`;
  }
  return value.toLocaleString('zh-CN');
}

export function formatExactCount(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return value.toLocaleString('zh-CN');
}

export function formatRelativeTime(createdAt: string, createdTimestamp?: number): string {
  const dateMs =
    typeof createdTimestamp === 'number' && Number.isFinite(createdTimestamp)
      ? createdTimestamp * 1000
      : Date.parse(createdAt);
  if (!Number.isFinite(dateMs)) return createdAt;

  const diffSec = Math.floor((Date.now() - dateMs) / 1000);
  if (diffSec < 60) return diffSec <= 5 ? '刚刚' : `${diffSec} 秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} 天前`;

  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(dateMs));
}

export function formatFullDateTime(createdAt: string, createdTimestamp?: number): string {
  const dateMs =
    typeof createdTimestamp === 'number' && Number.isFinite(createdTimestamp)
      ? createdTimestamp * 1000
      : Date.parse(createdAt);
  if (!Number.isFinite(dateMs)) return createdAt;

  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(dateMs));
}

export function formatJoinedDate(joined?: string): string {
  if (!joined) return '—';
  const ms = Date.parse(joined);
  if (!Number.isFinite(ms)) return joined;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'long',
  }).format(new Date(ms));
}

export function formatDuration(seconds?: number): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function getVideoCandidateUrls(video: FxVideo): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string | null | undefined) => {
    if (!isSafeHttpUrl(raw)) return;
    if (seen.has(raw)) return;
    seen.add(raw);
    candidates.push(raw);
  };

  const mp4Formats = (video.formats ?? []).filter(
    (f) => f.container === 'mp4' && isSafeHttpUrl(f.url) && typeof f.bitrate === 'number'
  );

  if (mp4Formats.length > 0) {
    const h264Formats = mp4Formats.filter(
      (f) => !f.codec || f.codec.toLowerCase() === 'h264' || f.codec.toLowerCase().startsWith('avc')
    );
    const pool = h264Formats.length > 0 ? h264Formats : mp4Formats;
    const sorted = [...pool].sort((a, b) => (a.bitrate ?? 0) - (b.bitrate ?? 0));

    const isLongVideo = typeof video.duration === 'number' && video.duration > 240;
    const preferred = isLongVideo
      ? sorted.find((f) => (f.bitrate ?? 0) >= 600_000 && (f.bitrate ?? 0) <= 1_500_000) ||
        sorted.find((f) => (f.bitrate ?? 0) >= 1_500_000 && (f.bitrate ?? 0) <= 4_000_000) ||
        sorted[0]
      : sorted.find((f) => (f.bitrate ?? 0) >= 1_500_000 && (f.bitrate ?? 0) <= 4_000_000) ||
        sorted[Math.min(Math.floor(sorted.length / 2), sorted.length - 1)];

    add(preferred?.url);
    // Fall back from lighter streams up to higher bitrate ones if primary stream errors out
    for (const f of sorted) {
      if ((f.bitrate ?? 0) < (preferred?.bitrate ?? Infinity)) {
        add(f.url);
      }
    }
    for (const f of sorted) {
      add(f.url);
    }
  }

  add(video.url);
  return candidates;
}

export function pickBestVideoUrl(video: FxVideo): string | null {
  return getVideoCandidateUrls(video)[0] ?? null;
}

export function getStatusKindLabel(status: FxStatus): string {
  if (status.reposted_by) return '转发';
  if (status.replying_to) return '回复';
  if (status.quote) return '引用';
  return '原创';
}

export function getReplyScreenName(replyingTo: FxStatus['replying_to']): string | null {
  if (!replyingTo) return null;
  if (typeof replyingTo === 'string') return replyingTo;
  if (typeof replyingTo.screen_name === 'string' && replyingTo.screen_name.trim()) {
    return replyingTo.screen_name.trim();
  }
  return null;
}

export function getStatusHasMedia(status: FxStatus): boolean {
  const ownMedia = (status.media?.photos?.length ?? 0) > 0 || (status.media?.videos?.length ?? 0) > 0;
  const quotedMedia =
    (status.quote?.media?.photos?.length ?? 0) > 0 || (status.quote?.media?.videos?.length ?? 0) > 0;
  return ownMedia || quotedMedia;
}

export function formatLanguageLabel(lang?: string): string | null {
  if (!lang || lang === 'und' || lang === 'zxx' || lang === 'qme') return null;
  const map: Record<string, string> = {
    en: 'EN',
    zh: '中文',
    ja: 'JA',
    ko: 'KO',
    es: 'ES',
    fr: 'FR',
    de: 'DE',
    pt: 'PT',
    ru: 'RU',
    ar: 'AR',
    hi: 'HI',
  };
  return map[lang] ?? lang.toUpperCase();
}

export function sanitizeHandleInput(value: string): string {
  return value.trim().replace(/^@+/, '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 15);
}
