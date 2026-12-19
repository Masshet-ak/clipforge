import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import { AppError } from '../lib/errors';
import { log } from '../lib/logger';
import { assertSafeMediaUrl } from '../lib/net';
import { extractYouTubeId, parseHttpUrl, parseKickUrl } from '../lib/urls';
import type {
  KickChannelInfo,
  KickVodSummary,
  Platform,
  PublicSource,
  SourceRecord,
  SourceType,
} from '../types';
import { extractPoster, probeMedia } from './ffmpeg';
import {
  createKickLiveSource,
  getKickChannel,
  getKickVods,
  refreshKickLiveSource,
  resolveKickVod,
} from './kick';
import {
  readJsonFile,
  resolveInside,
  storagePaths,
  writeJsonFile,
} from './storage';
import { resolveYouTube } from './youtube';

const sources = new Map<string, SourceRecord>();
let persistChain: Promise<void> = Promise.resolve();

export function initSources(): void {
  sources.clear();
  const data = readJsonFile<{ sources?: SourceRecord[] }>(storagePaths.sourcesFile, { sources: [] });
  for (const source of data.sources ?? []) {
    if (!source || !source.id || source.isLive) continue;
    if (source.localPath && !fs.existsSync(source.localPath)) continue;
    sources.set(source.id, source);
  }
  log.info(`Loaded ${sources.size} cached source(s).`);
}

function persistSources(): Promise<void> {
  persistChain = persistChain
    .then(async () => {
      const payload = Array.from(sources.values()).filter((source) => !source.isLive);
      await writeJsonFile(storagePaths.sourcesFile, { sources: payload });
    })
    .catch((error) => {
      log.error(`Failed to persist sources: ${(error as Error).message}`);
    });
  return persistChain;
}

export function sourceToPublic(source: SourceRecord): PublicSource {
  const previewUrl =
    source.previewKind === 'youtube' ? undefined : `/api/sources/${source.id}/media`;
  return {
    id: source.id,
    platform: source.platform,
    sourceType: source.sourceType,
    title: source.title,
    author: source.author,
    authorUrl: source.authorUrl,
    thumbnail: source.thumbnail,
    duration: source.duration,
    width: source.width,
    height: source.height,
    pageUrl: source.pageUrl,
    youtubeId: source.youtubeId,
    embeddable: source.embeddable,
    previewKind: source.previewKind,
    previewUrl,
    posterUrl: source.posterFile ? `/api/sources/${source.id}/poster` : undefined,
    isLive: source.isLive,
    clipEnabled: source.clipEnabled,
    warnings: source.warnings ?? [],
    createdAt: source.createdAt,
    expiresAt: source.expiresAt,
    sizeBytes: source.sizeBytes,
    originalName: source.originalName,
  };
}

export function getSource(id: string): SourceRecord | undefined {
  return sources.get(id);
}

export function requireSource(id: string): SourceRecord {
  const source = sources.get(id);
  if (!source) {
    throw new AppError(404, 'SOURCE_NOT_FOUND', 'That source is no longer available.', 'Resolve the link or upload the file again.');
  }
  return source;
}

export function listSources(): SourceRecord[] {
  return Array.from(sources.values());
}

export async function addSource(source: SourceRecord): Promise<SourceRecord> {
  sources.set(source.id, source);
  if (!source.isLive) await persistSources();
  return source;
}

export async function deleteSource(id: string): Promise<boolean> {
  const source = sources.get(id);
  if (!source) return false;
  sources.delete(id);
  if (source.localPath) await fsp.rm(source.localPath, { force: true }).catch(() => {});
  if (source.posterFile) {
    await fsp.rm(resolveInside(storagePaths.posters, source.posterFile), { force: true }).catch(() => {});
  }
  if (!source.isLive) await persistSources();
  return true;
}

export function isSourceInUse(id: string, isActive: (sourceId: string) => boolean): boolean {
  return isActive(id);
}

export async function cleanupSources(isActive: (sourceId: string) => boolean): Promise<number> {
  const now = Date.now();
  let removed = 0;
  for (const source of Array.from(sources.values())) {
    const expiredLive = source.isLive && source.expiresAt && Date.parse(source.expiresAt) < now;
    const stale = !source.isLive && now - Date.parse(source.createdAt) > config.sourceTtlMs;
    const missingLocal = Boolean(source.localPath && !fs.existsSync(source.localPath));
    if (!expiredLive && !stale && !missingLocal) continue;
    if (source.isLive || isActive(source.id)) continue;
    await deleteSource(source.id);
    removed += 1;
  }
  return removed;
}

export async function deleteSourcesExcept(activeIds: Set<string>): Promise<number> {
  let removed = 0;
  for (const source of Array.from(sources.values())) {
    if (activeIds.has(source.id)) continue;
    await deleteSource(source.id);
    removed += 1;
  }
  return removed;
}

