import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { AppError } from '../lib/errors';
import { log } from '../lib/logger';
import type { KickChannelInfo, KickVodSummary, SourceRecord } from '../types';
import { probeMedia } from './ffmpeg';

const gunzip = promisify(zlib.gunzip);
const inflate = promisify(zlib.inflate);
const inflateRaw = promisify(zlib.inflateRaw);
const brotliDecompress = promisify(zlib.brotliDecompress);

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const KICK_BASE = 'https://kick.com';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-zA-Z0-9_]{1,64}$/;

interface KickChannelResponse {
  id?: number;
  slug?: string;
  playback_url?: string | null;
  followers_count?: number | string;
  user?: { username?: string; profile_pic?: string | null };
  livestream?: {
    session_title?: string;
    viewer_count?: number;
    thumbnail?: { url?: string } | string | null;
    is_live?: boolean;
  } | null;
}

interface KickVideoItem {
  session_title?: string;
  is_live?: boolean;
  duration?: number;
  created_at?: string;
  views?: number;
  thumbnail?: { src?: string } | string | null;
  video?: {
    uuid?: string;
    is_private?: boolean;
    status?: string;
  } | null;
}

interface CacheEntry<T> {
  expires: number;
  value: T;
}

const channelCache = new Map<string, CacheEntry<KickChannelResponse>>();
const videosCache = new Map<string, CacheEntry<KickVodSummary[]>>();
const mediaCache = new Map<string, CacheEntry<string>>();

function readCache<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (entry.expires < Date.now()) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

function writeCache<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number): void {
  map.set(key, { expires: Date.now() + ttlMs, value });
}

function assertSlug(slug: string): void {
  if (!SLUG_RE.test(slug)) {
    throw new AppError(400, 'INVALID_KICK_CHANNEL', 'That Kick channel name is not valid.');
  }
}

function mapKickHttpError(status: number, context: string): AppError {
  if (status === 404) {
    return new AppError(404, 'KICK_NOT_FOUND', `Kick ${context} was not found.`, 'Check the channel or VOD link and try again.');
  }
  if (status === 403 || status === 401) {
    return new AppError(
      403,
      'KICK_BLOCKED',
      `Kick refused the ${context} request (HTTP ${status}).`,
      'Kick uses Cloudflare protection and may block datacenter IPs. Retry later, or use Import → From URL with the HLS link, or upload the VOD file.',
    );
  }
  if (status === 429) {
    return new AppError(429, 'KICK_RATE_LIMITED', 'Kick is rate-limiting this server.', 'Wait a minute and try again.');
  }
  return new AppError(502, 'KICK_API_ERROR', `Kick returned an unexpected error (HTTP ${status}) while loading the ${context}.`);
}

interface KickHttpResponse {
  ok: boolean;
  status: number;
  url: string;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

function requestKickOnce(
  target: URL,
  accept: string,
  timeoutMs: number,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  const transport = target.protocol === 'http:' ? http : https;
  return new Promise((resolve, reject) => {
    const request = transport.request(
      target,
      {
        method: 'GET',
        headers: {
          'User-Agent': UA,
          Accept: accept,
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept-Encoding': 'gzip, deflate, br',
          Referer: `${KICK_BASE}/`,
          Origin: KICK_BASE,
        },
        signal: AbortSignal.timeout(timeoutMs),
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks),
          });
        });
        response.on('error', reject);
      },
    );
    request.on('error', reject);
    request.end();
  });
}

async function decodeKickBody(body: Buffer, encoding: string | undefined): Promise<Buffer> {
  const value = (encoding || '').toLowerCase().trim();
  if (!value || value === 'identity') return body;
  if (value === 'gzip' || value === 'x-gzip') return gunzip(body);
  if (value === 'deflate') {
    try {
      return await inflate(body);
    } catch {
      return inflateRaw(body);
    }
  }
  if (value === 'br') return brotliDecompress(body);
  return body;
}

async function requestKick(url: string, accept: string, timeoutMs: number, redirects = 0): Promise<KickHttpResponse> {
  const target = new URL(url);
  if (target.protocol !== 'https:' && target.protocol !== 'http:') {
    throw new Error('Unsupported Kick URL protocol.');
  }
  const { status, headers, body } = await requestKickOnce(target, accept, timeoutMs);
  const location = headers.location;
  if (location && [301, 302, 303, 307, 308].includes(status) && redirects < 5) {
    return requestKick(new URL(location, target).toString(), accept, timeoutMs, redirects + 1);
  }
  const contentEncoding = Array.isArray(headers['content-encoding'])
    ? headers['content-encoding'][0]
    : headers['content-encoding'];
  const text = (await decodeKickBody(body, contentEncoding)).toString('utf8');
  return {
    ok: status >= 200 && status < 300,
    status,
    url: target.toString(),
    text: async () => text,
    json: async () => JSON.parse(text) as unknown,
  };
}

