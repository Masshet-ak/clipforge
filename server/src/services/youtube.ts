import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import { AppError } from '../lib/errors';
import { execCapture, spawnProcess } from '../lib/exec';
import { log } from '../lib/logger';
import { canonicalYouTubeUrl } from '../lib/urls';
import type { SourceRecord } from '../types';
import { getTools } from './system';
import { getYoutubeCookiesFile } from './youtubeCookies';

interface YouTubeFields {
  title?: string;
  author?: string;
  authorUrl?: string;
  thumbnail?: string;
  duration?: number;
  isLive?: boolean;
  isUpcoming?: boolean;
  embeddable?: boolean;
  unavailable?: boolean;
}

interface ApiVideoItem {
  snippet?: {
    title?: string;
    channelTitle?: string;
    channelId?: string;
    liveBroadcastContent?: string;
    thumbnails?: Record<string, { url?: string }>;
  };
  contentDetails?: { duration?: string };
  status?: { embeddable?: boolean; privacyStatus?: string; uploadStatus?: string };
}

interface YtDlpFormat {
  width?: number | null;
  height?: number | null;
  vcodec?: string | null;
  ext?: string | null;
  tbr?: number | null;
  format_note?: string | null;
}

interface YtDlpInfo {
  title?: string;
  fulltitle?: string;
  channel?: string;
  uploader?: string;
  channel_url?: string;
  uploader_url?: string;
  thumbnail?: string;
  thumbnails?: Array<{ url?: string }>;
  duration?: number;
  width?: number | null;
  height?: number | null;
  is_live?: boolean;
  live_status?: string;
  playable_in_embed?: boolean;
  availability?: string;
  _has_drm?: boolean;
  has_drm?: boolean;
  formats?: YtDlpFormat[];
  webpage_url?: string;
  age_limit?: number;
}

const YTDLP_OK_AVAILABILITY = new Set(['public', 'unlisted', 'needs_auth', 'self_only', 'subscriber_only', 'premium_only', 'private']);

// yt-dlp needs a JavaScript runtime to solve YouTube's JS challenges. Without
// one, authenticated requests can return storyboards only ("Requested format
// is not available") even when formats are actually present. The server always
// runs on Node, so point yt-dlp at the exact Node binary running ClipForge
// (bundled runtime\node.exe in the portable app, system Node in a checkout).
export function ytDlpRuntimeArgs(): string[] {
  return ['--js-runtimes', `node:${process.execPath}`];
}

