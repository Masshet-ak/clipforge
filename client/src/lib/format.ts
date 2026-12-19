import type { Aspect, Platform, Quality, SourceType } from './types';
import { OUTPUT_SIZES } from './crop';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Formats seconds as M:SS or H:MM:SS (with optional milliseconds/tenths). */
export function formatTimecode(seconds: number, options: { hours?: 'auto' | 'always'; decimals?: number } = {}): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const decimals = options.decimals ?? 0;
  const factor = 10 ** decimals;
  const totalUnits = Math.round(safe * factor);
  const whole = Math.floor(totalUnits / factor);
  const frac = totalUnits % factor;
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const fracText = decimals > 0 ? `.${String(frac).padStart(decimals, '0')}` : '';
  const showHours = options.hours === 'always' || hours > 0;
  if (showHours) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}${fracText}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}${fracText}`;
}

/** Parses "ss", "mm:ss", "hh:mm:ss" (optionally with decimals) into seconds. */
export function parseTimecode(input: string): number | null {
  const text = input.trim().replace(',', '.');
  if (!text) return null;
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(text)) return null;
  const parts = text.split(':').map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return null;
  let seconds = 0;
  for (const part of parts) seconds = seconds * 60 + part;
  return Math.max(0, Math.round(seconds * 1000) / 1000);
}

/** Editable representation used in the timestamp fields. */
export function toEditableTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const rounded = Math.round(safe * 100) / 100;
  return formatTimecode(rounded, { decimals: rounded % 1 === 0 ? 0 : 2 });
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${secs > 0 ? `${secs}s` : ''}`.trim();
  return `${secs}s`;
}

export function formatShortDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'Live';
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

export function formatPreciseDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const rounded = Math.round(seconds * 10) / 10;
  return `${formatTimecode(Math.floor(rounded), { hours: 'auto' })}${rounded % 1 ? `.${Math.round((rounded % 1) * 10)}` : ''}`;
}

export function formatBytes(bytes: number | undefined | null): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  const digits = value >= 100 || index === 0 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[index]}`;
}

export function formatCompactNumber(value: number | undefined | null): string {
  if (!value || !Number.isFinite(value)) return '0';
  if (value < 1000) return String(Math.round(value));
  if (value < 1_000_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}K`;
  return `${(value / 1_000_000).toFixed(1)}M`;
}

export function relativeTime(iso: string | undefined): string {
  if (!iso) return '';
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  const diff = Date.now() - time;
  const seconds = Math.round(diff / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatDate(iso: string | undefined): string {
  if (!iso) return '';
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${seconds % 60}s`;
}

export const PLATFORM_LABEL: Record<Platform, string> = {
  youtube: 'YouTube',
  kick: 'Kick',
  upload: 'Upload',
  url: 'Direct URL',
};

export const SOURCE_TYPE_LABEL: Record<SourceType, string> = {
  vod: 'VOD',
  live: 'Live',
  file: 'File',
};

export function aspectLabel(aspect: Aspect): string {
  if (aspect === '16:9') return 'Landscape';
  if (aspect === '9:16') return 'Vertical';
  return 'Square';
}

export function aspectRatioNumber(aspect: Aspect): number {
  if (aspect === '16:9') return 16 / 9;
  if (aspect === '9:16') return 9 / 16;
  return 1;
}

export function qualityLabel(aspect: Aspect, quality: Quality): string {
  const size = OUTPUT_SIZES[aspect][quality];
  return `${size.width}×${size.height}`;
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}
