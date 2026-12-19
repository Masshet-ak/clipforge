import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Film,
  FolderDown,
  HardDrive,
  Scissors,
  Trash2,
  Upload,
} from 'lucide-react';
import { api, clipDownloadUrl, clipPosterUrl, isApiError } from '../lib/api';
import { cn } from '../lib/cn';
import {
  aspectLabel,
  formatBytes,
  formatPreciseDuration,
  formatTimecode,
  PLATFORM_LABEL,
  relativeTime,
} from '../lib/format';
import type { PublicClip, PublicJob } from '../lib/types';
import { JobCard } from '../components/JobCard';
import { PlatformIcon, YouTubeGlyph } from '../components/PlatformIcon';
import {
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

export default function ExportsPage() {
  const library = useLibrary();
  const { clips, jobs, activeJobs, stats, loaded, refreshClips, refreshJobs, refreshStats } = library;
  const { toast, errorToast } = useToast();

  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PublicClip | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const totals = useMemo(
    () => ({
      count: stats?.clips.count ?? clips.length,
      bytes: stats?.clips.totalBytes ?? clips.reduce((sum, clip) => sum + (clip.sizeBytes || 0), 0),
      duration: stats?.clips.totalDuration ?? clips.reduce((sum, clip) => sum + (clip.duration || 0), 0),
    }),
    [stats, clips],
  );

  const history = useMemo(
    () => jobs.filter((job) => job.status === 'failed' || job.status === 'canceled' || job.status === 'completed').slice(0, 12),
    [jobs],
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    setListError(null);
    try {
      await Promise.all([refreshClips(), refreshJobs(), refreshStats()]);
    } catch {
      setListError('The exports list could not be refreshed.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleCancel = async (job: PublicJob) => {
    setCancelingId(job.id);
    try {
      await api.cancelJob(job.id);
      toast({ variant: 'info', title: 'Canceling render…', description: 'Temporary files are cleaned up automatically.' });
      await refreshJobs();
    } catch (error) {
      errorToast(error, 'The render could not be canceled');
    } finally {
      setCancelingId(null);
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

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteClip(deleteTarget.id);
      toast({ variant: 'success', title: 'Export deleted', description: `“${deleteTarget.title}” and its MP4 were removed.` });
      setDeleteTarget(null);
      await Promise.all([refreshClips(), refreshStats()]);
    } catch (error) {
      if (isApiError(error) && error.status === 404) {
        setDeleteTarget(null);
        await refreshClips();
      } else {
        errorToast(error, 'The export could not be deleted');
      }
    } finally {
      setDeleting(false);
    }
  };

  const handleClearAll = async () => {
    setClearing(true);
    try {
      const { deleted } = await api.deleteAllClips();
      toast({
        variant: 'success',
        title: deleted > 0 ? `Deleted ${deleted} export${deleted === 1 ? '' : 's'}` : 'Nothing to delete',
        description: 'Rendered MP4 files were removed from the server. Sources are untouched.',
      });
      setClearOpen(false);
      await Promise.all([refreshClips(), refreshStats()]);
    } catch (error) {
      errorToast(error, 'The exports could not be cleared');
    } finally {
      setClearing(false);
    }
  };

  if (!loaded) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-ink-300">
          <Spinner />
          Loading exports…
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        eyebrow="Workspace · Library"
        title="Exports"
        description="Every rendered clip lands here as a ready-to-post MP4. Preview the poster frame, download the file, or clean up exports you no longer need."
        actions={
          <>
            <Button variant="secondary" onClick={() => void handleRefresh()} loading={refreshing}>
              Refresh
            </Button>
            <Link to="/youtube" className="btn btn-primary btn-md">
              <Scissors className="h-4 w-4" />
              New clip
            </Link>
          </>
        }
      />

      {/* Summary */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <SummaryTile
          icon={<FolderDown className="h-4 w-4" />}
          label="Rendered clips"
          value={String(totals.count)}
          tone="text-brand-300 bg-brand-500/10 border-brand-400/20"
        />
        <SummaryTile
          icon={<Clock className="h-4 w-4" />}
          label="Total runtime"
          value={totals.duration > 0 ? formatPreciseDuration(totals.duration) : '0:00'}
          tone="text-cyan-300 bg-cyan-500/10 border-cyan-400/20"
        />
        <SummaryTile
          icon={<HardDrive className="h-4 w-4" />}
          label="Storage used"
          value={formatBytes(totals.bytes)}
          tone="text-amber-200 bg-amber-500/10 border-amber-400/20"
        />
        <SummaryTile
          icon={<Activity className="h-4 w-4" />}
          label="Active renders"
          value={String(activeJobs.length)}
          tone={
            activeJobs.length > 0
              ? 'text-emerald-300 bg-emerald-500/10 border-emerald-400/20'
              : 'text-ink-300 bg-white/[0.04] border-white/10'
          }
        />
      </div>

      {stats?.storage.freeBytes !== undefined && stats.storage.totalBytes ? (
        <div className="panel flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:gap-6">
          <span className="shrink-0 text-xs font-medium text-ink-300">Server disk</span>
          <div className="min-w-0 flex-1">
            <ProgressBar
              value={Math.min(100, Math.max(0, (1 - stats.storage.freeBytes / stats.storage.totalBytes) * 100))}
              tone={stats.storage.freeBytes / stats.storage.totalBytes < 0.1 ? 'amber' : 'brand'}
            />
          </div>
          <span className="shrink-0 font-mono text-[11px] text-ink-400">
            {formatBytes(stats.storage.freeBytes)} free of {formatBytes(stats.storage.totalBytes)}
          </span>
        </div>
      ) : null}

      {listError ? <Callout tone="error">{listError}</Callout> : null}

      {/* Active renders */}
      {activeJobs.length > 0 ? (
        <section aria-label="Active renders">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand-400 opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-brand-400" />
              </span>
              Rendering now
            </h2>
            <span className="text-xs text-ink-400">
              {activeJobs.length} job{activeJobs.length === 1 ? '' : 's'} · updates live
            </span>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            {activeJobs.map((job) => (
              <JobCard
                key={job.id}
                job={job}
                onCancel={(target) => void handleCancel(target)}
                canceling={cancelingId === job.id}
              />
            ))}
          </div>
        </section>
      ) : null}

      {/* Clips */}
      <section aria-label="Rendered clips">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-white">
            {clips.length > 0 ? `All exports (${clips.length})` : 'All exports'}
          </h2>
          {clips.length > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setClearOpen(true)}
              icon={<Trash2 className="h-3.5 w-3.5" />}
              className="text-ink-300 hover:bg-rose-500/10 hover:text-rose-200"
            >
              Clear all exports
            </Button>
          ) : null}
        </div>

        {clips.length === 0 ? (
          <div className="panel">
            <EmptyState
              icon={FolderDown}
              title="No exports yet"
              description={
                activeJobs.length > 0
                  ? 'Your render is in progress — the finished MP4 will appear here automatically as soon as FFmpeg is done.'
                  : 'Open a source in the editor, pick your timestamps, aspect ratio and captions, then press Render clip. Finished MP4s are saved here.'
              }
              action={
                <>
                  <Link to="/youtube" className="btn btn-primary btn-md">
                    <YouTubeGlyph className="h-4 w-4" />
                    Clip a YouTube video
                  </Link>
                  <Link to="/kick" className="btn btn-secondary btn-md">
                    Clip a Kick stream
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
          <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
            {clips.map((clip) => (
              <ClipCard
                key={clip.id}
                clip={clip}
                onDownload={() => handleDownload(clip)}
                onDelete={() => setDeleteTarget(clip)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Job history */}
      {history.length > 0 ? (
        <section aria-label="Render history" className="panel p-4 sm:p-5">
          <button
            type="button"
            onClick={() => setShowHistory((value) => !value)}
            aria-expanded={showHistory}
            className="flex w-full items-center justify-between gap-3 text-left"
          >
            <span>
              <span className="block font-display text-sm font-semibold text-ink-100">Render history</span>
              <span className="mt-0.5 block text-xs text-ink-400">
                {history.length} recent job{history.length === 1 ? '' : 's'} · failed and canceled renders show their
                error details
              </span>
            </span>
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-ink-300">
              {showHistory ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </span>
          </button>
          {showHistory ? (
            <div className="mt-4 grid gap-3 lg:grid-cols-2">
              {history.map((job) => (
                <JobCard key={job.id} job={job} />
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete this export?"
        description={
          deleteTarget
            ? `“${deleteTarget.title}” and its MP4 (${formatBytes(deleteTarget.sizeBytes)}) will be permanently removed from the server. The original source stays cached.`
            : ''
        }
        confirmLabel="Delete export"
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={clearOpen}
        title="Clear all exports?"
        description={`This permanently deletes all ${clips.length} rendered MP4 file${clips.length === 1 ? '' : 's'} and their posters from the server. Cached sources are kept. This cannot be undone.`}
        confirmLabel="Delete everything"
        busy={clearing}
        onConfirm={() => void handleClearAll()}
        onCancel={() => setClearOpen(false)}
      />
    </div>
  );
}

function SummaryTile({
  icon,
  label,
  value,
  tone,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  tone: string;
}) {
  return (
    <div className="panel flex items-center gap-3 p-4">
      <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl border', tone)}>{icon}</span>
      <div className="min-w-0">
        <p className="truncate text-[11px] font-medium uppercase tracking-[0.1em] text-ink-400">{label}</p>
        <p className="mt-0.5 truncate font-display text-xl font-bold tracking-tight text-white">{value}</p>
      </div>
    </div>
  );
}

function ClipCard({
  clip,
  onDownload,
  onDelete,
}: {
  clip: PublicClip;
  onDownload: () => void;
  onDelete: () => void;
}) {
  const poster = clipPosterUrl(clip);
  return (
    <article className="panel-interactive group flex flex-col overflow-hidden">
      <div className="checker relative flex h-48 items-center justify-center overflow-hidden border-b border-white/[0.06] sm:h-52">
        {poster ? (
          <img
            src={poster}
            alt={`Poster frame for ${clip.title}`}
            loading="lazy"
            className="max-h-full max-w-full object-contain drop-shadow-[0_10px_25px_rgba(0,0,0,0.6)]"
          />
        ) : (
          <Film className="h-9 w-9 text-ink-500" />
        )}
        <span className="absolute left-2.5 top-2.5 rounded-md border border-white/10 bg-black/65 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white backdrop-blur">
          {clip.aspect} · {aspectLabel(clip.aspect)}
        </span>
        <span className="absolute right-2.5 top-2.5 rounded-md border border-white/10 bg-black/65 px-1.5 py-0.5 font-mono text-[10px] text-ink-200 backdrop-blur">
          {clip.width}×{clip.height}
        </span>
        <span className="absolute bottom-2.5 right-2.5 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white backdrop-blur">
          {formatTimecode(clip.duration, { decimals: 1 })}
        </span>
      </div>

      <div className="flex flex-1 flex-col p-4">
        <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-ink-100" title={clip.title}>
          {clip.title}
        </h3>

        <div className="mt-2 flex items-center gap-2 text-xs text-ink-400">
          <PlatformIcon platform={clip.sourcePlatform} className="h-6 w-6 rounded-lg" />
          <span className="truncate">
            {PLATFORM_LABEL[clip.sourcePlatform]} · {clip.sourceTitle}
          </span>
        </div>

        <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
          <div className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-2 py-1.5">
            <dt className="text-ink-400">Size</dt>
            <dd className="font-mono text-ink-200">{formatBytes(clip.sizeBytes)}</dd>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-2 py-1.5">
            <dt className="text-ink-400">Quality</dt>
            <dd className="font-mono capitalize text-ink-200">{clip.quality}</dd>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-2 py-1.5">
            <dt className="text-ink-400">Range</dt>
            <dd className="font-mono text-ink-200">
              {formatTimecode(clip.start)}–{formatTimecode(clip.end)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-2 py-1.5">
            <dt className="text-ink-400">Created</dt>
            <dd className="text-ink-200">{relativeTime(clip.createdAt)}</dd>
          </div>
        </dl>

        <p className="mt-2 truncate font-mono text-[10px] text-ink-500" title={clip.filename}>
          {clip.filename}
        </p>

        <div className="mt-4 flex items-center gap-2">
          <button type="button" onClick={onDownload} className="btn btn-primary btn-sm h-9 flex-1">
            <Download className="h-3.5 w-3.5" />
            Download MP4
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={`Delete ${clip.title}`}
            title="Delete export"
            className="btn btn-ghost btn-icon h-9 w-9 rounded-lg text-ink-400 hover:bg-rose-500/10 hover:text-rose-300"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </article>
  );
}
