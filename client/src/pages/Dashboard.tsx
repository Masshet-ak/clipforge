import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Download,
  Film,
  FolderDown,
  Globe,
  HardDrive,
  Play,
  Scissors,
  Settings,
  Sparkles,
  Upload,
  XCircle,
} from 'lucide-react';
import { api, clipDownloadUrl, clipPosterUrl } from '../lib/api';
import { cn } from '../lib/cn';
import { formatBytes, formatDuration, formatPreciseDuration, formatTimecode, relativeTime } from '../lib/format';
import type { PublicClip, PublicJob, PublicSource } from '../lib/types';
import { KickGlyph, YouTubeGlyph } from '../components/PlatformIcon';
import { SourceCard } from '../components/SourceCard';
import { JobCard } from '../components/JobCard';
import {
  Badge,
  Button,
  Callout,
  ConfirmDialog,
  EmptyState,
  PageHeader,
  ProgressBar,
  Spinner,
} from '../components/ui';
import { useLibrary } from '../context/LibraryContext';
import { useToast } from '../context/ToastContext';

const QUICK_START = [
  {
    to: '/youtube',
    title: 'YouTube clipper',
    description: 'Paste a watch, Shorts or live link to clip a public video.',
    icon: <YouTubeGlyph className="h-5 w-5" />,
    accent: 'border-rose-400/20 bg-rose-500/10 text-[#ff6b6b]',
  },
  {
    to: '/kick',
    title: 'Kick clipper',
    description: 'Browse a channel’s recent VODs or capture a live stream.',
    icon: <KickGlyph className="h-5 w-5" />,
    accent: 'border-lime-400/20 bg-lime-500/10 text-[#53fc18]',
  },
  {
    to: '/import?tab=url',
    title: 'Import from URL',
    description: 'Direct MP4, WebM or HLS (.m3u8) links you are allowed to use.',
    icon: <Globe className="h-5 w-5" />,
    accent: 'border-brand-400/20 bg-brand-500/10 text-brand-300',
  },
  {
    to: '/import?tab=upload',
    title: 'Upload a recording',
    description: 'Drop in your own MP4, MOV, MKV or WebM recording.',
    icon: <Upload className="h-5 w-5" />,
    accent: 'border-cyan-400/20 bg-cyan-500/10 text-cyan-300',
  },
];

