import { Globe, Upload } from 'lucide-react';
import { cn } from '../lib/cn';
import type { Platform } from '../lib/types';

export function YouTubeGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M23.5 6.2a3 3 0 0 0-2.12-2.12C19.5 3.55 12 3.55 12 3.55s-7.5 0-9.38.53A3 3 0 0 0 .5 6.2 31.3 31.3 0 0 0 0 12a31.3 31.3 0 0 0 .5 5.8 3 3 0 0 0 2.12 2.12c1.88.53 9.38.53 9.38.53s7.5 0 9.38-.53a3 3 0 0 0 2.12-2.12A31.3 31.3 0 0 0 24 12a31.3 31.3 0 0 0-.5-5.8ZM9.55 15.57V8.43L15.82 12l-6.27 3.57Z" />
    </svg>
  );
}

export function KickGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <rect x="2" y="2" width="7" height="20" rx="0.6" />
      <rect x="15" y="2" width="7" height="7" rx="0.6" />
      <rect x="9" y="8.5" width="6" height="7" rx="0.5" />
      <rect x="15" y="15" width="7" height="7" rx="0.6" />
    </svg>
  );
}

export function PlatformIcon({ platform, className }: { platform: Platform; className?: string }) {
  if (platform === 'youtube') {
    return (
      <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-rose-400/20 bg-rose-500/10 text-[#ff5b5b]', className)}>
        <YouTubeGlyph className="h-[18px] w-[18px]" />
      </span>
    );
  }
  if (platform === 'kick') {
    return (
      <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-lime-400/20 bg-lime-500/10 text-[#53fc18]', className)}>
        <KickGlyph className="h-[17px] w-[17px]" />
      </span>
    );
  }
  if (platform === 'upload') {
    return (
      <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-cyan-400/20 bg-cyan-500/10 text-cyan-300', className)}>
        <Upload className="h-[17px] w-[17px]" />
      </span>
    );
  }
  return (
    <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-brand-400/20 bg-brand-500/10 text-brand-300', className)}>
      <Globe className="h-[17px] w-[17px]" />
    </span>
  );
}

export const PLATFORM_TEXT_COLOR: Record<Platform, string> = {
  youtube: 'text-[#ff6b6b]',
  kick: 'text-[#53fc18]',
  upload: 'text-cyan-300',
  url: 'text-brand-300',
};
