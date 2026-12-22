import { useState } from 'react';
import { toProxyMediaUrl, upgradeAvatarUrl } from '../utils/formatters';

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_MAP: Record<NonNullable<AvatarProps['size']>, string> = {
  sm: 'w-6 h-6 text-[10px]',
  md: 'w-10 h-10 text-xs',
  lg: 'w-14 h-14 text-base',
  xl: 'w-20 h-20 text-xl',
};

export function Avatar({ src, name, size = 'md', className = '' }: AvatarProps) {
  const upgraded = toProxyMediaUrl(upgradeAvatarUrl(src));
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showFallback = !upgraded || failedSrc === upgraded;
  const initials = (name || '?').trim().slice(0, 1).toUpperCase();

  return (
    <div
      className={`${SIZE_MAP[size]} relative shrink-0 overflow-hidden rounded-full bg-[#EFEFEB] border border-[#E6E6E2] flex items-center justify-center font-medium text-[#4A4A46] select-none ${className}`}
    >
      {showFallback ? (
        <span aria-hidden="true">{initials}</span>
      ) : (
        <img
          src={upgraded}
          alt={`${name} 头像`}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailedSrc(upgraded)}
          className="w-full h-full object-cover"
        />
      )}
    </div>
  );
}
