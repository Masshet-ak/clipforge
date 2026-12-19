import fsp from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import { AppError } from '../lib/errors';
import { execCapture, spawnProcess } from '../lib/exec';
import { log } from '../lib/logger';
import type { Aspect, CaptionOptions, Quality } from '../types';

export interface OutputSize {
  width: number;
  height: number;
}

export const ASPECT_OUTPUTS: Record<Aspect, { ratio: number; sizes: Record<Quality, OutputSize> }> = {
  '16:9': {
    ratio: 16 / 9,
    sizes: {
      high: { width: 1920, height: 1080 },
      medium: { width: 1280, height: 720 },
      low: { width: 854, height: 480 },
    },
  },
  '9:16': {
    ratio: 9 / 16,
    sizes: {
      high: { width: 1080, height: 1920 },
      medium: { width: 720, height: 1280 },
      low: { width: 540, height: 960 },
    },
  },
  '1:1': {
    ratio: 1,
    sizes: {
      high: { width: 1080, height: 1080 },
      medium: { width: 720, height: 720 },
      low: { width: 540, height: 540 },
    },
  },
};

const CRF: Record<Quality, number> = { high: 20, medium: 23, low: 27 };
const AUDIO_BITRATE: Record<Quality, string> = { high: '192k', medium: '160k', low: '128k' };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function evenFloor(value: number): number {
  return Math.max(2, Math.floor(value / 2) * 2);
}

export interface CropGeometry {
  crop: { width: number; height: number; x: number; y: number };
  output: OutputSize;
}

/** Mirrors client/src/lib/crop.ts. Keep both implementations in sync. */
export function computeGeometry(
  sourceWidth: number,
  sourceHeight: number,
  aspect: Aspect,
  zoom: number,
  offsetX: number,
  offsetY: number,
  quality: Quality,
): CropGeometry {
  const srcW = Number.isFinite(sourceWidth) && sourceWidth > 0 ? sourceWidth : 1920;
  const srcH = Number.isFinite(sourceHeight) && sourceHeight > 0 ? sourceHeight : 1080;
  const spec = ASPECT_OUTPUTS[aspect];
  const output = spec.sizes[quality];

  let cropW: number;
  let cropH: number;
  if (srcW / srcH > spec.ratio) {
    cropH = srcH;
    cropW = cropH * spec.ratio;
  } else {
    cropW = srcW;
    cropH = cropW / spec.ratio;
  }
  const safeZoom = clamp(zoom, 1, 4);
  cropW = evenFloor(cropW / safeZoom);
  cropH = evenFloor(cropH / safeZoom);
  cropW = Math.min(cropW, evenFloor(srcW));
  cropH = Math.min(cropH, evenFloor(srcH));

  const maxX = Math.max(0, srcW - cropW);
  const maxY = Math.max(0, srcH - cropH);
  const x = clamp(Math.round(clamp(offsetX, 0, 1) * maxX), 0, maxX);
  const y = clamp(Math.round(clamp(offsetY, 0, 1) * maxY), 0, maxY);

  return { crop: { width: cropW, height: cropH, x, y }, output };
}

export interface ProbeResult {
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  formatName: string;
}

export interface ProbeOptions {
  isUrl?: boolean;
  allowedLiveTimeout?: boolean;
  timeoutMs?: number;
}

interface RawProbeStream {
  codec_type?: string;
  width?: number;
  height?: number;
  duration?: string | number;
  tags?: Record<string, string>;
  side_data_list?: Array<{ rotation?: number | string; side_data_type?: string }>;
  disposition?: { attached_pic?: number };
}

interface RawProbe {
  streams?: RawProbeStream[];
  format?: { duration?: string; format_name?: string };
}

function parseRotation(stream: RawProbeStream): number {
  const fromSideData = stream.side_data_list?.find((item) => item.rotation !== undefined)?.rotation;
  const raw = fromSideData ?? stream.tags?.rotate ?? 0;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.abs(Math.round(value)) : 0;
}

