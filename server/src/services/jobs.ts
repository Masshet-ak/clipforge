import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import { AppError, isAppError } from '../lib/errors';
import { log } from '../lib/logger';
import type { ClipRequest } from '../lib/validate';
import type { CaptionOptions, ClipRecord, JobStatus, Platform, PublicJob } from '../types';
import { addClip, toPublicClip } from './clips';
import {
  extractPoster,
  parseSrt,
  probeMedia,
  renderClip,
  type RenderClipOptions,
  type SrtCue,
} from './ffmpeg';
import { resolveInside, storagePaths } from './storage';
import { getSource, getSourceMedia } from './sources';
import { getTools } from './system';
import { downloadYouTubeSegment } from './youtube';

interface Job {
  id: string;
  sourceId: string;
  sourceTitle: string;
  sourcePlatform: Platform;
  status: JobStatus;
  stage: string;
  progress: number;
  error?: string;
  errorCode?: string;
  hint?: string;
  clip?: ClipRecord;
  input: ClipRequest;
  live: boolean;
  fingerprint: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  controller?: AbortController;
  canceled?: boolean;
}

const jobs = new Map<string, Job>();
const queue: string[] = [];
let activeCount = 0;

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function formatTimecode(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

function autoTitle(sourceTitle: string, live: boolean, start: number, end: number): string {
  const base = sourceTitle.length > 80 ? `${sourceTitle.slice(0, 77)}…` : sourceTitle;
  const title = live ? `${base} — live capture` : `${base} — ${formatTimecode(start)}–${formatTimecode(end)}`;
  return title.slice(0, 120);
}

function toPublicJob(job: Job): PublicJob {
  return {
    id: job.id,
    sourceId: job.sourceId,
    sourceTitle: job.sourceTitle,
    sourcePlatform: job.sourcePlatform,
    status: job.status,
    stage: job.stage,
    progress: Math.round(Math.min(100, Math.max(0, job.progress))),
    error: job.error,
    errorCode: job.errorCode,
    hint: job.hint,
    clip: job.clip ? toPublicClip(job.clip) : undefined,
    input: {
      start: job.input.start,
      end: job.input.end,
      aspect: job.input.aspect,
      quality: job.input.quality,
      live: job.live,
    },
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
  };
}

function setStage(job: Job, stage: string, minProgress: number): void {
  job.stage = stage;
  job.progress = Math.max(job.progress, Math.min(100, minProgress));
}

function setProgress(job: Job, value: number): void {
  if (job.status !== 'running') return;
  job.progress = Math.max(job.progress, Math.min(100, value));
}

export function createClipJob(request: ClipRequest): { job: PublicJob; deduplicated: boolean } {
  const tools = getTools();
  if (!tools.ffmpeg.available || !tools.ffprobe.available) {
    throw new AppError(
      503,
      'FFMPEG_UNAVAILABLE',
      'FFmpeg and FFprobe are required for rendering, but they are not available on the server.',
      'Install FFmpeg or set FFMPEG_PATH / FFPROBE_PATH, then restart the server.',
    );
  }

  const source = getSource(request.sourceId);
  if (!source) {
    throw new AppError(404, 'SOURCE_NOT_FOUND', 'That source is no longer available.', 'Resolve the link or upload the file again.');
  }
  if (!source.clipEnabled) {
    throw new AppError(
      422,
      'SOURCE_NOT_CLIPPABLE',
      'This source cannot be rendered on the server.',
      source.warnings?.join(' ') || 'Upload your own recording to render clips from this video.',
    );
  }

  if (source.localPath && !fs.existsSync(source.localPath)) {
    throw new AppError(410, 'SOURCE_FILE_MISSING', 'The uploaded source file is no longer on disk.', 'Upload the recording again.');
  }
  if (source.platform === 'youtube') {
    if (config.youtubeMediaMode === 'off' || !tools.ytdlp.available) {
      throw new AppError(
        422,
        'YOUTUBE_MEDIA_DISABLED',
        'Server-side YouTube media extraction is not available.',
        'Install yt-dlp and set YOUTUBE_MEDIA_MODE=auto, or upload your own recording.',
      );
    }
  } else if (!source.localPath && !source.mediaUrl) {
    throw new AppError(422, 'SOURCE_MEDIA_MISSING', 'This source has no playable media on the server.');
  }

  const live = source.isLive;
  let start: number;
  let end: number;
  let liveCaptureSeconds: number | undefined;

  if (live) {
    const maxLive = Math.max(2, Math.min(300, config.maxClipSeconds));
    const requested = request.liveCaptureSeconds ?? Math.min(30, maxLive);
    liveCaptureSeconds = round3(Math.min(maxLive, Math.max(2, requested)));
    start = 0;
    end = liveCaptureSeconds;
  } else {
    start = round3(request.start);
    end = round3(request.end);
    if (start < 0) throw new AppError(400, 'INVALID_RANGE', 'Start time cannot be negative.');
    if (end - start < 1) {
      throw new AppError(400, 'CLIP_TOO_SHORT', 'Clips must be at least 1 second long.');
    }
    if (end - start > config.maxClipSeconds + 0.001) {
      throw new AppError(
        400,
        'CLIP_TOO_LONG',
        `Clips cannot be longer than ${config.maxClipSeconds} seconds in this deployment.`,
        'Shorten the selected range or raise MAX_CLIP_SECONDS on the server.',
      );
    }
    if (source.duration > 0) {
      if (start >= source.duration - 0.05) {
        throw new AppError(400, 'START_OUT_OF_RANGE', 'Start time is at or beyond the end of the source video.');
      }
      if (end > source.duration + 0.25) {
        throw new AppError(
          400,
          'END_OUT_OF_RANGE',
          `End time is beyond the end of the source video (${formatTimecode(source.duration)}).`,
        );
      }
      end = Math.min(end, round3(source.duration));
      if (end - start < 1) {
        throw new AppError(400, 'CLIP_TOO_SHORT', 'Clips must be at least 1 second long.');
      }
    } else if (end > config.maxSourceSeconds) {
      throw new AppError(400, 'END_OUT_OF_RANGE', 'The selected range exceeds the maximum source duration.');
    }
  }

  const caption: CaptionOptions | undefined = request.caption
    ? {
        enabled: request.caption.enabled,
        text: request.caption.text.replace(/\r\n?/g, '\n').trim(),
        position: request.caption.position,
        fontSize: request.caption.fontSize,
        color: request.caption.color,
        background: request.caption.background,
      }
    : undefined;

  let srt: string | undefined;
  let srtCues: SrtCue[] | undefined;
  if (request.srt && request.srt.trim()) {
    srt = request.srt.replace(/\r\n?/g, '\n').trim();
    srtCues = parseSrt(srt);
    if (srtCues.length === 0) {
      throw new AppError(
        400,
        'INVALID_SRT',
        'The subtitle file could not be parsed as SRT.',
        'Upload a valid .srt file with numbered cues and timestamps like 00:00:01,000 --> 00:00:03,000.',
      );
    }
  }

  const title = request.title?.trim().slice(0, 120) || undefined;

  const normalizedInput: ClipRequest = {
    sourceId: source.id,
    start,
    end,
    aspect: request.aspect,
    quality: request.quality,
    zoom: request.zoom,
    offsetX: request.offsetX,
    offsetY: request.offsetY,
    caption,
    srt,
    title,
    liveCaptureSeconds,
  };

  const fingerprint = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        sourceId: source.id,
        start,
        end,
        aspect: request.aspect,
        quality: request.quality,
        zoom: round3(request.zoom),
        offsetX: Math.round(request.offsetX * 10000) / 10000,
        offsetY: Math.round(request.offsetY * 10000) / 10000,
        caption: caption ?? null,
        srt: srt ?? null,
        title: title ?? null,
        liveCaptureSeconds: liveCaptureSeconds ?? null,
      }),
    )
    .digest('hex');

  for (const existing of jobs.values()) {
    if (
      (existing.status === 'queued' || existing.status === 'running') &&
      existing.fingerprint === fingerprint
    ) {
      return { job: toPublicJob(existing), deduplicated: true };
    }
  }

  const maxQueued = Math.max(20, config.maxConcurrentJobs * 8);
  if (activeCount + queue.length >= maxQueued) {
    throw new AppError(
      429,
      'QUEUE_FULL',
      'The render queue is full right now.',
      'Wait for current renders to finish and try again.',
    );
  }

  const job: Job = {
    id: crypto.randomUUID(),
    sourceId: source.id,
    sourceTitle: source.title,
    sourcePlatform: source.platform,
    status: 'queued',
    stage: activeCount < config.maxConcurrentJobs ? 'Starting render' : 'Queued — waiting for a render slot',
    progress: 0,
    input: normalizedInput,
    live,
    fingerprint,
    createdAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);
  queue.push(job.id);
  pump();
  return { job: toPublicJob(job), deduplicated: false };
}