export type ResolveResult =
  | { kind: 'source'; source: PublicSource }
  | { kind: 'channel'; channel: KickChannelInfo; vods: KickVodSummary[] };

function cleanFileTitle(name: string): string {
  const base = name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (base || 'Uploaded recording').slice(0, 120);
}

export async function resolveInput(rawUrl: string): Promise<ResolveResult> {
  const input = rawUrl.trim();
  if (!input || input.length > 2048) {
    throw new AppError(400, 'INVALID_URL', 'Paste a valid video link.');
  }

  const youtubeId = extractYouTubeId(input);
  if (youtubeId) {
    const source = await resolveYouTube(youtubeId, input);
    await addSource(source);
    return { kind: 'source', source: sourceToPublic(source) };
  }

  const kick = parseKickUrl(input);
  if (kick) {
    if (kick.kind === 'clip') {
      throw new AppError(
        422,
        'KICK_CLIP_LINK',
        'That is a Kick clip link, not a VOD or channel link.',
        'Paste the channel URL (kick.com/channel) to browse recent VODs, or a VOD link (kick.com/channel/videos/…).',
      );
    }
    if (kick.kind === 'vod') {
      const { source } = await resolveKickVod(kick.slug, kick.uuid);
      await addSource(source);
      return { kind: 'source', source: sourceToPublic(source) };
    }
    const [channelResult, vodsResult] = await Promise.allSettled([
      getKickChannel(kick.slug),
      getKickVods(kick.slug),
    ]);
    if (channelResult.status === 'rejected') {
      throw channelResult.reason;
    }
    let vods: KickVodSummary[] = [];
    if (vodsResult.status === 'fulfilled') {
      vods = vodsResult.value;
    } else {
      log.warn(`Kick VOD list failed for ${kick.slug}: ${(vodsResult.reason as Error)?.message}`);
    }
    return { kind: 'channel', channel: channelResult.value.info, vods };
  }

  const parsed = parseHttpUrl(input);
  if (parsed) {
    if (!config.allowDirectUrl) {
      throw new AppError(403, 'DIRECT_URL_DISABLED', 'Direct URL imports are disabled on this server.');
    }
    return { kind: 'source', source: await resolveDirectUrl(parsed) };
  }

  throw new AppError(
    400,
    'UNSUPPORTED_URL',
    'That link is not a supported YouTube or Kick URL.',
    'Supported inputs: YouTube watch/shorts/live links, Kick channel or VOD links, and direct MP4/HLS URLs.',
  );
}

export async function resolveDirectUrl(parsed: URL): Promise<PublicSource> {
  const safeUrl = await assertSafeMediaUrl(parsed.toString());
  const mediaUrl = safeUrl.toString();

  let probe;
  try {
    probe = await probeMedia(mediaUrl, {
      isUrl: true,
      allowedLiveTimeout: true,
      timeoutMs: 30000,
    });
  } catch (error) {
    if (error instanceof AppError) {
      throw new AppError(
        error.status,
        error.code,
        error.message,
        error.hint ?? 'Make sure the URL points directly to a video file or HLS playlist. Upload the file if the host blocks server access.',
      );
    }
    throw error;
  }

  const isHls = probe.formatName.includes('hls') || /\.m3u8$/i.test(safeUrl.pathname);
  const isLive = probe.duration <= 0;
  if (isLive && !isHls) {
    throw new AppError(
      422,
      'INVALID_MEDIA',
      'The direct URL did not report a usable video duration.',
      'Point the URL directly at an MP4/WebM file or an HLS playlist, or upload the file.',
    );
  }

  const segments = safeUrl.pathname.split('/').filter(Boolean);
  const lastSegment = segments[segments.length - 1] || safeUrl.hostname;
  let title = lastSegment;
  try {
    title = decodeURIComponent(lastSegment);
  } catch {
    /* keep raw segment */
  }
  title = cleanFileTitle(title);

  const source: SourceRecord = {
    id: crypto.randomUUID(),
    platform: 'url',
    sourceType: isLive ? 'live' : 'vod',
    title,
    author: safeUrl.hostname.replace(/^www\./, ''),
    duration: isLive ? 0 : probe.duration,
    width: probe.width,
    height: probe.height,
    pageUrl: mediaUrl,
    previewKind: isHls ? 'hls' : 'file',
    mediaUrl,
    isLive,
    clipEnabled: true,
    warnings: isLive
      ? ['This is a live stream. Live capture records the next N seconds in real time.']
      : [],
    createdAt: new Date().toISOString(),
  };
  await addSource(source);
  return sourceToPublic(source);
}

export interface UploadInput {
  tempPath: string;
  originalName: string;
  extension: string;
}

