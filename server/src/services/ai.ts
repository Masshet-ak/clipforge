import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config';
import { AppError } from '../lib/errors';
import { execCapture } from '../lib/exec';
import { log } from '../lib/logger';
import { canonicalYouTubeUrl } from '../lib/urls';
import type {
  AiHighlightSuggestion,
  AiHighlightsResult,
  AiStatus,
  AiSubtitleResult,
  AiTextStatus,
  AiTranscriptionStatus,
  SourceRecord,
} from '../types';
import { parseSrt, type SrtCue } from './ffmpeg';
import {
  ensureLocalLlmServer,
  localLlmFiles,
  localWhisperFiles,
} from './localAi';
import { getSourceMedia, requireSource } from './sources';
import { resolveInside, storagePaths } from './storage';
import { getTools } from './system';
import { downloadYouTubeSegment, mapYtDlpError, ytDlpRuntimeArgs } from './youtube';
import { getYoutubeCookiesFile } from './youtubeCookies';

const MAX_SUGGESTIONS = 6;
const DEFAULT_SUGGESTIONS = 5;
const MAX_TRANSCRIPT_CHARS = 24_000;
const STATUS_TTL_MS = 12_000;
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const LANGUAGE_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/;

const HOOK_WORDS =
  /\b(secret|truth|hack|trick|mistake|wrong|never|always|best|worst|insane|crazy|unbelievable|shocking|actually|here'?s|how|why|what|biggest|changed|stop|watch|free|money|rich|fail|failed|huge|important|warning|revealed|nobody|everyone|you won'?t|did you|listen)\b/gi;

/* ------------------------------------------------------------------ */
/* Provider configuration                                              */
/* ------------------------------------------------------------------ */

interface ResolvedTextProvider {
  provider: 'local' | 'ollama' | 'openai';
  /** Ollama root (no /v1 suffix), OpenAI-compatible base ending in /v1, or a local marker. */
  baseUrl: string;
  apiKey?: string;
  model: string;
  label: string;
}

interface TextResolution {
  status: AiTextStatus;
  provider: ResolvedTextProvider | null;
}

interface TranscribeProvider {
  provider: 'openai' | 'openai-compatible' | 'local-whisper';
  baseUrl: string;
  apiKey?: string;
  model: string;
  label: string;
  cliPath?: string;
  modelPath?: string;
}

interface TranscriptionResolution {
  status: AiTranscriptionStatus;
  provider: TranscribeProvider | null;
}

interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

interface SourceRange {
  start: number;
  end: number;
  truncated: boolean;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function hostOf(baseUrl: string): string {
  return parseUrl(baseUrl)?.host ?? baseUrl;
}

function hostnameOf(baseUrl: string): string {
  return (parseUrl(baseUrl)?.hostname ?? '').toLowerCase();
}

function isLocalUrl(baseUrl: string): boolean {
  const hostname = hostnameOf(baseUrl).replace(/^\[|\]$/g, '');
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname.endsWith('.localhost')
  );
}

function isOfficialOpenAi(baseUrl: string): boolean {
  return hostnameOf(baseUrl) === 'api.openai.com';
}

function ollamaRoot(baseUrl: string): string {
  const normalized = stripTrailingSlash(baseUrl.trim() || 'http://127.0.0.1:11434');
  return normalized.replace(/\/v1$/i, '');
}

function openAiBase(baseUrl: string): string {
  return stripTrailingSlash(baseUrl.trim() || 'https://api.openai.com/v1');
}

function captionLanguage(value?: string): string {
  const candidate = (value ?? config.aiCaptionLang ?? '').trim();
  return LANGUAGE_RE.test(candidate) ? candidate : 'en';
}

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

function liveNotSupported(): AppError {
  return new AppError(
    422,
    'AI_LIVE_NOT_SUPPORTED',
    'AI features work on recordings, not live streams.',
    'Wait for the VOD, import a recording, or generate an .srt after a live capture.',
  );
}

let textResolutionCache: { at: number; value: TextResolution } | null = null;

function invalidateTextCache(): void {
  textResolutionCache = null;
}

async function resolveTextProvider(force = false): Promise<TextResolution> {
  if (!force && textResolutionCache && Date.now() - textResolutionCache.at < STATUS_TTL_MS) {
    return textResolutionCache.value;
  }
  let value: TextResolution;
  try {
    value = await doResolveTextProvider();
  } catch (error) {
    log.warn(`AI provider check failed: ${(error as Error).message}`);
    value = {
      status: {
        available: false,
        provider: 'none',
        label: 'Unavailable',
        local: false,
        reason: 'The AI provider could not be checked.',
      },
      provider: null,
    };
  }
  textResolutionCache = { at: Date.now(), value };
  return value;
}

async function doResolveTextProvider(): Promise<TextResolution> {
  const mode = config.aiProvider;
  if (mode === 'off') {
    return {
      status: {
        available: false,
        provider: 'none',
        label: 'Disabled',
        local: false,
        reason: 'AI is disabled (AI_PROVIDER=off). Heuristic highlights and manual subtitles still work.',
      },
      provider: null,
    };
  }
  if (mode === 'ollama') return probeOllama(true);
  if (mode === 'openai') return probeOpenAi();
  if (mode === 'local') return probeLocalText(true);
  if (config.aiBaseUrl || config.aiApiKey) return probeOpenAi();
  const bundled = localLlmFiles();
  if (bundled) return probeLocalText(false);
  return probeOllama(false);
}

function probeLocalText(explicit: boolean): TextResolution {
  const files = localLlmFiles();
  if (!files) {
    return {
      status: {
        available: false,
        provider: explicit ? 'local' : 'none',
        label: explicit ? 'Built-in AI (unavailable)' : 'Not configured',
        local: true,
        reason: explicit
          ? 'The built-in AI files were not found. Re-extract the complete portable folder, or set AI_PROVIDER=ollama/openai and configure a provider.'
          : 'No built-in AI model or Ollama server is available.',
      },
      provider: null,
    };
  }
  const provider: ResolvedTextProvider = {
    provider: 'local',
    baseUrl: '',
    model: files.modelName,
    label: files.label,
  };
  return {
    status: {
      available: true,
      provider: 'local',
      model: files.modelName,
      label: files.label,
      local: true,
    },
    provider,
  };
}

async function probeOllama(explicit: boolean): Promise<TextResolution> {
  const root = ollamaRoot(config.aiBaseUrl);
  const local = isLocalUrl(root);

  const unreachable = (reason: string): TextResolution => ({
    status: {
      available: false,
      provider: explicit ? 'ollama' : 'none',
      label: explicit ? 'Ollama (unavailable)' : 'Not configured',
      local,
      reason,
    },
    provider: null,
  });

  const reachableFailure = (reason: string, model?: string): TextResolution => ({
    status: {
      available: false,
      provider: 'ollama',
      ...(model ? { model } : {}),
      label: model ? `Ollama · ${model}` : 'Ollama',
      local,
      reason,
    },
    provider: null,
  });

  let response: Response;
  try {
    response = await fetch(`${root}/api/tags`, { signal: AbortSignal.timeout(4000) });
  } catch {
    return unreachable(
      `No Ollama server responded at ${root}. Start Ollama locally, set AI_BASE_URL for a remote Ollama host, or configure an OpenAI-compatible provider with AI_BASE_URL and AI_API_KEY.`,
    );
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return unreachable(`Ollama at ${root} returned HTTP ${response.status} while listing models.`);
  }
  const payload = (await response.json().catch(() => null)) as
    | { models?: Array<{ name?: string; model?: string }> }
    | null;
  const names = (payload?.models ?? [])
    .map((item) => item.name || item.model || '')
    .filter(Boolean);

  const configuredModel = config.aiModel.trim();
  let model = '';
  if (configuredModel) {
    const match = names.find(
      (name) => name === configuredModel || name.startsWith(`${configuredModel}:`),
    );
    if (!match) {
      return reachableFailure(
        `Ollama is running at ${root}, but model "${configuredModel}" is not installed. Run "ollama pull ${configuredModel}" or update AI_MODEL.`,
        configuredModel,
      );
    }
    model = match;
  } else {
    const chatModels = names.filter(
      (name) => !/embed|nomic-embed|mxbai|bge-|minilm|all-minilm/i.test(name),
    );
    const preferred =
      chatModels.find((name) => /qwen|llama|mistral|gemma|phi|deepseek|gpt-oss/i.test(name)) ??
      chatModels[0] ??
      names[0] ??
      '';
    if (!preferred) {
      return reachableFailure(
        `Ollama is running at ${root}, but no models are installed. Run "ollama pull qwen3.5:4b" or set AI_MODEL.`,
      );
    }
    model = preferred;
  }

  const provider: ResolvedTextProvider = {
    provider: 'ollama',
    baseUrl: root,
    model,
    label: `Ollama · ${model}`,
  };
  return {
    status: { available: true, provider: 'ollama', model, label: provider.label, local },
    provider,
  };
}

