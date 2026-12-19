export interface YouTubeRef {
  id: string;
  url: string;
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

export function extractYouTubeId(input: string): string | null {
  const raw = input.trim();
  if (YOUTUBE_ID.test(raw)) return raw;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '').replace(/^music\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0] || '';
    return YOUTUBE_ID.test(id) ? id : null;
  }
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;

  if (url.pathname === '/watch') {
    const id = url.searchParams.get('v') || '';
    return YOUTUBE_ID.test(id) ? id : null;
  }

  const parts = url.pathname.split('/').filter(Boolean);
  if (['shorts', 'live', 'embed', 'v'].includes(parts[0] || '') && parts[1]) {
    return YOUTUBE_ID.test(parts[1]) ? parts[1] : null;
  }
  return null;
}

export function isYouTubeUrl(input: string): boolean {
  return extractYouTubeId(input) !== null;
}

export function canonicalYouTubeUrl(id: string): string {
  return `https://www.youtube.com/watch?v=${id}`;
}

export type KickUrlInfo =
  | { kind: 'channel'; slug: string; url: string }
  | { kind: 'vod'; slug: string; uuid: string; url: string }
  | { kind: 'clip'; slug: string; clipId: string; url: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KICK_RESERVED = new Set([
  'api',
  'categories',
  'following',
  'login',
  'signup',
  'search',
  'settings',
  'video',
  'videos',
  'clips',
  'dashboard',
  'about',
  'terms',
  'privacy',
  'help',
  'browse',
  'subscriptions',
  'wallet',
  'store',
]);

export function parseKickUrl(input: string): KickUrlInfo | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 'kick.com' && host !== 'kick.com.') return null;

  const parts = url.pathname.split('/').filter(Boolean);
  const slug = (parts[0] || '').toLowerCase();
  if (!slug) return null;

  if (slug === 'video' && parts[1] && UUID.test(parts[1])) {
    return { kind: 'vod', slug: '', uuid: parts[1], url: url.toString() };
  }

  if (slug === 'videos' && parts[1] && UUID.test(parts[1])) {
    return { kind: 'vod', slug: '', uuid: parts[1], url: url.toString() };
  }

  if (parts[1] === 'videos' && parts[2] && UUID.test(parts[2])) {
    return { kind: 'vod', slug, uuid: parts[2], url: url.toString() };
  }

  if (parts[1] === 'clips' && parts[2]) {
    return { kind: 'clip', slug, clipId: parts[2], url: url.toString() };
  }

  const clipParam = url.searchParams.get('clip');
  if (clipParam) {
    return { kind: 'clip', slug, clipId: clipParam, url: url.toString() };
  }

  if (parts.length === 2 && parts[1].toLowerCase() === 'videos' && !KICK_RESERVED.has(slug)) {
    return { kind: 'channel', slug, url: url.toString() };
  }

  if (parts.length === 1 && !KICK_RESERVED.has(slug)) {
    return { kind: 'channel', slug, url: url.toString() };
  }

  return null;
}

export function isKickUrl(input: string): boolean {
  return parseKickUrl(input) !== null;
}

export function parseHttpUrl(input: string): URL | null {
  try {
    const url = new URL(input.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname) return null;
    return url;
  } catch {
    return null;
  }
}

export function hostnameOf(value: string): string {
  try {
    return new URL(value).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
