import { useId } from 'react';
import { cn } from '../lib/cn';

export function LogoMark({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 32 32" className={cn('h-8 w-8', className)} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#9878ff" />
          <stop offset="0.55" stopColor="#6a45f5" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id})`} />
      <path
        d="M6.5 11.5V9A2.5 2.5 0 0 1 9 6.5h2.5"
        fill="none"
        stroke="white"
        strokeWidth="2.2"
        strokeLinecap="round"
        opacity="0.92"
      />
      <path
        d="M25.5 20.5V23a2.5 2.5 0 0 1-2.5 2.5h-2.5"
        fill="none"
        stroke="white"
        strokeWidth="2.2"
        strokeLinecap="round"
        opacity="0.92"
      />
      <path d="M13 11.3 21.4 16 13 20.7V11.3Z" fill="white" />
    </svg>
  );
}

export function Logo({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark className={compact ? 'h-7 w-7' : 'h-8 w-8'} />
      <span className="font-display text-[19px] font-bold tracking-tight text-white">
        Clip<span className="text-brand-300">Forge</span>
      </span>
    </span>
  );
}