async function probeOpenAi(): Promise<TextResolution> {
  const base = openAiBase(config.aiBaseUrl);
  const host = hostOf(base);
  const official = isOfficialOpenAi(base);
  const local = isLocalUrl(base);
  const key = config.aiApiKey.trim();
  const model = config.aiModel.trim() || (official ? 'gpt-4o-mini' : '');
  const label = model
    ? `${official ? 'OpenAI' : `OpenAI-compatible (${host})`} · ${model}`
    : 'OpenAI-compatible';

  const failed = (reason: string): TextResolution => ({
    status: {
      available: false,
      provider: 'openai',
      ...(model ? { model } : {}),
      label: model ? `${official ? 'OpenAI' : 'OpenAI-compatible'} · ${model}` : 'OpenAI-compatible',
      local,
      reason,
    },
    provider: null,
  });

  if (!model) {
    return failed('Set AI_MODEL to the chat model name provided by your OpenAI-compatible endpoint.');
  }
  if (!key && official) {
    return failed('Set AI_API_KEY for the OpenAI API.');
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;

  try {
    const response = await fetch(`${base}/models`, {
      headers,
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403) {
        return failed(
          'The AI provider rejected AI_API_KEY (HTTP 401/403). Check the key and AI_BASE_URL.',
        );
      }
      if (response.status !== 429 && response.status !== 404 && response.status !== 405) {
        return failed(
          `The AI provider at ${host} returned HTTP ${response.status} while checking models.`,
        );
      }
    } else {
      await response.body?.cancel().catch(() => {});
    }
  } catch {
    return failed(`Could not reach the AI provider at ${host}. Check AI_BASE_URL and network access.`);
  }

  const provider: ResolvedTextProvider = {
    provider: 'openai',
    baseUrl: base,
    apiKey: key || undefined,
    model,
    label,
  };
  return {
    status: { available: true, provider: 'openai', model, label, local },
    provider,
  };
}

function resolveTranscription(textProvider: ResolvedTextProvider | null): TranscriptionResolution {
  const explicitBase = config.aiTranscribeBaseUrl.trim();
  const explicitKey = config.aiTranscribeApiKey.trim();
  const model = config.aiTranscribeModel.trim() || 'whisper-1';
  let base = '';
  let key = '';
  let fromTextProvider = false;

  const bundledWhisper = localWhisperFiles();

  if (explicitBase) {
    base = stripTrailingSlash(explicitBase);
    key = explicitKey || config.aiApiKey.trim();
  } else if (explicitKey) {
    base = 'https://api.openai.com/v1';
    key = explicitKey;
  } else if (bundledWhisper) {
    const provider: TranscribeProvider = {
      provider: 'local-whisper',
      baseUrl: '',
      model: bundledWhisper.modelName,
      label: bundledWhisper.label,
      cliPath: bundledWhisper.cliPath,
      modelPath: bundledWhisper.modelPath,
    };
    return {
      status: {
        available: true,
        provider: provider.provider,
        model: bundledWhisper.modelName,
        label: bundledWhisper.label,
      },
      provider,
    };
  } else if (
    textProvider?.provider === 'openai' &&
    isOfficialOpenAi(textProvider.baseUrl) &&
    textProvider.apiKey
  ) {
    base = textProvider.baseUrl;
    key = textProvider.apiKey;
    fromTextProvider = true;
  }

  const notConfigured = (reason: string): TranscriptionResolution => ({
    status: { available: false, provider: 'none', label: 'Not configured', reason },
    provider: null,
  });

  if (!base) {
    return notConfigured(
      'Configure AI_TRANSCRIBE_BASE_URL and AI_TRANSCRIBE_API_KEY (Whisper-compatible) to transcribe uploads and Kick recordings. YouTube videos can use YouTube captions.',
    );
  }
  if (isOfficialOpenAi(base) && !key) {
    return notConfigured('Set AI_TRANSCRIBE_API_KEY (or AI_API_KEY) for OpenAI transcription.');
  }

  const official = isOfficialOpenAi(base);
  const label = `${official ? 'OpenAI' : hostOf(base)} · ${model}${fromTextProvider ? ' (via AI_API_KEY)' : ''}`;
  const provider: TranscribeProvider = {
    provider: official ? 'openai' : 'openai-compatible',
    baseUrl: base,
    apiKey: key || undefined,
    model,
    label,
  };
  return {
    status: { available: true, provider: provider.provider, model, label },
    provider,
  };
}

export async function getAiStatus(): Promise<AiStatus> {
  const text = await resolveTextProvider();
  const transcription = resolveTranscription(text.provider);
  return {
    text: text.status,
    transcription: transcription.status,
    captions: {
      youtube: getTools().ytdlp.available,
      language: captionLanguage(),
    },
    limits: {
      maxAnalyzeSeconds: config.aiMaxAnalyzeSeconds,
      maxSuggestions: MAX_SUGGESTIONS,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Text model calls                                                    */
/* ------------------------------------------------------------------ */

function buildProviderError(status: number, rawBody: string, label: string): AppError {
  let detail = '';
  try {
    const parsed = JSON.parse(rawBody) as
      | { error?: { message?: string } | string; message?: string; detail?: string }
      | null;
    if (parsed) {
      if (typeof parsed.error === 'string') detail = parsed.error;
      else if (parsed.error?.message) detail = parsed.error.message;
      else if (typeof parsed.message === 'string') detail = parsed.message;
      else if (typeof parsed.detail === 'string') detail = parsed.detail;
    }
  } catch {
    detail = rawBody;
  }
  detail = detail.replace(/\s+/g, ' ').trim().slice(0, 280);

  if (status === 401 || status === 403) {
    return new AppError(
      502,
      'AI_AUTH_FAILED',
      'The AI provider rejected the configured credentials.',
      'Check AI_API_KEY (or AI_TRANSCRIBE_API_KEY) and AI_BASE_URL on the server, then restart the app.',
    );
  }
  if (status === 429) {
    return new AppError(
      429,
      'AI_RATE_LIMITED',
      'The AI provider is rate-limiting requests right now.',
      'Wait a moment and try again, or check your provider plan and quota.',
    );
  }
  const suffix = detail ? ` Provider said: ${detail}` : '';
  return new AppError(502, 'AI_PROVIDER_ERROR', `${label} returned HTTP ${status}.${suffix}`);
}

async function providerHttpError(response: Response, label: string): Promise<AppError> {
  const text = await response.text().catch(() => '');
  return buildProviderError(response.status, text, label);
}

function aiFetchError(label: string, error: unknown): AppError {
  if (error instanceof AppError) return error;
  const name = (error as { name?: string })?.name ?? '';
  if (name === 'TimeoutError' || name === 'AbortError') {
    return new AppError(
      504,
      'AI_TIMEOUT',
      'The AI provider did not respond in time.',
      'Try a shorter range or lower AI_MAX_ANALYZE_MINUTES, or increase AI_TIMEOUT_SECONDS on the server.',
    );
  }
  return new AppError(
    502,
    'AI_UNREACHABLE',
    `Could not reach the AI provider (${label}).`,
    'Check AI_BASE_URL, the provider status, and network access on the server.',
  );
}

async function callTextModel(
  provider: ResolvedTextProvider,
  messages: ChatMessage[],
  maxTokens: number,
): Promise<string> {
  let baseUrl = provider.baseUrl;
  let requestModel = provider.model;
  if (provider.provider === 'local') {
    const server = await ensureLocalLlmServer();
    baseUrl = `${server.baseUrl}/v1`;
    requestModel = server.modelName;
  }

  if (provider.provider === 'ollama') {
    const send = (includeThink: boolean) =>
      fetch(`${provider.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: provider.model,
          messages,
          stream: false,
          format: 'json',
          ...(includeThink ? { think: false } : {}),
          options: {
            temperature: 0.2,
            num_predict: maxTokens,
            num_ctx: 16384,
          },
        }),
        signal: AbortSignal.timeout(config.aiTimeoutMs),
      });

    let response: Response;
    try {
      response = await send(true);
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        if (/think/i.test(text) && /(not support|unsupported|unknown|invalid)/i.test(text)) {
          response = await send(false);
          if (!response.ok) {
            throw await providerHttpError(response, 'Ollama');
          }
        } else {
          throw buildProviderError(response.status, text, 'Ollama');
        }
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw aiFetchError(provider.label, error);
    }

    const data = (await response.json().catch(() => null)) as
      | { message?: { content?: string }; response?: string; error?: string }
      | null;
    if (data?.error) {
      throw new AppError(
        502,
        'AI_PROVIDER_ERROR',
        `Ollama returned an error: ${String(data.error).slice(0, 280)}`,
      );
    }
    const content = (data?.message?.content ?? data?.response ?? '').trim();
    if (!content) {
      throw new AppError(502, 'AI_EMPTY_RESPONSE', 'The AI provider returned an empty response.');
    }
    return content;
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  const body: Record<string, unknown> = {
    model: requestModel,
    messages,
    stream: false,
  };
  if (provider.provider === 'local') {
    body.max_tokens = maxTokens;
    body.temperature = 0.2;
    body.top_p = 0.9;
    body.response_format = { type: 'json_object' };
  } else if (/^(o[1-9]|gpt-5)/i.test(requestModel)) {
    body.max_completion_tokens = maxTokens;
  } else {
    body.max_tokens = maxTokens;
    body.temperature = 0.2;
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.aiTimeoutMs),
    });
  } catch (error) {
    throw aiFetchError(provider.label, error);
  }
  if (!response.ok) throw await providerHttpError(response, provider.label);

  const data = (await response.json().catch(() => null)) as
    | {
        choices?: Array<{
          message?: { content?: string | Array<{ type?: string; text?: string }> };
        }>;
      }
    | null;
  const content = data?.choices?.[0]?.message?.content;
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    text = content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
  }
  text = text.trim();
  if (!text) {
    throw new AppError(502, 'AI_EMPTY_RESPONSE', 'The AI provider returned an empty response.');
  }
  return text;
}

function parseJsonLoose(text: string): unknown {
  let cleaned = text.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    /* try extracting a JSON block below */
  }
  const starts = [cleaned.indexOf('{'), cleaned.indexOf('[')].filter((index) => index >= 0);
  if (!starts.length) return null;
  const start = Math.min(...starts);
  const open = cleaned[start];
  const close = open === '{' ? '}' : ']';
  const end = cleaned.lastIndexOf(close);
  if (end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Captions and transcript parsing                                     */
/* ------------------------------------------------------------------ */

function cleanCaptionText(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\{\\[^}]+\}/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\u200b/g, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function parseCaptionTimestamp(value: string): number {
  const match = value.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
  if (!match) return NaN;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number(match[4].padEnd(3, '0'));
  return hours * 3600 + minutes * 60 + seconds + millis / 1000;
}

function finalizeCues(cues: SrtCue[]): SrtCue[] {
  const sorted = cues
    .filter(
      (cue) =>
        cue.text.trim() &&
        Number.isFinite(cue.start) &&
        Number.isFinite(cue.end) &&
        cue.end > cue.start,
    )
    .map((cue) => ({ start: Math.max(0, cue.start), end: cue.end, text: cleanCaptionText(cue.text) }))
    .filter((cue) => cue.text && cue.end > cue.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const deduped: SrtCue[] = [];
  for (const cue of sorted) {
    const previous = deduped[deduped.length - 1];
    const sameText =
      previous &&
      previous.text.replace(/\s+/g, ' ').toLowerCase() ===
        cue.text.replace(/\s+/g, ' ').toLowerCase() &&
      Math.abs(previous.start - cue.start) < 1;
    if (sameText && previous) {
      previous.end = Math.max(previous.end, cue.end);
      continue;
    }
    deduped.push({ ...cue });
  }

  for (let i = 0; i < deduped.length - 1; i += 1) {
    if (deduped[i].end > deduped[i + 1].start) {
      deduped[i].end = deduped[i + 1].start;
    }
  }
  return deduped
    .filter((cue) => cue.end - cue.start >= 0.15)
    .map((cue) => ({ start: round3(cue.start), end: round3(cue.end), text: cue.text }));
}

function splitTranscriptCues(cues: SrtCue[]): SrtCue[] {
  const maxChars = 42;
  const maxSeconds = 4;
  const output: SrtCue[] = [];
  for (const cue of cues) {
    const text = cue.text.replace(/\s+/g, ' ').trim();
    const duration = cue.end - cue.start;
    if (!text) continue;
    if (text.length <= maxChars && duration <= maxSeconds) {
      output.push({ ...cue, text });
      continue;
    }
    const words = text.split(/\s+/).filter(Boolean);
    if (words.length <= 1) {
      output.push({ ...cue, text });
      continue;
    }
    const chunks: string[][] = [];
    let current: string[] = [];
    let currentLength = 0;
    const flush = () => {
      if (current.length) {
        chunks.push(current);
        current = [];
        currentLength = 0;
      }
    };
    for (const word of words) {
      const nextLength = currentLength + (current.length ? 1 : 0) + word.length;
      if (current.length && nextLength > maxChars) flush();
      current.push(word);
      currentLength += (currentLength ? 1 : 0) + word.length;
      if (/[.!?]$/.test(word) && currentLength >= 24) flush();
    }
    flush();
    if (chunks.length <= 1) {
      output.push({ ...cue, text });
      continue;
    }
    const weights = chunks.map((chunk) => chunk.join(' ').length + 1);
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    let cursor = cue.start;
    for (let index = 0; index < chunks.length; index += 1) {
      const end =
        index === chunks.length - 1
          ? cue.end
          : cursor + (duration * weights[index]) / totalWeight;
      output.push({
        start: round3(cursor),
        end: round3(end),
        text: chunks[index].join(' '),
      });
      cursor = end;
    }
  }
  return finalizeCues(output);
}

function parseJson3Captions(raw: string): SrtCue[] {
  let data: {
    events?: Array<{
      tStartMs?: number;
      dDurationMs?: number;
      segs?: Array<{ utf8?: string }>;
    }>;
  };
  try {
    data = JSON.parse(raw) as typeof data;
  } catch {
    return [];
  }
  const events = Array.isArray(data.events) ? data.events : [];
  const cues: SrtCue[] = [];
  for (const event of events) {
    if (typeof event.tStartMs !== 'number') continue;
    const text = (event.segs ?? [])
      .map((seg) => seg.utf8 ?? '')
      .join('')
      .replace(/\u200b/g, '')
      .trim();
    if (!text) continue;
    const start = Math.max(0, event.tStartMs / 1000);
    const duration =
      typeof event.dDurationMs === 'number' && event.dDurationMs > 0
        ? event.dDurationMs / 1000
        : 2;
    cues.push({ start, end: start + duration, text });
  }
  return finalizeCues(cues);
}

function parseVttCaptions(raw: string): SrtCue[] {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SrtCue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const timeIndex = lines.findIndex((line) => line.includes('-->'));
    if (timeIndex === -1) continue;
    const [left, right] = lines[timeIndex].split('-->');
    if (!left || !right) continue;
    const start = parseCaptionTimestamp(left.trim());
    const end = parseCaptionTimestamp(right.trim().split(/\s+/)[0] ?? '');
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const text = lines.slice(timeIndex + 1).join('\n');
    if (!text.trim()) continue;
    cues.push({ start, end, text });
  }
  return finalizeCues(cues);
}

function ytDlpCommand(): { cmd: string; prefixArgs: string[] } {
  const tools = getTools();
  if (!tools.ytdlp.available || !tools.ytdlp.command) {
    throw new AppError(
      503,
      'YTDLP_MISSING',
      'yt-dlp is not installed on the server.',
      'Install yt-dlp, upload your own recording, and then generate subtitles from the upload.',
    );
  }
  return { cmd: tools.ytdlp.command.cmd, prefixArgs: [...tools.ytdlp.command.prefixArgs] };
}

function youtubeCaptionLanguages(language: string): string {
  const base = language.split('-')[0].toLowerCase();
  const full = language.toLowerCase();
  // Keep the list narrow and ordered. Wildcards like "en.*" also match hundreds of
  // auto-translated tracks ("en-ar", "en-bn", ...) and trigger unnecessary downloads / 429s.
  return Array.from(
    new Set([full, base, `${base}-orig`, `${full}-orig`, `${base}-US`, `${base}-GB`]),
  ).join(',');
}

async function parseCaptionFiles(
  dir: string,
  files: string[],
  language: string,
): Promise<{ cues: SrtCue[]; language: string } | null> {
  const baseLanguage = language.split('-')[0].toLowerCase();
  const wanted = [language.toLowerCase(), baseLanguage];
  const rankFile = (name: string): number => {
    const match = name.match(/^sub\.(.+)\.(json3|vtt|srt)$/i);
    if (!match) return 99;
    const lang = match[1].toLowerCase();
    const ext = match[2].toLowerCase();
    const langRank = lang === wanted[0] ? 0 : lang === wanted[1] ? 1 : lang.startsWith(wanted[1]) ? 2 : 3;
    const extRank = ext === 'json3' ? 0 : ext === 'vtt' ? 1 : 2;
    return langRank * 10 + extRank;
  };
  const sorted = [...files].sort((a, b) => rankFile(a) - rankFile(b) || a.localeCompare(b));
  return sorted.length ? await readCaptionFile(dir, sorted, language) : null;
}

async function runYouTubeCaptionPass(
  videoId: string,
  language: string,
  auto: boolean,
  dir: string,
): Promise<{ cues: SrtCue[]; language: string } | null> {
  const command = ytDlpCommand();
  const args = [...command.prefixArgs, ...ytDlpRuntimeArgs()];
  const cookiesFile = getYoutubeCookiesFile();
  if (cookiesFile) {
    args.push('--cookies', cookiesFile);
  }
  args.push(
    '--skip-download',
    '--ignore-no-formats-error',
    '--no-playlist',
    '--no-warnings',
    '--no-check-formats',
    auto ? '--write-auto-subs' : '--write-subs',
    '--sub-langs',
    youtubeCaptionLanguages(language),
    '--sub-format',
    'json3/vtt/best',
    '--paths',
    dir,
    '-o',
    'sub.%(ext)s',
    canonicalYouTubeUrl(videoId),
  );

  const result = await execCapture(command.cmd, args, {
    timeoutMs: 45_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.errorMessage?.includes('ENOENT')) {
    throw new AppError(500, 'YTDLP_MISSING', 'yt-dlp is not installed on the server.');
  }
  if (result.timedOut) {
    throw new AppError(
      504,
      'YOUTUBE_CAPTIONS_TIMEOUT',
      'Fetching YouTube captions took too long.',
      'Try again, or upload an .srt subtitle file in the editor.',
    );
  }

  const entries = await fsp.readdir(dir).catch(() => [] as string[]);
  const files = entries.filter((name) => /^sub\..+\.(json3|vtt|srt)$/i.test(name));
  const parsed = await parseCaptionFiles(dir, files, language);
  if (result.code !== 0) {
    // yt-dlp can exit non-zero after partially succeeding (for example when one of
    // several requested tracks is rate-limited). Use whatever was written, if valid.
    const detail = `${result.stderr}\n${result.stdout}`;
    if (parsed) {
      log.warn(
        `yt-dlp captions (${auto ? 'auto' : 'manual'}) exited ${result.code} but usable captions were written: ${result.stderr.slice(-600)}`,
      );
      return parsed;
    }
    log.warn(
      `yt-dlp captions (${auto ? 'auto' : 'manual'}) failed (${result.code}): ${result.stderr.slice(-1200)}`,
    );
    const mapped = mapYtDlpError(detail);
    if (mapped.code === 'YOUTUBE_RATE_LIMITED') {
      throw new AppError(
        429,
        'YOUTUBE_RATE_LIMITED',
        'YouTube rate-limited caption downloads (HTTP 429 Too Many Requests).',
        'Wait a few minutes and try again, or upload an .srt subtitle file in the editor.',
      );
    }
    throw mapped;
  }
  return parsed;
}

async function readCaptionFile(
  dir: string,
  files: string[],
  language: string,
): Promise<{ cues: SrtCue[]; language: string } | null> {
  for (const file of files) {
    const fullPath = path.join(dir, file);
    const raw = await fsp.readFile(fullPath, 'utf8').catch(() => '');
    if (!raw.trim()) continue;
    let cues: SrtCue[] = [];
    if (file.toLowerCase().endsWith('.json3')) cues = parseJson3Captions(raw);
    else if (file.toLowerCase().endsWith('.srt')) cues = finalizeCues(parseSrt(raw));
    else cues = parseVttCaptions(raw);
    if (cues.length) {
      const match = file.match(/^sub\.(.+)\.(?:json3|vtt|srt)$/i);
      return { cues, language: match?.[1] || language };
    }
  }
  return null;
}

function isCaptionFallbackError(error: unknown): error is AppError {
  return (
    error instanceof AppError &&
    (error.code === 'YOUTUBE_RATE_LIMITED' ||
      error.code === 'YOUTUBE_FORMAT_UNAVAILABLE' ||
      error.code === 'YOUTUBE_MEDIA_FAILED')
  );
}

async function fetchYouTubeCaptions(
  videoId: string,
  language: string,
): Promise<{ cues: SrtCue[]; language: string } | null> {
  const dir = resolveInside(storagePaths.tmp, `ai-subs-${crypto.randomUUID()}`);
  await fsp.mkdir(dir, { recursive: true });
  try {
    try {
      const manual = await runYouTubeCaptionPass(videoId, language, false, dir);
      if (manual) return manual;
    } catch (error) {
      // Manual captions may be unavailable or return a track error while auto captions
      // still work. Bot-check, timeout and missing-tool errors are fatal for both passes.
      const code = error instanceof AppError ? error.code : '';
      if (
        code === 'YOUTUBE_BOT_CHECK' ||
        code === 'YOUTUBE_CAPTIONS_TIMEOUT' ||
        code === 'YOUTUBE_RATE_LIMITED' ||
        code === 'YTDLP_MISSING' ||
        code === 'YOUTUBE_MEDIA_DISABLED'
      ) {
        throw error;
      }
      log.warn(`Manual YouTube caption pass failed; trying auto captions: ${code || 'unknown'}`);
    }
    const entries = await fsp.readdir(dir).catch(() => [] as string[]);
    for (const name of entries) {
      await fsp.rm(path.join(dir, name), { force: true }).catch(() => {});
    }
    const auto = await runYouTubeCaptionPass(videoId, language, true, dir);
    if (auto) return auto;
    return null;
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/* ------------------------------------------------------------------ */
/* Audio extraction and transcription                                  */
/* ------------------------------------------------------------------ */

function clampCuesToRange(
  cues: SrtCue[],
  rangeStart: number,
  rangeEnd: number,
  shiftToZero: boolean,
): SrtCue[] {
  const clamped: SrtCue[] = [];
  for (const cue of cues) {
    const start = Math.max(cue.start, rangeStart);
    const end = Math.min(cue.end, rangeEnd);
    if (end - start < 0.15) continue;
    const text = cleanCaptionText(cue.text);
    if (!text) continue;
    clamped.push({
      start: shiftToZero ? Math.max(0, start - rangeStart) : start,
      end: shiftToZero ? Math.max(0, end - rangeStart) : end,
      text,
    });
  }
  return finalizeCues(clamped);
}

async function extractAudioTrack(
  input: { kind: 'file'; path: string } | { kind: 'hls'; url: string; referer?: string },
  start: number,
  duration: number,
  outputPath: string,
  format: 'mp3' | 'wav' = 'mp3',
): Promise<void> {
  const args = ['-hide_banner', '-y', '-nostdin', '-loglevel', 'error'];
  if (input.kind === 'file') {
    args.push('-ss', Math.max(0, start).toFixed(3), '-i', input.path, '-t', duration.toFixed(3));
  } else {
    args.push(
      '-ss',
      Math.max(0, start).toFixed(3),
      '-user_agent',
      BROWSER_USER_AGENT,
      ...(input.referer ? ['-referer', input.referer] : []),
      '-i',
      input.url,
      '-t',
      duration.toFixed(3),
    );
  }
  args.push('-vn', '-ac', '1', '-ar', '16000');
  if (format === 'wav') {
    args.push('-c:a', 'pcm_s16le', outputPath);
  } else {
    args.push('-c:a', 'libmp3lame', '-b:a', '32k', outputPath);
  }

  const result = await execCapture(config.ffmpegPath, args, {
    timeoutMs: config.jobTimeoutMs,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.errorMessage?.includes('ENOENT')) {
    throw new AppError(500, 'FFMPEG_MISSING', 'FFmpeg is not installed on the server.');
  }
  if (result.timedOut) {
    throw new AppError(
      504,
      'AI_AUDIO_TIMEOUT',
      'Extracting audio for transcription took too long.',
      'Try a shorter range or lower MAX_CLIP_SECONDS.',
    );
  }
  if (result.code !== 0) {
    log.warn(`AI audio extraction failed (${result.code}): ${result.stderr.slice(-1200)}`);
    const lower = result.stderr.toLowerCase();
    if (lower.includes('libmp3lame') || (lower.includes('unknown encoder') && lower.includes('mp3')) || lower.includes('encoder')) {
      throw new AppError(
        500,
        'FFMPEG_ENCODER_MISSING',
        'This FFmpeg build cannot encode audio for transcription.',
        'Install a full FFmpeg build with PCM/MP3 audio encoders, or use YouTube captions/SRT files.',
      );
    }
    throw new AppError(
      422,
      'AI_AUDIO_EXTRACT_FAILED',
      'Audio could not be extracted from this source for transcription.',
      'Make sure the source has an audio track. You can also upload an .srt file in the editor.',
    );
  }
  const stat = await fsp.stat(outputPath).catch(() => null);
  if (!stat || stat.size === 0) {
    throw new AppError(422, 'AI_AUDIO_EMPTY', 'Audio extraction produced no audio for transcription.');
  }
}

async function prepareTranscriptionAudio(
  source: SourceRecord,
  start: number,
  end: number,
  format: 'mp3' | 'wav' = 'mp3',
): Promise<{ dir: string; path: string; duration: number }> {
  const dir = resolveInside(storagePaths.tmp, `ai-${crypto.randomUUID()}`);
  await fsp.mkdir(dir, { recursive: true });
  const outputPath = path.join(dir, format === 'wav' ? 'audio.wav' : 'audio.mp3');
  try {
    if (source.platform === 'youtube') {
      const downloaded = await downloadYouTubeSegment(source, start, end, dir, () => {});
      await extractAudioTrack(
        { kind: 'file', path: downloaded },
        0,
        Math.max(0.5, end - start),
        outputPath,
        format,
      );
    } else {
      const media = await getSourceMedia(source.id);
      if (media.type === 'file') {
        await extractAudioTrack(
          { kind: 'file', path: media.path },
          start,
          Math.max(0.5, end - start),
          outputPath,
          format,
        );
      } else {
        await extractAudioTrack(
          {
            kind: 'hls',
            url: media.url,
            referer: source.platform === 'kick' ? 'https://kick.com/' : undefined,
          },
          start,
          Math.max(0.5, end - start),
          outputPath,
          format,
        );
      }
    }
    return { dir, path: outputPath, duration: Math.max(0.5, end - start) };
  } catch (error) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function transcribeLocalWhisper(
  provider: TranscribeProvider,
  audioPath: string,
  duration: number,
  languageCode: string,
): Promise<SrtCue[]> {
  const cliPath = provider.cliPath || '';
  const modelPath = provider.modelPath || '';
  if (!cliPath || !modelPath) {
    throw new AppError(
      503,
      'LOCAL_WHISPER_MISSING',
      'The built-in transcription files are missing.',
      'Re-extract the complete portable folder, then restart ClipForge.',
    );
  }
  const outputBase = path.join(path.dirname(audioPath), 'whisper-transcript');
  const threads =
    config.whisperThreads > 0
      ? config.whisperThreads
      : Math.max(2, Math.min(8, Math.floor(os.cpus().length / 2) || 4));
  const args = [
    '-m',
    modelPath,
    '-f',
    audioPath,
    '-l',
    /^[a-z]{2,3}$/.test(languageCode) ? languageCode : 'en',
    '-t',
    String(threads),
    '-osrt',
    '-of',
    outputBase,
    '-np',
  ];
  const result = await execCapture(cliPath, args, {
    timeoutMs: config.aiTranscribeTimeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.errorMessage?.includes('ENOENT') || result.errorMessage?.includes('EACCES')) {
    throw new AppError(
      500,
      'LOCAL_WHISPER_MISSING',
      'The built-in transcription tool could not start.',
      'Check that bin\\whisper\\whisper-cli.exe and its DLLs are present, then restart ClipForge.',
    );
  }
  if (result.timedOut) {
    throw new AppError(
      504,
      'AI_TIMEOUT',
      'The built-in transcription timed out.',
      'Try a shorter range, lower WHISPER_THREADS, or raise AI_TRANSCRIBE_TIMEOUT_MINUTES.',
    );
  }
  if (result.code !== 0) {
    const detail = result.stderr
      .replace(/\x1b\[[0-9;]*m/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(-300);
    log.warn(`Built-in Whisper failed (code ${result.code}): ${detail}`);
    throw new AppError(
      502,
      'AI_TRANSCRIPTION_FAILED',
      'The built-in transcription engine could not transcribe this audio.',
      'Try a shorter range with clear speech, or upload an .srt subtitle file in the editor.',
    );
  }
  const raw = await fsp.readFile(`${outputBase}.srt`, 'utf8').catch(() => '');
  const cues = splitTranscriptCues(clampCuesToRange(parseSrt(raw), 0, Math.max(0.5, duration), false));
  if (!cues.length) {
    const detail = result.stderr.replace(/\s+/g, ' ').trim().slice(-300);
    if (detail) log.warn(`Built-in Whisper returned no cues for ${audioPath}: ${detail}`);
  }
  return cues;
}

async function transcribeAudio(
  provider: TranscribeProvider,
  audioPath: string,
  duration: number,
  language?: string,
): Promise<SrtCue[]> {
  const languageCode = (language ?? captionLanguage()).split('-')[0].toLowerCase();
  if (provider.provider === 'local-whisper') {
    return transcribeLocalWhisper(provider, audioPath, duration, languageCode);
  }

  const buffer = await fsp.readFile(audioPath);
  const send = async (format: 'verbose_json' | 'srt') => {
    const form = new FormData();
    const bytes = new Uint8Array(buffer);
    form.append('file', new Blob([bytes], { type: 'audio/mpeg' }), 'audio.mp3');
    form.append('model', provider.model);
    form.append('response_format', format);
    if (/^[a-z]{2,3}$/.test(languageCode)) form.append('language', languageCode);
    const headers: Record<string, string> = {};
    if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
    return fetch(`${provider.baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers,
      body: form,
      signal: AbortSignal.timeout(config.aiTranscribeTimeoutMs),
    });
  };

  let response: Response;
  try {
    response = await send('verbose_json');
  } catch (error) {
    throw aiFetchError(provider.label, error);
  }
  if (!response.ok && (response.status === 400 || response.status === 422)) {
    await response.body?.cancel().catch(() => {});
    try {
      response = await send('srt');
    } catch (error) {
      throw aiFetchError(provider.label, error);
    }
  }
  if (!response.ok) throw await providerHttpError(response, provider.label);

  const raw = await response.text();
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }

  const clampRelative = (cues: SrtCue[]): SrtCue[] =>
    splitTranscriptCues(clampCuesToRange(cues, 0, Math.max(0.5, duration), false));

  if (parsed && typeof parsed === 'object') {
    const data = parsed as {
      text?: string;
      srt?: string;
      segments?: Array<{ start?: number; end?: number; text?: string }>;
    };
    if (Array.isArray(data.segments) && data.segments.length) {
      const cues: SrtCue[] = [];
      for (const segment of data.segments) {
        const start = Number(segment.start);
        const end = Number(segment.end);
        const text = typeof segment.text === 'string' ? segment.text.trim() : '';
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text) continue;
        cues.push({ start, end, text });
      }
      const clamped = clampRelative(cues);
      if (clamped.length) return clamped;
    }
    if (typeof data.srt === 'string' && data.srt.trim()) {
      const clamped = clampRelative(parseSrt(data.srt));
      if (clamped.length) return clamped;
    }
    if (typeof data.text === 'string' && data.text.trim()) {
      return [
        {
          start: 0,
          end: round3(Math.max(0.5, duration)),
          text: cleanCaptionText(data.text),
        },
      ];
    }
    return [];
  }

  const trimmed = raw.trim();
  if (trimmed.includes('-->')) return clampRelative(parseSrt(trimmed));
  if (trimmed) {
    return [
      {
        start: 0,
        end: round3(Math.max(0.5, duration)),
        text: cleanCaptionText(trimmed),
      },
    ];
  }
  return [];
}

/* ------------------------------------------------------------------ */
/* Range helpers                                                       */
/* ------------------------------------------------------------------ */

function resolveAnalysisRange(
  source: SourceRecord,
  startInput?: number,
  endInput?: number,
): SourceRange {
  const sourceDuration = source.duration > 0 ? source.duration : undefined;
  const maxSpan = config.aiMaxAnalyzeSeconds;
  let start = Math.max(0, startInput ?? 0);
  if (sourceDuration !== undefined) {
    if (start >= sourceDuration) {
      throw new AppError(
        400,
        'INVALID_RANGE',
        'The start time is beyond the end of the source.',
        `This source is ${formatClock(sourceDuration)} long.`,
      );
    }
    start = Math.min(start, Math.max(0, sourceDuration - 0.25));
  }
  let end = endInput ?? (sourceDuration !== undefined ? sourceDuration : start + maxSpan);
  if (!Number.isFinite(end)) {
    throw new AppError(400, 'INVALID_RANGE', 'The end time is not valid.');
  }
  if (sourceDuration !== undefined) end = Math.min(end, sourceDuration);
  if (end <= start) {
    throw new AppError(400, 'INVALID_RANGE', 'End time must be after the start time.');
  }
  let truncated = false;
  if (end - start > maxSpan + 0.001) {
    end = start + maxSpan;
    truncated = true;
  }
  return { start: round3(start), end: round3(end), truncated };
}

function resolveSubtitleRange(source: SourceRecord, startInput?: number, endInput?: number): SourceRange {
  const sourceDuration = source.duration > 0 ? source.duration : undefined;
  const maxSpan = config.maxClipSeconds;
  let start = Math.max(0, startInput ?? 0);
  if (sourceDuration !== undefined) {
    if (start >= sourceDuration) {
      throw new AppError(
        400,
        'INVALID_RANGE',
        'The start time is beyond the end of the source.',
        `This source is ${formatClock(sourceDuration)} long.`,
      );
    }
    start = Math.min(start, Math.max(0, sourceDuration - 0.25));
  }
  let end: number;
  if (endInput === undefined) {
    end = start + maxSpan;
    if (sourceDuration !== undefined) end = Math.min(end, sourceDuration);
  } else {
    end = endInput;
    if (!Number.isFinite(end)) {
      throw new AppError(400, 'INVALID_RANGE', 'The end time is not valid.');
    }
    if (sourceDuration !== undefined) end = Math.min(end, sourceDuration);
    if (end <= start) {
      throw new AppError(400, 'INVALID_RANGE', 'End time must be after the start time.');
    }
    if (end - start > maxSpan + 0.001) {
      throw new AppError(
        400,
        'RANGE_TOO_LONG',
        `Subtitles can be generated for up to ${formatClock(maxSpan)} at a time.`,
        'Shorten the selected range in the timeline, or raise MAX_CLIP_SECONDS on the server.',
      );
    }
  }
  if (end <= start) {
    throw new AppError(400, 'INVALID_RANGE', 'End time must be after the start time.');
  }
  return { start: round3(start), end: round3(end), truncated: false };
}

/* ------------------------------------------------------------------ */
/* Highlight analysis                                                  */
/* ------------------------------------------------------------------ */

function formatTranscriptForPrompt(
  cues: SrtCue[],
  maxChars: number,
): { text: string; truncated: boolean; lastEnd: number } {
  const lines: string[] = [];
  let chars = 0;
  let truncated = false;
  let lastEnd = cues[0]?.start ?? 0;
  for (const cue of cues) {
    const text = cue.text.replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    let line = `[${round2(cue.start).toFixed(1)}s] ${text}`;
    if (chars + line.length + 1 > maxChars) {
      const remaining = maxChars - chars - 1;
      if (remaining > 24) {
        line = `${line.slice(0, Math.max(0, remaining - 1)).trimEnd()}…`;
        lines.push(line);
        lastEnd = cue.end;
      }
      truncated = true;
      break;
    }
    lines.push(line);
    chars += line.length + 1;
    lastEnd = cue.end;
  }
  return { text: lines.join('\n'), truncated, lastEnd };
}

function buildHighlightMessages(
  source: SourceRecord,
  analyzed: { start: number; end: number },
  transcript: string,
  maxSuggestions: number,
): ChatMessage[] {
  const system = [
    'You are a short-form video editor who finds high-engagement moments for YouTube Shorts, TikTok and Reels.',
    `Analyze the timestamped transcript and choose up to ${maxSuggestions} self-contained moments with a strong hook and clear payoff.`,
    'Rules:',
    '- Bracketed timestamps are absolute seconds from the start of the source video.',
    '- Every clip must stay inside the analyzed range and last between 12 and 90 seconds.',
    '- Begin at the start of a thought and end at a natural payoff; never cut mid-sentence.',
    '- Prefer surprising claims, conflict, humor, concrete tips, emotional peaks or open loops.',
    '- Do not invent facts, quotes or timestamps that are not in the transcript.',
    '- Rank clips by predicted engagement.',
    'Return ONLY valid JSON in this exact shape:',
    '{"clips":[{"start":12.5,"end":41.0,"title":"Short descriptive title","hook":"Opening attention-grabbing line","reason":"Why this moment will engage viewers","score":88}]}',
  ].join('\n');
  const user = [
    `Video: "${source.title}" by ${source.author}`,
    `Analyzed range: ${round2(analyzed.start).toFixed(1)}s to ${round2(analyzed.end).toFixed(1)}s`,
    'Transcript:',
    transcript,
  ].join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

function stringField(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function normalizeAiSuggestions(
  parsed: unknown,
  rangeStart: number,
  rangeEnd: number,
  max: number,
): AiHighlightSuggestion[] {
  let items: unknown[] = [];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    for (const key of ['clips', 'suggestions', 'moments', 'highlights', 'results']) {
      if (Array.isArray(obj[key])) {
        items = obj[key] as unknown[];
        break;
      }
    }
  }

  const candidates: AiHighlightSuggestion[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    let start = Number(raw.start ?? raw.startTime ?? raw.start_time ?? raw.startSeconds);
    let end = Number(raw.end ?? raw.endTime ?? raw.end_time ?? raw.endSeconds);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    start = Math.max(rangeStart, start);
    end = Math.min(rangeEnd, end);
    if (end - start < 3) continue;
    if (end - start > 180) end = Math.min(rangeEnd, start + 180);
    if (end - start < 3) continue;

    const title = stringField(raw.title ?? raw.name, 120) || 'Highlight';
    const hook = stringField(raw.hook ?? raw.opening ?? raw.quote, 240);
    const reason = stringField(raw.reason ?? raw.why ?? raw.description, 300);
    const rawScore = Number(raw.score ?? raw.engagement ?? raw.rating ?? 75);
    let score = 75;
    if (Number.isFinite(rawScore)) {
      score = rawScore > 0 && rawScore <= 10 ? rawScore * 10 : rawScore;
      score = clamp(Math.round(score), 1, 100);
    }
    candidates.push({
      id: crypto.randomUUID(),
      start: round2(start),
      end: round2(end),
      duration: round2(end - start),
      title,
      hook,
      reason,
      score,
      source: 'ai',
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.start - b.start);
  const accepted: AiHighlightSuggestion[] = [];
  for (const candidate of candidates) {
    const overlaps = accepted.some((existing) => {
      const overlap =
        Math.min(existing.end, candidate.end) - Math.max(existing.start, candidate.start);
      return overlap > Math.min(existing.duration, candidate.duration) * 0.35;
    });
    if (overlaps) continue;
    accepted.push(candidate);
    if (accepted.length >= max) break;
  }
  return accepted;
}

function makeHeuristicSuggestion(
  start: number,
  end: number,
  text: string,
  score: number,
): AiHighlightSuggestion {
  const clean = text.replace(/\s+/g, ' ').trim();
  const sentence = clean.split(/(?<=[.!?])\s+/)[0] || clean;
  const hook =
    sentence.length > 180 ? `${sentence.slice(0, 177).trimEnd()}…` : sentence || 'Notable moment';
  const titleSource = sentence
    .replace(/^[\s"'“”\-–—]+/, '')
    .replace(/[.!?]+$/, '')
    .trim();
  const title =
    titleSource.length > 64 ? `${titleSource.slice(0, 61).trimEnd()}…` : titleSource || 'Highlight';
  const keywordHits = new Set((clean.match(HOOK_WORDS) ?? []).map((word) => word.toLowerCase())).size;
  const words = clean.split(/\s+/).filter(Boolean).length;
  const wordsPerSecond = Math.round((words / Math.max(1, end - start)) * 10) / 10;
  const reason =
    keywordHits > 0
      ? `Transcript-based pick: ${keywordHits} hook keyword${keywordHits === 1 ? '' : 's'} and ${wordsPerSecond} words/sec pacing.`
      : `Transcript-based pick from sentence flow and ${wordsPerSecond} words/sec pacing.`;
  return {
    id: crypto.randomUUID(),
    start: round2(start),
    end: round2(end),
    duration: round2(end - start),
    title,
    hook,
    reason,
    score,
    source: 'heuristic',
  };
}

function buildHeuristicSuggestions(
  cues: SrtCue[],
  rangeStart: number,
  rangeEnd: number,
  max: number,
): AiHighlightSuggestion[] {
  const items = cues
    .map((cue) => ({
      ...cue,
      start: Math.max(cue.start, rangeStart),
      end: Math.min(cue.end, rangeEnd),
      text: cleanCaptionText(cue.text).replace(/\s*\n\s*/g, ' '),
    }))
    .filter((cue) => cue.text && cue.end - cue.start >= 0.15);
  if (!items.length) return [];

  interface Candidate {
    startIndex: number;
    endIndex: number;
    start: number;
    end: number;
    score: number;
  }

  const candidates: Candidate[] = [];
  const targets = [18, 30, 45];
  for (let i = 0; i < items.length; i += 1) {
    for (const target of targets) {
      let j = i;
      while (
        j < items.length - 1 &&
        items[j].end - items[i].start < target &&
        items[j].end - items[i].start < 75
      ) {
        j += 1;
      }
      const start = items[i].start;
      const end = items[j].end;
      const duration = end - start;
      if (duration < 6 || duration > 120) continue;
      const chunk = items.slice(i, j + 1);
      const text = chunk.map((cue) => cue.text).join(' ');
      const words = text.split(/\s+/).filter(Boolean);
      if (words.length < 8) continue;
      const keywordHits = new Set(
        (text.match(HOOK_WORDS) ?? []).map((word) => word.toLowerCase()),
      ).size;
      const punctuation = (text.match(/[!?]/g) ?? []).length;
      const numbers = (text.match(/\b\d+(?:[.,]\d+)?\b/g) ?? []).length;
      const wordsPerSecond = words.length / Math.max(duration, 1);
      const openingBonus = /^(here'?s|so|the|what|why|how|did you|you|this|i|listen|imagine|nobody|everyone)/i.test(
        chunk[0].text,
      )
        ? 3
        : 0;
      const sentenceEndBonus = /[.!?]["')\]]?$/.test(chunk[chunk.length - 1].text) ? 2 : 0;
      let score =
        50 +
        Math.min(keywordHits, 5) * 4 +
        Math.min(punctuation, 4) * 1.5 +
        Math.min(numbers, 3) +
        openingBonus +
        sentenceEndBonus;
      if (duration < 10) score -= 5;
      if (duration > 60) score -= (duration - 60) * 0.15;
      if (wordsPerSecond < 1.3) score -= 4;
      else if (wordsPerSecond > 4.5) score -= 2;
      else if (wordsPerSecond >= 2.1 && wordsPerSecond <= 3.8) score += 2;
      candidates.push({ startIndex: i, endIndex: j, start, end, score });
    }
  }

  if (!candidates.length) {
    const totalStart = items[0].start;
    const totalEnd = items[items.length - 1].end;
    if (totalEnd - totalStart < 0.5) return [];
    const text = items.map((cue) => cue.text).join(' ');
    return [makeHeuristicSuggestion(totalStart, totalEnd, text, 62)];
  }

  candidates.sort((a, b) => b.score - a.score || a.start - b.start);
  const chosen: Candidate[] = [];
  for (const candidate of candidates) {
    const overlaps = chosen.some((existing) => {
      const overlap = Math.min(existing.end, candidate.end) - Math.max(existing.start, candidate.start);
      return overlap > Math.min(existing.end - existing.start, candidate.end - candidate.start) * 0.3;
    });
    if (overlaps) continue;
    chosen.push(candidate);
    if (chosen.length >= max) break;
  }

  return chosen.map((candidate) => {
    const text = items
      .slice(candidate.startIndex, candidate.endIndex + 1)
      .map((cue) => cue.text)
      .join(' ');
    return makeHeuristicSuggestion(
      candidate.start,
      candidate.end,
      text,
      clamp(Math.round(candidate.score), 40, 95),
    );
  });
}

export interface HighlightRequest {
  sourceId: string;
  start?: number;
  end?: number;
  srt?: string;
  maxSuggestions?: number;
}

export async function suggestHighlights(input: HighlightRequest): Promise<AiHighlightsResult> {
  const source = requireSource(input.sourceId);
  if (source.isLive) throw liveNotSupported();

  const maxSuggestions = clamp(
    Math.round(input.maxSuggestions ?? DEFAULT_SUGGESTIONS),
    1,
    MAX_SUGGESTIONS,
  );
  const providedSrt = input.srt?.trim();
  let srtCues: SrtCue[] = [];
  if (providedSrt) {
    srtCues = parseSrt(providedSrt);
    if (!srtCues.length) {
      throw new AppError(
        400,
        'INVALID_SRT',
        'The supplied subtitle text could not be parsed as SRT.',
        'Provide valid cues like "1 / 00:00:01,000 --> 00:00:03,000 / Caption text".',
      );
    }
  }

  const requestedStart = input.start ?? 0;
  const requestedEnd =
    input.end ??
    (srtCues.length
      ? requestedStart + Math.max(0.5, ...srtCues.map((cue) => cue.end))
      : undefined);
  const range = resolveAnalysisRange(source, requestedStart, requestedEnd);
  const language = captionLanguage();

  let absoluteCues: SrtCue[] = [];
  let transcriptKind: 'srt' | 'youtube' | 'transcription' | null = null;
  let youtubeMessage = '';
  let captionError: AppError | null = null;
  let captionRateLimited = false;

  if (srtCues.length) {
    absoluteCues = clampCuesToRange(
      srtCues.map((cue) => ({
        start: range.start + cue.start,
        end: range.start + cue.end,
        text: cue.text,
      })),
      range.start,
      range.end,
      false,
    );
    transcriptKind = 'srt';
  } else if (source.platform === 'youtube' && source.youtubeId) {
    try {
      const captions = await fetchYouTubeCaptions(source.youtubeId, language);
      if (captions && captions.cues.length) {
        absoluteCues = clampCuesToRange(captions.cues, range.start, range.end, false);
        if (absoluteCues.length) transcriptKind = 'youtube';
        else youtubeMessage = 'No YouTube captions were found inside the selected range.';
      } else {
        youtubeMessage = `No YouTube captions were found in ${language} for this video.`;
      }
    } catch (error) {
      if (isCaptionFallbackError(error)) {
        captionError = error;
        captionRateLimited = error.code === 'YOUTUBE_RATE_LIMITED';
        log.warn(
          `YouTube caption download failed (${error.code}); falling back to audio transcription.`,
        );
      } else {
        throw error;
      }
    }
  }

  if (!absoluteCues.length && transcriptKind !== 'srt') {
    const textProbe = await resolveTextProvider();
    const transcription = resolveTranscription(textProbe.provider);
    if (!transcription.provider) {
      if (captionError) throw captionError;
      if (source.platform === 'youtube') {
        throw new AppError(
          409,
          'AI_TRANSCRIPT_UNAVAILABLE',
          youtubeMessage || `No YouTube captions were found in ${language} for this video.`,
          'Choose a different range, upload an .srt subtitle file in the editor, or configure AI_TRANSCRIBE_BASE_URL and AI_TRANSCRIBE_API_KEY for Whisper-compatible transcription.',
        );
      }
      throw new AppError(
        409,
        'AI_TRANSCRIPTION_NOT_CONFIGURED',
        'Highlights need a transcript, and no transcription service is configured for uploads and Kick recordings.',
        'Upload or paste an .srt subtitle file in the editor, or configure AI_TRANSCRIBE_BASE_URL and AI_TRANSCRIBE_API_KEY (Whisper-compatible) on the server.',
      );
    }
    const audio = await prepareTranscriptionAudio(
      source,
      range.start,
      range.end,
      transcription.provider.provider === 'local-whisper' ? 'wav' : 'mp3',
    );
    try {
      const rawCues = await transcribeAudio(
        transcription.provider,
        audio.path,
        audio.duration,
        language,
      );
      absoluteCues = clampCuesToRange(
        rawCues.map((cue) => ({
          start: range.start + cue.start,
          end: range.start + cue.end,
          text: cue.text,
        })),
        range.start,
        range.end,
        false,
      );
      if (absoluteCues.length) transcriptKind = 'transcription';
    } finally {
      await fsp.rm(audio.dir, { recursive: true, force: true }).catch(() => {});
    }
    if (!absoluteCues.length) {
      throw new AppError(
        409,
        'AI_NO_TRANSCRIPT_IN_RANGE',
        'No speech could be transcribed in the selected range.',
        'Try a different range that contains dialogue, or upload an .srt subtitle file.',
      );
    }
  }

  if (!absoluteCues.length) {
    throw new AppError(
      409,
      'AI_NO_TRANSCRIPT_IN_RANGE',
      'No transcript lines were found in the selected range.',
      'Try a different range, or upload an .srt subtitle file.',
    );
  }

  const formatted = formatTranscriptForPrompt(absoluteCues, MAX_TRANSCRIPT_CHARS);
  if (!formatted.text.trim()) {
    throw new AppError(409, 'AI_NO_TRANSCRIPT_IN_RANGE', 'No usable transcript text was found in the selected range.');
  }
  const analyzedEnd = formatted.truncated
    ? Math.min(range.end, Math.max(range.start + 0.5, round2(formatted.lastEnd)))
    : range.end;
  const analyzed = {
    start: round2(range.start),
    end: round2(analyzedEnd),
    truncated: range.truncated || formatted.truncated,
  };

  const noteParts: string[] = [];
  if (captionRateLimited) {
    noteParts.push(
      'YouTube captions were rate-limited (HTTP 429), so the transcript was generated from the audio instead.',
    );
  } else if (captionError) {
    noteParts.push(
      'YouTube captions could not be fetched, so the transcript was generated from the audio instead.',
    );
  }
  if (range.truncated) {
    noteParts.push(
      `Only the first ${formatClock(config.aiMaxAnalyzeSeconds)} of the selection was analyzed (AI_MAX_ANALYZE_MINUTES=${Math.round(config.aiMaxAnalyzeSeconds / 60)}).`,
    );
  }
  if (formatted.truncated) {
    noteParts.push('The transcript was truncated to fit the AI model context.');
  }

  const textResolution = await resolveTextProvider();
  let suggestions: AiHighlightSuggestion[] = [];
  let mode: 'ai' | 'heuristic' = 'heuristic';
  let providerName: string | undefined;
  let modelName: string | undefined;

  if (textResolution.provider) {
    try {
      const raw = await callTextModel(
        textResolution.provider,
        buildHighlightMessages(source, analyzed, formatted.text, maxSuggestions),
        1200,
      );
      const parsed = parseJsonLoose(raw);
      const normalized = normalizeAiSuggestions(parsed, analyzed.start, analyzed.end, maxSuggestions);
      if (normalized.length) {
        suggestions = normalized;
        mode = 'ai';
        providerName = textResolution.provider.provider;
        modelName = textResolution.provider.model;
      } else {
        log.warn(
          `AI highlight response had no usable clips (${textResolution.provider.provider}/${textResolution.provider.model}).`,
        );
        noteParts.push(
          'The AI model did not return usable clip suggestions, so transcript-based picks are shown instead.',
        );
      }
    } catch (error) {
      const message =
        error instanceof AppError ? error.message : 'The AI highlight request failed.';
      log.warn(
        `AI highlight request failed (${textResolution.provider.provider}/${textResolution.provider.model}): ${message}`,
      );
      invalidateTextCache();
      noteParts.push(`${message} Showing transcript-based highlights instead.`);
    }
  }

  if (!suggestions.length) {
    suggestions = buildHeuristicSuggestions(absoluteCues, analyzed.start, analyzed.end, maxSuggestions);
    mode = 'heuristic';
    if (!textResolution.provider && textResolution.status.reason) {
      noteParts.unshift(`${textResolution.status.reason} Using transcript-based highlights instead.`);
    }
  }

  if (!suggestions.length) {
    throw new AppError(
      409,
      'AI_NO_HIGHLIGHTS',
      'No highlight moments could be identified in this range.',
      'Try a longer range or a different part of the video.',
    );
  }

  return {
    suggestions,
    mode,
    ...(providerName ? { provider: providerName } : {}),
    ...(modelName ? { model: modelName } : {}),
    analyzed,
    ...(noteParts.length ? { note: noteParts.join(' ') } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Subtitles                                                           */
/* ------------------------------------------------------------------ */

function srtTimestamp(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const millis = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const secs = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

function buildSrt(cues: SrtCue[]): string {
  return `${cues
    .map(
      (cue, index) =>
        `${index + 1}\n${srtTimestamp(cue.start)} --> ${srtTimestamp(cue.end)}\n${cue.text}`,
    )
    .join('\n\n')}\n`;
}

export interface SubtitleRequest {
  sourceId: string;
  start?: number;
  end?: number;
  language?: string;
}

export async function generateSubtitles(input: SubtitleRequest): Promise<AiSubtitleResult> {
  const source = requireSource(input.sourceId);
  if (source.isLive) throw liveNotSupported();

  const range = resolveSubtitleRange(source, input.start, input.end);
  const language = captionLanguage(input.language);
  let cues: SrtCue[] = [];
  let cueSource: 'youtube' | 'transcription' | null = null;
  let usedLanguage = language;
  let youtubeProblem = '';
  let captionError: AppError | null = null;

  if (source.platform === 'youtube' && source.youtubeId) {
    try {
      const captions = await fetchYouTubeCaptions(source.youtubeId, language);
      if (captions && captions.cues.length) {
        const clipped = clampCuesToRange(captions.cues, range.start, range.end, true);
        if (clipped.length) {
          cues = clipped;
          cueSource = 'youtube';
          usedLanguage = captions.language || language;
        } else {
          youtubeProblem = 'No YouTube captions were found inside the selected range.';
        }
      } else {
        youtubeProblem = `No YouTube captions were found in ${language} for this video.`;
      }
    } catch (error) {
      if (!isCaptionFallbackError(error)) throw error;
      captionError = error;
      youtubeProblem = error.message;
      log.warn(
        `YouTube caption download failed (${error.code}); falling back to audio transcription for subtitles.`,
      );
    }
  }

  if (!cueSource) {
    const textProbe = await resolveTextProvider();
    const transcription = resolveTranscription(textProbe.provider);
    if (!transcription.provider) {
      if (captionError) throw captionError;
      if (source.platform === 'youtube') {
        throw new AppError(
          409,
          'AI_TRANSCRIPTION_NOT_CONFIGURED',
          youtubeProblem || `No YouTube captions were found in ${language} for this video.`,
          'Configure AI_TRANSCRIBE_BASE_URL and AI_TRANSCRIBE_API_KEY for Whisper-compatible transcription, upload an .srt subtitle file, or choose another video.',
        );
      }
      throw new AppError(
        409,
        'AI_TRANSCRIPTION_NOT_CONFIGURED',
        'Automatic subtitles for uploads and Kick recordings need a transcription service.',
        transcription.status.reason ||
          'Set AI_TRANSCRIBE_BASE_URL and AI_TRANSCRIBE_API_KEY on the server, or upload an .srt subtitle file in the editor.',
      );
    }

    const audio = await prepareTranscriptionAudio(
      source,
      range.start,
      range.end,
      transcription.provider.provider === 'local-whisper' ? 'wav' : 'mp3',
    );
    try {
      const rawCues = await transcribeAudio(
        transcription.provider,
        audio.path,
        audio.duration,
        language,
      );
      const clipped = clampCuesToRange(rawCues, 0, Math.max(0.5, audio.duration), true);
      if (!clipped.length) {
        throw new AppError(
          502,
          'AI_EMPTY_TRANSCRIPT',
          'The transcription service returned no speech for this range.',
          'Try a different range that contains dialogue, or upload an .srt file.',
        );
      }
      cues = clipped;
      cueSource = 'transcription';
    } finally {
      await fsp.rm(audio.dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  return {
    srt: buildSrt(cues),
    cueCount: cues.length,
    source: cueSource,
    language: usedLanguage,
    duration: round2(range.end - range.start),
  };
}