export default function Dashboard() {
  const library = useLibrary();
  const { status, statusError, sources, clips, activeJobs, stats, loaded, refreshClips, refreshStats, refreshJobs, removeSourceLocal, refreshSources } = library;
  const { toast, errorToast } = useToast();

  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PublicSource | null>(null);
  const [deleting, setDeleting] = useState(false);

  const totals = useMemo(
    () => ({
      count: stats?.clips.count ?? clips.length,
      bytes: stats?.clips.totalBytes ?? clips.reduce((sum, clip) => sum + (clip.sizeBytes || 0), 0),
      duration: stats?.clips.totalDuration ?? clips.reduce((sum, clip) => sum + (clip.duration || 0), 0),
    }),
    [stats, clips],
  );

  const recentClips = clips.slice(0, 4);
  const recentSources = sources.slice(0, 8);
  const diskFree = stats?.storage.freeBytes;
  const diskTotal = stats?.storage.totalBytes;
  const diskUsedPct = diskFree !== undefined && diskTotal ? Math.min(100, (1 - diskFree / diskTotal) * 100) : null;

  const handleCancel = async (job: PublicJob) => {
    setCancelingId(job.id);
    try {
      await api.cancelJob(job.id);
      toast({ variant: 'info', title: 'Canceling render…' });
      await refreshJobs();
    } catch (error) {
      errorToast(error, 'The render could not be canceled');
    } finally {
      setCancelingId(null);
    }
  };

  const handleDeleteSource = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteSource(deleteTarget.id);
      removeSourceLocal(deleteTarget.id);
      void refreshStats();
      toast({ variant: 'success', title: 'Source removed', description: 'Temporary files for that source were deleted.' });
      setDeleteTarget(null);
    } catch (error) {
      errorToast(error, 'The source could not be removed');
    } finally {
      setDeleting(false);
    }
  };

  const handleDownload = (clip: PublicClip) => {
    const anchor = document.createElement('a');
    anchor.href = clipDownloadUrl(clip);
    anchor.download = '';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  const tools = status
    ? [
        { label: 'FFmpeg', ok: status.ffmpeg.available, detail: status.ffmpeg.version?.split(' ').slice(0, 3).join(' ') },
        { label: 'FFprobe', ok: status.ffprobe.available },
        { label: 'yt-dlp', ok: status.ytdlp.available, detail: status.ytdlp.version },
        { label: 'libass captions', ok: status.libass },
        { label: 'YouTube API key', ok: status.youtube.apiConfigured, optional: true },
        { label: 'Storage writable', ok: status.storage.writable },
      ]
    : [];

  if (!loaded) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-ink-300">
          <Spinner />
          Loading your studio…
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        eyebrow="Studio overview"
        title="Dashboard"
        description="Resolve a link, frame the moment, and render post-ready MP4s with FFmpeg — everything stays on your server."
        actions={
          <>
            <Link to="/youtube" className="btn btn-primary btn-md">
              <Scissors className="h-4 w-4" />
              New YouTube clip
            </Link>
            <Link to="/kick" className="btn btn-secondary btn-md">
              <KickGlyph className="h-3.5 w-3.5 text-[#53fc18]" />
              Kick clipper
            </Link>
          </>
        }
      />

      {/* Stats */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={<FolderDown className="h-4 w-4" />}
          label="Exports"
          value={String(totals.count)}
          footer={totals.count > 0 ? `${formatPreciseDuration(totals.duration)} of video rendered` : 'No clips rendered yet'}
          accent="text-brand-300 bg-brand-500/10 border-brand-400/20"
        />
        <StatCard
          icon={<Film className="h-4 w-4" />}
          label="Export storage"
          value={formatBytes(totals.bytes)}
          footer={totals.bytes > 0 ? `Across ${totals.count} MP4 file${totals.count === 1 ? '' : 's'}` : 'Finished clips appear here'}
          accent="text-cyan-300 bg-cyan-500/10 border-cyan-400/20"
        />
        <StatCard
          icon={<Activity className="h-4 w-4" />}
          label="Active renders"
          value={String(activeJobs.length)}
          footer={
            activeJobs.length > 0
              ? `${activeJobs.filter((job) => job.status === 'running').length} running · ${activeJobs.filter((job) => job.status === 'queued').length} queued`
              : 'Render slots are free'
          }
          accent={activeJobs.length > 0 ? 'text-emerald-300 bg-emerald-500/10 border-emerald-400/20' : 'text-ink-300 bg-white/[0.04] border-white/10'}
          live={activeJobs.length > 0}
        />
        <StatCard
          icon={<HardDrive className="h-4 w-4" />}
          label="Free disk space"
          value={diskFree !== undefined ? formatBytes(diskFree) : '—'}
          footer={
            diskUsedPct !== null
              ? `${diskUsedPct.toFixed(0)}% of ${formatBytes(diskTotal)} used on the server`
              : 'Server storage statistics unavailable'
          }
          accent="text-amber-200 bg-amber-500/10 border-amber-400/20"
        >
          {diskUsedPct !== null ? (
            <ProgressBar value={diskUsedPct} tone={diskUsedPct > 90 ? 'amber' : 'brand'} className="mt-2.5 h-1" />
          ) : null}
        </StatCard>
      </div>

      {/* Active renders */}
      {activeJobs.length > 0 ? (
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand-400 opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-brand-400" />
              </span>
              Rendering now
            </h2>
            <Link to="/exports" className="link text-xs">
              View all jobs
            </Link>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            {activeJobs.map((job) => (
              <JobCard key={job.id} job={job} onCancel={(target) => void handleCancel(target)} canceling={cancelingId === job.id} />
            ))}
          </div>
        </section>
      ) : null}

      {/* Quick start */}
      <section>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">Start something</h2>
            <p className="mt-0.5 text-sm text-ink-400">Pick a source — YouTube, Kick, a direct URL, or your own recording.</p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {QUICK_START.map((item) => (
            <Link key={item.to} to={item.to} className="panel-interactive group flex flex-col p-4">
              <div className={cn('grid h-10 w-10 place-items-center rounded-xl border', item.accent)}>{item.icon}</div>
              <h3 className="mt-3.5 flex items-center justify-between text-sm font-semibold text-ink-100">
                {item.title}
                <ArrowUpRight className="h-4 w-4 text-ink-500 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-brand-300" />
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-ink-400">{item.description}</p>
            </Link>
          ))}
        </div>
      </section>

      {/* Recent exports */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-white">Recent exports</h2>
          {clips.length > 0 ? (
            <Link to="/exports" className="link inline-flex items-center gap-1 text-xs">
              All exports <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          ) : null}
        </div>
        {recentClips.length === 0 ? (
          <div className="panel">
            <EmptyState
              icon={Scissors}
              title="No clips rendered yet"
              description="Open the editor on any source, choose your timestamps and format, then press Render clip. Your MP4s will show up here."
              action={
                <>
                  <Link to="/youtube" className="btn btn-primary btn-md">
                    <YouTubeGlyph className="h-4 w-4" />
                    Clip a YouTube video
                  </Link>
                  <Link to="/import?tab=upload" className="btn btn-secondary btn-md">
                    <Upload className="h-4 w-4" />
                    Upload a recording
                  </Link>
                </>
              }
            />
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {recentClips.map((clip) => (
              <article key={clip.id} className="panel-interactive flex flex-col overflow-hidden">
                <div className="relative flex aspect-video items-center justify-center overflow-hidden bg-ink-800">
                  {clip.posterUrl ? (
                    <img src={clipPosterUrl(clip)} alt="" className="h-full w-full object-cover" loading="lazy" />
                  ) : (
                    <div className="checker absolute inset-0 grid place-items-center text-ink-500">
                      <Film className="h-8 w-8" />
                    </div>
                  )}
                  <span className="absolute left-2.5 top-2.5 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white backdrop-blur">
                    {clip.width}×{clip.height}
                  </span>
                  <span className="absolute bottom-2 right-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[10px] text-white backdrop-blur">
                    {formatTimecode(clip.duration, { decimals: 1 })}
                  </span>
                </div>
                <div className="flex flex-1 flex-col p-3.5">
                  <h3 className="line-clamp-2 text-[13px] font-semibold leading-snug text-ink-100">{clip.title}</h3>
                  <p className="mt-1 text-[11px] text-ink-400">
                    {clip.aspect} · {formatBytes(clip.sizeBytes)} · {relativeTime(clip.createdAt)}
                  </p>
                  <button
                    type="button"
                    onClick={() => handleDownload(clip)}
                    className="btn btn-secondary btn-sm mt-3 w-full"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download MP4
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Sources + health */}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="min-w-0">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-white">Recent sources</h2>
            {sources.length > 0 ? (
              <span className="text-xs text-ink-400">
                {sources.length} cached · auto-cleaned after 72h by default
              </span>
            ) : null}
          </div>
          {recentSources.length === 0 ? (
            <div className="panel p-5 sm:p-6">
              <div className="flex items-start gap-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-brand-400/20 bg-brand-500/10 text-brand-300">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-display text-base font-semibold text-white">Your first clip in three steps</h3>
                  <ol className="mt-3 space-y-2.5 text-sm text-ink-300">
                    {[
                      'Paste a YouTube or Kick link — or upload a recording you own.',
                      'Set the in/out points on the zoomable timeline and pick 9:16, 16:9 or 1:1.',
                      'Add captions if you like, then render and download the MP4.',
                    ].map((step, index) => (
                      <li key={index} className="flex gap-3">
                        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-white/[0.07] text-[11px] font-semibold text-brand-200">
                          {index + 1}
                        </span>
                        <span className="leading-relaxed">{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
              {recentSources.map((source) => (
                <SourceCard key={source.id} source={source} onDelete={setDeleteTarget} />
              ))}
            </div>
          )}
        </section>

        <aside className="min-w-0 space-y-5">
          <section className="panel p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-ink-100">Server health</h2>
              <span
                className={cn(
                  'status-dot',
                  statusError ? 'bg-rose-400' : status?.ok ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)]' : 'bg-amber-400',
                )}
              />
            </div>
            {statusError ? (
              <Callout tone="error" className="mt-3">
                {statusError}
              </Callout>
            ) : status ? (
              <>
                <ul className="mt-3 space-y-2">
                  {tools.map((tool) => (
                    <li key={tool.label} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-ink-300">{tool.label}</span>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 font-medium',
                          tool.ok ? 'text-emerald-300' : tool.optional ? 'text-ink-400' : 'text-rose-300',
                        )}
                      >
                        {tool.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : tool.optional ? <Clock className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                        {tool.ok ? tool.detail || 'Ready' : tool.optional ? 'Optional' : 'Missing'}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="mt-4 rounded-lg border border-white/[0.06] bg-white/[0.025] px-3 py-2.5 text-[11px] leading-relaxed text-ink-400">
                  YouTube media mode: <span className="font-mono text-ink-200">{status.youtube.mediaMode}</span> · Max clip{' '}
                  <span className="font-mono text-ink-200">{formatDuration(status.limits.maxClipSeconds)}</span> ·{' '}
                  {status.limits.maxConcurrentJobs} render slot{status.limits.maxConcurrentJobs === 1 ? '' : 's'}
                </div>
              </>
            ) : (
              <div className="mt-3 flex items-center gap-2 text-xs text-ink-400">
                <Spinner className="h-4 w-4" /> Checking server tools…
              </div>
            )}
            <div className="mt-4 flex gap-2">
              <Link to="/settings" className="btn btn-secondary btn-sm flex-1">
                <Settings className="h-3.5 w-3.5" />
                Settings & diagnostics
              </Link>
            </div>
          </section>

          {!status?.ytdlp.available && status ? (
            <Callout tone="warn" title="YouTube rendering needs yt-dlp">
              Metadata and previews still work, but server-side YouTube clips require yt-dlp. Uploads and direct URLs
              are unaffected. See Settings for install checks.
            </Callout>
          ) : null}

          {clips.length > 0 && sources.length > 0 ? (
            <div className="panel flex items-start gap-3 p-4 text-xs leading-relaxed text-ink-400">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300/80" />
              <p>
                Only clip videos you own or have permission to use. ClipForge never bypasses DRM, paywalls or access
                controls, and cached sources are automatically cleaned up according to{' '}
                <span className="font-mono text-ink-300">SOURCE_TTL_HOURS</span>.
              </p>
            </div>
          ) : null}
        </aside>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove this source?"
        description={
          deleteTarget
            ? `“${deleteTarget.title}” will be removed from the workspace${deleteTarget.sourceType === 'file' ? ' and its uploaded file deleted' : ''}. Finished exports are not affected.`
            : ''
        }
        confirmLabel="Remove source"
        busy={deleting}
        onConfirm={() => void handleDeleteSource()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  footer,
  accent,
  live,
  children,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  footer: string;
  accent: string;
  live?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="panel p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-ink-400">{label}</span>
        <span className={cn('relative grid h-8 w-8 place-items-center rounded-lg border', accent)}>
          {icon}
          {live ? <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-400" /> : null}
        </span>
      </div>
      <p className="mt-2 font-display text-2xl font-bold tracking-tight text-white">{value}</p>
      {children}
      <p className="mt-1.5 text-[11px] leading-relaxed text-ink-400">{footer}</p>
    </div>
  );
}