export function mapYtDlpError(raw: string): AppError {
  const text = raw.toLowerCase();
  if (text.includes('sign in to confirm') || text.includes('not a bot') || text.includes('confirm you')) {
    return new AppError(
      422,
      'YOUTUBE_BOT_CHECK',
      'YouTube asked this server to verify it is not a bot, so YouTube media cannot be fetched from this server.',
      'This normally happens on cloud/datacenter hosts such as Render. You can still preview the video here. To render clips, upload your own recording (Import → Upload), or run ClipForge on your own PC where YouTube allows the request.',
    );
  }
  if (text.includes('private video')) {
    return new AppError(422, 'YOUTUBE_PRIVATE', 'This YouTube video is private.', 'Only public or unlisted videos can be clipped.');
  }
  if (text.includes('members-only') || text.includes('join this channel') || text.includes('membership')) {
    return new AppError(
      422,
      'YOUTUBE_MEMBERS_ONLY',
      'This video is restricted to channel members.',
      'ClipForge does not bypass memberships or paywalls. Use content you have authorized access to.',
    );
  }
  if (text.includes('confirm your age') || text.includes('age-restricted') || text.includes('inappropriate for some users')) {
    return new AppError(
      422,
      'YOUTUBE_AGE_RESTRICTED',
      'This video is age-restricted and cannot be accessed without a signed-in account.',
      'ClipForge does not bypass access controls. Upload your own authorized recording instead.',
    );
  }
  if (text.includes('live event will begin') || text.includes('premieres in') || text.includes('upcoming')) {
    return new AppError(422, 'YOUTUBE_UPCOMING', 'This YouTube live event has not started yet.');
  }
  if (text.includes('not available in your country') || text.includes('geo restricted') || text.includes('geo-restricted')) {
    return new AppError(422, 'YOUTUBE_GEO_BLOCKED', 'This video is not available in the server\'s region.');
  }
  if (text.includes('video unavailable') || text.includes('has been removed') || text.includes('account associated with this video has been terminated') || text.includes('this video is no longer available')) {
    return new AppError(404, 'YOUTUBE_UNAVAILABLE', 'This YouTube video is unavailable.', 'Check the URL, or try resolving it again later.');
  }
  if (text.includes('requested format is not available')) {
    return new AppError(422, 'YOUTUBE_FORMAT_UNAVAILABLE', 'No compatible MP4 format was available for this video.');
  }
  if (text.includes('http error 429') || text.includes('too many requests')) {
    return new AppError(
      429,
      'YOUTUBE_RATE_LIMITED',
      'YouTube is rate-limiting requests right now (HTTP 429 Too Many Requests).',
      'Wait a few minutes and try again, or upload your own recording to avoid YouTube downloads for now.',
    );
  }
  if (
    text.includes('http error 403') ||
    text.includes('server returned 403') ||
    text.includes('403 forbidden')
  ) {
    return new AppError(
      422,
      'YOUTUBE_FORBIDDEN',
      'YouTube refused the media request (HTTP 403).',
      'This is usually temporary or IP-based. Retry the render, update YouTube cookies in Settings if you have cookies for an account you are authorized to use, or upload the recording.',
    );
  }
  if (
    text.includes('ffmpeg not found') ||
    text.includes('ffmpeg is not installed') ||
    text.includes('ffmpeg not installed') ||
    text.includes('ffprobe not found') ||
    text.includes('could not find ffmpeg') ||
    (text.includes('ffmpeg-location') && text.includes('does not exist')) ||
    (text.includes('ffmpeg') && text.includes('is not recognized'))
  ) {
    return new AppError(
      500,
      'FFMPEG_MISSING',
      'yt-dlp could not use FFmpeg on the server.',
      'Make sure FFmpeg is installed and available on PATH (or set FFMPEG_PATH).',
    );
  }
  if (text.includes('cookies') && (text.includes('could not') || text.includes('failed') || text.includes('does not look like'))) {
    return new AppError(
      422,
      'YOUTUBE_COOKIES_INVALID',
      'The configured cookies file could not be used.',
      'Update YouTube cookies in Settings → YouTube cookies (or check YTDLP_COOKIES_FILE on the server). Cookies are optional and only for accounts you are authorized to use.',
    );
  }
  if (text.includes('drm')) {
    return new AppError(422, 'DRM_PROTECTED', 'This video is DRM-protected and is not supported.', 'ClipForge never bypasses DRM.');
  }
  return new AppError(
    502,
    'YOUTUBE_MEDIA_FAILED',
    'YouTube media could not be downloaded by the server.',
    'Retry the render, upload your own recording, or update YouTube cookies in Settings if you have cookies for an account you are authorized to use.',
  );
}

function parseIsoDuration(value: string | undefined): number {
  if (!value) return 0;
  const match = value.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/);
  if (!match) return 0;
  return (
    Number(match[1] ?? 0) * 86400 +
    Number(match[2] ?? 0) * 3600 +
    Number(match[3] ?? 0) * 60 +
    Number(match[4] ?? 0)
  );
}

