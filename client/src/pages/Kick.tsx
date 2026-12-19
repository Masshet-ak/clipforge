import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Calendar,
  Clock,
  Eye,
  Globe,
  Link2,
  Loader2,
  Radio,
  RefreshCw,
  ShieldCheck,
  Upload,
  Users,
  Video,
} from 'lucide-react';
import { api, isApiError } from '../lib/api';
import { cn } from '../lib/cn';
import { formatCompactNumber, formatDate, formatDuration, formatShortDuration, truncate } from '../lib/format';
import type { KickChannelInfo, KickVodSummary, PublicSource } from '../lib/types';
import { KickGlyph } from '../components/PlatformIcon';
import { SourceCard } from '../components/SourceCard';
import { Badge, Button, Callout, ConfirmDialog, EmptyState, PageHeader, Spinner } from '../components/ui';
import { useLibrary } from '../context/LibraryContext';
import { useToast } from '../context/ToastContext';

interface KickError {
  code: string;
  message: string;
  hint?: string;
}

const SLUG_RE = /^[a-zA-Z0-9_]{1,64}$/;

export default function KickPage() {
  const navigate = useNavigate();
  const { sources, upsertSource, removeSourceLocal, refreshStats } = useLibrary();
  const { toast, errorToast } = useToast();

  const [input, setInput] = useState('');
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState<KickError | null>(null);
  const [channel, setChannel] = useState<KickChannelInfo | null>(null);
  const [vods, setVods] = useState<KickVodSummary[]>([]);
  const [vodNotice, setVodNotice] = useState<string | null>(null);
  const [lastQuery, setLastQuery] = useState('');
  const [startingLive, setStartingLive] = useState(false);
  const [loadingVod, setLoadingVod] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PublicSource | null>(null);
  const [deleting, setDeleting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const recent = sources.filter((source) => source.platform === 'kick');

  const loadChannel = async (query: string, quiet = false) => {
    setResolving(true);
    setError(null);
    if (!quiet) {
      setChannel(null);
      setVods([]);
      setVodNotice(null);
    }
    try {
      const normalized = SLUG_RE.test(query) ? `https://kick.com/${query}` : query;
      const result = await api.resolve(normalized);
      if (result.kind === 'source') {
        upsertSource(result.source);
        toast({ variant: 'success', title: 'Kick VOD resolved', description: truncate(result.source.title, 70) });
        navigate(`/editor/${result.source.id}`);
        return;
      }
      setChannel(result.channel);
      setVods(result.vods);
      setLastQuery(query);
      setVodNotice(
        result.vods.length === 0
          ? 'No public VODs were returned for this channel. It may be offline with no past broadcasts, or Kick refused the list request.'
          : null,
      );
    } catch (err) {
      if (isApiError(err)) {
        setError({ code: err.code, message: err.message, hint: err.hint });
      } else {
        setError({ code: 'UNKNOWN', message: (err as Error)?.message || 'Kick could not be reached.' });
      }
    } finally {
      setResolving(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (resolving) return;
    const query = input.trim();
    if (!query) {
      setError({ code: 'EMPTY_INPUT', message: 'Paste a Kick channel or VOD link first.' });
      inputRef.current?.focus();
      return;
    }
    void loadChannel(query);
  };

  const handleLiveCapture = async () => {
    if (!channel || startingLive) return;
    setStartingLive(true);
    try {
      const { source } = await api.kickLive(channel.slug);
      upsertSource(source);
      toast({ variant: 'success', title: 'Live source ready', description: 'Set the capture length and start recording in the editor.' });
      navigate(`/editor/${source.id}`);
    } catch (err) {
      if (isApiError(err)) {
        setError({ code: err.code, message: err.message, hint: err.hint });
      } else {
        errorToast(err, 'The live source could not be created');
      }
      if (lastQuery) void loadChannel(lastQuery, true);
    } finally {
      setStartingLive(false);
    }
  };

  const handleClipVod = async (vod: KickVodSummary) => {
    if (loadingVod) return;
    setLoadingVod(vod.uuid);
    setError(null);
    try {
      const result = await api.resolve(vod.url);
      if (result.kind === 'source') {
        upsertSource(result.source);
        toast({ variant: 'success', title: 'VOD ready', description: truncate(result.source.title, 70) });
        navigate(`/editor/${result.source.id}`);
      }
    } catch (err) {
      if (isApiError(err)) {
        setError({ code: err.code, message: err.message, hint: err.hint });
      } else {
        errorToast(err, 'The VOD could not be opened');
      }
    } finally {
      setLoadingVod(null);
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
        eyebrow="Source · Kick"
        icon={
          <span className="grid h-11 w-11 place-items-center rounded-2xl border border-lime-400/25 bg-lime-500/10 text-[#53fc18]">
            <KickGlyph className="h-5 w-5" />
          </span>
        }
        title="Kick clipper"
        description="Browse a Kick channel’s recent VODs or capture the live stream as it happens. Clips render to MP4 with the same timeline, formats and captions as YouTube."
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          {/* Resolver */}
          <section className="panel relative overflow-hidden p-5 sm:p-6">
            <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-lime-500/10 blur-3xl" />
            <div className="relative">
              <h2 className="font-display text-lg font-semibold text-white">Open a Kick channel or VOD</h2>
              <p className="mt-1 text-sm text-ink-400">
                Channel links show their VOD library and live status. A direct VOD link jumps straight into the editor.
              </p>
              <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2.5 sm:flex-row">
                <div className="relative min-w-0 flex-1">
                  <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                  <input
                    ref={inputRef}
                    type="text"
                    value={input}
                    onChange={(event) => {
                      setInput(event.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="kick.com/channel  ·  kick.com/channel/videos/…  ·  or just the channel name"
                    aria-label="Kick channel or VOD URL"
                    spellCheck={false}
                    autoComplete="off"
                    disabled={resolving}
                    className="input h-12 pl-10 pr-3 text-[15px]"
                  />
                </div>
                <Button type="submit" variant="primary" size="lg" loading={resolving} icon={<KickGlyph className="h-3.5 w-3.5" />}>
                  {resolving ? 'Checking Kick…' : 'Open channel'}
                </Button>
              </form>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-ink-500">Examples</span>
                {['kick.com/xqc', 'kick.com/xqc/videos', 'kick.com/xqc/videos/<uuid>'].map((example) => (
                  <span key={example} className="rounded-md border border-white/[0.06] bg-white/[0.03] px-2 py-0.5 font-mono text-[11px] text-ink-400">
                    {example}
                  </span>
                ))}
              </div>

              {resolving ? (
                <div className="mt-5 flex items-center gap-3 rounded-xl border border-lime-400/20 bg-lime-500/[0.06] p-4 text-sm text-lime-100">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <div>
                    <p className="font-medium">Talking to Kick…</p>
                    <p className="mt-0.5 text-xs text-lime-200/70">
                      Loading channel data. For VOD links this also probes the HLS stream, which can take a few seconds.
                    </p>
                  </div>
                </div>
              ) : null}

              {error ? (
                <Callout tone="error" title={error.message} className="mt-5">
                  {error.hint ? <p>{error.hint}</p> : null}
                  <p className="mt-1.5 font-mono text-[10px] uppercase tracking-wider opacity-70">{error.code}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Link to="/import?tab=url" className="btn btn-secondary btn-sm">
                      <Globe className="h-3.5 w-3.5" />
                      Import an HLS link
                    </Link>
                    <Link to="/import?tab=upload" className="btn btn-secondary btn-sm">
                      <Upload className="h-3.5 w-3.5" />
                      Upload the VOD file
                    </Link>
                  </div>
                </Callout>
              ) : null}
            </div>
          </section>

          {/* Channel + VODs */}
          {channel ? (
            <section className="panel overflow-hidden">
              {/* Channel header */}
              <div className="relative border-b border-white/[0.06]">
                {channel.thumbnail ? (
                  <div className="absolute inset-0 opacity-25">
                    <img src={channel.thumbnail} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                    <div className="absolute inset-0 bg-gradient-to-t from-ink-900 via-ink-900/70 to-ink-900/30" />
                  </div>
                ) : null}
                <div className="relative flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-4">
                    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-ink-800">
                      {channel.avatar ? (
                        <img src={channel.avatar} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                      ) : (
                        <span className="grid h-full w-full place-items-center text-[#53fc18]">
                          <KickGlyph className="h-7 w-7" />
                        </span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate font-display text-xl font-bold text-white">{channel.displayName}</h2>
                        {channel.isLive ? (
                          <Badge tone="red" icon={<span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-300" />}>
                            LIVE
                          </Badge>
                        ) : (
                          <Badge tone="neutral">Offline</Badge>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-300">
                        <a href={channel.channelUrl} target="_blank" rel="noreferrer noopener" className="link">
                          kick.com/{channel.slug}
                        </a>
                        {channel.followers !== undefined ? (
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-3.5 w-3.5" />
                            {formatCompactNumber(channel.followers)} followers
                          </span>
                        ) : null}
                        {channel.isLive ? (
                          <span className="inline-flex items-center gap-1 text-rose-200">
                            <Eye className="h-3.5 w-3.5" />
                            {formatCompactNumber(channel.viewerCount)} watching
                          </span>
                        ) : null}
                      </div>
                      {channel.isLive && channel.liveTitle ? (
                        <p className="mt-1.5 line-clamp-1 text-sm text-ink-200">{channel.liveTitle}</p>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {channel.isLive ? (
                      <Button variant="primary" onClick={() => void handleLiveCapture()} loading={startingLive} icon={<Radio className="h-4 w-4" />}>
                        Clip live stream
                      </Button>
                    ) : null}
                    <Button
                      variant="secondary"
                      onClick={() => void loadChannel(lastQuery || channel.slug, true)}
                      loading={resolving}
                      icon={<RefreshCw className="h-4 w-4" />}
                    >
                      Refresh
                    </Button>
                  </div>
                </div>
              </div>

              {/* VOD list */}
              <div className="p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-base font-semibold text-white">Recent VODs</h3>
                  <span className="text-xs text-ink-400">{vods.length} found</span>
                </div>

                {vodNotice ? (
                  <Callout tone="warn" className="mb-4">
                    {vodNotice}
                  </Callout>
                ) : null}

                {vods.length === 0 ? (
                  <EmptyState
                    icon={Video}
                    title="No VODs to show"
                    description={
                      channel.isLive
                        ? 'This channel is live right now with no past broadcasts listed. Use “Clip live stream” above, or upload a recording.'
                        : 'Nothing here yet. When the channel goes live you can capture it here, or upload a recording / import a direct HLS link.'
                    }
                    action={
                      <Link to="/import?tab=upload" className="btn btn-secondary btn-md">
                        <Upload className="h-4 w-4" />
                        Import a recording
                      </Link>
                    }
                  />
                ) : (
                  <ul className="grid gap-3 sm:grid-cols-2">
                    {vods.map((vod) => (
                      <li key={vod.uuid} className="panel-soft group flex flex-col overflow-hidden sm:flex-row">
                        <a
                          href={vod.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="relative block aspect-video shrink-0 overflow-hidden bg-ink-800 sm:aspect-auto sm:w-[42%]"
                          aria-label={`Open ${vod.title} on Kick`}
                        >
                          {vod.thumbnail ? (
                            <img
                              src={vod.thumbnail}
                              alt=""
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                            />
                          ) : (
                            <span className="absolute inset-0 grid place-items-center bg-ink-800 text-ink-600">
                              <KickGlyph className="h-8 w-8" />
                            </span>
                          )}
                          <span className="absolute bottom-2 right-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[11px] text-white backdrop-blur">
                            {formatShortDuration(vod.duration)}
                          </span>
                        </a>
                        <div className="flex min-w-0 flex-1 flex-col p-3.5">
                          <h4 className="line-clamp-2 text-[13px] font-semibold leading-snug text-ink-100">{vod.title}</h4>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-400">
                            <span className="inline-flex items-center gap-1" title={formatDate(vod.createdAt)}>
                              <Calendar className="h-3 w-3" />
                              {formatDate(vod.createdAt)}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {formatDuration(vod.duration)}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Eye className="h-3 w-3" />
                              {formatCompactNumber(vod.views)}
                            </span>
                          </div>
                          <Button
                            size="sm"
                            variant="secondary"
                            className="mt-3 w-full group-hover:border-brand-400/40 group-hover:bg-brand-500/10"
                            loading={loadingVod === vod.uuid}
                            disabled={Boolean(loadingVod) && loadingVod !== vod.uuid}
                            onClick={() => void handleClipVod(vod)}
                            icon={<ArrowRight className="h-3.5 w-3.5" />}
                          >
                            Clip this VOD
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          ) : !resolving && !error ? (
            <section className="panel">
              <EmptyState
                icon={KickGlyph}
                title="No channel loaded"
                description="Paste a Kick channel link or VOD URL above. Popular format: kick.com/<channel> — you can also just type the channel name."
              />
            </section>
          ) : null}

          {/* Recent Kick sources */}
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-white">Recent Kick sources</h2>
              {recent.length > 0 ? <span className="text-xs text-ink-400">{recent.length} cached</span> : null}
            </div>
            {recent.length === 0 ? (
              <div className="panel">
                <EmptyState
                  icon={KickGlyph}
                  title="No Kick sources yet"
                  description="Resolved VODs and live captures appear here for quick access."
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
            <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100">
              <ShieldCheck className="h-4 w-4 text-emerald-300" />
              How Kick support works
            </h2>
            <ul className="mt-3 space-y-3 text-xs leading-relaxed text-ink-300">
              <li className="flex gap-2">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-ink-400" />
                <span>
                  <span className="font-medium text-ink-100">VODs:</span> ClipForge reads Kick’s public channel and video
                  JSON, finds the HLS manifest exposed on the public VOD page, probes it with FFprobe, then lets FFmpeg
                  seek and clip directly on the CDN stream — fast, even for 8-hour streams.
                </span>
              </li>
              <li className="flex gap-2">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-ink-400" />
                <span>
                  <span className="font-medium text-ink-100">Live streams:</span> capture records the next N seconds of the
                  live HLS stream in real time with FFmpeg. A {`30s`} capture therefore takes about {`30s`} plus encoding.
                </span>
              </li>
              <li className="flex gap-2">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-ink-400" />
                <span>
                  <span className="font-medium text-ink-100">Preview:</span> playback in the editor uses hls.js through a
                  server redirect, so signed Kick playback URLs are never written to disk or exposed as permanent links.
                </span>
              </li>
            </ul>
          </section>

          <section className="panel p-5">
            <h2 className="font-display text-sm font-semibold text-ink-100">Kick’s API is unofficial</h2>
            <p className="mt-2 text-xs leading-relaxed text-ink-400">
              Kick does not publish a versioned public API for VODs. Its endpoints and page markup change from time to
              time and Cloudflare may block datacenter IPs. When a VOD or channel fails to load, ClipForge tells you why
              and gives you two reliable fallbacks:
            </p>
            <div className="mt-3 flex flex-col gap-2">
              <Link to="/import?tab=url" className="btn btn-secondary btn-sm justify-start">
                <Globe className="h-3.5 w-3.5 text-brand-300" />
                Import a direct HLS link (master.m3u8)
              </Link>
              <Link to="/import?tab=upload" className="btn btn-secondary btn-sm justify-start">
                <Upload className="h-3.5 w-3.5 text-cyan-300" />
                Upload a recording of the stream
              </Link>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-ink-500">
              To find an HLS link yourself: open the VOD page in your browser, open DevTools → Network, filter for{' '}
              <span className="font-mono text-ink-400">.m3u8</span> and copy the master playlist URL.
            </p>
          </section>

          <div className="panel p-4">
            <p className="text-xs leading-relaxed text-ink-400">
              Only clip channels and streams you own or have permission to reuse. ClipForge never bypasses logins,
              paywalls, DRM or access controls.
            </p>
          </div>

          {startingLive ? (
            <div className="panel flex items-center gap-2 p-4 text-xs text-ink-300">
              <Spinner className="h-4 w-4" /> Preparing live source…
            </div>
          ) : null}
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
