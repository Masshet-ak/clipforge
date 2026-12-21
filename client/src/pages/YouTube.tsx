import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Clapperboard,
  Cookie,
  Info,
  Link2,
  Loader2,
  Scissors,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import { api, isApiError } from '../lib/api';
import { truncate } from '../lib/format';
import type { PublicSource } from '../lib/types';
import { PlatformIcon, YouTubeGlyph } from '../components/PlatformIcon';
import { SourceCard } from '../components/SourceCard';
import { Button, Callout, ConfirmDialog, EmptyState, PageHeader } from '../components/ui';
import { useLibrary } from '../context/LibraryContext';
import { useToast } from '../context/ToastContext';

interface ResolveError {
  code: string;
  message: string;
  hint?: string;
}

const URL_EXAMPLES = [
  'youtube.com/watch?v=…',
  'youtu.be/…',
  'youtube.com/shorts/…',
  'youtube.com/live/…',
];

const TIPS = [
  {
    icon: Link2,
    title: 'Paste any standard YouTube link',
    text: 'Watch pages, youtu.be short links, Shorts and live replay URLs (after the stream ends) are all supported. A bare 11-character video ID works too.',
  },
  {
    icon: Clapperboard,
    title: 'Preview with the official player',
    text: 'The editor embeds the official YouTube IFrame player and controls it through the public postMessage API — no downloads happen in your browser.',
  },
  {
    icon: Scissors,
    title: 'Render only the segment you pick',
    text: 'When yt-dlp is available on the server, ClipForge fetches just the chosen range (H.264 MP4 up to 1080p), then crops, captions and encodes it with FFmpeg.',
  },
];

