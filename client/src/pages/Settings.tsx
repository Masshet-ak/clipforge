import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Captions,
  CheckCircle2,
  Cookie,
  Cpu,
  HardDrive,
  Info,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import { cn } from '../lib/cn';
import { formatBytes, formatDuration, formatUptime, relativeTime } from '../lib/format';
import type { AiStatus, Aspect, CaptionPosition, DiagnosticResult, Quality } from '../lib/types';
import {
  Button,
  Callout,
  ConfirmDialog,
  PageHeader,
  ProgressBar,
  RangeControl,
  Segmented,
  Spinner,
  Toggle,
} from '../components/ui';
import { DEFAULT_PREFS, useLibrary } from '../context/LibraryContext';
import { useToast } from '../context/ToastContext';

const ENV_NOTES: Array<{ name: string; description: string; fallback: string }> = [
  { name: 'PORT', description: 'HTTP port for the API and, in production, the built web app.', fallback: '8787' },
  { name: 'STORAGE_DIR', description: 'Folder for uploads, rendered clips, posters, temp files and metadata.', fallback: './storage' },
  { name: 'MAX_UPLOAD_MB', description: 'Largest accepted upload in megabytes.', fallback: '2048' },
  { name: 'MAX_CLIP_SECONDS', description: 'Longest clip the editor and API will render.', fallback: '300' },
  { name: 'MAX_CONCURRENT_JOBS', description: 'How many FFmpeg renders can run at the same time.', fallback: '2' },
  { name: 'SOURCE_TTL_HOURS', description: 'Age after which unused cached sources are cleaned up.', fallback: '72' },
  { name: 'YOUTUBE_API_KEY', description: 'Optional official YouTube Data API key for reliable metadata.', fallback: 'not set' },
  { name: 'YTDLP_COOKIES_FILE', description: 'Optional fallback cookies.txt path on the server. Cookies updated from Settings → YouTube cookies are stored in app storage and take priority.', fallback: 'not set' },
  { name: 'YOUTUBE_MEDIA_MODE', description: '“auto” allows server-side yt-dlp segment downloads; “off” disables them.', fallback: 'auto' },
  { name: 'ALLOW_DIRECT_URL', description: 'Allow importing direct MP4 / HLS links.', fallback: 'true' },
  { name: 'ALLOW_PRIVATE_MEDIA_URLS', description: 'Allow direct URLs that resolve to private or loopback addresses.', fallback: 'false' },
  { name: 'AI_PROVIDER', description: 'AI text provider: auto uses a hosted endpoint, bundled local model or Ollama; also local / ollama / openai / off.', fallback: 'auto' },
  { name: 'AI_BASE_URL', description: 'Ollama root URL, or an OpenAI-compatible base URL ending in /v1.', fallback: 'not set' },
  { name: 'AI_API_KEY', description: 'Server-side key for an OpenAI-compatible text provider. Never sent to the browser.', fallback: 'not set' },
  { name: 'AI_MODEL', description: 'Chat model name. Empty auto-picks an installed Ollama model.', fallback: 'auto' },
  { name: 'AI_TRANSCRIBE_BASE_URL', description: 'Whisper-compatible transcription endpoint (for example OpenAI /v1 or local faster-whisper).', fallback: 'not set' },
  { name: 'AI_TRANSCRIBE_API_KEY', description: 'Server-side key for transcription. Falls back to AI_API_KEY when unset.', fallback: 'not set' },
  { name: 'AI_TRANSCRIBE_MODEL', description: 'Transcription model name sent to the endpoint above.', fallback: 'whisper-1' },
  { name: 'AI_CAPTION_LANG', description: 'Default caption / transcript language requested from YouTube and transcription.', fallback: 'en' },
  { name: 'AI_MAX_ANALYZE_MINUTES', description: 'Longest range sent for highlight analysis in one request (minutes).', fallback: '30' },
  { name: 'AI_TIMEOUT_SECONDS', description: 'Timeout for a single AI text-model request. Local CPU-only models can be slow.', fallback: '240' },
  { name: 'AI_TRANSCRIBE_TIMEOUT_MINUTES', description: 'Timeout for a single transcription request (including the built-in Whisper model).', fallback: '10' },
  { name: 'LOCAL_LLM_SERVER_PATH', description: 'Built-in llama-server.exe path. The portable launcher sets this automatically.', fallback: 'auto' },
  { name: 'LOCAL_LLM_MODEL_PATH', description: 'Built-in GGUF chat model path. The portable launcher sets this automatically.', fallback: 'auto' },
  { name: 'WHISPER_CLI_PATH', description: 'Built-in whisper-cli.exe path. The portable launcher sets this automatically.', fallback: 'auto' },
  { name: 'WHISPER_MODEL_PATH', description: 'Built-in Whisper .bin model path. The portable launcher sets this automatically.', fallback: 'auto' },
];

