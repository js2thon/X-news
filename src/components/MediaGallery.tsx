import { useMemo, useState } from 'react';
import { Film, ImageOff, Maximize2, RotateCw } from 'lucide-react';
import type { FxMedia, FxPhoto, FxVideo } from '../types/fxtwitter';
import { formatDuration, getVideoCandidateUrls, isSafeHttpUrl, toProxyMediaUrl } from '../utils/formatters';

interface MediaGalleryProps {
  media?: FxMedia;
  compact?: boolean;
  onOpenImage: (url: string, alt: string) => void;
}

function PhotoFrame({
  photo,
  className,
  onOpenImage,
}: {
  photo: FxPhoto;
  className: string;
  onOpenImage: (url: string, alt: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  const safeUrl = isSafeHttpUrl(photo.url) ? photo.url : null;
  const proxiedUrl = toProxyMediaUrl(safeUrl);
  const alt = photo.altText || '动态配图';

  if (!safeUrl || !proxiedUrl || failed) {
    return (
      <div
        className={`${className} bg-[#F2F2EE] border border-[#E6E6E2] flex flex-col items-center justify-center gap-1.5 text-[#787873] p-4`}
      >
        <ImageOff className="w-5 h-5" aria-hidden="true" />
        <span className="text-xs">图片暂时无法加载</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpenImage(safeUrl, alt);
      }}
      className={`${className} group relative block w-full overflow-hidden bg-[#F4F4F0] text-left cursor-zoom-in focus-visible:outline-offset-0`}
      aria-label="放大查看图片"
    >
      <img
        src={proxiedUrl}
        alt={alt}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.015]"
      />
      <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute right-2.5 bottom-2.5 inline-flex items-center justify-center w-8 h-8 rounded-full bg-black/60 text-white">
        <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
      </span>
    </button>
  );
}

function VideoFrame({ video, compact }: { video: FxVideo; compact?: boolean }) {
  const candidates = useMemo(() => {
    return getVideoCandidateUrls(video)
      .map((u) => toProxyMediaUrl(u))
      .filter((u): u is string => Boolean(u));
  }, [video]);

  const [candidateIndex, setCandidateIndex] = useState(0);
  const [retryKey, setRetryKey] = useState(0);

  const videoUrl = candidates[candidateIndex] ?? null;
  const posterUrl = toProxyMediaUrl(video.thumbnail_url) ?? undefined;
  const durationLabel = formatDuration(video.duration);

  const handleVideoError = () => {
    if (candidateIndex + 1 < candidates.length) {
      setCandidateIndex((prev) => prev + 1);
    } else {
      setCandidateIndex(candidates.length);
    }
  };

  const handleRetry = () => {
    setCandidateIndex(0);
    setRetryKey((prev) => prev + 1);
  };

  if (!videoUrl) {
    return (
      <div className="aspect-video w-full rounded-lg bg-[#F2F2EE] border border-[#E6E6E2] flex flex-col items-center justify-center gap-2.5 text-[#6B6B66] p-4">
        <Film className="w-5 h-5" aria-hidden="true" />
        <span className="text-xs text-center">视频流暂时无法播放，请重试或前往 X 查看</span>
        {candidates.length > 0 && (
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#D4D4CE] bg-white hover:bg-[#FAFAFA] text-[12px] text-[#111110] transition-colors cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
            重试加载
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden rounded-lg border border-[#E6E6E2] bg-black">
      <video
        key={`${videoUrl}-${retryKey}`}
        src={videoUrl}
        poster={posterUrl}
        controls
        playsInline
        preload="metadata"
        onError={handleVideoError}
        className={`w-full block ${compact ? 'max-h-[320px]' : 'max-h-[520px]'} object-contain bg-black`}
      />
      {durationLabel && (
        <div className="px-3 py-1.5 bg-[#FAFAFA] border-t border-[#E6E6E2] flex items-center justify-between text-[12px] text-[#5C5C58] font-mono tabular-nums">
          <span>{video.type === 'gif' ? 'GIF 动图' : '视频'}</span>
          <span>{durationLabel}</span>
        </div>
      )}
    </div>
  );
}

export function MediaGallery({ media, compact = false, onOpenImage }: MediaGalleryProps) {
  const photos = media?.photos ?? [];
  const videos = media?.videos ?? [];

  if (photos.length === 0 && videos.length === 0) return null;

  return (
    <div className="mt-4 space-y-2.5">
      {photos.length > 0 && (
        <div
          className={`overflow-hidden rounded-lg border border-[#E6E6E2] ${
            photos.length === 1
              ? ''
              : 'grid grid-cols-2 gap-[2px] bg-[#E6E6E2]'
          }`}
        >
          {photos.slice(0, 4).map((photo, idx) => {
            const isSingle = photos.length === 1;
            const isTripleLead = photos.length === 3 && idx === 0;
            const frameClass = isSingle
              ? compact
                ? 'max-h-[300px] aspect-[16/10]'
                : 'max-h-[480px] aspect-[16/10]'
              : isTripleLead
                ? 'row-span-2 h-full min-h-[220px]'
                : compact
                  ? 'aspect-[4/3]'
                  : 'aspect-[4/3] min-h-[160px]';

            return (
              <PhotoFrame
                key={photo.id || `${photo.url}-${idx}`}
                photo={photo}
                className={frameClass}
                onOpenImage={onOpenImage}
              />
            );
          })}
        </div>
      )}

      {videos.map((video, idx) => (
        <VideoFrame
          key={video.id || `${video.url}-${idx}`}
          video={video}
          compact={compact}
        />
      ))}
    </div>
  );
}