export async function createUploadSource(input: UploadInput): Promise<PublicSource> {
  const ext = input.extension.toLowerCase().replace(/[^a-z0-9.]/g, '') || '.mp4';

  let probe;
  try {
    probe = await probeMedia(input.tempPath, { timeoutMs: 30000 });
  } catch (error) {
    await fsp.rm(input.tempPath, { force: true }).catch(() => {});
    if (error instanceof AppError) {
      throw new AppError(422, 'INVALID_UPLOAD', `The uploaded file could not be read: ${error.message}`, 'Upload a valid MP4, MOV, MKV, WebM, or TS video.');
    }
    throw error;
  }

  if (probe.duration <= 0) {
    await fsp.rm(input.tempPath, { force: true }).catch(() => {});
    throw new AppError(422, 'INVALID_UPLOAD', 'The uploaded file has no usable duration.');
  }
  if (probe.duration > config.maxSourceSeconds) {
    await fsp.rm(input.tempPath, { force: true }).catch(() => {});
    const maxHours = (config.maxSourceSeconds / 3600).toFixed(1);
    throw new AppError(
      413,
      'SOURCE_TOO_LONG',
      `This recording is longer than the ${maxHours}-hour limit for a single source.`,
      'Trim the recording before uploading, or raise MAX_SOURCE_SECONDS on the server.',
    );
  }

  const id = crypto.randomUUID();
  const filename = `${id}${ext}`;
  const finalPath = resolveInside(storagePaths.uploads, filename);
  try {
    await fsp.rename(input.tempPath, finalPath);
  } catch {
    await fsp.copyFile(input.tempPath, finalPath);
    await fsp.rm(input.tempPath, { force: true }).catch(() => {});
  }
  const stat = await fsp.stat(finalPath);

  const posterFile = `${id}.jpg`;
  const posterOk = await extractPoster(
    finalPath,
    resolveInside(storagePaths.posters, posterFile),
    Math.min(1, probe.duration / 2),
  );

  const source: SourceRecord = {
    id,
    platform: 'upload',
    sourceType: 'file',
    title: cleanFileTitle(input.originalName),
    author: 'Local upload',
    posterFile: posterOk ? posterFile : undefined,
    duration: probe.duration,
    width: probe.width,
    height: probe.height,
    previewKind: 'file',
    localPath: finalPath,
    isLive: false,
    clipEnabled: true,
    warnings: [],
    createdAt: new Date().toISOString(),
    sizeBytes: stat.size,
    originalName: input.originalName,
  };
  await addSource(source);
  return sourceToPublic(source);
}

export type SourceMedia =
  | { type: 'file'; path: string; contentType: string }
  | { type: 'redirect'; url: string };

function contentTypeFor(file: string): string {
  const ext = path.extname(file).toLowerCase();
  switch (ext) {
    case '.webm':
      return 'video/webm';
    case '.mkv':
      return 'video/x-matroska';
    case '.ts':
    case '.mts':
    case '.m2ts':
      return 'video/mp2t';
    case '.mov':
      return 'video/quicktime';
    case '.avi':
      return 'video/x-msvideo';
    case '.mp4':
    case '.m4v':
    default:
      return 'video/mp4';
  }
}

export async function getSourceMedia(id: string): Promise<SourceMedia> {
  const source = requireSource(id);
  if (source.localPath) {
    if (!fs.existsSync(source.localPath)) {
      throw new AppError(404, 'SOURCE_FILE_MISSING', 'The uploaded source file is no longer on disk.');
    }
    return { type: 'file', path: source.localPath, contentType: contentTypeFor(source.localPath) };
  }
  if (source.mediaUrl) {
    if (source.isLive && source.platform === 'kick') {
      const last = source.liveRefreshedAt ? Date.parse(source.liveRefreshedAt) : 0;
      if (Date.now() - last > 5 * 60 * 1000) {
        try {
          await refreshKickLiveSource(source);
        } catch (error) {
          // If the stream ended, surface the error; network hiccups keep the previous URL.
          if (error instanceof AppError && error.code === 'KICK_LIVE_ENDED') throw error;
          log.warn(`Kick live refresh failed: ${(error as Error).message}`);
        }
      }
    }
    return { type: 'redirect', url: source.mediaUrl };
  }
  if (source.previewKind === 'youtube') {
    throw new AppError(409, 'YOUTUBE_PREVIEW_ONLY', 'YouTube sources use the embedded player rather than a media file.');
  }
  throw new AppError(404, 'SOURCE_MEDIA_MISSING', 'This source has no playable media.');
}

export function getSourcePosterPath(id: string): string | null {
  const source = sources.get(id);
  if (!source?.posterFile) return null;
  return resolveInside(storagePaths.posters, source.posterFile);
}

export function createKickLive(slug: string) {
  return createKickLiveSource(slug);
}

export type { Platform, SourceType };
