export type Platform = 'youtube' | 'kick' | 'upload' | 'url';
export type SourceType = 'vod' | 'live' | 'file';
export type PreviewKind = 'youtube' | 'hls' | 'file';
export type Aspect = '16:9' | '9:16' | '1:1';
export type Quality = 'high' | 'medium' | 'low';
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'canceled';

export interface CaptionOptions {
  enabled: boolean;
  text: string;
  position: 'top' | 'middle' | 'bottom';
  fontSize: number;
  color: string;
  background: boolean;
}

export interface SourceRecord {
  id: string;
  platform: Platform;
  sourceType: SourceType;
  title: string;
  author: string;
  authorUrl?: string;
  thumbnail?: string;
  posterFile?: string;
  duration: number;
  width: number;
  height: number;
  pageUrl?: string;
  platformId?: string;
  youtubeId?: string;
  embeddable?: boolean;
  previewKind: PreviewKind;
  /** Server-only: direct HLS/MP4 URL. Never serialized to the client. */
  mediaUrl?: string;
  /** Server-only: path to an uploaded file. Never serialized to the client. */
  localPath?: string;
  isLive: boolean;
  clipEnabled: boolean;
  warnings: string[];
  createdAt: string;
  expiresAt?: string;
  sizeBytes?: number;
  originalName?: string;
  liveRefreshedAt?: string;
}

export interface PublicSource {
  id: string;
  platform: Platform;
  sourceType: SourceType;
  title: string;
  author: string;
  authorUrl?: string;
  thumbnail?: string;
  duration: number;
  width: number;
  height: number;
  pageUrl?: string;
  youtubeId?: string;
  embeddable?: boolean;
  previewKind: PreviewKind;
  previewUrl?: string;
  posterUrl?: string;
  isLive: boolean;
  clipEnabled: boolean;
  warnings: string[];
  createdAt: string;
  expiresAt?: string;
  sizeBytes?: number;
  originalName?: string;
}

export interface ClipInput {
  sourceId: string;
  start: number;
  end: number;
  aspect: Aspect;
  quality: Quality;
  zoom: number;
  offsetX: number;
  offsetY: number;
  caption?: CaptionOptions;
  srt?: string;
  title?: string;
  liveCaptureSeconds?: number;
}

export interface ClipRecord {
  id: string;
  sourceId: string;
  sourceTitle: string;
  sourcePlatform: Platform;
  title: string;
  start: number;
  end: number;
  duration: number;
  aspect: Aspect;
  quality: Quality;
  width: number;
  height: number;
  sizeBytes: number;
  filename: string;
  posterFilename?: string;
  createdAt: string;
}

export interface PublicClip extends ClipRecord {
  downloadUrl: string;
  posterUrl?: string;
  sourceUrl?: string;
}

export interface PublicJob {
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
  clip?: PublicClip;
  input: {
    start: number;
    end: number;
    aspect: Aspect;
    quality: Quality;
    live: boolean;
  };
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
}

export interface KickVodSummary {
  uuid: string;
  title: string;
  thumbnail?: string;
  duration: number;
  createdAt: string;
  views: number;
  url: string;
}

export interface KickChannelInfo {
  slug: string;
  displayName: string;
  avatar?: string;
  followers?: number;
  isLive: boolean;
  liveTitle?: string;
  viewerCount?: number;
  thumbnail?: string;
  channelUrl: string;
}

export type YoutubeCookiesSource = 'saved' | 'env';

export interface YoutubeCookiesStatus {
  configured: boolean;
  source: YoutubeCookiesSource | null;
  /** True when cookies are stored in app storage and can be cleared from the UI. */
  managed: boolean;
  updatedAt?: string;
}

export interface SystemStatus {
  ok: boolean;
  version: string;
  env: string;
  uptimeSeconds: number;
  ffmpeg: { available: boolean; version?: string };
  ffprobe: { available: boolean; version?: string };
  ytdlp: { available: boolean; version?: string; label?: string };
  libass: boolean;
  youtube: {
    apiConfigured: boolean;
    mediaMode: 'auto' | 'off';
    cookiesConfigured: boolean;
    cookiesSource: YoutubeCookiesSource | null;
    cookiesManaged: boolean;
    cookiesUpdatedAt?: string;
  };
  kick: { enabled: boolean };
  limits: {
    maxUploadMb: number;
    maxSourceSeconds: number;
    maxClipSeconds: number;
    maxConcurrentJobs: number;
  };
  authEnabled: boolean;
  directUrlEnabled: boolean;
  storage: {
    path: string;
    writable: boolean;
    freeBytes?: number;
    totalBytes?: number;
  };
}

export interface AiTextStatus {
  available: boolean;
  provider: 'local' | 'ollama' | 'openai' | 'none';
  model?: string;
  label: string;
  local: boolean;
  reason?: string;
}

export interface AiTranscriptionStatus {
  available: boolean;
  provider: string;
  model?: string;
  label: string;
  reason?: string;
}

export interface AiStatus {
  text: AiTextStatus;
  transcription: AiTranscriptionStatus;
  captions: { youtube: boolean; language: string };
  limits: { maxAnalyzeSeconds: number; maxSuggestions: number };
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface AiHighlightSuggestion {
  id: string;
  start: number;
  end: number;
  duration: number;
  title: string;
  hook: string;
  reason: string;
  score: number;
  source: 'ai' | 'heuristic';
}

export interface AiHighlightsResult {
  suggestions: AiHighlightSuggestion[];
  mode: 'ai' | 'heuristic';
  provider?: string;
  model?: string;
  analyzed: { start: number; end: number; truncated: boolean };
  note?: string;
}

export interface AiSubtitleResult {
  srt: string;
  cueCount: number;
  source: 'youtube' | 'transcription';
  language?: string;
  duration: number;
}