function pump(): void {
  while (activeCount < config.maxConcurrentJobs && queue.length > 0) {
    const id = queue.shift();
    if (!id) break;
    const job = jobs.get(id);
    if (!job || job.status !== 'queued') continue;
    activeCount += 1;
    void runJob(job)
      .catch((error) => {
        log.error(`Unexpected job failure: ${(error as Error)?.message ?? String(error)}`);
        job.status = 'failed';
        job.stage = 'Failed';
        job.error = 'The render job stopped unexpectedly.';
        job.errorCode = 'INTERNAL_ERROR';
        job.completedAt = new Date().toISOString();
      })
      .finally(() => {
        activeCount -= 1;
        pump();
      });
  }
}

async function moveFile(source: string, destination: string): Promise<void> {
  try {
    await fsp.rename(source, destination);
  } catch {
    await fsp.copyFile(source, destination);
    await fsp.rm(source, { force: true }).catch(() => {});
  }
}

async function runJob(job: Job): Promise<void> {
  job.status = 'running';
  job.startedAt = new Date().toISOString();
  job.stage = 'Preparing';
  job.progress = Math.max(job.progress, 2);
  const controller = new AbortController();
  job.controller = controller;
  const jobDir = resolveInside(storagePaths.tmp, job.id);
  await fsp.mkdir(jobDir, { recursive: true });

  try {
    const source = getSource(job.sourceId);
    if (!source) {
      throw new AppError(404, 'SOURCE_NOT_FOUND', 'The source was removed before rendering started.');
    }

    const requestedDuration = round3(job.input.end - job.input.start);
    const srtCues = job.input.srt ? parseSrt(job.input.srt) : undefined;

    let renderInput: RenderClipOptions['input'];
    let renderStart = 0;
    let renderDuration = requestedDuration;
    let sourceForRender = { width: source.width, height: source.height, hasAudio: true };
    let baseProgress = 5;

    if (source.platform === 'youtube') {
      if (!source.youtubeId) throw new AppError(422, 'INVALID_SOURCE', 'YouTube source is missing its video ID.');
      setStage(job, 'Downloading segment from YouTube', 3);
      const downloaded = await downloadYouTubeSegment(
        source,
        job.input.start,
        job.input.end,
        jobDir,
        (fraction) => setProgress(job, 3 + fraction * 52),
        controller.signal,
      );
      if (controller.signal.aborted) throw new AppError(409, 'JOB_CANCELED', 'The download was canceled.');
      const localProbe = await probeMedia(downloaded, { timeoutMs: 30000 });
      renderInput = { kind: 'file', path: downloaded };
      renderStart = 0;
      renderDuration = requestedDuration;
      sourceForRender = {
        width: localProbe.width,
        height: localProbe.height,
        hasAudio: localProbe.hasAudio,
      };
      baseProgress = 57;
      setStage(job, 'Rendering clip', baseProgress);
    } else {
      const media = await getSourceMedia(source.id);
      if (media.type === 'file') {
        const localProbe = await probeMedia(media.path, { timeoutMs: 20000 });
        sourceForRender = {
          width: localProbe.width,
          height: localProbe.height,
          hasAudio: localProbe.hasAudio,
        };
        renderInput = { kind: 'file', path: media.path };
        renderStart = source.isLive ? 0 : job.input.start;
        baseProgress = 6;
        setStage(job, 'Rendering clip', baseProgress);
      } else {
        sourceForRender = { width: source.width, height: source.height, hasAudio: true };
        renderInput = source.isLive ? { kind: 'live', url: media.url } : { kind: 'hls', url: media.url };
        renderStart = source.isLive ? 0 : job.input.start;
        baseProgress = 6;
        setStage(job, source.isLive ? 'Recording live segment' : 'Rendering clip', baseProgress);
        if (source.isLive) {
          renderDuration = Math.max(2, job.input.end - job.input.start);
        }
      }
    }

    const outputPath = path.join(jobDir, 'output.mp4');
    const span = 94 - baseProgress;

    const { geometry } = await renderClip({
      jobId: job.id,
      jobDir,
      input: renderInput,
      start: renderStart,
      duration: renderDuration,
      source: sourceForRender,
      aspect: job.input.aspect,
      quality: job.input.quality,
      zoom: job.input.zoom,
      offsetX: job.input.offsetX,
      offsetY: job.input.offsetY,
      caption: job.input.caption,
      srtCues,
      outputPath,
      onProgress: (fraction) => setProgress(job, baseProgress + fraction * span),
      signal: controller.signal,
      referer: source.platform === 'kick' ? 'https://kick.com/' : undefined,
      timeoutMs: config.jobTimeoutMs,
    });

    setStage(job, 'Finalizing export', 96);
    const clipId = crypto.randomUUID();
    const filename = `${clipId}.mp4`;
    const finalPath = resolveInside(storagePaths.clips, filename);
    await moveFile(outputPath, finalPath);
    const posterFilename = `${clipId}.jpg`;
    const posterOk = await extractPoster(
      finalPath,
      resolveInside(storagePaths.clips, posterFilename),
      Math.min(1, renderDuration / 2),
    );
    const stat = await fsp.stat(finalPath);

    const clip: ClipRecord = {
      id: clipId,
      sourceId: source.id,
      sourceTitle: source.title,
      sourcePlatform: source.platform,
      title: job.input.title || autoTitle(source.title, job.live, job.input.start, job.input.end),
      start: job.input.start,
      end: job.input.end,
      duration: Math.round(renderDuration * 1000) / 1000,
      aspect: job.input.aspect,
      quality: job.input.quality,
      width: geometry.output.width,
      height: geometry.output.height,
      sizeBytes: stat.size,
      filename,
      posterFilename: posterOk ? posterFilename : undefined,
      createdAt: new Date().toISOString(),
    };
    await addClip(clip);

    job.clip = clip;
    job.status = 'completed';
    job.stage = 'Completed';
    job.progress = 100;
    job.completedAt = new Date().toISOString();
    log.info(`Job ${job.id} completed: clip ${clip.id} (${clip.width}x${clip.height}, ${stat.size} bytes)`);
  } catch (error) {
    const now = new Date().toISOString();
    if (job.canceled || controller.signal.aborted || (isAppError(error) && error.code === 'JOB_CANCELED')) {
      job.status = 'canceled';
      job.stage = 'Canceled';
      job.error = undefined;
      job.errorCode = undefined;
      job.hint = undefined;
      job.completedAt = now;
      log.info(`Job ${job.id} canceled.`);
    } else {
      const appError = isAppError(error)
        ? error
        : new AppError(500, 'RENDER_FAILED', 'The clip could not be rendered.');
      job.status = 'failed';
      job.stage = 'Failed';
      job.error = appError.message;
      job.errorCode = appError.code;
      job.hint = appError.hint;
      job.completedAt = now;
      log.error(`Job ${job.id} failed (${appError.code}): ${appError.message}`);
      if (!isAppError(error)) log.error((error as Error)?.stack ?? String(error));
    }
  } finally {
    job.controller = undefined;
    await fsp.rm(jobDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function getPublicJob(id: string): PublicJob {
  const job = jobs.get(id);
  if (!job) {
    throw new AppError(
      404,
      'JOB_NOT_FOUND',
      'That render job is no longer available.',
      'The server may have restarted. Check Exports for finished clips, and render again if needed.',
    );
  }
  return toPublicJob(job);
}

export function listPublicJobs(activeOnly = false): PublicJob[] {
  return Array.from(jobs.values())
    .filter((job) => (activeOnly ? job.status === 'queued' || job.status === 'running' : true))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 50)
    .map(toPublicJob);
}

export function cancelJob(id: string): PublicJob {
  const job = jobs.get(id);
  if (!job) {
    throw new AppError(404, 'JOB_NOT_FOUND', 'That render job is no longer available.');
  }
  if (job.status === 'queued') {
    const index = queue.indexOf(id);
    if (index !== -1) queue.splice(index, 1);
    job.status = 'canceled';
    job.stage = 'Canceled';
    job.completedAt = new Date().toISOString();
    return toPublicJob(job);
  }
  if (job.status === 'running') {
    job.canceled = true;
    job.stage = 'Canceling…';
    job.controller?.abort();
    return toPublicJob(job);
  }
  throw new AppError(409, 'JOB_NOT_CANCELABLE', 'This job has already finished.');
}

export function hasActiveJobForSource(sourceId: string): boolean {
  for (const job of jobs.values()) {
    if (job.sourceId === sourceId && (job.status === 'queued' || job.status === 'running')) return true;
  }
  return false;
}

export function activeJobCount(): number {
  let count = 0;
  for (const job of jobs.values()) {
    if (job.status === 'queued' || job.status === 'running') count += 1;
  }
  return count;
}

/** Drops finished job records after an hour to keep memory bounded. */
export function pruneJobs(): void {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [id, job] of jobs) {
    if (job.status === 'queued' || job.status === 'running') continue;
    if (job.completedAt && Date.parse(job.completedAt) < cutoff) jobs.delete(id);
  }
}