export function mapMediaError(stderr: string, fallbackMessage: string, status = 422): AppError {
  const text = stderr.toLowerCase();
  if (text.includes('no such file or directory')) {
    return new AppError(404, 'FILE_NOT_FOUND', 'The source file could not be found.');
  }
  if (text.includes('403') || text.includes('forbidden') || text.includes('unauthorized')) {
    return new AppError(
      422,
      'SOURCE_FORBIDDEN',
      'The source server refused the media request (HTTP 403/401).',
      'The link may have expired, require sign-in, or be blocked from this server. Try re-resolving the video or import the recording instead.',
    );
  }
  if (text.includes('404') || text.includes('not found')) {
    return new AppError(
      422,
      'SOURCE_NOT_FOUND',
      'The media stream was not found at the source.',
      'The video may have been removed or the playback URL expired. Re-resolve the link or upload a recording.',
    );
  }
  if (text.includes('invalid data found') || text.includes('moov atom not found')) {
    return new AppError(
      422,
      'INVALID_MEDIA',
      'The source is not a valid video stream that FFmpeg can read.',
      'Check that the URL points directly to a video or HLS playlist, or upload the file instead.',
    );
  }
  if (
    text.includes('connection timed out') ||
    text.includes('operation timed out') ||
    text.includes('failed to open') ||
    text.includes('connection refused') ||
    text.includes('network is unreachable') ||
    text.includes('error opening input')
  ) {
    return new AppError(
      504,
      'SOURCE_UNREACHABLE',
      'The media source could not be reached in time.',
      'Try again, or upload the recording if the platform is blocking server access.',
    );
  }
  if (text.includes('fontconfig') || text.includes('failed to load font') || text.includes('cannot find font')) {
    return new AppError(
      422,
      'CAPTION_FONT_ERROR',
      'Captions could not be rendered because no usable font was found.',
      'Install DejaVu fonts on the server (fonts-dejavu-core) or set CAPTION_FONT, or disable captions.',
    );
  }
  if (text.includes('unknown encoder') || text.includes('encoder not found')) {
    return new AppError(
      500,
      'ENCODER_MISSING',
      'This FFmpeg build does not include the H.264 encoder (libx264).',
      'Install a full FFmpeg build with libx264 support.',
    );
  }
  if (text.includes('no space left on device')) {
    return new AppError(507, 'STORAGE_FULL', 'The server ran out of storage while rendering.');
  }
  if (text.includes('permission denied')) {
    return new AppError(500, 'STORAGE_PERMISSION', 'The server cannot write to its storage directory.');
  }
  if (text.includes('does not contain any stream')) {
    return new AppError(422, 'NO_STREAMS', 'The source does not contain a video stream.');
  }
  return new AppError(status, 'PROCESSING_FAILED', fallbackMessage);
}

export async function probeMedia(input: string, options: ProbeOptions = {}): Promise<ProbeResult> {
  const args = ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams'];
  if (options.isUrl || /^https?:\/\//i.test(input)) {
    args.push('-rw_timeout', '20000000', '-user_agent', 'Mozilla/5.0 (compatible; ClipForge/1.0)');
  }
  args.push(input);

  const result = await execCapture(config.ffprobePath, args, {
    timeoutMs: options.timeoutMs ?? 30000,
    maxBuffer: 8 * 1024 * 1024,
  });

  if (result.timedOut && options.allowedLiveTimeout) {
    return { duration: 0, width: 1920, height: 1080, hasAudio: true, formatName: 'hls' };
  }
  if (result.code !== 0) {
    if (result.errorMessage?.includes('ENOENT')) {
      throw new AppError(500, 'FFPROBE_MISSING', 'FFprobe is not installed on the server.');
    }
    log.warn(`ffprobe failed: ${result.stderr.slice(0, 500)}`);
    throw mapMediaError(result.stderr, 'The media could not be read by FFprobe.');
  }

  let parsed: RawProbe;
  try {
    parsed = JSON.parse(result.stdout) as RawProbe;
  } catch {
    throw new AppError(422, 'INVALID_MEDIA', 'The media metadata could not be parsed.');
  }

  const streams = parsed.streams ?? [];
  const video = streams.find(
    (stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1,
  );
  if (!video || !video.width || !video.height) {
    throw new AppError(
      422,
      'NO_VIDEO_STREAM',
      'No video stream was found in this media.',
      'Upload a video file or a link that points directly to a video or HLS playlist.',
    );
  }

  let width = video.width;
  let height = video.height;
  const rotation = parseRotation(video);
  if (rotation === 90 || rotation === 270) {
    [width, height] = [height, width];
  }

  const duration = Number(parsed.format?.duration ?? video.duration ?? 0);
  return {
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    width,
    height,
    hasAudio: streams.some((stream) => stream.codec_type === 'audio'),
    formatName: parsed.format?.format_name ?? '',
  };
}

export interface SrtCue {
  start: number;
  end: number;
  text: string;
}

function parseSrtTimestamp(value: string): number {
  const match = value.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})$/);
  if (!match) return NaN;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number(match[4].padEnd(3, '0'));
  return hours * 3600 + minutes * 60 + seconds + millis / 1000;
}