async function fetchFromDataApi(id: string): Promise<YouTubeFields> {
  const url = new URL('https://www.googleapis.com/youtube/v3/videos');
  url.searchParams.set('part', 'snippet,contentDetails,status');
  url.searchParams.set('id', id);
  url.searchParams.set('key', config.youtubeApiKey);

  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  } catch {
    throw new AppError(502, 'YOUTUBE_API_UNREACHABLE', 'The YouTube Data API could not be reached.');
  }
  const payload = (await response.json().catch(() => null)) as
    | { items?: ApiVideoItem[]; error?: { message?: string } }
    | null;
  if (!response.ok) {
    throw new AppError(
      response.status === 403 ? 403 : 502,
      'YOUTUBE_API_ERROR',
      response.status === 403
        ? 'The YouTube Data API key was rejected, restricted, or over quota.'
        : 'The YouTube Data API returned an error.',
    );
  }
  const item = payload?.items?.[0];
  if (!item) {
    throw new AppError(404, 'YOUTUBE_UNAVAILABLE', 'This YouTube video is unavailable or private.');
  }
  const snippet = item.snippet ?? {};
  const thumbs = snippet.thumbnails ?? {};
  const thumbnail =
    thumbs.maxres?.url || thumbs.standard?.url || thumbs.high?.url || thumbs.medium?.url || thumbs.default?.url;
  const liveState = snippet.liveBroadcastContent;
  const privacy = item.status?.privacyStatus;

  return {
    title: snippet.title,
    author: snippet.channelTitle,
    authorUrl: snippet.channelId ? `https://www.youtube.com/channel/${snippet.channelId}` : undefined,
    thumbnail,
    duration: parseIsoDuration(item.contentDetails?.duration),
    isLive: liveState === 'live',
    isUpcoming: liveState === 'upcoming',
    embeddable: item.status?.embeddable !== false,
    unavailable: privacy === 'private',
  };
}

function pickDimensions(info: YtDlpInfo, hintVertical: boolean): { width: number; height: number } {
  const candidates = (info.formats ?? []).filter((format) => {
    if (!format.width || !format.height) return false;
    if (format.vcodec === 'none') return false;
    return Math.max(format.width, format.height) <= 1920;
  });
  candidates.sort((a, b) => {
    const heightDiff = (b.height ?? 0) - (a.height ?? 0);
    if (heightDiff !== 0) return heightDiff;
    const mp4Diff = Number(b.ext === 'mp4') - Number(a.ext === 'mp4');
    if (mp4Diff !== 0) return mp4Diff;
    return (b.tbr ?? 0) - (a.tbr ?? 0);
  });
  const best = candidates[0];
  if (best?.width && best.height) return { width: best.width, height: best.height };
  if (info.width && info.height) return { width: info.width, height: info.height };
  return hintVertical ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
}

async function fetchFromYtDlp(id: string): Promise<YouTubeFields & { width: number; height: number }> {
  const tools = getTools();
  if (!tools.ytdlp.available || !tools.ytdlp.command) {
    throw new AppError(503, 'YTDLP_MISSING', 'yt-dlp is not installed on the server.');
  }
  const command = tools.ytdlp.command;
  const args = [
    ...command.prefixArgs,
    ...ytDlpRuntimeArgs(),
    '-J',
    '--no-playlist',
    '--no-warnings',
    '--skip-download',
    '--no-check-formats',
    canonicalYouTubeUrl(id),
  ];
  const cookiesFile = getYoutubeCookiesFile();
  if (cookiesFile) {
    args.push('--cookies', cookiesFile);
  }

  const result = await execCapture(command.cmd, args, {
    timeoutMs: 60000,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.code !== 0) {
    throw mapYtDlpError(`${result.stderr}\n${result.stdout}`);
  }
  const raw = result.stdout;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new AppError(502, 'YOUTUBE_BAD_RESPONSE', 'yt-dlp returned an unexpected metadata response.');
  }
  let info: YtDlpInfo;
  try {
    info = JSON.parse(raw.slice(start, end + 1)) as YtDlpInfo;
  } catch {
    throw new AppError(502, 'YOUTUBE_BAD_RESPONSE', 'yt-dlp metadata could not be parsed.');
  }

  if (info._has_drm || info.has_drm) {
    throw new AppError(422, 'DRM_PROTECTED', 'This video is DRM-protected and is not supported.');
  }
  const availability = info.availability ?? '';
  if (availability === 'private') {
    throw new AppError(422, 'YOUTUBE_PRIVATE', 'This YouTube video is private.');
  }
  if (availability === 'premium_only' || availability === 'subscriber_only' || availability === 'needs_auth') {
    throw new AppError(
      422,
      'YOUTUBE_MEMBERS_ONLY',
      'This video requires a paid or channel membership to view.',
      'ClipForge does not bypass paywalls or access controls.',
    );
  }

  const liveStatus = info.live_status ?? '';
  const thumbnails = info.thumbnails ?? [];
  return {
    title: info.fulltitle || info.title,
    author: info.channel || info.uploader,
    authorUrl: info.channel_url || info.uploader_url,
    thumbnail: info.thumbnail || thumbnails[thumbnails.length - 1]?.url,
    duration: typeof info.duration === 'number' ? Math.max(0, info.duration) : 0,
    isLive: Boolean(info.is_live) || liveStatus === 'is_live' || liveStatus === 'post_live',
    isUpcoming: liveStatus === 'is_upcoming',
    embeddable: info.playable_in_embed !== false,
    ...pickDimensions(info, false),
  };
}