// Kick's edge security layer rejects Node's built-in fetch (undici) client
// with HTTP 403 "Request blocked by security policy", even when the same
// request succeeds from curl or a browser. Use Node's native http/https client
// for Kick requests instead of global fetch.
async function kickFetch(url: string, accept: string, timeoutMs = 25000): Promise<KickHttpResponse> {
  try {
    return await requestKick(url, accept, timeoutMs);
  } catch (error) {
    const name = (error as Error)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new AppError(504, 'KICK_TIMEOUT', 'Kick did not respond in time.', 'Try again in a moment.');
    }
    throw new AppError(502, 'KICK_UNREACHABLE', 'Kick could not be reached from the server.');
  }
}

export async function checkKickReachability(
  timeoutMs = 8000,
): Promise<{ ok: boolean; status?: number }> {
  try {
    const response = await kickFetch(`${KICK_BASE}/api/v2/channels/xqc`, 'application/json', timeoutMs);
    await response.text();
    return { ok: response.ok, status: response.status };
  } catch {
    return { ok: false };
  }
}

async function fetchChannelRaw(slug: string, useCache = true): Promise<KickChannelResponse> {
  assertSlug(slug);
  const key = slug.toLowerCase();
  if (useCache) {
    const cached = readCache(channelCache, key);
    if (cached) return cached;
  }
  const response = await kickFetch(
    `${KICK_BASE}/api/v2/channels/${encodeURIComponent(slug)}`,
    'application/json',
    20000,
  );
  if (!response.ok) throw mapKickHttpError(response.status, 'channel');
  const payload = (await response.json().catch(() => null)) as KickChannelResponse | null;
  if (!payload) {
    throw new AppError(502, 'KICK_BAD_RESPONSE', 'Kick returned an unreadable channel response.');
  }
  writeCache(channelCache, key, payload, 60_000);
  return payload;
}

export interface KickChannelResult {
  info: KickChannelInfo;
  playbackUrl?: string;
}

function toChannelInfo(raw: KickChannelResponse, slug: string): KickChannelInfo {
  const live = raw.livestream ?? null;
  const liveThumb =
    typeof live?.thumbnail === 'string' ? live.thumbnail : live?.thumbnail?.url ?? undefined;
  return {
    slug: raw.slug || slug,
    displayName: raw.user?.username || raw.slug || slug,
    avatar: raw.user?.profile_pic ?? undefined,
    followers: raw.followers_count !== undefined ? Number(raw.followers_count) || undefined : undefined,
    isLive: Boolean(live),
    liveTitle: live?.session_title || undefined,
    viewerCount: live?.viewer_count,
    thumbnail:
      liveThumb ||
      (raw.id ? `https://web.kick.com/api/v1/channels/${raw.id}/thumbnail.jpeg?height=720` : undefined),
    channelUrl: `${KICK_BASE}/${raw.slug || slug}`,
  };
}

export async function getKickChannel(slug: string, useCache = true): Promise<KickChannelResult> {
  const raw = await fetchChannelRaw(slug, useCache);
  return {
    info: toChannelInfo(raw, slug),
    playbackUrl: raw.playback_url || undefined,
  };
}