const MAX_COOKIE_FILE_BYTES = 512 * 1024;

export default function SettingsPage() {
  const library = useLibrary();
  const location = useLocation();
  const { status, statusError, prefs, updatePrefs, resetPrefs, refreshStatus, refreshAll, refreshSources, refreshStats } = library;
  const { toast, errorToast } = useToast();

  const [diagnostics, setDiagnostics] = useState<DiagnosticResult[] | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [clearSourcesOpen, setClearSourcesOpen] = useState(false);
  const [clearingSources, setClearingSources] = useState(false);
  const [showEnvNotes, setShowEnvNotes] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [aiStatusError, setAiStatusError] = useState<string | null>(null);
  const [aiRefreshing, setAiRefreshing] = useState(false);
  const [cookieText, setCookieText] = useState('');
  const [cookieFile, setCookieFile] = useState<{ name: string; content: string } | null>(null);
  const [savingCookies, setSavingCookies] = useState(false);
  const [clearingCookies, setClearingCookies] = useState(false);
  const [clearCookiesOpen, setClearCookiesOpen] = useState(false);
  const cookieFileRef = useRef<HTMLInputElement>(null);

  const loadAiStatus = useCallback(async () => {
    try {
      const { ai } = await api.getAiStatus();
      setAiStatus(ai);
      setAiStatusError(null);
    } catch (error) {
      setAiStatusError(error instanceof Error ? error.message : 'AI status could not be loaded.');
    }
  }, []);

  useEffect(() => {
    void loadAiStatus();
  }, [loadAiStatus]);

  useEffect(() => {
    if (location.hash !== '#youtube-cookies') return;
    const timer = window.setTimeout(() => {
      document.getElementById('youtube-cookies')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [location.hash]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([refreshAll(), loadAiStatus()]);
      toast({ variant: 'info', title: 'Status refreshed' });
    } finally {
      setRefreshing(false);
    }
  };

  const handleRefreshAi = async () => {
    setAiRefreshing(true);
    try {
      await loadAiStatus();
    } finally {
      setAiRefreshing(false);
    }
  };

  const handleDiagnostics = async () => {
    setDiagnosing(true);
    try {
      const { results } = await api.runDiagnostics();
      setDiagnostics(results);
      const failed = results.filter((item) => !item.ok).length;
      toast({
        variant: failed === 0 ? 'success' : 'error',
        title: failed === 0 ? 'All diagnostics passed' : `${failed} diagnostic${failed === 1 ? '' : 's'} failed`,
        description: failed === 0 ? 'FFmpeg, yt-dlp, captions and storage are ready.' : 'Review the failed checks below for fix hints.',
      });
    } catch (error) {
      errorToast(error, 'Diagnostics could not run');
    } finally {
      setDiagnosing(false);
    }
  };

  const handleCookieFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > MAX_COOKIE_FILE_BYTES) {
      toast({
        variant: 'error',
        title: 'That cookies file is too large',
        description: 'Use a Netscape cookies.txt file under 512 KB.',
      });
      return;
    }
    try {
      const content = await file.text();
      if (!content.trim()) {
        toast({ variant: 'error', title: 'That cookies file is empty' });
        return;
      }
      setCookieFile({ name: file.name, content });
      setCookieText('');
      toast({
        variant: 'info',
        title: 'Cookies file loaded',
        description: `${file.name} (${formatBytes(file.size)}) — click “Update YouTube cookies” to save it on the server.`,
      });
    } catch {
      toast({ variant: 'error', title: 'The cookies file could not be read' });
    }
  };

  const handleSaveCookies = async () => {
    const content = cookieFile?.content ?? cookieText;
    if (!content.trim()) {
      toast({ variant: 'error', title: 'Paste or upload a cookies.txt file first' });
      return;
    }
    if (new Blob([content]).size > MAX_COOKIE_FILE_BYTES) {
      toast({
        variant: 'error',
        title: 'That cookies file is too large',
        description: 'Use a Netscape cookies.txt file under 512 KB.',
      });
      return;
    }
    setSavingCookies(true);
    try {
      await api.updateYoutubeCookies(content);
      setCookieText('');
      setCookieFile(null);
      if (cookieFileRef.current) cookieFileRef.current.value = '';
      toast({
        variant: 'success',
        title: 'YouTube cookies updated',
        description:
          'New YouTube requests will use the saved cookies right away. Update them here again whenever they stop working.',
      });
      await refreshStatus();
    } catch (error) {
      errorToast(error, 'YouTube cookies could not be updated');
    } finally {
      setSavingCookies(false);
    }
  };

  const handleClearCookies = async () => {
    setClearingCookies(true);
    try {
      const { cookies } = await api.clearYoutubeCookies();
      setClearCookiesOpen(false);
      toast({
        variant: 'success',
        title: 'Saved YouTube cookies cleared',
        description: cookies.configured
          ? 'ClipForge will fall back to the cookies file configured in .env (YTDLP_COOKIES_FILE).'
          : 'YouTube requests will run without cookies until you add new ones.',
      });
      await refreshStatus();
    } catch (error) {
      errorToast(error, 'Saved YouTube cookies could not be cleared');
    } finally {
      setClearingCookies(false);
    }
  };

  const handleCleanup = async () => {
    setCleaning(true);
    try {
      const result = await api.cleanup();
      toast({
        variant: 'success',
        title: 'Cleanup complete',
        description: `${result.sourcesRemoved} expired source${result.sourcesRemoved === 1 ? '' : 's'} and ${result.clipsRemoved} expired export${result.clipsRemoved === 1 ? '' : 's'} removed.`,
      });
      await refreshAll();
    } catch (error) {
      errorToast(error, 'Cleanup failed');
    } finally {
      setCleaning(false);
    }
  };

  const handleClearSources = async () => {
    setClearingSources(true);
    try {
      const { deleted } = await api.deleteAllSources();
      toast({
        variant: 'success',
        title: deleted > 0 ? `Removed ${deleted} cached source${deleted === 1 ? '' : 's'}` : 'No sources to remove',
        description: 'Sources used by active renders are kept until the render finishes.',
      });
      setClearSourcesOpen(false);
      await Promise.all([refreshSources(), refreshStats(), refreshStatus()]);
    } catch (error) {
      errorToast(error, 'The cached sources could not be removed');
    } finally {
      setClearingSources(false);
    }
  };

  const toolRows = status
    ? [
        {
          label: 'FFmpeg',
          ok: status.ffmpeg.available,
          detail: status.ffmpeg.version || (status.ffmpeg.available ? 'Available' : 'Not found on PATH'),
          required: true,
        },
        {
          label: 'FFprobe',
          ok: status.ffprobe.available,
          detail: status.ffprobe.version || (status.ffprobe.available ? 'Available' : 'Not found on PATH'),
          required: true,
        },
        {
          label: 'yt-dlp',
          ok: status.ytdlp.available,
          detail: status.ytdlp.available ? status.ytdlp.version || 'Available' : 'Not installed — YouTube rendering unavailable',
          required: false,
        },
        {
          label: 'libass (caption burn-in)',
          ok: status.libass,
          detail: status.libass ? 'FFmpeg has the subtitles filter' : 'FFmpeg build lacks libass',
          required: true,
        },
      ]
    : [];

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        eyebrow="Workspace · Configuration"
        title="Settings"
        description="Check that the server has everything it needs, test FFmpeg and yt-dlp, and tune editor defaults. Preferences are stored in this browser only."
        actions={
          <>
            <Button variant="secondary" onClick={() => void handleRefresh()} loading={refreshing} icon={<RefreshCw className="h-4 w-4" />}>
              Refresh status
            </Button>
            <Button variant="primary" onClick={() => void handleDiagnostics()} loading={diagnosing} icon={<Wrench className="h-4 w-4" />}>
              Run diagnostics
            </Button>
          </>
        }
      />

      {statusError ? (
        <Callout tone="error" title="The ClipForge API is not responding">
          {statusError}. Make sure the server is running (npm run dev from the repository root) and that the client proxy
          or VITE_API_BASE_URL points at it.
        </Callout>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* Left column */}
        <div className="min-w-0 space-y-5">
          {/* Diagnostics */}
          <section className="panel p-5 sm:p-6" aria-label="Diagnostics">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
                  <Wrench className="h-4 w-4 text-brand-300" />
                  Server diagnostics
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-ink-400">
                  Runs live checks against FFmpeg, yt-dlp, caption libraries, the storage folder and the network. Nothing
                  is installed or changed.
                </p>
              </div>
            </div>

            {diagnostics === null ? (
              <div className="mt-4 rounded-xl border border-dashed border-white/10 bg-white/[0.02] px-4 py-6 text-center">
                <p className="text-sm text-ink-300">No diagnostics have been run in this session yet.</p>
                <Button className="mt-3" variant="secondary" onClick={() => void handleDiagnostics()} loading={diagnosing}>
                  Run diagnostics now
                </Button>
              </div>
            ) : (
              <ul className="mt-4 space-y-2">
                {diagnostics.map((item) => (
                  <li
                    key={item.id}
                    className={cn(
                      'flex items-start gap-3 rounded-xl border px-3.5 py-3',
                      item.ok ? 'border-emerald-400/15 bg-emerald-500/[0.05]' : 'border-rose-400/20 bg-rose-500/[0.06]',
                    )}
                  >
                    {item.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-ink-100">{item.label}</p>
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider',
                            item.ok ? 'bg-emerald-500/15 text-emerald-200' : 'bg-rose-500/15 text-rose-200',
                          )}
                        >
                          {item.ok ? 'Pass' : 'Fail'}
                        </span>
                      </div>
                      <p className="mt-0.5 break-words font-mono text-[11px] leading-relaxed text-ink-300">{item.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Tool status */}
          <section className="panel p-5 sm:p-6" aria-label="Installed tools">
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
              <Cpu className="h-4 w-4 text-cyan-300" />
              Installed tools
            </h2>
            {status ? (
              <ul className="mt-4 divide-y divide-white/[0.05]">
                {toolRows.map((tool) => (
                  <li key={tool.label} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <span className="flex items-center gap-2 text-sm font-medium text-ink-100">
                      {tool.ok ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" />
                      ) : tool.required ? (
                        <XCircle className="h-4 w-4 shrink-0 text-rose-300" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                      )}
                      {tool.label}
                    </span>
                    <span className="break-words font-mono text-[11px] text-ink-400 sm:text-right">{tool.detail}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mt-4 flex items-center gap-2 text-xs text-ink-400">
                <Spinner className="h-4 w-4" /> Checking installed tools…
              </div>
            )}

            {status ? (
              <div className="mt-5 grid gap-2 sm:grid-cols-2">
                {[
                  {
                    label: 'YouTube media downloads',
                    value: !status.ytdlp.available
                      ? 'Unavailable (yt-dlp missing)'
                      : status.youtube.mediaMode === 'off'
                        ? 'Disabled (YOUTUBE_MEDIA_MODE=off)'
                        : 'Enabled via yt-dlp segments',
                    ok: status.ytdlp.available && status.youtube.mediaMode !== 'off',
                  },
                  {
                    label: 'YouTube Data API key',
                    value: status.youtube.apiConfigured ? 'Configured' : 'Not set — yt-dlp metadata used',
                    ok: true,
                  },
                  {
                    label: 'YouTube cookies',
                    value: status.youtube.cookiesConfigured
                      ? status.youtube.cookiesSource === 'saved'
                        ? 'Saved in ClipForge — update below'
                        : 'From YTDLP_COOKIES_FILE (.env)'
                      : 'Not set — optional',
                    ok: true,
                  },
                  { label: 'Kick support', value: status.kick.enabled ? 'Enabled' : 'Disabled (KICK_ENABLED=false)', ok: status.kick.enabled },
                  {
                    label: 'Direct URL imports',
                    value: status.directUrlEnabled ? 'Enabled' : 'Disabled (ALLOW_DIRECT_URL=false)',
                    ok: true,
                  },
                  {
                    label: 'Basic auth',
                    value: status.authEnabled ? 'Enabled — visitors must sign in' : 'Not configured',
                    ok: true,
                  },
                ].map((row) => (
                  <div key={row.label} className="rounded-xl border border-white/[0.06] bg-white/[0.025] px-3.5 py-3">
                    <p className="text-[11px] font-medium uppercase tracking-[0.1em] text-ink-400">{row.label}</p>
                    <p className={cn('mt-1 text-[13px] font-medium', row.ok ? 'text-ink-100' : 'text-amber-200')}>{row.value}</p>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="mt-5 rounded-xl border border-white/[0.06] bg-ink-950/50 p-4">
              <p className="text-[13px] font-semibold text-ink-100">Why might YouTube rendering fail on a server?</p>
              <p className="mt-1 text-xs leading-relaxed text-ink-400">
                YouTube asks cloud/datacenter IP addresses to confirm they are not a bot. ClipForge never bypasses
                that check. On cloud hosts such as Render you can still preview the video, but rendering from a
                YouTube link is blocked — upload your own recording instead. Running ClipForge on your own PC allows
                direct YouTube clipping. A <span className="font-mono text-ink-300">YOUTUBE_API_KEY</span> improves
                metadata (title, thumbnail, duration) only; it does not unlock media downloads. The exact yt-dlp error
                is shown in the editor.
              </p>
            </div>
          </section>

          {/* YouTube cookies */}
          <section id="youtube-cookies" className="panel scroll-mt-24 p-5 sm:p-6" aria-label="YouTube cookies">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
                  <Cookie className="h-4 w-4 text-amber-300" />
                  YouTube cookies
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-ink-400">
                  When YouTube downloads or captions stop working, update the server cookies here instead of editing{' '}
                  <span className="font-mono text-xs text-ink-300">.env</span> or restarting. Upload or paste a Netscape{' '}
                  <span className="font-mono text-xs text-ink-300">cookies.txt</span> exported from an account you are
                  authorized to use. Cookies stay on the server and are never sent back to this page.
                </p>
              </div>
              {status ? (
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider',
                    status.youtube.cookiesConfigured
                      ? 'bg-emerald-500/15 text-emerald-200'
                      : 'bg-white/[0.06] text-ink-300',
                  )}
                >
                  {status.youtube.cookiesConfigured ? 'Configured' : 'Not set'}
                </span>
              ) : null}
            </div>

            {status ? (
              <div
                className={cn(
                  'mt-4 rounded-xl border px-3.5 py-3',
                  status.youtube.cookiesConfigured
                    ? 'border-emerald-400/15 bg-emerald-500/[0.05]'
                    : 'border-white/[0.07] bg-white/[0.025]',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-medium text-ink-100">
                    {status.youtube.cookiesConfigured
                      ? status.youtube.cookiesSource === 'saved'
                        ? 'Saved in ClipForge (server storage)'
                        : 'Loaded from YTDLP_COOKIES_FILE (.env)'
                      : 'No YouTube cookies configured'}
                  </span>
                  {status.youtube.cookiesUpdatedAt ? (
                    <span className="font-mono text-[11px] text-ink-400">
                      updated {relativeTime(status.youtube.cookiesUpdatedAt)}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-ink-400">
                  {status.youtube.cookiesSource === 'saved'
                    ? 'App-saved cookies take priority over YTDLP_COOKIES_FILE and apply to new requests immediately.'
                    : status.youtube.cookiesSource === 'env'
                      ? 'To replace these from the app, update them below — app-saved cookies take priority without editing .env.'
                      : 'Cookies are optional. Only use cookies for an account you are authorized to access; ClipForge never bypasses bot checks, DRM, paywalls or memberships.'}
                </p>
              </div>
            ) : (
              <div className="mt-4 flex items-center gap-2 text-xs text-ink-400">
                <Spinner className="h-4 w-4" /> Checking cookie status…
              </div>
            )}

            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={cookieFileRef}
                  type="file"
                  accept=".txt,text/plain"
                  className="hidden"
                  onChange={(event) => void handleCookieFile(event)}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => cookieFileRef.current?.click()}
                  disabled={savingCookies || clearingCookies}
                  icon={<Upload className="h-3.5 w-3.5" />}
                >
                  Upload cookies.txt
                </Button>
                {cookieFile ? (
                  <span className="flex items-center gap-1.5 text-xs text-ink-400">
                    <span className="max-w-[240px] truncate font-mono text-ink-300">{cookieFile.name}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setCookieFile(null);
                        if (cookieFileRef.current) cookieFileRef.current.value = '';
                      }}
                      className="text-ink-400 transition hover:text-rose-300"
                      aria-label="Discard loaded cookies file"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ) : null}
              </div>

              <label className="block">
                <span className="mb-1.5 block text-[13px] font-medium text-ink-200">Or paste cookies.txt contents</span>
                <textarea
                  value={cookieText}
                  onChange={(event) => {
                    setCookieText(event.target.value);
                    if (cookieFile && event.target.value) setCookieFile(null);
                  }}
                  rows={5}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={'# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t…\tNAME\tVALUE'}
                  aria-label="YouTube cookies.txt contents"
                  className="input w-full resize-y font-mono text-xs leading-relaxed"
                  disabled={savingCookies}
                />
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => void handleSaveCookies()}
                  loading={savingCookies}
                  disabled={(!cookieFile && !cookieText.trim()) || clearingCookies}
                  icon={<Cookie className="h-4 w-4" />}
                >
                  {savingCookies ? 'Updating cookies…' : 'Update YouTube cookies'}
                </Button>
                {status?.youtube.cookiesManaged ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setClearCookiesOpen(true)}
                    disabled={savingCookies || clearingCookies}
                    icon={<Trash2 className="h-4 w-4" />}
                  >
                    Clear saved cookies
                  </Button>
                ) : null}
              </div>
              <p className="text-[11px] leading-relaxed text-ink-500">
                Netscape format only (tab-separated cookie lines, up to 512 KB). Saving replaces the previous app
                cookies right away without a restart. If downloads or captions fail again later, come back here and
                upload a fresh export.
              </p>
            </div>
          </section>

          {/* AI assistant */}
          <section className="panel p-5 sm:p-6" aria-label="AI assistant">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
                  <Sparkles className="h-4 w-4 text-brand-300" />
                  AI assistant
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-ink-400">
                  Optional helpers for finding highlights and generating captions. The portable Windows app includes
                  local models, so these work without any setup; server deployments can use Ollama or OpenAI-compatible
                  providers and still fall back to transcript heuristics. Provider keys stay on the server and never
                  reach the browser.
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void handleRefreshAi()}
                loading={aiRefreshing}
                icon={<RefreshCw className="h-3.5 w-3.5" />}
              >
                Recheck
              </Button>
            </div>

            {aiStatusError ? (
              <Callout tone="error" className="mt-4" title="AI status unavailable">
                {aiStatusError}
              </Callout>
            ) : null}

            {aiStatus ? (
              <div className="mt-4 space-y-3">
                <div
                  className={cn(
                    'rounded-xl border px-3.5 py-3',
                    aiStatus.text.available
                      ? 'border-emerald-400/15 bg-emerald-500/[0.05]'
                      : 'border-white/[0.07] bg-white/[0.025]',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-medium text-ink-100">
                      <Sparkles className="h-3.5 w-3.5 text-brand-300" />
                      Highlight ranking (text model)
                    </span>
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider',
                        aiStatus.text.available
                          ? 'bg-emerald-500/15 text-emerald-200'
                          : 'bg-white/[0.06] text-ink-300',
                      )}
                    >
                      {aiStatus.text.available ? 'Ready' : 'Transcript fallback'}
                    </span>
                  </div>
                  <p className="mt-1 break-words font-mono text-[11px] leading-relaxed text-ink-300">
                    {aiStatus.text.available
                      ? `${aiStatus.text.label}${aiStatus.text.local ? ' (local)' : ''}`
                      : aiStatus.text.reason || 'No AI text provider is configured.'}
                  </p>
                </div>

                <div
                  className={cn(
                    'rounded-xl border px-3.5 py-3',
                    aiStatus.transcription.available
                      ? 'border-emerald-400/15 bg-emerald-500/[0.05]'
                      : 'border-white/[0.07] bg-white/[0.025]',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-medium text-ink-100">
                      <Captions className="h-3.5 w-3.5 text-brand-300" />
                      Captions &amp; transcription
                    </span>
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider',
                        aiStatus.transcription.available
                          ? 'bg-emerald-500/15 text-emerald-200'
                          : 'bg-white/[0.06] text-ink-300',
                      )}
                    >
                      {aiStatus.transcription.available ? 'Ready' : 'Not configured'}
                    </span>
                  </div>
                  <p className="mt-1 break-words font-mono text-[11px] leading-relaxed text-ink-300">
                    {aiStatus.transcription.available
                      ? aiStatus.transcription.label
                      : aiStatus.transcription.reason || 'No transcription service is configured.'}
                  </p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-ink-400">
                    YouTube captions via yt-dlp:{' '}
                    <span className={aiStatus.captions.youtube ? 'text-emerald-200' : 'text-amber-200'}>
                      {aiStatus.captions.youtube ? 'available' : 'yt-dlp not detected'}
                    </span>{' '}
                    · default language <span className="font-mono text-ink-300">{aiStatus.captions.language}</span>.
                    Uploaded .srt files always work as a transcript source.
                  </p>
                </div>

                <p className="text-[11px] leading-relaxed text-ink-500">
                  Highlight analysis limit: {formatDuration(aiStatus.limits.maxAnalyzeSeconds)} per request (raise{' '}
                  <span className="font-mono text-ink-400">AI_MAX_ANALYZE_MINUTES</span> to extend) · up to{' '}
                  {aiStatus.limits.maxSuggestions} suggestions per run.
                </p>
              </div>
            ) : !aiStatusError ? (
              <div className="mt-4 flex items-center gap-2 text-xs text-ink-400">
                <Spinner className="h-4 w-4" /> Checking AI providers…
              </div>
            ) : null}
          </section>

          {/* Environment reference */}
          <section className="panel p-5 sm:p-6" aria-label="Environment variables">
            <button
              type="button"
              onClick={() => setShowEnvNotes((value) => !value)}
              aria-expanded={showEnvNotes}
              className="flex w-full items-center justify-between gap-3 text-left"
            >
              <span>
                <span className="flex items-center gap-2 font-display text-lg font-semibold text-white">
                  <Info className="h-4 w-4 text-brand-300" />
                  Environment reference
                </span>
                <span className="mt-1 block text-sm text-ink-400">
                  Server configuration lives in <span className="font-mono text-xs text-ink-300">.env</span> — secrets never
                  reach the browser.
                </span>
              </span>
              <span className="shrink-0 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-ink-300">
                {showEnvNotes ? 'Hide' : 'Show'}
              </span>
            </button>
            {showEnvNotes ? (
              <div className="mt-4 overflow-x-auto rounded-xl border border-white/[0.06]">
                <table className="w-full min-w-[560px] text-left text-xs">
                  <thead className="bg-white/[0.03] text-[10px] uppercase tracking-[0.12em] text-ink-400">
                    <tr>
                      <th className="px-3.5 py-2.5 font-semibold">Variable</th>
                      <th className="px-3.5 py-2.5 font-semibold">Purpose</th>
                      <th className="px-3.5 py-2.5 font-semibold">Default</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {ENV_NOTES.map((row) => (
                      <tr key={row.name}>
                        <td className="whitespace-nowrap px-3.5 py-2.5 font-mono text-[11px] text-brand-200">{row.name}</td>
                        <td className="px-3.5 py-2.5 leading-relaxed text-ink-300">{row.description}</td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 font-mono text-[11px] text-ink-400">{row.fallback}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>

          {/* Danger zone */}
          <section className="panel border-rose-400/15 p-5 sm:p-6" aria-label="Maintenance and cleanup">
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
              <AlertTriangle className="h-4 w-4 text-rose-300" />
              Maintenance &amp; cleanup
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-ink-400">
              ClipForge cleans expired temporary files automatically on a schedule. You can also trigger cleanup or wipe
              cached sources now. Deleting sources never deletes finished exports.
            </p>
            <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
              <Button variant="secondary" onClick={() => void handleCleanup()} loading={cleaning} icon={<Trash2 className="h-4 w-4" />}>
                Run cleanup now
              </Button>
              <Button
                variant="danger"
                onClick={() => setClearSourcesOpen(true)}
                icon={<Trash2 className="h-4 w-4" />}
              >
                Delete all cached sources
              </Button>
              <Link to="/exports" className="btn btn-ghost btn-md">
                Manage exports
              </Link>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-ink-500">
              “Run cleanup now” removes sources older than <span className="font-mono text-ink-400">SOURCE_TTL_HOURS</span>{' '}
              (and exports older than <span className="font-mono text-ink-400">CLIP_TTL_DAYS</span> when set). “Delete all
              cached sources” removes every cached source that is not currently being rendered.
            </p>
          </section>
        </div>

        {/* Right column */}
        <div className="min-w-0 space-y-5">
          {/* Editor defaults */}
          <section className="panel space-y-5 p-5" aria-label="Editor defaults">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 font-display text-base font-semibold text-white">
                  <SlidersHorizontal className="h-4 w-4 text-brand-300" />
                  Editor defaults
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-ink-400">
                  Applied when you open the editor. Saved in this browser.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  resetPrefs();
                  toast({ variant: 'info', title: 'Editor defaults reset' });
                }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-ink-300 transition hover:bg-white/[0.06] hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>
            </div>

            <div>
              <span className="mb-1.5 block text-[13px] font-medium text-ink-200">Default format</span>
              <Segmented<Aspect>
                options={[
                  { value: '9:16', label: '9:16' },
                  { value: '16:9', label: '16:9' },
                  { value: '1:1', label: '1:1' },
                ]}
                value={prefs.defaultAspect}
                onChange={(value) => updatePrefs({ defaultAspect: value })}
                size="sm"
                ariaLabel="Default aspect ratio"
              />
              <p className="mt-1.5 text-[11px] text-ink-400">
                {prefs.defaultAspect === '9:16'
                  ? 'Vertical — Shorts, Reels, TikTok'
                  : prefs.defaultAspect === '16:9'
                    ? 'Landscape — YouTube, Kick'
                    : 'Square — feed posts'}
              </p>
            </div>

            <div>
              <span className="mb-1.5 block text-[13px] font-medium text-ink-200">Default quality</span>
              <Segmented<Quality>
                options={[
                  { value: 'high', label: 'High' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'low', label: 'Low' },
                ]}
                value={prefs.defaultQuality}
                onChange={(value) => updatePrefs({ defaultQuality: value })}
                size="sm"
                ariaLabel="Default render quality"
              />
            </div>

            <div className="border-t border-white/[0.06] pt-4">
              <Toggle
                checked={prefs.loopPreview}
                onChange={(value) => updatePrefs({ loopPreview: value })}
                label="Loop clip preview"
                description="Restart at the clip start when preview playback reaches the end."
              />
            </div>

            <div className="space-y-4 border-t border-white/[0.06] pt-4">
              <div>
                <span className="mb-1.5 block text-[13px] font-medium text-ink-200">Caption position</span>
                <Segmented<CaptionPosition>
                  options={[
                    { value: 'top', label: 'Top' },
                    { value: 'middle', label: 'Middle' },
                    { value: 'bottom', label: 'Bottom' },
                  ]}
                  value={prefs.captionPosition}
                  onChange={(value) => updatePrefs({ captionPosition: value })}
                  size="sm"
                  ariaLabel="Default caption position"
                />
              </div>
              <RangeControl
                label="Caption size"
                value={prefs.captionSize}
                min={28}
                max={140}
                step={1}
                onChange={(value) => updatePrefs({ captionSize: Math.round(value) })}
                format={(value) => `${value}px`}
              />
              <Toggle
                checked={prefs.captionBackground}
                onChange={(value) => updatePrefs({ captionBackground: value })}
                label="Caption background box"
                description="Draw a dark rounded plate behind burned-in captions."
              />
            </div>

            <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] px-3.5 py-3 text-[11px] leading-relaxed text-ink-400">
              Built-in defaults: {DEFAULT_PREFS.defaultAspect} · {DEFAULT_PREFS.defaultQuality} · loop{' '}
              {DEFAULT_PREFS.loopPreview ? 'on' : 'off'} · {DEFAULT_PREFS.captionPosition} captions at{' '}
              {DEFAULT_PREFS.captionSize}px.
            </div>
          </section>

          {/* Server overview */}
          <section className="panel p-5" aria-label="Server overview">
            <h2 className="flex items-center gap-2 font-display text-base font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-300" />
              Server overview
            </h2>
            {status ? (
              <dl className="mt-4 space-y-2.5 text-xs">
                {[
                  { label: 'Version', value: `v${status.version}` },
                  { label: 'Environment', value: status.env },
                  { label: 'Uptime', value: formatUptime(status.uptimeSeconds) },
                  { label: 'Max upload', value: `${status.limits.maxUploadMb} MB` },
                  { label: 'Max clip length', value: formatDuration(status.limits.maxClipSeconds) },
                  { label: 'Max source length', value: formatDuration(status.limits.maxSourceSeconds) },
                  { label: 'Concurrent renders', value: String(status.limits.maxConcurrentJobs) },
                ].map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-3">
                    <dt className="text-ink-400">{row.label}</dt>
                    <dd className="font-mono text-ink-100">{row.value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <div className="mt-4 flex items-center gap-2 text-xs text-ink-400">
                <Spinner className="h-4 w-4" /> Loading server info…
              </div>
            )}

            {status ? (
              <div className="mt-4 border-t border-white/[0.06] pt-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-ink-200">
                    <HardDrive className="h-3.5 w-3.5 text-ink-400" />
                    Storage
                  </span>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider',
                      status.storage.writable ? 'bg-emerald-500/15 text-emerald-200' : 'bg-rose-500/15 text-rose-200',
                    )}
                  >
                    {status.storage.writable ? 'Writable' : 'Not writable'}
                  </span>
                </div>
                <p className="mt-2 break-all font-mono text-[11px] text-ink-400">{status.storage.path}</p>
                {status.storage.freeBytes !== undefined && status.storage.totalBytes ? (
                  <>
                    <ProgressBar
                      className="mt-3"
                      value={Math.min(100, Math.max(0, (1 - status.storage.freeBytes / status.storage.totalBytes) * 100))}
                      tone={status.storage.freeBytes / status.storage.totalBytes < 0.1 ? 'amber' : 'brand'}
                    />
                    <p className="mt-1.5 text-[11px] text-ink-400">
                      {formatBytes(status.storage.freeBytes)} free of {formatBytes(status.storage.totalBytes)}
                    </p>
                  </>
                ) : null}
              </div>
            ) : null}
          </section>

          <div className="panel p-5">
            <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100">
              <Activity className="h-4 w-4 text-brand-300" />
              Health endpoint
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-ink-400">
              Uptime monitors and container orchestrators can poll{' '}
              <span className="break-all font-mono text-[11px] text-brand-200">GET /api/health</span>. It returns{' '}
              <span className="font-mono text-[11px] text-ink-300">{'{ "ok": true }'}</span> without touching secrets or
              storage.
            </p>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={clearSourcesOpen}
        title="Delete all cached sources?"
        description="Every cached YouTube, Kick, direct-URL and uploaded source will be removed and its temporary files deleted. Renders currently in progress keep their source until they finish. Finished exports are untouched."
        confirmLabel="Delete cached sources"
        busy={clearingSources}
        onConfirm={() => void handleClearSources()}
        onCancel={() => setClearSourcesOpen(false)}
      />

      <ConfirmDialog
        open={clearCookiesOpen}
        title="Clear saved YouTube cookies?"
        description="This deletes the cookies stored by ClipForge. Future YouTube requests will run without them, or fall back to YTDLP_COOKIES_FILE from .env if it is configured. You can upload new cookies here at any time."
        confirmLabel="Clear saved cookies"
        busy={clearingCookies}
        onConfirm={() => void handleClearCookies()}
        onCancel={() => setClearCookiesOpen(false)}
      />
    </div>
  );
}
