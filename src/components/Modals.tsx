import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import { isSafeHttpUrl, toProxyMediaUrl } from '../utils/formatters';

interface LightboxModalProps {
  image: { url: string; alt: string } | null;
  onClose: () => void;
}

export function LightboxModal({ image, onClose }: LightboxModalProps) {
  useEffect(() => {
    if (!image) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [image, onClose]);

  if (!image || !isSafeHttpUrl(image.url)) return null;
  const displayUrl = toProxyMediaUrl(image.url) || image.url;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="图片大图预览"
      onClick={onClose}
    >
      <div className="relative max-w-5xl max-h-full flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
        <div className="w-full flex items-center justify-end gap-3 text-white/90 text-xs">
          <a
            href={image.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-white/10 hover:bg-white/20 transition-colors whitespace-nowrap"
          >
            打开原图
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭预览"
            className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-white/10 hover:bg-white/20 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <img
          src={displayUrl}
          alt={image.alt}
          referrerPolicy="no-referrer"
          className="max-w-full max-h-[82vh] object-contain rounded-md"
        />
      </div>
    </div>
  );
}

interface JsonInspectorModalProps {
  title: string;
  endpoint?: string;
  data: unknown;
  onClose: () => void;
}

export function JsonInspectorModal({
  title,
  endpoint,
  data,
  onClose,
}: JsonInspectorModalProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!data) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [data, onClose]);

  if (!data) return null;

  const formatted = JSON.stringify(data, null, 2);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formatted);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[85vh] bg-white border border-[#E6E6E2] rounded-xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E6E6E2] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-semibold text-[15px] text-[#111110] truncate">{title}</h2>
            {endpoint && (
              <p className="text-[12px] font-mono text-[#6B6B66] truncate mt-0.5">{endpoint}</p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-md border border-[#E6E6E2] bg-[#FAFAFA] hover:bg-[#F0F0EC] text-[#111110] transition-colors whitespace-nowrap cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#1E3A8A]" aria-hidden="true" />
                  已复制 JSON
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  复制 JSON
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭窗口"
              className="inline-flex items-center justify-center w-8 h-8 rounded-md hover:bg-[#F0F0EC] text-[#5C5C58] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="overflow-auto p-5 bg-[#F7F7F5] flex-1">
          <pre className="text-[12px] leading-[1.6] font-mono text-[#1E1E1C] whitespace-pre overflow-x-auto">
            {formatted}
          </pre>
        </div>
      </div>
    </div>
  );
}