async function fetchFromOEmbed(id: string): Promise<YouTubeFields> {
  const target = encodeURIComponent(canonicalYouTubeUrl(id));
  let response: Response;
  try {
    response = await fetch(`https://www.youtube.com/oembed?url=${target}&format=json`, {
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new AppError(502, 'YOUTUBE_UNREACHABLE', 'YouTube could not be reached from the server.');
  }
  if (!response.ok) {
    throw new AppError(
      404,
      'YOUTUBE_UNAVAILABLE',
      response.status === 401 || response.status === 403
        ? 'This YouTube video is private or restricted.'
        : 'This YouTube video could not be found.',
      'Double-check the link. Only public or unlisted videos can be resolved.',
    );
  }
  const data = (await response.json().catch(() => null)) as
    | { title?: string; author_name?: string; author_url?: string; thumbnail_url?: string }
    | null;
  if (!data?.title) {
    throw new AppError(502, 'YOUTUBE_BAD_RESPONSE', 'YouTube returned an unexpected metadata response.');
  }
  return {
    title: data.title,
    author: data.author_name || 'YouTube',
    authorUrl: data.author_url,
    thumbnail: data.thumbnail_url,
    embeddable: true,
  };
}

export async function resolveYouTube(id: string, originalUrl?: string): Promise<SourceRecord> {
  const hintVertical = Boolean(originalUrl && /\/shorts\//i.test(originalUrl));
  const warnings: string[] = [];
  const tools = getTools();
  const mediaEnabled = tools.ytdlp.available && config.youtubeMediaMode !== 'off';

  let apiMeta: YouTubeFields | null = null;
  let ytMeta: (YouTubeFields & { width: number; height: number }) | null = null;
  let oembedMeta: YouTubeFields | null = null;
  let ytError: AppError | null = null;
  let apiError: AppError | null = null;
  let oembedError: AppError | null = null;

  const tasks: Promise<void>[] = [];
  if (config.youtubeApiKey) {
    tasks.push(
      fetchFromDataApi(id)
        .then((value) => {
          apiMeta = value;
        })
        .catch((error: unknown) => {
          apiError = error instanceof AppError ? error : new AppError(502, 'YOUTUBE_API_ERROR', 'YouTube Data API lookup failed.');
          log.warn(`YouTube API lookup failed for ${id}: ${apiError.message}`);
        }),
    );
  }
  if (tools.ytdlp.available && config.youtubeMediaMode !== 'off') {
    tasks.push(
      fetchFromYtDlp(id)
        .then((value) => {
          ytMeta = value;
          ytError = null;
        })
        .catch((error: unknown) => {
          ytError =
            error instanceof AppError
              ? error
              : new AppError(502, 'YOUTUBE_MEDIA_FAILED', 'yt-dlp metadata lookup failed.');
          log.warn(`yt-dlp metadata failed for ${id}: ${ytError.code}`);
        }),
    );
  }
  await Promise.all(tasks);

  // oEmbed is fast and adds a reliable thumbnail/title fallback.
  if (!apiMeta && !ytMeta) {
    try {
      oembedMeta = await fetchFromOEmbed(id);
    } catch (error) {
      oembedError = error instanceof AppError ? error : new AppError(502, 'YOUTUBE_UNREACHABLE', 'YouTube could not be reached.');
    }
  }

  const api = apiMeta as YouTubeFields | null;
  const yt = ytMeta as (YouTubeFields & { width: number; height: number }) | null;
  const oembed = oembedMeta as YouTubeFields | null;

  const title = api?.title || yt?.title || oembed?.title;
  if (!title) {
    throw ytError ?? apiError ?? oembedError ?? new AppError(404, 'YOUTUBE_UNAVAILABLE', 'This YouTube video could not be resolved.');
  }
  if (api?.unavailable) {
    throw new AppError(422, 'YOUTUBE_PRIVATE', 'This YouTube video is private.');
  }

  const isLive = Boolean(api?.isLive ?? yt?.isLive ?? false);
  const isUpcoming = Boolean(api?.isUpcoming ?? yt?.isUpcoming ?? false);
  const embeddable = api?.embeddable ?? yt?.embeddable ?? true;
  const duration = isLive || isUpcoming ? 0 : api?.duration || yt?.duration || 0;
  const dimensions = yt
    ? { width: yt.width, height: yt.height }
    : hintVertical
      ? { width: 1080, height: 1920 }
      : { width: 1920, height: 1080 };

  let clipEnabled = mediaEnabled && !isLive && !isUpcoming;
  const disableReason: string[] = [];

  if (isLive) {
    clipEnabled = false;
    disableReason.push(
      'This YouTube stream is live. Live YouTube recording is not supported here — wait for the VOD after the stream ends, or upload a recording.',
    );
  }
  if (isUpcoming) {
    clipEnabled = false;
    disableReason.push('This YouTube premiere or live event has not started yet.');
  }
  if (config.youtubeMediaMode === 'off') {
    clipEnabled = false;
    disableReason.push(
      'Server-side YouTube media extraction is disabled (YOUTUBE_MEDIA_MODE=off). Upload your own recording to render clips.',
    );
  } else if (!tools.ytdlp.available) {
    clipEnabled = false;
    disableReason.push(
      'yt-dlp is not installed on this server, so YouTube media cannot be fetched. You can still preview with the YouTube player and use the embed workflow, or install yt-dlp and restart.',
    );
  } else if (ytError) {
    clipEnabled = false;
    const err = ytError as AppError;
    disableReason.push(`${err.message}${err.hint ? ` ${err.hint}` : ''}`);
  }
  if (!embeddable) {
    warnings.push('The uploader disabled embedding for this video, so the in-app YouTube preview may not play.');
  }
  if (!duration && clipEnabled) {
    warnings.push('The exact duration was not reported by YouTube. The editor will read it from the player.');
  }
  warnings.push(...disableReason);

  return {
    id: crypto.randomUUID(),
    platform: 'youtube',
    sourceType: isLive ? 'live' : 'vod',
    title: title.slice(0, 200),
    author: (api?.author || yt?.author || oembed?.author || 'YouTube').slice(0, 120),
    authorUrl: api?.authorUrl || yt?.authorUrl || oembed?.authorUrl,
    thumbnail: api?.thumbnail || yt?.thumbnail || oembed?.thumbnail,
    duration,
    width: dimensions.width,
    height: dimensions.height,
    pageUrl: canonicalYouTubeUrl(id),
    platformId: id,
    youtubeId: id,
    embeddable,
    previewKind: 'youtube',
    isLive,
    clipEnabled,
    warnings: Array.from(new Set(warnings)),
    createdAt: new Date().toISOString(),
  };
}

export async function downloadYouTubeSegment(
  source: SourceRecord,
  start: number,
  end: number,
  jobDir: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const tools = getTools();
  if (!tools.ytdlp.available || !tools.ytdlp.command) {
    throw new AppError(500, 'YTDLP_MISSING', 'yt-dlp is not installed on the server.');
  }
  if (!source.youtubeId) {
    throw new AppError(400, 'INVALID_SOURCE', 'This source has no YouTube video ID.');
  }
  if (config.youtubeMediaMode === 'off') {
    throw new AppError(403, 'YOUTUBE_MEDIA_DISABLED', 'Server-side YouTube media extraction is disabled.');
  }

  const command = tools.ytdlp.command;
  const args = [...command.prefixArgs, ...ytDlpRuntimeArgs()];
  const cookiesFile = getYoutubeCookiesFile();
  if (cookiesFile) {
    args.push('--cookies', cookiesFile);
  }
  if (path.isAbsolute(config.ffmpegPath) || /[\\/]/.test(config.ffmpegPath)) {
    args.push('--ffmpeg-location', config.ffmpegPath);
  }
  args.push(
    '--no-playlist',
    '--no-warnings',
    '--newline',
    '--download-sections',
    `*${start.toFixed(3)}-${end.toFixed(3)}`,
    '--force-keyframes-at-cuts',
    '-f',
    'bv*[width<=1920][height<=1920][vcodec^=avc1]+ba[ext=m4a]/bv*[width<=1920][height<=1920][ext=mp4]+ba[ext=m4a]/b[width<=1920][height<=1920][ext=mp4]/bv*[width<=1920][height<=1920]+ba/b[width<=1920][height<=1920]/b',
    '--merge-output-format',
    'mp4',
    '--no-write-info-json',
    '--no-write-thumbnail',
    '--retries',
    '3',
    '--fragment-retries',
    '3',
    '--socket-timeout',
    '20',
    '--max-filesize',
    `${config.maxDownloadMb}M`,
    '-o',
    'source.%(ext)s',
    canonicalYouTubeUrl(source.youtubeId),
  );

  let last = -1;
  const { done } = spawnProcess(command.cmd, args, {
    cwd: jobDir,
    timeoutMs: config.jobTimeoutMs,
    signal,
    onStdoutLine: (line) => {
      const match = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
      if (!match) return;
      const fraction = Math.min(1, Math.max(0, Number(match[1]) / 100));
      if (fraction >= last + 0.01) {
        last = fraction;
        onProgress(fraction);
      }
    },
  });

  const result = await done;
  if (result.aborted) throw new AppError(409, 'JOB_CANCELED', 'The download was canceled.');
  if (result.errorMessage?.includes('ENOENT')) {
    throw new AppError(500, 'YTDLP_MISSING', 'yt-dlp is not installed on the server.');
  }
  if (result.timedOut) {
    throw new AppError(
      504,
      'YOUTUBE_DOWNLOAD_TIMEOUT',
      'Downloading the YouTube segment took too long.',
      'Try a shorter clip, or upload your own recording.',
    );
  }
  if (result.code !== 0) {
    log.warn(`yt-dlp segment download failed (${result.code}): ${result.stderrTail.slice(-1200)}`);
    throw mapYtDlpError(`${result.stderrTail}\n${result.stdoutTail}`);
  }

  const entries = await fsp.readdir(jobDir);
  const candidates = entries
    .filter((name) => name.startsWith('source.') && !/\.(part|ytdl|temp|json)$/i.test(name))
    .map((name) => path.join(jobDir, name));
  for (const candidate of candidates) {
    const stat = await fsp.stat(candidate).catch(() => null);
    if (stat && stat.size > 0) return candidate;
  }
  throw new AppError(502, 'YOUTUBE_DOWNLOAD_EMPTY', 'yt-dlp finished without producing a media file.');
}