export default function YouTubePage() {
  const navigate = useNavigate();
  const { sources, upsertSource, removeSourceLocal, refreshStats } = useLibrary();
  const { toast, errorToast } = useToast();

  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ResolveError | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PublicSource | null>(null);
  const [deleting, setDeleting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const recent = sources.filter((source) => source.platform === 'youtube');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading) return;
    const raw = url.trim();
    if (!raw) {
      setError({ code: 'EMPTY_URL', message: 'Paste a YouTube link first.' });
      inputRef.current?.focus();
      return;
    }
    const normalized = /^[a-zA-Z0-9_-]{11}$/.test(raw) ? `https://www.youtube.com/watch?v=${raw}` : raw;
    setLoading(true);
    setError(null);
    try {
      const result = await api.resolve(normalized);
      if (result.kind !== 'source') {
        setError({ code: 'UNEXPECTED_RESPONSE', message: 'That link resolved to a channel instead of a video.' });
        return;
      }
      upsertSource(result.source);
      toast({
        variant: 'success',
        title: 'Video resolved',
        description: truncate(result.source.title, 70),
      });
      navigate(`/editor/${result.source.id}`);
    } catch (err) {
      if (isApiError(err)) {
        setError({ code: err.code, message: err.message, hint: err.hint });
      } else {
        setError({ code: 'UNKNOWN', message: (err as Error)?.message || 'The link could not be resolved.' });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteSource(deleteTarget.id);
      removeSourceLocal(deleteTarget.id);
      void refreshStats();
      toast({ variant: 'success', title: 'Source removed' });
      setDeleteTarget(null);
    } catch (err) {
      errorToast(err, 'The source could not be removed');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        eyebrow="Source · YouTube"
        icon={
          <span className="grid h-11 w-11 place-items-center rounded-2xl border border-rose-400/25 bg-rose-500/10 text-[#ff5b5b]">
            <YouTubeGlyph className="h-5 w-5" />
          </span>
        }
        title="YouTube clipper"
        description="Turn a public YouTube video or finished livestream into vertical Shorts, square posts or widescreen clips — with optional burned-in captions."
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          {/* Resolver */}
          <section className="panel relative overflow-hidden p-5 sm:p-6">
            <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-rose-500/10 blur-3xl" />
            <div className="relative">
              <h2 className="font-display text-lg font-semibold text-white">Paste a YouTube link</h2>
              <p className="mt-1 text-sm text-ink-400">
                We fetch the title, channel, thumbnail, duration and preview automatically.
              </p>
              <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2.5 sm:flex-row">
                <div className="relative min-w-0 flex-1">
                  <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                  <input
                    ref={inputRef}
                    type="url"
                    inputMode="url"
                    value={url}
                    onChange={(event) => {
                      setUrl(event.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="https://www.youtube.com/watch?v=…"
                    aria-label="YouTube video URL"
                    spellCheck={false}
                    autoComplete="off"
                    disabled={loading}
                    className="input h-12 pl-10 pr-3 text-[15px]"
                  />
                </div>
                <Button type="submit" variant="primary" size="lg" loading={loading} icon={<Wand2 className="h-4 w-4" />} className="sm:w-auto">
                  {loading ? 'Resolving…' : 'Load video'}
                </Button>
              </form>

              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-ink-500">Works with</span>
                {URL_EXAMPLES.map((example) => (
                  <span key={example} className="rounded-md border border-white/[0.06] bg-white/[0.03] px-2 py-0.5 font-mono text-[11px] text-ink-400">
                    {example}
                  </span>
                ))}
              </div>

              {loading ? (
                <div className="mt-5 flex items-center gap-3 rounded-xl border border-brand-400/20 bg-brand-500/[0.06] p-4 text-sm text-brand-100">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <div>
                    <p className="font-medium">Resolving video metadata…</p>
                    <p className="mt-0.5 text-xs text-brand-200/70">
                      Asking YouTube for title, duration and available formats. This can take a few seconds.
                    </p>
                  </div>
                </div>
              ) : null}

              {error ? (
                <Callout tone="error" title={error.message} className="mt-5">
                  {error.hint ? <p>{error.hint}</p> : null}
                  <p className="mt-1.5 font-mono text-[10px] uppercase tracking-wider opacity-70">{error.code}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Link to="/import?tab=upload" className="btn btn-secondary btn-sm">
                      <Upload className="h-3.5 w-3.5" />
                      Upload a recording instead
                    </Link>
                    {['YOUTUBE_COOKIES_INVALID', 'YOUTUBE_FORBIDDEN', 'YOUTUBE_MEDIA_FAILED'].includes(error.code) ? (
                      <Link to="/settings#youtube-cookies" className="btn btn-secondary btn-sm">
                        <Cookie className="h-3.5 w-3.5" />
                        Update YouTube cookies
                      </Link>
                    ) : null}
                    <Link to="/settings" className="btn btn-ghost btn-sm">
                      Server setup & diagnostics
                    </Link>
                  </div>
                </Callout>
              ) : null}
            </div>
          </section>

          {/* Recent YouTube sources */}
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-white">Recent YouTube sources</h2>
              {recent.length > 0 ? <span className="text-xs text-ink-400">{recent.length} cached</span> : null}
            </div>
            {recent.length === 0 ? (
              <div className="panel">
                <EmptyState
                  icon={YouTubeGlyph}
                  title="No YouTube videos yet"
                  description="Paste a link above. Resolved videos appear here so you can jump back into the editor."
                />
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                {recent.map((source) => (
                  <SourceCard key={source.id} source={source} onDelete={setDeleteTarget} />
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Side column */}
        <aside className="min-w-0 space-y-5">
          <section className="panel p-5">
            <h2 className="font-display text-sm font-semibold text-ink-100">How YouTube clipping works here</h2>
            <ul className="mt-4 space-y-4">
              {TIPS.map((tip) => {
                const Icon = tip.icon;
                return (
                  <li key={tip.title} className="flex gap-3">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-rose-400/20 bg-rose-500/10 text-rose-200">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-[13px] font-semibold text-ink-100">{tip.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-ink-400">{tip.text}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="panel p-5">
            <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100">
              <ShieldCheck className="h-4 w-4 text-emerald-300" />
              Honest limits & access
            </h2>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-ink-300">
              <li className="flex gap-2">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-ink-400" />
                <span>
                  <span className="font-medium text-ink-100">Public &amp; unlisted VODs only.</span> Private, members-only,
                  age-restricted, paid or DRM-protected videos are never bypassed.
                </span>
              </li>
              <li className="flex gap-2">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-ink-400" />
                <span>
                  <span className="font-medium text-ink-100">Live YouTube streams can’t be captured.</span> Wait for the
                  stream to end and clip the replay, or upload a recording.
                </span>
              </li>
              <li className="flex gap-2">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-ink-400" />
                <span>
                  <span className="font-medium text-ink-100">Cloud servers get bot checks.</span> YouTube often asks
                  datacenter hosts like Render to “confirm you’re not a bot”. ClipForge never bypasses that check. You
                  can still preview here; to render clips on a cloud host, upload your own recording. Running ClipForge
                  on your own PC allows direct YouTube clipping.
                </span>
              </li>
            </ul>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to="/import?tab=upload" className="btn btn-secondary btn-sm">
                <Upload className="h-3.5 w-3.5" />
                Upload recording
              </Link>
              <Link to="/settings" className="btn btn-ghost btn-sm">
                <Info className="h-3.5 w-3.5" />
                Server setup & diagnostics
              </Link>
            </div>
          </section>

          <div className="panel p-5">
            <div className="flex items-start gap-3">
              <PlatformIcon platform="youtube" className="h-9 w-9" />
              <div>
                <p className="text-sm font-semibold text-ink-100">Clip responsibly</p>
                <p className="mt-1 text-xs leading-relaxed text-ink-400">
                  Only clip videos you own, have licensed, or are otherwise permitted to reuse (for example under
                  Creative Commons). You are responsible for how your clips are used and shared.
                </p>
              </div>
            </div>
          </div>

          <div className="panel flex items-center gap-3 p-4">
            <Sparkles className="h-4 w-4 shrink-0 text-brand-300" />
            <p className="text-xs leading-relaxed text-ink-300">
              Tip: for Shorts, the editor detects vertical sources automatically when yt-dlp is installed — no manual
              crop guesswork.
            </p>
            <ArrowRight className="hidden h-4 w-4 shrink-0 text-ink-500" />
          </div>
        </aside>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove this source?"
        description={deleteTarget ? `“${deleteTarget.title}” will be removed from the workspace. Finished exports are not affected.` : ''}
        confirmLabel="Remove source"
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
