import fsp from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import { execCapture } from '../lib/exec';
import { log } from '../lib/logger';
import type { SystemStatus } from '../types';
import { checkKickReachability } from './kick';
import { getDiskStats, storagePaths } from './storage';
import { getYoutubeCookiesStatus } from './youtubeCookies';

export interface ToolInfo {
  available: boolean;
  version?: string;
}

export interface ToolCommand {
  cmd: string;
  prefixArgs: string[];
  label: string;
}

export interface ToolSet {
  ffmpeg: ToolInfo;
  ffprobe: ToolInfo;
  ytdlp: ToolInfo & { command?: ToolCommand };
  libass: boolean;
}

const state: ToolSet = {
  ffmpeg: { available: false },
  ffprobe: { available: false },
  ytdlp: { available: false },
  libass: false,
};

function firstLine(text: string): string {
  return text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
}

async function checkTool(
  command: string,
  prefixArgs: string[],
  versionFlag: string,
): Promise<string | null> {
  const result = await execCapture(command, [...prefixArgs, versionFlag], { timeoutMs: 8000 });
  if (result.code !== 0) return null;
  const line = firstLine(result.stdout) || firstLine(result.stderr);
  return line ? line.slice(0, 160) : null;
}

async function detectYtDlp(): Promise<(ToolInfo & { command?: ToolCommand }) | null> {
  const candidates: ToolCommand[] = [];
  if (config.ytdlpPath) {
    candidates.push({ cmd: config.ytdlpPath, prefixArgs: [], label: config.ytdlpPath });
  }
  candidates.push({ cmd: 'yt-dlp', prefixArgs: [], label: 'yt-dlp' });
  candidates.push({ cmd: 'python', prefixArgs: ['-m', 'yt_dlp'], label: 'python -m yt_dlp' });
  candidates.push({ cmd: 'python3', prefixArgs: ['-m', 'yt_dlp'], label: 'python3 -m yt_dlp' });
  candidates.push({ cmd: 'py', prefixArgs: ['-m', 'yt_dlp'], label: 'py -m yt_dlp' });

  const seen = new Set<string>();
  for (const candidate of candidates) {
    const key = `${candidate.cmd} ${candidate.prefixArgs.join(' ')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const version = await checkTool(candidate.cmd, candidate.prefixArgs, '--version');
    if (version) return { available: true, version, command: candidate };
  }
  return null;
}

export async function initTools(): Promise<ToolSet> {
  const ffmpegVersion = await checkTool(config.ffmpegPath, [], '-version');
  state.ffmpeg = { available: Boolean(ffmpegVersion), version: ffmpegVersion ?? undefined };

  const ffprobeVersion = await checkTool(config.ffprobePath, [], '-version');
  state.ffprobe = { available: Boolean(ffprobeVersion), version: ffprobeVersion ?? undefined };

  if (state.ffmpeg.available) {
    const filters = await execCapture(
      config.ffmpegPath,
      ['-hide_banner', '-filters'],
      { timeoutMs: 8000, maxBuffer: 4 * 1024 * 1024 },
    );
    state.libass = /\bass\b[\s\S]{0,40}Render ASS subtitles/i.test(filters.stdout);
  }

  const ytdlp = await detectYtDlp();
  state.ytdlp = ytdlp
    ? { available: true, version: ytdlp.version, command: ytdlp.command }
    : { available: false };

  if (!state.ffmpeg.available) {
    log.warn(`FFmpeg not found at "${config.ffmpegPath}". Rendering is disabled until it is installed.`);
  }
  if (!state.ffprobe.available) {
    log.warn(`FFprobe not found at "${config.ffprobePath}". Media probing is disabled.`);
  }
  if (state.ytdlp.available) {
    log.info(`yt-dlp detected: ${state.ytdlp.version} (${state.ytdlp.command?.label})`);
  } else {
    log.warn('yt-dlp not found. YouTube rendering will be unavailable; metadata and uploads still work.');
  }
  return state;
}

export function getTools(): ToolSet {
  return state;
}

export async function isStorageWritable(): Promise<boolean> {
  const probe = path.join(storagePaths.root, `.write-test-${process.pid}`);
  try {
    await fsp.writeFile(probe, 'ok', 'utf8');
    await fsp.rm(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

export async function getSystemStatus(): Promise<SystemStatus> {
  const disk = await getDiskStats();
  const writable = await isStorageWritable();
  const cookies = getYoutubeCookiesStatus();
  return {
    ok: state.ffmpeg.available && state.ffprobe.available,
    version: config.version,
    env: config.env,
    uptimeSeconds: Math.round(process.uptime()),
    ffmpeg: { available: state.ffmpeg.available, version: state.ffmpeg.version },
    ffprobe: { available: state.ffprobe.available, version: state.ffprobe.version },
    ytdlp: {
      available: state.ytdlp.available,
      version: state.ytdlp.version,
      label: state.ytdlp.command?.label,
    },
    libass: state.libass,
    youtube: {
      apiConfigured: Boolean(config.youtubeApiKey),
      mediaMode: config.youtubeMediaMode,
      cookiesConfigured: cookies.configured,
      cookiesSource: cookies.source,
      cookiesManaged: cookies.managed,
      cookiesUpdatedAt: cookies.updatedAt,
    },
    kick: { enabled: true },
    limits: {
      maxUploadMb: config.maxUploadMb,
      maxSourceSeconds: config.maxSourceSeconds,
      maxClipSeconds: config.maxClipSeconds,
      maxConcurrentJobs: config.maxConcurrentJobs,
    },
    authEnabled: Boolean(config.basicAuth),
    directUrlEnabled: config.allowDirectUrl,
    storage: {
      path: storagePaths.root,
      writable,
      ...disk,
    },
  };
}

export interface DiagnosticResult {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

async function checkReachability(url: string, timeoutMs: number): Promise<{ ok: boolean; status?: number }> {
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
        Accept: '*/*',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    // Consume/cancel the body so sockets are released.
    await response.body?.cancel().catch(() => {});
    return { ok: response.ok, status: response.status };
  } catch {
    return { ok: false };
  }
}

export async function runDiagnostics(): Promise<DiagnosticResult[]> {
  const results: DiagnosticResult[] = [];

  results.push({
    id: 'ffmpeg',
    label: 'FFmpeg',
    ok: state.ffmpeg.available,
    detail: state.ffmpeg.available
      ? state.ffmpeg.version ?? 'Available'
      : `Not found at "${config.ffmpegPath}". Install FFmpeg or set FFMPEG_PATH.`,
  });
  results.push({
    id: 'ffprobe',
    label: 'FFprobe',
    ok: state.ffprobe.available,
    detail: state.ffprobe.available
      ? state.ffprobe.version ?? 'Available'
      : `Not found at "${config.ffprobePath}". Install FFmpeg or set FFPROBE_PATH.`,
  });
  results.push({
    id: 'ytdlp',
    label: 'yt-dlp (YouTube media)',
    ok: state.ytdlp.available,
    detail: state.ytdlp.available
      ? `${state.ytdlp.version} — ${state.ytdlp.command?.label}`
      : 'Not installed. YouTube metadata falls back to oEmbed and rendering requires an upload.',
  });
  results.push({
    id: 'storage',
    label: 'Storage directory',
    ok: await isStorageWritable(),
    detail: storagePaths.root,
  });

  if (state.ffmpeg.available) {
    results.push({
      id: 'libass',
      label: 'Caption rendering (libass)',
      ok: state.libass,
      detail: state.libass ? 'FFmpeg has the ASS filter.' : 'FFmpeg build lacks libass; captions are disabled.',
    });
  }

  const youtubeCheck = config.youtubeApiKey
    ? await checkReachability(
        `https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ&key=${encodeURIComponent(config.youtubeApiKey)}`,
        8000,
      )
    : await checkReachability(
        'https://www.youtube.com/oembed?url=https%3A//www.youtube.com/watch%3Fv%3DdQw4w9WgXcQ&format=json',
        8000,
      );
  results.push({
    id: 'youtube',
    label: config.youtubeApiKey ? 'YouTube Data API' : 'YouTube oEmbed',
    ok: youtubeCheck.ok,
    detail: youtubeCheck.ok
      ? `Reachable (HTTP ${youtubeCheck.status})${config.youtubeApiKey ? ' with API key' : ' — no API key configured'}.`
      : `Request failed${youtubeCheck.status ? ` (HTTP ${youtubeCheck.status})` : ''}. Check network access or the API key.`,
  });

  const kickCheck = await checkKickReachability(8000);
  results.push({
    id: 'kick',
    label: 'Kick public API',
    ok: kickCheck.ok,
    detail: kickCheck.ok
      ? `Reachable (HTTP ${kickCheck.status}).`
      : `Request failed${kickCheck.status ? ` (HTTP ${kickCheck.status})` : ''}. Kick may be rate-limiting or blocking this server's IP.`,
  });

  return results;
}
