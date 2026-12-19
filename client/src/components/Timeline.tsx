import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { cn } from '../lib/cn';
import { clamp, formatPreciseDuration, formatTimecode } from '../lib/format';

interface TimelineProps {
  duration: number;
  start: number;
  end: number;
  currentTime: number;
  onChange: (start: number, end: number) => void;
  onSeek: (time: number) => void;
  maxClipSeconds?: number;
}

interface ViewState {
  start: number;
  span: number;
}

type DragMode = 'seek' | 'start' | 'end' | 'move' | 'window';

interface DragState {
  mode: DragMode;
  pointerId: number;
  originX: number;
  originStart: number;
  originEnd: number;
  moved: boolean;
}

const PAD = 10;
const MIN_SPAN = 3;
const MIN_CLIP = 1;

const TICK_STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400];

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function initialView(duration: number, start: number, end: number): ViewState {
  if (duration <= 0) return { start: 0, span: 1 };
  if (duration <= 120) return { start: 0, span: duration };
  const selection = Math.max(MIN_CLIP, end - start);
  const span = Math.min(duration, Math.max(selection * 2.4, 45));
  if (span >= duration - 0.01) return { start: 0, span: duration };
  const center = (start + end) / 2;
  return { start: clamp(center - span / 2, 0, duration - span), span };
}

function edgeLeft(pct: number): string {
  return `calc(${(PAD - (2 * PAD * pct) / 100).toFixed(3)}px + ${pct.toFixed(4)}%)`;
}

function spanWidth(pct: number): string {
  return `calc(${pct.toFixed(4)}% - ${((2 * PAD * pct) / 100).toFixed(3)}px)`;
}

function pickStep(span: number, maxTicks = 8): number {
  for (const step of TICK_STEPS) {
    if (span / step <= maxTicks) return step;
  }
  return TICK_STEPS[TICK_STEPS.length - 1];
}

function tickLabel(time: number, step: number): string {
  return formatTimecode(time, { decimals: step < 1 ? step < 0.25 ? 2 : 1 : 0 });
}

