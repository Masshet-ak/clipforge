import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

const serverRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(serverRoot, '..');

// Load server/.env first, then the repository root .env. Existing values win.
dotenv.config({ path: path.join(serverRoot, '.env') });
dotenv.config({ path: path.join(repoRoot, '.env') });

function envString(name: string, fallback = ''): string {
  const value = process.env[name];
  return value === undefined ? fallback : value.trim();
}

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw || !raw.trim()) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function envBool(name: string, fallback = false): boolean {
  const raw = process.env[name];
  if (!raw) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

function resolveFromRoot(value: string, fallback: string): string {
  const target = value.trim() || fallback;
  return path.isAbsolute(target) ? target : path.resolve(repoRoot, target);
}

function envPath(name: string): string {
  const value = envString(name);
  if (!value) return '';
  return path.isAbsolute(value) ? value : path.resolve(repoRoot, value);
}

// Bare command names stay on PATH; relative paths are anchored to the repo root
// so tools keep working when spawned from per-job working directories.
function envToolPath(name: string, fallback = ''): string {
  const value = envString(name, fallback);
  if (!value) return '';
  return /[\\/]/.test(value) ? path.resolve(repoRoot, value) : value;
}

function readVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

const mediaModeRaw = envString('YOUTUBE_MEDIA_MODE', 'auto').toLowerCase();
if (mediaModeRaw !== 'auto' && mediaModeRaw !== 'off') {
  throw new Error('YOUTUBE_MEDIA_MODE must be either "auto" or "off".');
}

const aiProviderRaw = envString('AI_PROVIDER', 'auto').toLowerCase();
if (!['auto', 'local', 'ollama', 'openai', 'off'].includes(aiProviderRaw)) {
  throw new Error('AI_PROVIDER must be one of: auto, local, ollama, openai, off.');
}

const basicAuthUser = envString('BASIC_AUTH_USER');
const basicAuthPass = envString('BASIC_AUTH_PASS');
if (Boolean(basicAuthUser) !== Boolean(basicAuthPass)) {
  throw new Error('Set both BASIC_AUTH_USER and BASIC_AUTH_PASS, or neither.');
}

const clientOrigins = envString('CLIENT_ORIGIN')
  .split(',')
  .map((origin) => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);

export const config = {
  version: readVersion(),
  env: envString('NODE_ENV', 'development'),
  isProduction: envString('NODE_ENV', 'development') === 'production',
  port: envInt('PORT', 8787, 1, 65535),
  serverRoot,
  repoRoot,
  storageDir: resolveFromRoot(envString('STORAGE_DIR'), 'storage'),
  clientDist: resolveFromRoot(envString('CLIENT_DIST'), path.join('client', 'dist')),
  clientOrigins,
  trustProxy: envBool('TRUST_PROXY', false),

  maxUploadBytes: envInt('MAX_UPLOAD_MB', 2048, 1, 20480) * 1024 * 1024,
  maxUploadMb: envInt('MAX_UPLOAD_MB', 2048, 1, 20480),
  maxSourceSeconds: envInt('MAX_SOURCE_SECONDS', 21600, 60, 86400),
  maxClipSeconds: envInt('MAX_CLIP_SECONDS', 300, 2, 3600),
  maxDownloadMb: envInt('MAX_DOWNLOAD_MB', 2048, 16, 20480),
  maxConcurrentJobs: envInt('MAX_CONCURRENT_JOBS', 2, 1, 8),
  jobTimeoutMs: envInt('JOB_TIMEOUT_MINUTES', 20, 1, 180) * 60 * 1000,

  sourceTtlMs: envInt('SOURCE_TTL_HOURS', 72, 1, 24 * 365) * 60 * 60 * 1000,
  clipTtlDays: envInt('CLIP_TTL_DAYS', 0, 0, 3650),
  cleanupIntervalMs: envInt('CLEANUP_INTERVAL_MINUTES', 30, 1, 1440) * 60 * 1000,

  ffmpegPath: envToolPath('FFMPEG_PATH', 'ffmpeg') || 'ffmpeg',
  ffprobePath: envToolPath('FFPROBE_PATH', 'ffprobe') || 'ffprobe',
  ytdlpPath: envToolPath('YTDLP_PATH'),
  youtubeApiKey: envString('YOUTUBE_API_KEY'),
  youtubeMediaMode: mediaModeRaw as 'auto' | 'off',
  ytdlpCookiesFile: envPath('YTDLP_COOKIES_FILE'),

  allowDirectUrl: envBool('ALLOW_DIRECT_URL', true),
  allowPrivateMediaUrls: envBool('ALLOW_PRIVATE_MEDIA_URLS', false),

  captionFont: envString('CAPTION_FONT') || (process.platform === 'win32' ? 'Arial' : 'DejaVu Sans'),

  // AI assistant (optional). The portable Windows bundle includes a small local
  // llama.cpp model and whisper.cpp model; developers can instead point at Ollama,
  // an OpenAI-compatible API, or any Whisper-compatible endpoint.
  aiProvider: aiProviderRaw as 'auto' | 'local' | 'ollama' | 'openai' | 'off',
  aiBaseUrl: envString('AI_BASE_URL'),
  aiApiKey: envString('AI_API_KEY'),
  aiModel: envString('AI_MODEL'),
  aiTimeoutMs: envInt('AI_TIMEOUT_SECONDS', 240, 10, 900) * 1000,
  aiMaxAnalyzeSeconds: envInt('AI_MAX_ANALYZE_MINUTES', 30, 2, 240) * 60,
  aiCaptionLang: envString('AI_CAPTION_LANG', 'en') || 'en',
  aiTranscribeBaseUrl: envString('AI_TRANSCRIBE_BASE_URL'),
  aiTranscribeApiKey: envString('AI_TRANSCRIBE_API_KEY'),
  aiTranscribeModel: envString('AI_TRANSCRIBE_MODEL', 'whisper-1') || 'whisper-1',
  aiTranscribeTimeoutMs: envInt('AI_TRANSCRIBE_TIMEOUT_MINUTES', 10, 1, 60) * 60 * 1000,

  localLlmServerPath: envPath('LOCAL_LLM_SERVER_PATH'),
  localLlmModelPath: envPath('LOCAL_LLM_MODEL_PATH'),
  localLlmModelName: envString('LOCAL_LLM_MODEL_NAME', 'qwen2.5-1.5b-instruct') || 'qwen2.5-1.5b-instruct',
  localLlmContextSize: envInt('LOCAL_LLM_CONTEXT_SIZE', 16384, 2048, 32768),
  localLlmThreads: envInt('LOCAL_LLM_THREADS', 0, 0, 64),
  localLlmStartupTimeoutMs: envInt('LOCAL_LLM_STARTUP_TIMEOUT_SECONDS', 90, 10, 300) * 1000,
  whisperCliPath: envPath('WHISPER_CLI_PATH'),
  whisperModelPath: envPath('WHISPER_MODEL_PATH'),
  whisperThreads: envInt('WHISPER_THREADS', 0, 0, 64),

  basicAuth:
    basicAuthUser && basicAuthPass ? { user: basicAuthUser, pass: basicAuthPass } : null,
  rateLimitDisabled: envBool('RATE_LIMIT_DISABLED', false),
} as const;

export type AppConfig = typeof config;
