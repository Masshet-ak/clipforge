import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, Scissors, Trash2 } from 'lucide-react';
import { apiUrl } from '../lib/api';
import { cn } from '../lib/cn';
import { formatDuration, formatShortDuration, PLATFORM_LABEL, relativeTime, truncate } from '../lib/format';
import type { PublicSource } from '../lib/types';
import { PlatformIcon } from './PlatformIcon';
import { Badge } from './ui';

export function SourceThumb({
  source,
  className,
  iconClassName,
}: {
  source: PublicSource;
  className?: string;
  iconClassName?: string;
}) {
  const [failed, setFailed] = useState(false);
  const src = source.posterUrl ? apiUrl(source.posterUrl) : source.thumbnail;
  return (
    <div className={cn('relative flex aspect-video items-center justify-center overflow-hidden bg-ink-800', className)}>
      {src && !failed ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="grid-pattern absolute inset-0 grid place-items-center">
          <PlatformIcon platform={source.platform} className={cn('h-11 w-11 rounded-2xl', iconClassName)} />
        </div>
      )}
      {source.isLive ? (
        <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shadow-lg">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
          Live
        </span>
      ) : source.duration > 0 ? (
        <span className="absolute bottom-2 right-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white backdrop-blur">
          {formatShortDuration(source.duration)}
        </span>
      ) : null}
    </div>
  );
}

export function SourceCard({
  source,
  onDelete,
  deleting = false,
}: {
  source: PublicSource;
  onDelete?: (source: PublicSource) => void;
  deleting?: boolean;
}) {
  return (
    <article className="panel-interactive group flex flex-col overflow-hidden">
      <Link to={`/editor/${source.id}`} className="block focus-visible:outline-none" aria-label={`Open ${source.title} in the editor`}>
        <SourceThumb source={source} />
      </Link>
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-center gap-2">
          <PlatformIcon platform={source.platform} className="h-6 w-6 rounded-lg" />
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-300">
            {PLATFORM_LABEL[source.platform]}
          </span>
          {source.sourceType === 'live' ? (
            <Badge tone="red" className="ml-auto">Live capture</Badge>
          ) : !source.clipEnabled ? (
            <Badge tone="amber" className="ml-auto">Preview only</Badge>
          ) : source.sourceType === 'file' ? (
            <Badge tone="cyan" className="ml-auto">Upload</Badge>
          ) : null}
        </div>
        <Link to={`/editor/${source.id}`} className="mt-2.5 focus-visible:outline-none">
          <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-ink-100 transition group-hover:text-white">
            {source.title}
          </h3>
        </Link>
        <p className="mt-1 truncate text-xs text-ink-400">{truncate(source.author, 40)}</p>
        <div className="mt-3 flex items-center gap-3 text-[11px] text-ink-400">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3 w-3" />
            {source.isLive ? 'Live now' : formatDuration(source.duration)}
          </span>
          <span>{relativeTime(source.createdAt)}</span>
        </div>
        <div className="mt-4 flex items-center gap-2">
          <Link
            to={`/editor/${source.id}`}
            className={cn('btn btn-sm flex-1', source.clipEnabled ? 'btn-primary' : 'btn-secondary')}
          >
            <Scissors className="h-3.5 w-3.5" />
            {source.clipEnabled ? 'Open editor' : 'Preview in editor'}
          </Link>
          {onDelete ? (
            <button
              type="button"
              onClick={() => onDelete(source)}
              disabled={deleting}
              aria-label={`Remove ${source.title}`}
              title="Remove source"
              className="btn btn-ghost btn-icon h-8 w-8 rounded-lg text-ink-400 hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-40"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}