function stripSubtitleMarkup(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

export function parseSrt(raw: string): SrtCue[] {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];
  const blocks = normalized.split(/\n{2,}/);
  const cues: SrtCue[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trimEnd());
    const timeIndex = lines.findIndex((line) => line.includes('-->'));
    if (timeIndex === -1) continue;
    const [startRaw, endRaw] = lines[timeIndex].split('-->');
    if (!startRaw || !endRaw) continue;
    const start = parseSrtTimestamp(startRaw.trim());
    const end = parseSrtTimestamp(endRaw.trim().split(/\s+/)[0] ?? '');
    const text = stripSubtitleMarkup(lines.slice(timeIndex + 1).join('\n')).trim();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text) continue;
    cues.push({ start, end, text });
  }
  return cues.sort((a, b) => a.start - b.start);
}

function assEscape(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .split('\n')
    .map((line) => line.trim())
    .join('\\N');
}

function assTime(seconds: number): string {
  const total = Math.max(0, seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = Math.floor(total % 60);
  const centis = Math.floor((total - Math.floor(total)) * 100);
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

function hexToAssColor(hex: string): string {
  const match = hex.match(/^#?([0-9a-fA-F]{6})$/);
  if (!match) return '&H00FFFFFF';
  const rgb = match[1];
  return `&H00${rgb.slice(4, 6)}${rgb.slice(2, 4)}${rgb.slice(0, 2)}`.toUpperCase();
}

function alignmentFor(position: CaptionOptions['position']): number {
  if (position === 'top') return 8;
  if (position === 'middle') return 5;
  return 2;
}

export function buildAssFile(
  output: OutputSize,
  clipDuration: number,
  options: { caption?: CaptionOptions; srtCues?: SrtCue[] },
): string | null {
  const caption = options.caption;
  const hasCaption = Boolean(caption?.enabled && caption.text.trim());
  const cues = (options.srtCues ?? []).filter((cue) => cue.start < clipDuration - 0.05);
  if (!hasCaption && cues.length === 0) return null;

  const style = caption ?? {
    enabled: true,
    text: '',
    position: 'bottom' as const,
    fontSize: 64,
    color: '#ffffff',
    background: true,
  };

  const fontSize = Math.round(clamp(style.fontSize, 20, 220));
  const marginV = style.position === 'middle' ? 20 : Math.round(output.height * 0.075);
  const alignment = alignmentFor(style.position);
  const borderStyle = style.background ? 3 : 1;
  const outline = style.background ? Math.max(8, Math.round(fontSize * 0.16)) : Math.max(2, Math.round(fontSize * 0.05));
  const primary = hexToAssColor(style.color);
  const outlineColour = style.background ? '&H73000000' : '&H00000000';
  const backColour = style.background ? '&H73000000' : '&H00000000';

  const lines: string[] = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${output.width}`,
    `PlayResY: ${output.height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${config.captionFont},${fontSize},${primary},${primary},${outlineColour},${backColour},-1,0,0,0,100,100,0,0,${borderStyle},${outline},0,${alignment},${Math.round(output.width * 0.05)},${Math.round(output.width * 0.05)},${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  if (hasCaption && caption) {
    lines.push(
      `Dialogue: 0,${assTime(0)},${assTime(clipDuration)},Default,,0,0,0,,${assEscape(caption.text)}`,
    );
  }
  for (const cue of cues) {
    const end = Math.min(cue.end, clipDuration);
    lines.push(
      `Dialogue: 0,${assTime(cue.start)},${assTime(end)},Default,,0,0,0,,${assEscape(cue.text)}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

function parseProgressSeconds(line: string): number | null {
  const micro = line.match(/^out_time_us=(\d+)/);
  if (micro) return Number(micro[1]) / 1_000_000;
  const millis = line.match(/^out_time_ms=(\d+)/);
  if (millis) return Number(millis[1]) / 1_000_000;
  const text = line.match(/^out_time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (text) return Number(text[1]) * 3600 + Number(text[2]) * 60 + Number(text[3]);
  return null;
}

export interface RenderClipOptions {
  jobId: string;
  jobDir: string;
  input:
    | { kind: 'file'; path: string }
    | { kind: 'hls'; url: string }
    | { kind: 'live'; url: string };
  start: number;
  duration: number;
  source: { width: number; height: number; hasAudio: boolean };
  aspect: Aspect;
  quality: Quality;
  zoom: number;
  offsetX: number;
  offsetY: number;
  caption?: CaptionOptions;
  srtCues?: SrtCue[];
  outputPath: string;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  referer?: string;
  timeoutMs?: number;
}

export async function renderClip(options: RenderClipOptions): Promise<{ sizeBytes: number; geometry: CropGeometry }> {
  const geometry = computeGeometry(
    options.source.width,
    options.source.height,
    options.aspect,
    options.zoom,
    options.offsetX,
    options.offsetY,
    options.quality,
  );
  const { crop, output } = geometry;

  if (options.srtCues && options.srtCues.length > 0) {
    log.info(`Job ${options.jobId}: burning ${options.srtCues.length} subtitle cue(s)`);
  }

  const assContent = buildAssFile(output, options.duration, {
    caption: options.caption,
    srtCues: options.srtCues,
  });
  let assFilename: string | undefined;
  if (assContent) {
    assFilename = 'captions.ass';
    await fsp.writeFile(path.join(options.jobDir, assFilename), assContent, 'utf8');
  }

  const filters = [
    `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`,
    `scale=${output.width}:${output.height}:flags=lanczos`,
    'setsar=1',
  ];
  if (assFilename) filters.push(`ass=filename=${assFilename}`);
  filters.push('format=yuv420p');

  const args: string[] = ['-hide_banner', '-y', '-nostdin'];

  if (options.input.kind === 'file') {
    args.push('-ss', options.start.toFixed(3), '-i', options.input.path, '-t', options.duration.toFixed(3));
  } else {
    const isLive = options.input.kind === 'live';
    if (!isLive) args.push('-ss', options.start.toFixed(3));
    args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5');
    args.push('-user_agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36');
    if (options.referer) args.push('-referer', options.referer);
    args.push('-i', options.input.url, '-t', options.duration.toFixed(3));
  }

  args.push('-map', '0:v:0', '-map', '0:a:0?');
  args.push('-vf', filters.join(','));
  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    String(CRF[options.quality]),
    '-profile:v',
    'high',
    '-pix_fmt',
    'yuv420p',
  );
  if (options.source.hasAudio) {
    args.push('-c:a', 'aac', '-b:a', AUDIO_BITRATE[options.quality], '-ac', '2', '-ar', '48000');
  } else {
    args.push('-an');
  }
  args.push(
    '-movflags',
    '+faststart',
    '-avoid_negative_ts',
    'make_zero',
    '-max_muxing_queue_size',
    '2048',
    '-progress',
    'pipe:1',
    '-nostats',
    '-loglevel',
    'error',
    options.outputPath,
  );

  let lastFraction = -1;
  const timeoutMs = options.timeoutMs ?? config.jobTimeoutMs;
  const { done } = spawnProcess(config.ffmpegPath, args, {
    cwd: options.jobDir,
    timeoutMs,
    signal: options.signal,
    onStdoutLine: (line) => {
      if (line.startsWith('progress=end')) {
        if (lastFraction < 1) {
          lastFraction = 1;
          options.onProgress?.(1);
        }
        return;
      }
      const seconds = parseProgressSeconds(line);
      if (seconds === null || options.duration <= 0) return;
      const fraction = clamp(seconds / options.duration, 0, 1);
      if (fraction >= lastFraction + 0.01) {
        lastFraction = fraction;
        options.onProgress?.(fraction);
      }
    },
  });

  const result = await done;

  if (result.aborted) {
    throw new AppError(409, 'JOB_CANCELED', 'The render was canceled.');
  }
  if (result.errorMessage?.includes('ENOENT')) {
    throw new AppError(500, 'FFMPEG_MISSING', 'FFmpeg is not installed on this server.');
  }
  if (result.timedOut) {
    throw new AppError(
      504,
      'RENDER_TIMEOUT',
      'Rendering took too long and was stopped.',
      'Try a shorter clip or lower quality, or check server network speed.',
    );
  }
  if (result.code !== 0) {
    log.warn(`Job ${options.jobId}: ffmpeg exited with ${result.code}: ${result.stderrTail.slice(-1500)}`);
    throw mapMediaError(result.stderrTail, 'FFmpeg could not render this clip.');
  }

  let sizeBytes = 0;
  try {
    const stat = await fsp.stat(options.outputPath);
    sizeBytes = stat.size;
  } catch {
    sizeBytes = 0;
  }
  if (sizeBytes <= 0) {
    throw new AppError(500, 'RENDER_EMPTY', 'FFmpeg finished without producing a video file.');
  }
  options.onProgress?.(1);
  return { sizeBytes, geometry };
}

export async function extractPoster(
  input: string,
  outputPath: string,
  atSeconds: number,
): Promise<boolean> {
  const args = [
    '-hide_banner',
    '-y',
    '-loglevel',
    'error',
    '-ss',
    Math.max(0, atSeconds).toFixed(2),
    '-i',
    input,
    '-frames:v',
    '1',
    '-vf',
    'scale=640:-2',
    '-q:v',
    '3',
    outputPath,
  ];
  const result = await execCapture(config.ffmpegPath, args, { timeoutMs: 30000 });
  if (result.code !== 0) {
    await fsp.rm(outputPath, { force: true }).catch(() => {});
    return false;
  }
  return true;
}
