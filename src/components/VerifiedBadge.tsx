import type { FxVerification } from '../types/fxtwitter';

interface VerifiedBadgeProps {
  verification?: FxVerification;
  size?: number;
}

export function VerifiedBadge({ verification, size = 15 }: VerifiedBadgeProps) {
  if (!verification?.verified) return null;

  const color =
    verification.type === 'organization'
      ? '#B45309'
      : verification.type === 'government'
        ? '#52525B'
        : '#1E3A8A';

  const label =
    verification.type === 'organization'
      ? '机构认证'
      : verification.type === 'government'
        ? '政府认证'
        : '已认证账号';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      role="img"
      aria-label={label}
      className="shrink-0 inline-block"
    >
      <circle cx="12" cy="12" r="10" fill={color} />
      <path
        d="M8.5 12.4L10.9 14.8L15.8 9.6"
        stroke="#FFFFFF"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