export function Timeline({ duration, start, end, currentTime, onChange, onSeek, maxClipSeconds }: TimelineProps) {
  const [view, setView] = useState<ViewState>(() => initialView(duration, start, end));
  const [activeMode, setActiveMode] = useState<DragMode | null>(null);

  const trackRef = useRef<HTMLDivElement>(null);
  const overviewRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const rangeRef = useRef({ start, end });
  rangeRef.current = { start, end };

  const safeDuration = Math.max(1, duration);

  // Keep the view valid if the duration changes (e.g. metadata arrives later).
  useEffect(() => {
    setView((prev) => {
      const span = clamp(prev.span, Math.min(MIN_SPAN, duration), duration);
      return { start: clamp(prev.start, 0, Math.max(0, duration - span)), span };
    });
  }, [duration]);

  // See the whole clip when the selection moves outside the zoomed window.
  useEffect(() => {
    if (dragRef.current) return;
    setView((prev) => {
      if (duration <= 0 || prev.span >= duration - 0.01) return prev;
      const s = clamp(start, 0, duration);
      const e = clamp(end, 0, duration);
      if (s >= prev.start && e <= prev.start + prev.span) return prev;
      const center = (s + e) / 2;
      const nextSpan = Math.min(duration, Math.max(prev.span, (e - s) * 1.6));
      if (nextSpan >= duration - 0.01) return { start: 0, span: duration };
      return { start: clamp(center - nextSpan / 2, 0, duration - nextSpan), span: nextSpan };
    });
  }, [start, end, duration]);

  // Follow the playhead while playing or seeking.
  useEffect(() => {
    const mode = dragRef.current?.mode;
    if (mode === 'move' || mode === 'start' || mode === 'end') return;
    setView((prev) => {
      if (duration <= 0 || prev.span >= duration - 0.01) return prev;
      const t = clamp(currentTime, 0, duration);
      if (t >= prev.start && t <= prev.start + prev.span) return prev;
      const forward = t > prev.start;
      const ratio = forward ? 0.2 : 0.8;
      return { start: clamp(t - ratio * prev.span, 0, duration - prev.span), span: prev.span };
    });
  }, [currentTime, duration]);

  const viewEnd = Math.min(duration, view.start + view.span);

  const timeAtClientX = useCallback(
    (clientX: number): number => {
      const rect = trackRef.current?.getBoundingClientRect();
      const current = viewRef.current;
      if (!rect || rect.width <= 0) return current.start;
      const usable = Math.max(1, rect.width - 2 * PAD);
      const ratio = clamp((clientX - rect.left - PAD) / usable, 0, 1);
      return current.start + ratio * current.span;
    },
    [],
  );

  const zoom = useCallback(
    (factor: number) => {
      setView((prev) => {
        const newSpan = clamp(prev.span * factor, Math.min(MIN_SPAN, duration), duration);
        if (newSpan >= duration - 0.01) return { start: 0, span: duration };
        const anchor = clamp(currentTime, prev.start, prev.start + prev.span);
        const ratio = prev.span > 0 ? (anchor - prev.start) / prev.span : 0.5;
        return { start: clamp(anchor - ratio * newSpan, 0, duration - newSpan), span: newSpan };
      });
    },
    [currentTime, duration],
  );

  const fitAll = useCallback(() => setView({ start: 0, span: duration }), [duration]);

  /* ------------------------- Track interactions ------------------------- */

  const beginDrag = (
    mode: DragMode,
    event: ReactPointerEvent<HTMLElement>,
    target: HTMLElement | null,
  ) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    dragRef.current = {
      mode,
      pointerId: event.pointerId,
      originX: event.clientX,
      originStart: start,
      originEnd: end,
      moved: false,
    };
    setActiveMode(mode);
    try {
      (target ?? (event.currentTarget as HTMLElement)).setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  };

  const handleTrackPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    beginDrag('seek', event, trackRef.current);
    const time = clamp(timeAtClientX(event.clientX), 0, duration);
    onSeek(round2(time));
  };

  const handleTrackPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const currentView = viewRef.current;
    const raw = timeAtClientX(event.clientX);

    if (drag.mode === 'seek') {
      onSeek(round2(clamp(raw, 0, duration)));
      return;
    }

    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const usable = Math.max(1, rect.width - 2 * PAD);
    const { start: currentStart, end: currentEnd } = rangeRef.current;

    if (drag.mode === 'start') {
      const upper = Math.min(currentView.start + currentView.span, currentEnd - MIN_CLIP);
      const lower = Math.max(0, currentView.start);
      const next = round2(clamp(raw, lower, Math.max(lower, upper)));
      if (next !== currentStart) onChange(Math.min(next, currentEnd - MIN_CLIP), currentEnd);
      return;
    }
    if (drag.mode === 'end') {
      const lower = Math.max(currentView.start, currentStart + MIN_CLIP);
      const upper = Math.min(duration, currentView.start + currentView.span);
      const next = round2(clamp(raw, Math.min(lower, upper), Math.max(lower, upper)));
      if (next !== currentEnd) onChange(currentStart, Math.max(next, currentStart + MIN_CLIP));
      return;
    }
    if (drag.mode === 'move') {
      const selectionSpan = drag.originEnd - drag.originStart;
      const delta = ((event.clientX - drag.originX) / usable) * currentView.span;
      const viewMaxStart = Math.max(0, duration - selectionSpan);
      const minStart = currentView.span < duration ? Math.max(0, currentView.start) : 0;
      const maxStart =
        currentView.span < duration ? Math.min(viewMaxStart, currentView.start + currentView.span - selectionSpan) : viewMaxStart;
      const base = drag.originStart + delta;
      const nextStart = round2(clamp(base, Math.min(minStart, maxStart), Math.max(minStart, maxStart)));
      if (nextStart !== currentStart) onChange(nextStart, round2(nextStart + selectionSpan));
    }
  };

  const handleTrackPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setActiveMode(null);
    try {
      trackRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  };

  const nudge = (edge: 'start' | 'end', event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 0.1 : 1;
    const delta = event.key === 'ArrowRight' ? step : -step;
    if (edge === 'start') {
      const next = round2(clamp(start + delta, 0, end - MIN_CLIP));
      if (next !== start) {
        onChange(next, end);
        onSeek(next);
      }
    } else {
      const next = round2(clamp(end + delta, start + MIN_CLIP, duration));
      if (next !== end) {
        onChange(start, next);
        onSeek(next);
      }
    }
  };

  /* ------------------------- Overview interactions ------------------------ */

  const centerWindowAtClientX = useCallback(
    (clientX: number) => {
      const rect = overviewRef.current?.getBoundingClientRect();
      const current = viewRef.current;
      if (!rect || rect.width <= 0) return;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      const target = ratio * duration;
      if (current.span >= duration - 0.01) return;
      setView((prev) => ({
        start: clamp(target - prev.span / 2, 0, duration - prev.span),
        span: prev.span,
      }));
    },
    [duration],
  );

  const handleOverviewDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    centerWindowAtClientX(event.clientX);
  };

  const handleOverviewMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!overviewRef.current?.hasPointerCapture(event.pointerId)) return;
    centerWindowAtClientX(event.clientX);
  };

  const handleOverviewUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    try {
      overviewRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  };

  /* ------------------------------- Ticks -------------------------------- */

  const ticks = useMemo(() => {
    const step = pickStep(view.span);
    const minorStep = step / 5;
    const items: Array<{ time: number; pct: number; major: boolean; label?: string }> = [];
    const startIndex = Math.ceil((view.start - 1e-9) / minorStep);
    const endTime = view.start + view.span;
    const minorCount = view.span / minorStep;
    const useMinor = minorCount <= 90;

    if (!useMinor) {
      const first = Math.ceil((view.start - 1e-9) / step) * step;
      for (let time = first; time <= endTime + 1e-6; time += step) {
        const pct = clamp(((time - view.start) / view.span) * 100, 0, 100);
        items.push({ time, pct, major: true, label: tickLabel(time, step) });
      }
      return items;
    }

    for (let i = startIndex; ; i += 1) {
      const time = i * minorStep;
      if (time > endTime + 1e-6) break;
      if (time < view.start - 1e-6) continue;
      const major = i % 5 === 0;
      const pct = clamp(((time - view.start) / view.span) * 100, 0, 100);
      items.push({ time, pct, major, label: major ? tickLabel(time, step) : undefined });
    }
    return items;
  }, [view.start, view.span]);

  /* ------------------------------ Geometry ------------------------------ */

  const selFrom = clamp(start, view.start, viewEnd);
  const selTo = clamp(end, view.start, viewEnd);
  const selLeftPct = view.span > 0 ? ((selFrom - view.start) / view.span) * 100 : 0;
  const selRightPct = view.span > 0 ? ((selTo - view.start) / view.span) * 100 : 0;
  const selWidthPct = Math.max(0, selRightPct - selLeftPct);

  const playheadTime = clamp(currentTime, 0, duration);
  const playheadPct = view.span > 0 ? clamp(((playheadTime - view.start) / view.span) * 100, 0, 100) : 0;
  const playheadOutside = playheadTime < view.start || playheadTime > viewEnd;

  const durationSeconds = Math.max(0, end - start);
  const overLimit = Boolean(maxClipSeconds && durationSeconds > maxClipSeconds + 0.001);
  const zoomed = view.span < duration - 0.01;

  const overviewStartPct = (clamp(start, 0, duration) / safeDuration) * 100;
  const overviewWidthPct = Math.max(0.6, ((clamp(end, 0, duration) - clamp(start, 0, duration)) / safeDuration) * 100);
  const windowLeftPct = duration > 0 ? (view.start / duration) * 100 : 0;
  const windowWidthPct = duration > 0 ? (view.span / duration) * 100 : 100;
  const overviewPlayheadPct = (playheadTime / safeDuration) * 100;

  return (
    <section className="panel p-4 sm:p-5" aria-label="Clip timeline">
      {/* Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h2 className="font-display text-sm font-semibold text-ink-100">Timeline</h2>
          <span
            className={cn(
              'chip font-mono',
              overLimit ? 'border-amber-400/30 bg-amber-500/10 text-amber-200' : 'border-brand-400/25 bg-brand-500/10 text-brand-100',
            )}
          >
            {formatTimecode(start, { decimals: 2 })} → {formatTimecode(end, { decimals: 2 })}
          </span>
          <span className={cn('text-xs font-medium', overLimit ? 'text-amber-300' : 'text-ink-400')}>
            Clip length {formatPreciseDuration(durationSeconds)}
            {maxClipSeconds ? ` · max ${formatTimecode(maxClipSeconds)}` : ''}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="mr-1 hidden font-mono text-[11px] text-ink-400 sm:inline">
            Zoom {formatPreciseDuration(view.span)}
          </span>
          <button
            type="button"
            onClick={() => zoom(2)}
            disabled={!zoomed}
            aria-label="Zoom timeline out"
            title="Zoom out"
            className="btn btn-secondary btn-icon h-8 w-8 rounded-lg disabled:opacity-35"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => zoom(0.5)}
            disabled={view.span <= Math.min(MIN_SPAN, duration) + 0.001}
            aria-label="Zoom timeline in"
            title="Zoom in"
            className="btn btn-secondary btn-icon h-8 w-8 rounded-lg disabled:opacity-35"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={fitAll}
            disabled={!zoomed}
            className="btn btn-secondary btn-sm h-8 rounded-lg disabled:opacity-35"
            title="Fit the whole video into the timeline"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Fit all
          </button>
        </div>
      </div>

      {/* Overview bar */}
      <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-ink-400">
        <span>Overview · drag to move the zoom window</span>
        <span className="font-mono">{formatTimecode(duration, { hours: 'auto' })}</span>
      </div>
      <div
        ref={overviewRef}
        role="presentation"
        onPointerDown={handleOverviewDown}
        onPointerMove={handleOverviewMove}
        onPointerUp={handleOverviewUp}
        onPointerCancel={handleOverviewUp}
        className="relative mb-3 h-8 cursor-pointer touch-none overflow-hidden rounded-lg border border-white/[0.07] bg-ink-950/80"
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-40"
          style={{
            backgroundImage:
              'repeating-linear-gradient(to right, rgba(255,255,255,0.10) 0, rgba(255,255,255,0.10) 1px, transparent 1px, transparent 8.3333%)',
          }}
        />
        <div
          className="pointer-events-none absolute bottom-0 top-0 z-10 border-x border-brand-300/70 bg-brand-500/40"
          style={{ left: `${overviewStartPct}%`, width: `${overviewWidthPct}%` }}
        />
        <div
          className={cn(
            'pointer-events-none absolute bottom-0 top-0 z-20 rounded-[5px] border',
            zoomed ? 'border-cyan-300/60 bg-cyan-300/[0.07]' : 'border-transparent',
          )}
          style={{ left: `${windowLeftPct}%`, width: `${windowWidthPct}%` }}
        />
        <div
          className="pointer-events-none absolute bottom-0 top-0 z-30 w-[2px] -translate-x-1/2 bg-cyan-200 shadow-[0_0_8px_rgba(34,211,238,0.9)]"
          style={{ left: `${overviewPlayheadPct}%` }}
        />
      </div>

      {/* Detail track */}
      <div
        ref={trackRef}
        onPointerDown={handleTrackPointerDown}
        onPointerMove={handleTrackPointerMove}
        onPointerUp={handleTrackPointerUp}
        onPointerCancel={handleTrackPointerUp}
        className={cn(
          'relative h-[86px] touch-none select-none overflow-hidden rounded-xl border border-white/[0.08] bg-ink-950/80 sm:h-[94px]',
          activeMode === 'seek' ? 'cursor-ew-resize' : 'cursor-crosshair',
        )}
      >
        {/* Subtle vertical gradient wash */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/[0.025] to-transparent" />

        {/* Ruler ticks */}
        <div className="pointer-events-none absolute inset-0">
          {ticks.map((tick, index) => (
            <div
              key={`${tick.time}-${index}`}
              className="absolute top-0"
              style={{ left: edgeLeft(tick.pct) }}
            >
              <div
                className={cn(
                  'w-px -translate-x-1/2',
                  tick.major ? 'h-[10px] bg-white/35' : 'h-[5px] bg-white/15',
                )}
              />
              {tick.label ? (
                <span className="absolute left-0 top-[11px] -translate-x-1/2 whitespace-nowrap font-mono text-[10px] text-ink-400">
                  {tick.label}
                </span>
              ) : null}
              {tick.major ? (
                <div className="absolute left-0 top-[26px] h-[calc(86px-26px)] w-px -translate-x-1/2 bg-white/[0.04] sm:h-[calc(94px-26px)]" />
              ) : null}
            </div>
          ))}
        </div>

        {/* Dimmed areas outside the selection */}
        <div
          className="pointer-events-none absolute bottom-0 top-[26px] z-[5] bg-black/50"
          style={{ left: 0, width: edgeLeft(selLeftPct) }}
        />
        <div
          className="pointer-events-none absolute bottom-0 right-0 top-[26px] z-[5] bg-black/50"
          style={{ left: edgeLeft(selRightPct) }}
        />

        {/* Selection body */}
        <div
          role="presentation"
          onPointerDown={(event) => {
            event.stopPropagation();
            beginDrag('move', event, trackRef.current);
          }}
          className={cn(
            'absolute bottom-0 top-[26px] z-10 touch-none rounded-[3px] border border-brand-300/50 bg-gradient-to-b from-brand-500/35 via-brand-500/15 to-cyan-400/15',
            selWidthPct > 4 ? 'cursor-grab active:cursor-grabbing' : 'cursor-default',
          )}
          style={{ left: edgeLeft(selLeftPct), width: spanWidth(selWidthPct) }}
        >
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[3px] rounded-t bg-brand-300/80" />
        </div>

        {/* Handles */}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Clip start time"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(start * 10) / 10}
          aria-valuetext={formatTimecode(start, { decimals: 2 })}
          onPointerDown={(event) => {
            event.stopPropagation();
            beginDrag('start', event, trackRef.current);
          }}
          onKeyDown={(event) => nudge('start', event)}
          className="group absolute bottom-0 top-[20px] z-30 flex w-4 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center"
          style={{ left: edgeLeft(selLeftPct) }}
        >
          <span
            className={cn(
              'h-full w-[6px] rounded-full border border-white/80 bg-gradient-to-b from-white to-brand-200 shadow-[0_0_14px_rgba(124,92,255,0.85)] transition duration-150 group-hover:scale-x-125 group-focus-visible:scale-x-125',
              activeMode === 'start' && 'scale-x-125 bg-cyan-200 shadow-[0_0_18px_rgba(34,211,238,0.95)]',
            )}
          />
          <span className="pointer-events-none absolute bottom-1.5 h-1.5 w-1.5 rotate-45 rounded-[1px] bg-brand-950" />
        </div>
        <div
          role="slider"
          tabIndex={0}
          aria-label="Clip end time"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(end * 10) / 10}
          aria-valuetext={formatTimecode(end, { decimals: 2 })}
          onPointerDown={(event) => {
            event.stopPropagation();
            beginDrag('end', event, trackRef.current);
          }}
          onKeyDown={(event) => nudge('end', event)}
          className="group absolute bottom-0 top-[20px] z-30 flex w-4 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center"
          style={{ left: edgeLeft(selRightPct) }}
        >
          <span
            className={cn(
              'h-full w-[6px] rounded-full border border-white/80 bg-gradient-to-b from-white to-brand-200 shadow-[0_0_14px_rgba(124,92,255,0.85)] transition duration-150 group-hover:scale-x-125 group-focus-visible:scale-x-125',
              activeMode === 'end' && 'scale-x-125 bg-cyan-200 shadow-[0_0_18px_rgba(34,211,238,0.95)]',
            )}
          />
          <span className="pointer-events-none absolute bottom-1.5 h-1.5 w-1.5 rotate-45 rounded-[1px] bg-brand-950" />
        </div>

        {/* Playhead */}
        <div
          className={cn(
            'pointer-events-none absolute bottom-0 top-0 z-40 w-[2px] -translate-x-1/2 bg-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.85)]',
            playheadOutside && 'opacity-30',
          )}
          style={{ left: edgeLeft(playheadPct) }}
        >
          <span className="absolute -left-[5px] top-0 h-0 w-0 border-x-[6px] border-t-[8px] border-x-transparent border-t-cyan-300" />
        </div>
      </div>

      <p className="mt-2.5 text-[11px] leading-relaxed text-ink-400">
        Drag the handles to trim, drag the highlighted range to slide it, click the track to scrub, and use the overview
        bar to pan across long VODs. With a handle focused, ←/→ nudges 1s (Shift = 0.1s).
      </p>
    </section>
  );
}
