import { Ban, CheckCircle2, Clock3, Loader2, XCircle } from 'lucide-react';
import { cn } from '../lib/cn';
import { formatTimecode, relativeTime } from '../lib/format';
import type { PublicJob } from '../lib/types';
import { PlatformIcon } from './PlatformIcon';
import { Button, ProgressBar } from './ui';

export function JobCard({
  job,
  onCancel,
  canceling = false,
  className,
}: {
  job: PublicJob;
  onCancel?: (job: PublicJob) => void;
  canceling?: boolean;
  className?: string;
}) {
  const active = job.status === 'queued' || job.status === 'running';
  const statusIcon =
    job.status === 'completed' ? (
      <CheckCircle2 className="h-4 w-4 text-emerald-300" />
    ) : job.status === 'failed' ? (
      <XCircle className="h-4 w-4 text-rose-300" />
    ) : job.status === 'canceled' ? (
      <Ban className="h-4 w-4 text-ink-400" />
    ) : job.status === 'queued' ? (
      <Clock3 className="h-4 w-4 text-amber-300" />
    ) : (
      <Loader2 className="h-4 w-4 animate-spin text-brand-300" />
    );

  const timeRange = job.input.live
    ? `Next ${Math.round(job.input.end - job.input.start)}s live capture`
    : `${formatTimecode(job.input.start)} – ${formatTimecode(job.input.end)}`;

  return (
    <div className={cn('panel-soft p-4', className)}>
      <div className="flex items-start gap-3">
        <PlatformIcon platform={job.sourcePlatform} className="h-9 w-9" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="truncate text-sm font-semibold text-ink-100">{job.sourceTitle}</p>
            <span className="chip border-white/10 bg-white/[0.04] font-mono text-[10px]">
              {job.input.aspect} · {job.input.quality}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-ink-400">
            {timeRange} · {relativeTime(job.createdAt)}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {statusIcon}
          {active && onCancel ? (
            <Button size="sm" variant="ghost" onClick={() => onCancel(job)} loading={canceling} className="h-7 px-2 text-xs text-ink-300 hover:text-rose-200">
              Cancel
            </Button>
          ) : null}
        </div>
      </div>

      {active ? (
        <div className="mt-3">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-ink-200">{job.stage}</span>
            <span className="font-mono text-brand-200">{Math.round(job.progress)}%</span>
          </div>
          <ProgressBar value={job.progress} tone={job.status === 'queued' ? 'amber' : 'brand'} />
        </div>
      ) : null}

      {job.status === 'failed' ? (
        <div className="mt-3 rounded-lg border border-rose-400/20 bg-rose-500/[0.07] px-3 py-2 text-xs leading-relaxed text-rose-100">
          <p className="font-medium">{job.error || 'The render failed.'}</p>
          {job.hint ? <p className="mt-0.5 text-rose-200/80">{job.hint}</p> : null}
        </div>
      ) : null}

      {job.status === 'canceled' ? (
        <p className="mt-2 text-xs text-ink-400">Render canceled.</p>
      ) : null}
    </div>
  );
}