export async function getKickVods(slug: string): Promise<KickVodSummary[]> {
  assertSlug(slug);
  const key = slug.toLowerCase();
  const cached = readCache(videosCache, key);
  if (cached) return cached;

  const response = await kickFetch(
    `${KICK_BASE}/api/v2/channels/${encodeURIComponent(slug)}/videos?cursor=0&sort=date&time=all`,
    'application/json',
    20000,
  );
  if (!response.ok) throw mapKickHttpError(response.status, 'VOD list');
  const payload = (await response.json().catch(() => null)) as unknown;
  const items = Array.isArray(payload) ? (payload as KickVideoItem[]) : [];

  const vods: KickVodSummary[] = [];
  for (const item of items) {
    const uuid = item.video?.uuid;
    if (!uuid || !UUID_RE.test(uuid)) continue;
    if (item.is_live) continue;
    if (item.video?.is_private) continue;
    if (item.video?.status && item.video.status !== 'public') continue;
    const durationMs = Number(item.duration ?? 0);
    const duration = Number.isFinite(durationMs) ? Math.round(durationMs / 1000) : 0;
    if (duration <= 0) continue;
    const thumb =
      item.thumbnail && typeof item.thumbnail === 'object' ? item.thumbnail.src ?? undefined : undefined;
    vods.push({
      uuid,
      title: (item.session_title || 'Untitled stream').trim().slice(0, 200),
      thumbnail: thumb,
      duration,
      createdAt: item.created_at || new Date().toISOString(),
      views: Number(item.views ?? 0) || 0,
      url: `${KICK_BASE}/${slug}/videos/${uuid}`,
    });
  }
  vods.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const limited = vods.slice(0, 30);
  writeCache(videosCache, key, limited, 120_000);
  return limited;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

function extractMeta(html: string, property: string): string | undefined {
  const pattern = new RegExp(
    `<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']+)["']`,
    'i',
  );
  const match = html.match(pattern);
  return match ? decodeEntities(match[1]).trim() : undefined;
}

function extractM3u8(html: string): string | undefined {
  const normalized = html.replace(/\\\//g, '/').replace(/\\u002F/gi, '/');
  const matches = normalized.match(/https:\/\/[^"'\s\\<>]+?\.m3u8(?:\?[^"'\s\\<>]*)?/g) ?? [];
  const cleaned = matches
    .map((value) => value.replace(/[),;]+$/, ''))
    .filter((value) => value.startsWith('https://'));
  return cleaned.find((value) => value.includes('master.m3u8')) ?? cleaned[0];
}

function cleanTitle(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value
    .replace(/\s*[|\-–]\s*Kick(?:\.com)?\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || undefined;
}

function pageSlug(finalUrl: string): string | undefined {
  try {
    const parts = new URL(finalUrl).pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && parts[1] === 'videos' && SLUG_RE.test(parts[0])) return parts[0];
    if (parts.length >= 1 && SLUG_RE.test(parts[0]) && parts[0] !== 'video' && parts[0] !== 'videos') {
      return parts[0];
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export interface KickVodResult {
  source: SourceRecord;
}

export async function resolveKickVod(slug: string, uuid: string): Promise<KickVodResult> {
  if (!UUID_RE.test(uuid)) {
    throw new AppError(400, 'INVALID_KICK_VOD', 'That Kick VOD ID is not valid.');
  }
  if (slug) assertSlug(slug);

  const cacheKey = `${slug || 'unknown'}:${uuid}`;
  let mediaUrl = readCache(mediaCache, cacheKey) ?? undefined;
  let finalUrl = '';
  let html = '';

  if (!mediaUrl) {
    const pageUrl = slug ? `${KICK_BASE}/${slug}/videos/${uuid}` : `${KICK_BASE}/video/${uuid}`;
    const response = await kickFetch(pageUrl, 'text/html,application/xhtml+xml', 30000);
    if (!response.ok) throw mapKickHttpError(response.status, 'VOD page');
    finalUrl = response.url || pageUrl;
    html = await response.text();
    mediaUrl = extractM3u8(html);
    if (!mediaUrl) {
      const lower = html.toLowerCase();
      if (lower.includes('video not found') || lower.includes('page not found') || lower.includes('404')) {
        throw new AppError(404, 'KICK_VOD_UNAVAILABLE', 'This Kick VOD is unavailable or has been removed.');
      }
      throw new AppError(
        422,
        'KICK_MEDIA_UNAVAILABLE',
        'Kick did not expose a playable HLS stream for this VOD.',
        'Kick\'s VOD delivery changes frequently. Open the VOD in your browser, copy the master.m3u8 request URL from DevTools → Network, and use Import → From URL. You can also upload the recording.',
      );
    }
    writeCache(mediaCache, cacheKey, mediaUrl, 20 * 60_000);
  }

  if (!slug && finalUrl) slug = pageSlug(finalUrl) || '';

  let vods: KickVodSummary[] = [];
  let channelInfo: KickChannelInfo | null = null;
  if (slug) {
    const [vodsResult, channelResult] = await Promise.allSettled([getKickVods(slug), getKickChannel(slug)]);
    if (vodsResult.status === 'fulfilled') vods = vodsResult.value;
    if (channelResult.status === 'fulfilled') channelInfo = channelResult.value.info;
  }
  const meta = vods.find((item) => item.uuid.toLowerCase() === uuid.toLowerCase());

  const ogTitle = cleanTitle(extractMeta(html, 'og:title'));
  const title = (meta?.title || ogTitle || `Kick VOD ${uuid.slice(0, 8)}`).slice(0, 200);
  const ogImage = extractMeta(html, 'og:image');
  const thumbnail = meta?.thumbnail || ogImage || channelInfo?.thumbnail;
  const author = channelInfo?.displayName || slug || 'Kick';

  // Probing validates that the HLS stream is actually readable by the renderer and
  // gives us authoritative dimensions and timeline duration.
  let probe;
  try {
    probe = await probeMedia(mediaUrl, { isUrl: true, timeoutMs: 30000 });
  } catch (error) {
    log.warn(`Kick VOD probe failed for ${slug || 'unknown'}/${uuid}: ${(error as Error).message}`);
    if (error instanceof AppError) {
      throw new AppError(
        error.status === 504 ? 504 : 422,
        'KICK_MEDIA_UNREADABLE',
        'Kick returned a playback URL, but the stream could not be read by the server.',
        'The stream may be region-locked, expired, or blocked from this server. Try again, use Import → From URL with a fresh master.m3u8 URL, or upload the VOD file.',
      );
    }
    throw error;
  }

  const duration = Math.round(probe.duration || meta?.duration || 0);
  if (duration <= 0) {
    throw new AppError(
      422,
      'KICK_MEDIA_UNREADABLE',
      'The Kick VOD duration could not be determined.',
      'Try again, or upload the VOD recording.',
    );
  }

  const warnings: string[] = [];
  if (!meta) {
    warnings.push('Kick metadata was incomplete for this VOD; title and thumbnail were read from the public page.');
  }

  const source: SourceRecord = {
    id: crypto.randomUUID(),
    platform: 'kick',
    sourceType: 'vod',
    title,
    author,
    authorUrl: slug ? `${KICK_BASE}/${slug}` : undefined,
    thumbnail,
    duration,
    width: probe.width,
    height: probe.height,
    pageUrl: slug ? `${KICK_BASE}/${slug}/videos/${uuid}` : `${KICK_BASE}/video/${uuid}`,
    platformId: slug || undefined,
    previewKind: 'hls',
    mediaUrl,
    isLive: false,
    clipEnabled: true,
    warnings,
    createdAt: new Date().toISOString(),
  };
  return { source };
}

export async function createKickLiveSource(slug: string): Promise<SourceRecord> {
  assertSlug(slug);
  const channel = await getKickChannel(slug, false);
  if (!channel.info.isLive || !channel.playbackUrl) {
    throw new AppError(
      409,
      'KICK_NOT_LIVE',
      `${channel.info.displayName} is not live right now.`,
      'Pick one of the recent VODs instead, or come back when the stream is live.',
    );
  }
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    platform: 'kick',
    sourceType: 'live',
    title: (channel.info.liveTitle || `${channel.info.displayName} live`).slice(0, 200),
    author: channel.info.displayName,
    authorUrl: channel.info.channelUrl,
    thumbnail: channel.info.thumbnail,
    duration: 0,
    width: 1920,
    height: 1080,
    pageUrl: channel.info.channelUrl,
    platformId: channel.info.slug,
    previewKind: 'hls',
    mediaUrl: channel.playbackUrl,
    isLive: true,
    clipEnabled: true,
    warnings: [
      'Live capture records the next N seconds in real time. Clips start from the moment the render begins.',
    ],
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
    liveRefreshedAt: new Date(now).toISOString(),
  };
}

/** Refreshes the signed playback URL of a Kick live source. */
export async function refreshKickLiveSource(source: SourceRecord): Promise<void> {
  if (!source.platformId) {
    throw new AppError(410, 'KICK_LIVE_EXPIRED', 'The live playback link has expired. Resolve the channel again.');
  }
  const channel = await getKickChannel(source.platformId, false);
  if (!channel.info.isLive || !channel.playbackUrl) {
    throw new AppError(410, 'KICK_LIVE_ENDED', 'This Kick stream has ended.', 'Reload the channel to clip from the saved VOD.');
  }
  const now = Date.now();
  source.mediaUrl = channel.playbackUrl;
  source.title = (channel.info.liveTitle || source.title).slice(0, 200);
  source.thumbnail = channel.info.thumbnail || source.thumbnail;
  source.liveRefreshedAt = new Date(now).toISOString();
  source.expiresAt = new Date(now + 2 * 60 * 60 * 1000).toISOString();
}
