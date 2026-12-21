import type {
  AiHighlightsRequest,
  AiHighlightsResult,
  AiStatus,
  AiSubtitlesRequest,
  AiSubtitleResult,
  ClipRequestPayload,
  DiagnosticResult,
  PublicClip,
  PublicJob,
  PublicSource,
  ResolveResponse,
  StatsResponse,
  SystemStatus,
  YoutubeCookiesStatus,
} from './types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

export function apiUrl(path: string): string {
  // Asset URLs returned by the server are absolute API paths (e.g. /api/clips/:id/poster).
  // Re-base them onto API_BASE so split deployments with a custom VITE_API_BASE_URL work too.
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/api/') ? path.slice(4) : path;
  return `${API_BASE}${normalized.startsWith('/') ? normalized : `/${normalized}`}`;
}

export class ApiError extends Error {
  status: number;
  code: string;
  hint?: string;

  constructor(status: number, code: string, message: string, hint?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.hint = hint;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

interface ErrorPayload {
  error?: { code?: string; message?: string; hint?: string };
}

export function toApiError(status: number, payload: unknown): ApiError {
  const body = (payload ?? {}) as ErrorPayload;
  const error = body.error;
  if (error?.message) {
    return new ApiError(status, error.code || 'REQUEST_FAILED', error.message, error.hint);
  }
  if (status === 0) {
    return new ApiError(
      0,
      'NETWORK_ERROR',
      'The ClipForge server could not be reached.',
      'Check that the backend is running and that VITE_API_BASE_URL points to it.',
    );
  }
  return new ApiError(status, 'REQUEST_FAILED', `The request failed (HTTP ${status}).`);
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const hasBody = options.body !== undefined;
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      method: options.method ?? (hasBody ? 'POST' : 'GET'),
      credentials: 'include',
      headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
      body: hasBody ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw toApiError(0, null);
  }

  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) throw toApiError(response.status, payload);
  return payload as T;
}

export function uploadVideo(
  file: File,
  handlers: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<PublicSource> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', apiUrl('/sources/upload'));
    xhr.withCredentials = true;
    xhr.responseType = 'text';

    const abortHandler = () => xhr.abort();
    if (handlers.signal) {
      if (handlers.signal.aborted) {
        reject(new ApiError(0, 'UPLOAD_ABORTED', 'The upload was canceled.'));
        return;
      }
      handlers.signal.addEventListener('abort', abortHandler, { once: true });
    }

    const cleanup = () => handlers.signal?.removeEventListener('abort', abortHandler);

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      handlers.onProgress?.(Math.min(1, event.loaded / Math.max(1, event.total)));
    };
    xhr.onload = () => {
      cleanup();
      let payload: unknown = null;
      try {
        payload = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        payload = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        const source = (payload as { source?: PublicSource } | null)?.source;
        if (source) {
          resolve(source);
        } else {
          reject(new ApiError(502, 'BAD_RESPONSE', 'The server returned an unexpected upload response.'));
        }
      } else {
        reject(toApiError(xhr.status, payload));
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(toApiError(0, null));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new ApiError(0, 'UPLOAD_ABORTED', 'The upload was canceled.'));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new ApiError(0, 'UPLOAD_TIMEOUT', 'The upload timed out.'));
    };

    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}

export const api = {
  // Sources
  resolve: (url: string) => request<ResolveResponse>('/sources/resolve', { body: { url } }),
  kickLive: (slug: string) => request<{ source: PublicSource }>('/sources/kick-live', { body: { slug } }),
  getSource: (id: string) => request<{ source: PublicSource }>(`/sources/${encodeURIComponent(id)}`),
  listSources: () => request<{ sources: PublicSource[] }>('/sources'),
  deleteSource: (id: string) => request<void>(`/sources/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  deleteAllSources: () => request<{ deleted: number }>('/sources', { method: 'DELETE' }),

  // Clips & jobs
  createClip: (payload: ClipRequestPayload) =>
    request<{ job: PublicJob; deduplicated: boolean }>('/clips', { body: payload }),
  listClips: () => request<{ clips: PublicClip[] }>('/clips'),
  deleteClip: (id: string) => request<void>(`/clips/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  deleteAllClips: () => request<{ deleted: number }>('/clips', { method: 'DELETE' }),
  listJobs: () => request<{ jobs: PublicJob[] }>('/jobs'),
  getJob: (id: string) => request<{ job: PublicJob }>(`/jobs/${encodeURIComponent(id)}`),
  cancelJob: (id: string) => request<{ job: PublicJob }>(`/jobs/${encodeURIComponent(id)}/cancel`, { body: {} }),

  // AI assistant
  getAiStatus: () => request<{ ai: AiStatus }>('/ai/status'),
  suggestHighlights: (payload: AiHighlightsRequest) =>
    request<AiHighlightsResult>('/ai/highlights', { body: payload }),
  generateSubtitles: (payload: AiSubtitlesRequest) =>
    request<AiSubtitleResult>('/ai/subtitles', { body: payload }),

  // System
  getStatus: () => request<{ status: SystemStatus }>('/system/status'),
  runDiagnostics: () => request<{ results: DiagnosticResult[] }>('/system/diagnostics', { body: {} }),
  getYoutubeCookies: () => request<{ cookies: YoutubeCookiesStatus }>('/system/youtube/cookies'),
  updateYoutubeCookies: (content: string) =>
    request<{ cookies: YoutubeCookiesStatus }>('/system/youtube/cookies', {
      method: 'PUT',
      body: { content },
    }),
  clearYoutubeCookies: () =>
    request<{ cookies: YoutubeCookiesStatus }>('/system/youtube/cookies', { method: 'DELETE' }),
  getStats: () => request<StatsResponse>('/stats'),
  cleanup: () => request<{ sourcesRemoved: number; clipsRemoved: number }>('/system/cleanup', { body: {} }),
};

export function sourceMediaUrl(source: PublicSource): string {
  return source.previewUrl ? apiUrl(source.previewUrl) : '';
}

export function sourcePosterUrl(source: PublicSource): string {
  return source.posterUrl ? apiUrl(source.posterUrl) : '';
}

export function clipDownloadUrl(clip: PublicClip): string {
  return apiUrl(clip.downloadUrl);
}

export function clipPosterUrl(clip: PublicClip): string {
  return clip.posterUrl ? apiUrl(clip.posterUrl) : '';
}
