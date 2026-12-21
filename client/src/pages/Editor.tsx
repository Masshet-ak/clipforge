import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  Captions,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cookie,
  Download,
  ExternalLink,
  FileText,
  FolderDown,
  Grid3X3,
  Loader2,
  Minus,
  Monitor,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Scissors,
  SkipBack,
  SkipForward,
  Smartphone,
  Sparkles,
  Square,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import { api, clipDownloadUrl, clipPosterUrl, isApiError } from '../lib/api';
import { cn } from '../lib/cn';
import { computePreviewLayout, outputSize } from '../lib/crop';
import {
  aspectLabel,
  clamp,
  formatBytes,
  formatDuration,
  formatPreciseDuration,
  formatShortDuration,
  formatTimecode,
  parseTimecode,
  PLATFORM_LABEL,
  toEditableTimecode,
} from '../lib/format';
import { buildSampleSrt, parseSrt } from '../lib/srt';
import type {
  AiHighlightSuggestion,
  AiHighlightsRequest,
  AiHighlightsResult,
  AiStatus,
  Aspect,
  CaptionPosition,
  ClipRequestPayload,
  PublicJob,
  PublicSource,
  Quality,
} from '../lib/types';
import { PlatformIcon } from '../components/PlatformIcon';
import { Timeline } from '../components/Timeline';
import { VideoStage, type VideoStageHandle } from '../components/VideoStage';
import {
  Button,
  Callout,
  EmptyState,
  ProgressBar,
  RangeControl,
  Segmented,
  Spinner,
  Toggle,
} from '../components/ui';
import { useLibrary } from '../context/LibraryContext';
import { useToast } from '../context/ToastContext';

type CaptionMode = 'none' | 'text' | 'srt';
type HighlightScope = 'all' | 'selection';

const HIGHLIGHT_SCOPE_OPTIONS: Array<{ value: HighlightScope; label: string }> = [
  { value: 'all', label: 'Whole video' },
  { value: 'selection', label: 'Selected range' },
];

const ASPECT_OPTIONS: Array<{ value: Aspect; label: string; hint: string }> = [
  { value: '9:16', label: 'Vertical', hint: 'Shorts · Reels · TikTok' },
  { value: '16:9', label: 'Landscape', hint: 'YouTube · Kick' },
  { value: '1:1', label: 'Square', hint: 'Feed posts' },
];

const QUALITY_OPTIONS: Array<{ value: Quality; label: string }> = [
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];

const COLOR_PRESETS = ['#ffffff', '#ffe14d', '#53fc18', '#22d3ee', '#ff7ab8', '#ff9f43'];

const POSITION_OPTIONS: Array<{ value: CaptionPosition; label: string }> = [
  { value: 'top', label: 'Top' },
  { value: 'middle', label: 'Middle' },
  { value: 'bottom', label: 'Bottom' },
];

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function triggerDownload(url: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = '';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/* ==================================================================== */
/* Loader                                                                */
/* ==================================================================== */

export default function EditorPage() {
  const { sourceId } = useParams<{ sourceId: string }>();
  return <EditorLoader key={sourceId ?? 'missing'} sourceId={sourceId ?? ''} />;
}

function EditorLoader({ sourceId }: { sourceId: string }) {
  const [source, setSource] = useState<PublicSource | null>(null);
  const [error, setError] = useState<{ status: number; message: string; hint?: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSource(null);
    setError(null);
    api
      .getSource(sourceId)
      .then(({ source: next }) => {
        if (!cancelled) setSource(next);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(
          isApiError(err)
            ? { status: err.status, message: err.message, hint: err.hint }
            : { status: 0, message: 'The source could not be loaded.' },
        );
      });
    return () => {
      cancelled = true;
    };
  }, [sourceId]);

  if (error) {
    return (
      <div className="panel mx-auto max-w-xl">
        <EmptyState
          icon={AlertTriangle}
          title={error.status === 404 ? 'Source not found' : 'Could not load this source'}
          description={error.hint || error.message}
          action={
            <>
              <Link to="/dashboard" className="btn btn-primary btn-md">
                Back to dashboard
              </Link>
              <Link to="/youtube" className="btn btn-secondary btn-md">
                Clip a YouTube video
              </Link>
            </>
          }
        />
      </div>
    );
  }

  if (!source) {
    return (
      <div className="space-y-6">
        <div className="h-20 animate-pulse rounded-2xl bg-white/[0.04]" />
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
          <div className="space-y-5">
            <div className="h-[420px] animate-pulse rounded-2xl bg-white/[0.04]" />
            <div className="h-40 animate-pulse rounded-2xl bg-white/[0.04]" />
          </div>
          <div className="space-y-5">
            <div className="h-56 animate-pulse rounded-2xl bg-white/[0.04]" />
            <div className="h-72 animate-pulse rounded-2xl bg-white/[0.04]" />
          </div>
        </div>
      </div>
    );
  }

  return <EditorSession source={source} />;
}

/* ==================================================================== */
/* Session                                                               */
/* ==================================================================== */

function EditorSession({ source }: { source: PublicSource }) {
  const library = useLibrary();
  const { refreshClips, refreshStats, refreshJobs, refreshSources, activeJobs, status, prefs } = library;
  const { toast, errorToast } = useToast();

  const isLive = source.isLive;
  const limits = status?.limits;
  const maxClipSeconds = limits?.maxClipSeconds ?? 300;
  const maxLiveSeconds = clamp(Math.min(300, maxClipSeconds), 5, 300);
  const maxSourceSeconds = limits?.maxSourceSeconds ?? 21600;

  /* ----------------------------- Playback state ---------------------------- */
  const [duration, setDuration] = useState(() => (source.duration > 0 ? source.duration : 0));
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [safeArea, setSafeArea] = useState(false);
  const [loopClip, setLoopClip] = useState(prefs.loopPreview);
  const stageRef = useRef<VideoStageHandle>(null);

  /* ----------------------------- Range state ------------------------------ */
  const defaultEnd = useCallback(
    (dur: number) => Math.min(dur, isLive ? 30 : 30),
    [isLive],
  );
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(() => (source.duration > 0 ? defaultEnd(source.duration) : 0));
  const [liveSeconds, setLiveSeconds] = useState(() => clamp(30, 5, maxLiveSeconds));
  const rangeReadyRef = useRef(source.duration > 0 || isLive);
  const [startDraft, setStartDraft] = useState(() => toEditableTimecode(0));
  const [endDraft, setEndDraft] = useState(() =>
    toEditableTimecode(source.duration > 0 ? defaultEnd(source.duration) : 0),
  );

  /* ----------------------------- Crop state ------------------------------- */
  const [aspect, setAspect] = useState<Aspect>(prefs.defaultAspect);
  const [quality, setQuality] = useState<Quality>(prefs.defaultQuality);
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0.5);
  const [offsetY, setOffsetY] = useState(0.5);

  /* --------------------------- Caption state ------------------------------ */
  const [captionMode, setCaptionMode] = useState<CaptionMode>('none');
  const [captionText, setCaptionText] = useState('');
  const [captionPosition, setCaptionPosition] = useState<CaptionPosition>(prefs.captionPosition);
  const [captionSize, setCaptionSize] = useState(prefs.captionSize);
  const [captionColor, setCaptionColor] = useState('#ffffff');
  const [captionBackground, setCaptionBackground] = useState(prefs.captionBackground);
  const [srtText, setSrtText] = useState('');
  const [srtName, setSrtName] = useState('');
  const srtInputRef = useRef<HTMLInputElement>(null);

  /* ------------------------------- AI state ------------------------------- */
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [highlightScope, setHighlightScope] = useState<HighlightScope>('all');
  const [highlightsLoading, setHighlightsLoading] = useState(false);
  const [highlightsResult, setHighlightsResult] = useState<AiHighlightsResult | null>(null);
  const [highlightsError, setHighlightsError] = useState<{ message: string; hint?: string } | null>(null);
  const [captionsLoading, setCaptionsLoading] = useState(false);

  /* ------------------------------ Job state ------------------------------- */
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<PublicJob | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const notifiedJobRef = useRef<string | null>(null);

  /* ------------------------------ Latest refs ----------------------------- */
  const latest = useRef({
    start,
    end,
    currentTime,
    playing,
    loopClip,
    isLive,
    liveSeconds,
    duration,
  });
  latest.current = {
    start,
    end,
    currentTime,
    playing,
    loopClip,
    isLive,
    liveSeconds,
    duration,
  };
  const liveBaseRef = useRef<number | null>(null);
  const liveLastTimeRef = useRef(0);

  /* --------------------------- Handlers: player --------------------------- */

  const handlePlayToggle = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const state = latest.current;
    if (state.playing) {
      stage.pause();
      return;
    }
    if (!state.isLive) {
      const t = state.currentTime;
      if (t < state.start - 0.05 || t >= state.end - 0.1) {
        stage.seek(state.start);
        setCurrentTime(state.start);
      }
    }
    stage.play();
  }, []);

  const handleTimeUpdate = useCallback((time: number) => {
    const state = latest.current;
    if (state.isLive) {
      liveLastTimeRef.current = time;
      setCurrentTime(time);
      return;
    }
    if (state.playing && time >= state.end - 0.04) {
      if (state.loopClip) {
        stageRef.current?.seek(state.start);
        setCurrentTime(state.start);
        return;
      }
      stageRef.current?.pause();
      setCurrentTime(state.end);
      return;
    }
    setCurrentTime(time);
  }, []);

  const handleDuration = useCallback(
    (reported: number) => {
      if (isLive || !Number.isFinite(reported) || reported <= 0) return;
      setDuration(reported);
      if (!rangeReadyRef.current) {
        rangeReadyRef.current = true;
        const initialEnd = Math.min(reported, 30);
        setStart(0);
        setEnd(initialEnd);
        setStartDraft(toEditableTimecode(0));
        setEndDraft(toEditableTimecode(initialEnd));
      }
    },
    [isLive],
  );

  const handlePlayingChange = useCallback((next: boolean) => {
    if (next && latest.current.isLive && liveBaseRef.current === null) {
      liveBaseRef.current = liveLastTimeRef.current;
    }
    setPlaying(next);
  }, []);

  const handleEnded = useCallback(() => {
    const state = latest.current;
    if (state.isLive) {
      setPlaying(false);
      return;
    }
    if (state.loopClip) {
      stageRef.current?.seek(state.start);
      stageRef.current?.play();
      return;
    }
    setPlaying(false);
    setCurrentTime(state.end);
  }, []);

  const seekTo = useCallback(
    (time: number) => {
      const state = latest.current;
      if (state.isLive) return;
      const target = clamp(time, 0, state.duration || time);
      stageRef.current?.seek(target);
      setCurrentTime(target);
    },
    [],
  );

  const handleOffsetChange = useCallback((x: number, y: number) => {
    setOffsetX(clamp(x, 0, 1));
    setOffsetY(clamp(y, 0, 1));
  }, []);

  /* --------------------------- Handlers: range ---------------------------- */

  const setRange = useCallback((nextStart: number, nextEnd: number) => {
    const state = latest.current;
    if (state.isLive) return;
    const dur = state.duration;
    if (dur <= 0) return;
    let s = clamp(round2(nextStart), 0, Math.max(0, dur - 1));
    let e = clamp(round2(nextEnd), s + 1, dur);
    if (e > dur) e = dur;
    if (e - s < 1) {
      s = Math.max(0, round2(e - 1));
    }
    setStart(s);
    setEnd(e);
  }, []);

  useEffect(() => {
    setStartDraft(toEditableTimecode(start));
  }, [start]);
  useEffect(() => {
    setEndDraft(toEditableTimecode(end));
  }, [end]);

  const commitStartDraft = () => {
    const parsed = parseTimecode(startDraft);
    if (parsed === null) {
      toast({ variant: 'error', title: 'Invalid start time', description: 'Use seconds or mm:ss / hh:mm:ss, e.g. 42, 0:42 or 00:01:02.' });
      setStartDraft(toEditableTimecode(start));
      return;
    }
    if (parsed >= end - 1 + 1e-9) {
      toast({ variant: 'error', title: 'Start must be at least 1 second before the end time.' });
      setStartDraft(toEditableTimecode(start));
      return;
    }
    setRange(parsed, end);
    const clamped = clamp(parsed, 0, Math.max(0, duration - 1));
    if (Math.abs(clamped - parsed) > 0.005) {
      setStartDraft(toEditableTimecode(clamped));
    }
    seekTo(clamp(parsed, 0, duration));
  };

  const commitEndDraft = () => {
    const parsed = parseTimecode(endDraft);
    if (parsed === null) {
      toast({ variant: 'error', title: 'Invalid end time', description: 'Use seconds or mm:ss / hh:mm:ss, e.g. 52 or 1:02.5.' });
      setEndDraft(toEditableTimecode(end));
      return;
    }
    if (parsed <= start + 1 - 1e-9) {
      toast({ variant: 'error', title: 'End must be at least 1 second after the start time.' });
      setEndDraft(toEditableTimecode(end));
      return;
    }
    if (parsed > duration + 0.05) {
      toast({
        variant: 'error',
        title: 'End time is beyond the end of the video.',
        description: `The source is ${formatTimecode(duration, { hours: 'auto' })} long.`,
      });
      setEndDraft(toEditableTimecode(end));
      return;
    }
    setRange(start, parsed);
  };

  const usePlayheadAsStart = () => {
    if (isLive) return;
    const t = round2(clamp(currentTime, 0, Math.max(0, end - 1)));
    if (t >= end - 1) {
      toast({ variant: 'info', title: 'Start moved to just before the end time.', description: 'Move the playhead earlier or extend the end time first.' });
    }
    setRange(t, end);
  };

  const usePlayheadAsEnd = () => {
    if (isLive) return;
    const t = round2(clamp(currentTime, start + 1, duration));
    if (currentTime <= start + 1) {
      toast({ variant: 'info', title: 'End moved to 1 second after the start time.', description: 'Move the playhead later inside the video first.' });
    }
    setRange(start, t);
  };

  const playClip = () => {
    if (isLive) return;
    stageRef.current?.seek(start);
    setCurrentTime(start);
    stageRef.current?.play();
  };

  /* ------------------------------ Keyboard -------------------------------- */

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          tag === 'BUTTON' ||
          tag === 'A' ||
          target.isContentEditable
        ) {
          return;
        }
      }
      event.preventDefault();
      handlePlayToggle();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlePlayToggle]);

  /* ------------------------------- Resume job ------------------------------ */

  useEffect(() => {
    void refreshJobs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (jobId) return;
    const existing = activeJobs.find((item) => item.sourceId === source.id);
    if (existing) {
      setJobId(existing.id);
      setJob(existing);
    }
  }, [activeJobs, jobId, source.id]);

  const jobActive = job?.status === 'queued' || job?.status === 'running';

  useEffect(() => {
    if (!jobId || !jobActive) return;
    let stopped = false;
    const tick = async () => {
      try {
        const { job: next } = await api.getJob(jobId);
        if (stopped) return;
        setJob(next);
        if (next.status === 'completed' && next.clip) {
          if (notifiedJobRef.current !== next.id) {
            notifiedJobRef.current = next.id;
            toast({
              variant: 'success',
              title: 'Clip rendered',
              description: `${next.clip.width}×${next.clip.height} · ${formatBytes(next.clip.sizeBytes)} · MP4 ready.`,
              action: next.clip ? { label: 'Download MP4', onClick: () => triggerDownload(clipDownloadUrl(next.clip!)) } : undefined,
            });
            void refreshClips();
            void refreshStats();
            void refreshJobs();
          }
        } else if (next.status === 'failed') {
          if (notifiedJobRef.current !== next.id) {
            notifiedJobRef.current = next.id;
            void refreshJobs();
            void refreshStats();
          }
        } else if (next.status === 'canceled') {
          void refreshJobs();
        }
      } catch (error) {
        if (stopped) return;
        if (isApiError(error) && error.status === 404) {
          setJob(null);
          setJobId(null);
          toast({
            variant: 'error',
            title: 'Render job was lost',
            description: 'The server may have restarted. Check Exports for finished clips, then render again if needed.',
          });
        }
      }
    };
    void tick();
    const interval = setInterval(() => void tick(), 750);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [jobId, jobActive, refreshClips, refreshStats, refreshJobs, toast]);

  /* ------------------------------- AI status ------------------------------- */

  useEffect(() => {
    let cancelled = false;
    api
      .getAiStatus()
      .then(({ ai }) => {
        if (!cancelled) setAiStatus(ai);
      })
      .catch(() => {
        /* AI status is optional; the editor still works without it. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /* ------------------------------ SRT helpers ------------------------------ */

  const srtCues = useMemo(() => (captionMode === 'srt' ? parseSrt(srtText) : []), [captionMode, srtText]);

  const captionPreviewText = useMemo(() => {
    if (captionMode === 'text') return captionText.trim() || null;
    if (captionMode === 'srt') {
      let rel = currentTime - start;
      if (isLive) {
        const base = liveBaseRef.current;
        rel = base === null ? -1 : currentTime - base;
      }
      const cue = srtCues.find((item) => rel >= item.start && rel < item.end);
      return cue ? cue.text : null;
    }
    return null;
  }, [captionMode, captionText, srtCues, currentTime, start, isLive]);

  const handleSrtFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!/\.srt$/i.test(file.name)) {
      toast({ variant: 'error', title: 'Choose an .srt subtitle file.' });
      return;
    }
    if (file.size > 256 * 1024) {
      toast({ variant: 'error', title: 'Subtitle file is too large', description: 'SRT files are limited to 256 KB.' });
      return;
    }
    try {
      const text = (await file.text()).replace(/\r\n?/g, '\n');
      setSrtText(text);
      setSrtName(file.name);
      setCaptionMode('srt');
      const cues = parseSrt(text);
      if (cues.length === 0) {
        toast({ variant: 'error', title: 'No valid cues were found in that file', description: 'Expected blocks like "1 / 00:00:01,000 --> 00:00:03,000 / Caption text".' });
      } else {
        toast({ variant: 'success', title: `Loaded ${cues.length} subtitle cue${cues.length === 1 ? '' : 's'}` });
      }
    } catch {
      toast({ variant: 'error', title: 'The subtitle file could not be read.' });
    }
  };

  const loadSampleSrt = () => {
    const clipLength = isLive ? liveSeconds : Math.max(3, end - start);
    setSrtText(buildSampleSrt(Math.min(clipLength, 600), source.title));
    setSrtName('sample-captions.srt');
    setCaptionMode('srt');
  };

  /* ------------------------------ AI handlers ------------------------------ */

  const handleFindHighlights = async () => {
    if (highlightsLoading || isLive) return;
    setHighlightsLoading(true);
    setHighlightsResult(null);
    setHighlightsError(null);
    try {
      const payload: AiHighlightsRequest = {
        sourceId: source.id,
        maxSuggestions: 5,
      };
      if (highlightScope === 'selection') {
        payload.start = round2(start);
        payload.end = round2(end);
        if (captionMode === 'srt' && srtText.trim() && srtCues.length > 0) {
          payload.srt = srtText.trim();
        }
      } else {
        payload.start = 0;
        if (duration > 0) payload.end = round2(duration);
      }
      const result = await api.suggestHighlights(payload);
      setHighlightsResult(result);
      if (result.suggestions.length > 0) {
        toast({
          variant: 'success',
          title: `Found ${result.suggestions.length} highlight${result.suggestions.length === 1 ? '' : 's'}`,
          description:
            result.mode === 'ai'
              ? 'Ranked by the AI text model. Click a suggestion to load it into the timeline.'
              : 'Ranked from transcript pacing and hook keywords.',
        });
      } else {
        toast({
          variant: 'info',
          title: 'No highlights were suggested',
          description: 'Try a longer range or a different part of the video.',
        });
      }
    } catch (error) {
      if (isApiError(error)) {
        setHighlightsError({ message: error.message, hint: error.hint });
        toast({ variant: 'error', title: error.message, description: error.hint || error.code });
      } else {
        setHighlightsError({ message: 'Highlight analysis failed.' });
        errorToast(error, 'Highlight analysis failed');
      }
    } finally {
      setHighlightsLoading(false);
    }
  };

  const applyHighlight = (suggestion: AiHighlightSuggestion) => {
    if (isLive) return;
    if (duration <= 0) {
      toast({
        variant: 'info',
        title: 'Waiting for the video duration',
        description: 'Let the player finish loading, then apply the highlight again.',
      });
      return;
    }
    setRange(suggestion.start, suggestion.end);
    seekTo(clamp(suggestion.start, 0, duration));
    toast({
      variant: 'info',
      title: 'Highlight selected',
      description: `${formatTimecode(suggestion.start, { hours: 'auto' })} – ${formatTimecode(suggestion.end, { hours: 'auto' })} · ${formatPreciseDuration(suggestion.duration)}`,
    });
  };

  const handleGenerateSubtitles = async () => {
    if (isLive || captionsLoading) return;
    if (duration <= 0) {
      toast({
        variant: 'error',
        title: 'Wait for the video duration before generating captions.',
      });
      return;
    }
    setCaptionsLoading(true);
    try {
      const result = await api.generateSubtitles({
        sourceId: source.id,
        start: round2(start),
        end: round2(end),
      });
      setSrtText(result.srt);
      setSrtName(`ai-captions-${result.language || 'en'}.srt`);
      setCaptionMode('srt');
      toast({
        variant: 'success',
        title: `Generated ${result.cueCount} subtitle cue${result.cueCount === 1 ? '' : 's'}`,
        description:
          result.source === 'youtube'
            ? `From YouTube captions${result.language ? ` (${result.language})` : ''}, timed to this clip.`
            : 'Transcribed from the clip audio and timed to this clip.',
      });
    } catch (error) {
      errorToast(error, 'Captions could not be generated');
    } finally {
      setCaptionsLoading(false);
    }
  };

  /* ------------------------------ Validation ------------------------------- */

  const clipLength = isLive ? liveSeconds : Math.max(0, end - start);
  const canAutoCaption =
    !isLive &&
    duration > 0 &&
    (!aiStatus || source.platform === 'youtube' || aiStatus.transcription.available);

  const validationError = useMemo(() => {
    if (!source.clipEnabled) {
      return 'This source is preview-only and cannot be rendered on the server.';
    }
    if (!isLive) {
      if (!(duration > 0)) return 'Waiting for the player to report the video duration…';
      if (start < 0) return 'Start time cannot be negative.';
      if (end - start < 1) return 'Clips must be at least 1 second long.';
      if (end > duration + 0.05) return 'End time is beyond the end of the video.';
      if (end - start > maxClipSeconds + 0.001) {
        return `Clips are limited to ${formatTimecode(maxClipSeconds)} on this server. Shorten the selection or raise MAX_CLIP_SECONDS.`;
      }
      if (end > maxSourceSeconds) return 'The selected range exceeds the maximum source duration on this server.';
    } else if (liveSeconds < 5 || liveSeconds > maxLiveSeconds) {
      return `Live captures can be between 5 and ${maxLiveSeconds} seconds.`;
    }
    if (captionMode === 'text' && !captionText.trim()) {
      return 'Add caption text, or switch captions off.';
    }
    if (captionMode === 'srt') {
      if (!srtText.trim()) return 'Paste or upload an SRT file, or switch captions off.';
      if (srtText.length > 250000) return 'The subtitle text is too large (250 KB max).';
      if (srtCues.length === 0) {
        return 'No valid subtitle cues found. Expected blocks like "1 / 00:00:01,000 --> 00:00:03,000 / Caption text".';
      }
    }
    return null;
  }, [
    source.clipEnabled,
    isLive,
    duration,
    start,
    end,
    maxClipSeconds,
    maxSourceSeconds,
    liveSeconds,
    maxLiveSeconds,
    captionMode,
    captionText,
    srtText,
    srtCues.length,
  ]);

  /* ------------------------------- Export ---------------------------------- */

  const handleExport = async () => {
    if (validationError || submitting) return;
    setSubmitting(true);
    try {
      const captionPayload =
        captionMode === 'none'
          ? undefined
          : {
              enabled: captionMode === 'text',
              text: captionMode === 'text' ? captionText.trim() : '',
              position: captionPosition,
              fontSize: captionSize,
              color: captionColor,
              background: captionBackground,
            };
      const payload: ClipRequestPayload = {
        sourceId: source.id,
        start: isLive ? 0 : round2(start),
        end: isLive ? round2(liveSeconds) : round2(end),
        aspect,
        quality,
        zoom: round2(zoom),
        offsetX: Math.round(offsetX * 10000) / 10000,
        offsetY: Math.round(offsetY * 10000) / 10000,
        caption: captionPayload,
        srt: captionMode === 'srt' ? srtText.trim() : undefined,
        title: titleDraft.trim() || undefined,
        liveCaptureSeconds: isLive ? round2(liveSeconds) : undefined,
      };
      const result = await api.createClip(payload);
      setJob(result.job);
      setJobId(result.job.id);
      notifiedJobRef.current = null;
      if (result.deduplicated) {
        toast({
          variant: 'info',
          title: 'That render is already in progress',
          description: 'Showing the existing job instead of starting a duplicate.',
        });
      } else {
        toast({
          variant: 'info',
          title: isLive ? 'Live capture started' : 'Render queued',
          description: isLive
            ? `Recording the next ${Math.round(liveSeconds)} seconds. Keep this page open to follow progress.`
            : 'FFmpeg is preparing your clip. Progress updates automatically.',
        });
      }
      void refreshJobs();
      void refreshStats();
    } catch (error) {
      errorToast(error, 'The render could not be started');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelJob = async () => {
    if (!job) return;
    setCanceling(true);
    try {
      const { job: next } = await api.cancelJob(job.id);
      setJob(next);
      toast({ variant: 'info', title: 'Canceling render…', description: 'The temporary files are cleaned up automatically.' });
    } catch (error) {
      errorToast(error, 'The render could not be canceled');
    } finally {
      setCanceling(false);
    }
  };

  const handleDownload = (target: PublicJob) => {
    if (target.clip) triggerDownload(clipDownloadUrl(target.clip));
  };

  /* ------------------------------- Derived ---------------------------------- */

  const layout = useMemo(
    () => computePreviewLayout(source.width, source.height, aspect, zoom, offsetX, offsetY, quality),
    [source.width, source.height, aspect, zoom, offsetX, offsetY, quality],
  );
  const size = outputSize(aspect, quality);
  const canPanX = layout.crop.width < source.width;
  const canPanY = layout.crop.height < source.height;
  const sourceLabel = PLATFORM_LABEL[source.platform];
  const backLink = source.platform === 'kick' ? '/kick' : source.platform === 'youtube' ? '/youtube' : '/import';
  const livePreviewRunning = isLive && playing;

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Breadcrumb + heading */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
        <div className="min-w-0">
          <nav className="flex items-center gap-1.5 text-xs text-ink-400" aria-label="Breadcrumb">
            <Link to="/dashboard" className="transition hover:text-ink-200">
              Dashboard
            </Link>
            <ChevronRight className="h-3.5 w-3.5" />
            <span className="text-ink-300">{sourceLabel} editor</span>
          </nav>
          <div className="mt-2.5 flex items-start gap-3">
            <PlatformIcon platform={source.platform} className="h-11 w-11 rounded-2xl" />
            <div className="min-w-0">
              <h1 className="line-clamp-2 font-display text-xl font-bold leading-tight tracking-tight text-white sm:text-2xl">
                {source.title}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-400">
                <span className="font-medium text-ink-300">{source.author}</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" />
                  {isLive ? 'Live now' : duration > 0 ? formatDuration(duration) : 'Duration pending'}
                </span>
                <span className="hidden sm:inline">
                  Source {source.width}×{source.height}
                </span>
                {source.pageUrl ? (
                  <a
                    href={source.pageUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="link inline-flex items-center gap-1"
                  >
                    Original <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
              </div>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to={backLink} className="btn btn-secondary btn-sm">
            <Scissors className="h-3.5 w-3.5" />
            Clip another
          </Link>
          <Link to="/exports" className="btn btn-secondary btn-sm">
            <FolderDown className="h-3.5 w-3.5" />
            Exports
          </Link>
        </div>
      </div>

      {/* Capability / warnings */}
      {source.warnings.length > 0 ? (
        <Callout
          tone={source.clipEnabled ? 'info' : 'warn'}
          title={source.clipEnabled ? 'Notes about this source' : 'Rendering is not available on this server'}
        >
          <ul className="space-y-1.5">
            {source.warnings.map((warning, index) => (
              <li key={index} className="flex gap-2">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-current opacity-70" />
                <span>{warning}</span>
              </li>
            ))}
          </ul>
          {!source.clipEnabled ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/import?tab=upload" className="btn btn-secondary btn-sm">
                <Upload className="h-3.5 w-3.5" />
                Upload your own recording instead
              </Link>
              {source.warnings.some((warning) => /cookie/i.test(warning)) ? (
                <Link to="/settings#youtube-cookies" className="btn btn-secondary btn-sm">
                  <Cookie className="h-3.5 w-3.5" />
                  Update YouTube cookies
                </Link>
              ) : null}
              <Link to="/settings" className="btn btn-ghost btn-sm">
                Check server setup
              </Link>
            </div>
          ) : null}
        </Callout>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_404px]">
        {/* ----------------------------- Left column ---------------------------- */}
        <div className="min-w-0 space-y-5">
          {/* Preview + transport */}
          <section className="panel p-3 sm:p-4" aria-label="Preview and transport controls">
            <VideoStage
              ref={stageRef}
              source={source}
              aspect={aspect}
              zoom={zoom}
              offsetX={offsetX}
              offsetY={offsetY}
              outputWidth={size.width}
              onOffsetChange={handleOffsetChange}
              playing={playing}
              onPlayRequest={handlePlayToggle}
              onTimeUpdate={handleTimeUpdate}
              onDuration={handleDuration}
              onPlayingChange={handlePlayingChange}
              onEnded={handleEnded}
              muted={muted}
              captionText={captionPreviewText}
              captionStyle={{
                position: captionPosition,
                fontSize: captionSize,
                color: captionColor,
                background: captionBackground,
              }}
              showSafeArea={safeArea}
            />

            {/* Transport */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handlePlayToggle}
                  aria-label={playing ? 'Pause preview' : 'Play preview'}
                  className="grid h-11 w-11 place-items-center rounded-full bg-gradient-to-br from-brand-500 to-brand-600 text-white shadow-[0_8px_24px_-8px_rgba(124,92,255,0.9)] transition hover:brightness-110 active:scale-95"
                >
                  {playing ? <Pause className="h-5 w-5" /> : <Play className="ml-0.5 h-5 w-5" />}
                </button>
                <button
                  type="button"
                  onClick={() => seekTo(Math.max(0, currentTime - 5))}
                  disabled={isLive}
                  aria-label="Back 5 seconds"
                  title="Back 5 seconds"
                  className="btn btn-secondary btn-icon disabled:opacity-35"
                >
                  <SkipBack className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => seekTo(currentTime + 5)}
                  disabled={isLive}
                  aria-label="Forward 5 seconds"
                  title="Forward 5 seconds"
                  className="btn btn-secondary btn-icon disabled:opacity-35"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
              </div>

              <div className="ml-1 min-w-0">
                {isLive ? (
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-rose-200">
                      <span className={cn('h-1.5 w-1.5 rounded-full bg-rose-400', livePreviewRunning && 'animate-pulse')} />
                      Live stream
                    </span>
                    <span className="text-xs text-ink-400">Capture uses the live preview</span>
                  </div>
                ) : (
                  <div className="font-mono text-sm text-ink-100">
                    {formatTimecode(currentTime, { decimals: 1 })}
                    <span className="text-ink-500"> / </span>
                    <span className="text-ink-400">{formatTimecode(duration, { hours: 'auto' })}</span>
                  </div>
                )}
                <p className="mt-0.5 hidden text-[11px] text-ink-400 sm:block">
                  Space plays / pauses · drag preview to reframe
                </p>
              </div>

              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                {!isLive ? (
                  <>
                    <Button size="sm" variant="secondary" onClick={usePlayheadAsStart} disabled={duration <= 0} title="Set the clip start to the current playhead">
                      <span className="text-brand-300">⟦</span> Set start
                    </Button>
                    <Button size="sm" variant="secondary" onClick={usePlayheadAsEnd} disabled={duration <= 0} title="Set the clip end to the current playhead">
                      Set end <span className="text-cyan-300">⟧</span>
                    </Button>
                    <Button size="sm" variant="secondary" onClick={playClip} disabled={duration <= 0} title="Play the selected range">
                      <Play className="h-3.5 w-3.5" />
                      Play clip
                    </Button>
                  </>
                ) : null}
                <button
                  type="button"
                  onClick={() => setMuted((value) => !value)}
                  aria-label={muted ? 'Unmute preview' : 'Mute preview'}
                  title={muted ? 'Unmute preview' : 'Mute preview'}
                  className={cn('btn btn-icon', muted ? 'btn-secondary text-amber-200' : 'btn-ghost text-ink-300')}
                >
                  {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setSafeArea((value) => !value)}
                  aria-pressed={safeArea}
                  aria-label="Toggle safe area guides"
                  title="Safe area guides"
                  className={cn(
                    'btn btn-icon',
                    safeArea ? 'border border-brand-400/40 bg-brand-500/15 text-brand-200' : 'btn-ghost text-ink-300',
                  )}
                >
                  <Grid3X3 className="h-4 w-4" />
                </button>
              </div>
            </div>
          </section>

          {/* Timeline or live capture */}
          {isLive ? (
            <section className="panel space-y-4 p-4 sm:p-5" aria-label="Live capture settings">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-sm font-semibold text-ink-100">Live capture</h2>
                <span className="chip border-rose-400/25 bg-rose-500/10 text-rose-200">Real-time recording</span>
              </div>
              <Callout tone="info">
                {source.platform === 'kick'
                  ? 'ClipForge records the next N seconds of the live HLS stream with FFmpeg as they happen. Press play on the preview to check the stream, then start the capture. Capture starts from the moment the render begins.'
                  : 'This is a live URL. ClipForge records the next N seconds in real time with FFmpeg. Make sure the link points at a currently live media playlist.'}
              </Callout>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <RangeControl
                    label="Capture length"
                    value={liveSeconds}
                    min={5}
                    max={maxLiveSeconds}
                    step={5}
                    onChange={(value) => setLiveSeconds(clamp(Math.round(value), 5, maxLiveSeconds))}
                    format={(value) => `${value}s`}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setLiveSeconds(clamp(liveSeconds - 5, 5, maxLiveSeconds))} icon={<Minus className="h-3.5 w-3.5" />}>
                    5s
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setLiveSeconds(clamp(liveSeconds + 5, 5, maxLiveSeconds))}>
                    +5s
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[15, 30, 60, 120, 300].filter((value) => value <= maxLiveSeconds).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setLiveSeconds(value)}
                    className={cn(
                      'rounded-lg border px-2.5 py-1 text-xs font-semibold transition',
                      liveSeconds === value
                        ? 'border-brand-400/50 bg-brand-500/20 text-white'
                        : 'border-white/10 bg-white/[0.03] text-ink-300 hover:bg-white/[0.07]',
                    )}
                  >
                    {value >= 60 ? `${value / 60} min` : `${value}s`}
                  </button>
                ))}
              </div>
              <p className="text-xs leading-relaxed text-ink-400">
                Live captures render in real time: a {liveSeconds}s capture takes about {liveSeconds}s plus a few seconds of
                encoding. Captions in text mode are shown for the whole capture; SRT cues are timed from the start of
                the capture.
              </p>
              {livePreviewRunning ? (
                <p className="flex items-center gap-2 text-xs font-medium text-cyan-200">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Stream preview is playing — look good? Start the capture from the Export panel.
                </p>
              ) : null}
            </section>
          ) : duration > 0 ? (
            <Timeline
              key={source.id}
              duration={duration}
              start={start}
              end={end}
              currentTime={currentTime}
              onChange={setRange}
              onSeek={seekTo}
              maxClipSeconds={maxClipSeconds}
            />
          ) : (
            <section className="panel flex items-center gap-3 p-4 text-sm text-ink-300 sm:p-5">
              <Spinner />
              Waiting for the player to report the video duration…
            </section>
          )}

          {/* AI highlight finder */}
          {!isLive ? (
            <section className="panel space-y-4 p-4 sm:p-5" aria-label="AI highlight finder">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100">
                    <Sparkles className="h-4 w-4 text-brand-300" />
                    AI highlight finder
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-ink-400">
                    Find high-engagement moments from the transcript. Suggestions are ranked and can be loaded into the
                    timeline with one click.
                  </p>
                </div>
                <span
                  className={cn(
                    'chip shrink-0',
                    aiStatus?.text.available
                      ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200'
                      : 'border-white/10 bg-white/[0.04] text-ink-300',
                  )}
                >
                  {aiStatus?.text.available ? 'AI model ready' : aiStatus ? 'Heuristic mode' : 'Checking AI…'}
                </span>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="min-w-[220px] flex-1">
                  <span className="mb-1.5 block text-[13px] font-medium text-ink-200">Analyze</span>
                  <Segmented<HighlightScope>
                    options={HIGHLIGHT_SCOPE_OPTIONS}
                    value={highlightScope}
                    onChange={setHighlightScope}
                    size="sm"
                    ariaLabel="Highlight analysis scope"
                  />
                </div>
                <Button
                  variant="primary"
                  onClick={() => void handleFindHighlights()}
                  loading={highlightsLoading}
                  disabled={highlightScope === 'selection' && duration <= 0}
                  icon={<Wand2 className="h-4 w-4" />}
                >
                  {highlightsLoading ? 'Analyzing…' : 'Find highlights'}
                </Button>
              </div>

              <p className="text-[11px] leading-relaxed text-ink-400">
                {aiStatus?.text.available
                  ? `Using ${aiStatus.text.label}.`
                  : aiStatus?.text.reason
                    ? `${aiStatus.text.reason} Transcript-based heuristics will be used instead.`
                    : 'Uses a built-in local model, Ollama, or your configured OpenAI-compatible provider when available, with transcript-based heuristics as a fallback.'}
                {highlightScope === 'selection' && captionMode === 'srt' && srtCues.length > 0
                  ? ' The editor subtitles are reused as the transcript.'
                  : ''}
              </p>

              {highlightsError ? (
                <Callout tone="error" title="Highlights unavailable">
                  {highlightsError.message}
                  {highlightsError.hint ? (
                    <span className="mt-1 block opacity-90">{highlightsError.hint}</span>
                  ) : null}
                </Callout>
              ) : null}

              {highlightsResult ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-400">
                    <span>
                      {highlightsResult.suggestions.length > 0
                        ? `${highlightsResult.suggestions.length} suggestion${highlightsResult.suggestions.length === 1 ? '' : 's'} · analyzed ${formatTimecode(highlightsResult.analyzed.start, { hours: 'auto' })} – ${formatTimecode(highlightsResult.analyzed.end, { hours: 'auto' })}`
                        : 'No highlights suggested'}
                    </span>
                    <span className="chip border-white/10 bg-white/[0.04] text-[10px] text-ink-300">
                      {highlightsResult.mode === 'ai'
                        ? `AI ranked${highlightsResult.model ? ` · ${highlightsResult.model}` : ''}`
                        : 'Heuristic picks'}
                    </span>
                  </div>

                  {highlightsResult.note ? (
                    <Callout tone="info">{highlightsResult.note}</Callout>
                  ) : null}

                  {highlightsResult.suggestions.length > 0 ? (
                    <ul className="space-y-2.5">
                      {highlightsResult.suggestions.map((suggestion, index) => (
                        <li
                          key={suggestion.id}
                          className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <p className="flex items-start gap-2 text-sm font-semibold text-ink-100">
                                <span className="mt-0.5 shrink-0 font-mono text-[11px] font-bold text-brand-300">
                                  #{index + 1}
                                </span>
                                <span>{suggestion.title}</span>
                              </p>
                              <p className="mt-1 font-mono text-[11px] text-ink-400">
                                {formatTimecode(suggestion.start, { hours: 'auto' })} –{' '}
                                {formatTimecode(suggestion.end, { hours: 'auto' })} ·{' '}
                                {formatPreciseDuration(suggestion.duration)}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span
                                className="chip border-brand-400/25 bg-brand-500/10 font-mono text-[11px] text-brand-200"
                                title="Engagement score"
                              >
                                {suggestion.score}
                              </span>
                              <Button size="sm" variant="secondary" onClick={() => applyHighlight(suggestion)}>
                                Use clip
                              </Button>
                            </div>
                          </div>
                          {suggestion.hook ? (
                            <p className="mt-2 text-[13px] leading-relaxed text-ink-200">
                              “{suggestion.hook}”
                            </p>
                          ) : null}
                          {suggestion.reason ? (
                            <p className="mt-1.5 text-xs leading-relaxed text-ink-400">{suggestion.reason}</p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {/* Manual timestamps */}
          {!isLive ? (
            <section className="panel p-4 sm:p-5" aria-label="Manual timestamps">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-sm font-semibold text-ink-100">Exact timestamps</h2>
                <span className="text-[11px] text-ink-400">Accepts seconds or hh:mm:ss — edits apply on Enter or blur</span>
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <TimeField
                  label="Start time"
                  accent="brand"
                  value={startDraft}
                  onChange={setStartDraft}
                  onCommit={commitStartDraft}
                  onUsePlayhead={usePlayheadAsStart}
                  onStep={(delta) => setRange(start + delta, end)}
                  disabled={duration <= 0}
                />
                <TimeField
                  label="End time"
                  accent="cyan"
                  value={endDraft}
                  onChange={setEndDraft}
                  onCommit={commitEndDraft}
                  onUsePlayhead={usePlayheadAsEnd}
                  onStep={(delta) => setRange(start, end + delta)}
                  disabled={duration <= 0}
                />
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3 text-xs text-ink-400">
                <span>
                  Selection:{' '}
                  <span className="font-mono text-ink-200">
                    {formatTimecode(start, { decimals: 2 })} – {formatTimecode(end, { decimals: 2 })}
                  </span>{' '}
                  · length <span className="font-mono text-ink-200">{formatPreciseDuration(Math.max(0, end - start))}</span>
                </span>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={loopClip}
                    onChange={(event) => setLoopClip(event.target.checked)}
                    className="h-3.5 w-3.5 rounded border-white/20 bg-ink-950 accent-brand-500"
                  />
                  Loop clip preview
                </label>
              </div>
            </section>
          ) : null}
        </div>

        {/* ----------------------------- Right column --------------------------- */}
        <div className="min-w-0 space-y-5">
          {/* Format & quality */}
          <section className="panel p-4 sm:p-5" aria-label="Format and quality">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-ink-100">Format</h2>
              <span className="font-mono text-[11px] text-ink-400">
                {size.width}×{size.height}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Aspect ratio">
              {ASPECT_OPTIONS.map((option) => {
                const active = aspect === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setAspect(option.value)}
                    className={cn(
                      'group flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-center transition duration-150',
                      active
                        ? 'border-brand-400/60 bg-brand-500/[0.14] text-white shadow-[0_0_0_1px_rgba(152,120,255,0.25)]'
                        : 'border-white/[0.07] bg-white/[0.02] text-ink-300 hover:border-white/15 hover:bg-white/[0.05]',
                    )}
                  >
                    <span className="grid h-8 w-10 place-items-center">
                      <span
                        className={cn(
                          'block rounded-[3px] border-2 transition',
                          active ? 'border-brand-300 bg-brand-400/25' : 'border-current opacity-70',
                          option.value === '9:16' && 'h-7 w-[15px]',
                          option.value === '16:9' && 'h-[18px] w-8',
                          option.value === '1:1' && 'h-[22px] w-[22px]',
                        )}
                      />
                    </span>
                    <span className="text-[13px] font-semibold leading-none">{option.label}</span>
                    <span className="font-mono text-[11px] opacity-70">{option.value}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] text-ink-400">
              {aspectLabel(aspect)} · {ASPECT_OPTIONS.find((item) => item.value === aspect)?.hint}
            </p>

            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[13px] font-medium text-ink-200">Quality</span>
                <span className="text-[11px] text-ink-400">H.264 MP4 · AAC audio</span>
              </div>
              <Segmented
                options={QUALITY_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                value={quality}
                onChange={setQuality}
                size="sm"
                ariaLabel="Output quality"
              />
              <p className="mt-2 text-[11px] text-ink-400">
                Renders at <span className="font-mono text-ink-200">{size.width}×{size.height}</span> ·{' '}
                {quality === 'high' ? 'CRF 20 (best)' : quality === 'medium' ? 'CRF 23 (balanced)' : 'CRF 27 (smallest)'}
              </p>
            </div>
          </section>

          {/* Crop & framing */}
          <section className="panel space-y-4 p-4 sm:p-5" aria-label="Crop and framing">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-ink-100">Crop & framing</h2>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setOffsetX(0.5);
                  setOffsetY(0.5);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-300 transition hover:text-white"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Reset
              </button>
            </div>
            <p className="text-xs leading-relaxed text-ink-400">
              The source is cropped to the selected format automatically. Zoom in and drag the preview to choose what
              stays in frame.
            </p>
            <RangeControl
              label="Zoom"
              value={zoom}
              min={1}
              max={4}
              step={0.05}
              onChange={(value) => setZoom(Math.round(value * 100) / 100)}
              format={(value) => `${value.toFixed(2)}×`}
            />
            <RangeControl
              label="Horizontal position"
              value={offsetX}
              min={0}
              max={1}
              step={0.01}
              onChange={setOffsetX}
              disabled={!canPanX}
              format={(value) => `${Math.round(value * 100)}%`}
              hint={!canPanX ? 'The crop fills the full width of the source.' : undefined}
            />
            <RangeControl
              label="Vertical position"
              value={offsetY}
              min={0}
              max={1}
              step={0.01}
              onChange={setOffsetY}
              disabled={!canPanY}
              format={(value) => `${Math.round(value * 100)}%`}
              hint={!canPanY ? 'The crop fills the full height of the source.' : undefined}
            />
            <div className="rounded-lg border border-white/[0.06] bg-white/[0.025] px-3 py-2 font-mono text-[11px] text-ink-400">
              crop {layout.crop.width}×{layout.crop.height} @ ({layout.crop.x}, {layout.crop.y}) → {size.width}×{size.height}
            </div>
          </section>

          {/* Captions */}
          <section className="panel space-y-4 p-4 sm:p-5" aria-label="Captions and subtitles">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-ink-100">Captions & subtitles</h2>
              <span className="text-[11px] text-ink-400">Burned into the MP4</span>
            </div>
            <Segmented
              options={[
                { value: 'none', label: 'Off' },
                { value: 'text', label: 'Text' },
                { value: 'srt', label: 'Subtitles (.srt)' },
              ]}
              value={captionMode}
              onChange={(mode) => setCaptionMode(mode)}
              ariaLabel="Caption mode"
            />

            {!isLive ? (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-400/15 bg-brand-500/[0.06] px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink-100">
                    <Captions className="h-3.5 w-3.5 text-brand-300" />
                    Auto captions for this clip
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-ink-400">
                    {canAutoCaption
                      ? source.platform === 'youtube'
                        ? 'Uses YouTube captions for this video (or built-in transcription) and retimes the SRT to this clip range, starting at 00:00.'
                        : 'Transcribes the selected clip range with the built-in or configured transcription engine and retimes the SRT to start at 00:00.'
                      : aiStatus
                        ? 'Automatic captions need the built-in transcription files, AI_TRANSCRIBE_BASE_URL + AI_TRANSCRIBE_API_KEY, YouTube captions, or an uploaded .srt.'
                        : 'Checking caption sources…'}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void handleGenerateSubtitles()}
                  loading={captionsLoading}
                  disabled={!canAutoCaption}
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                  title="Generate clip-relative SRT captions for the selected start/end range"
                >
                  {captionsLoading ? 'Generating…' : 'Generate captions'}
                </Button>
              </div>
            ) : null}

            {captionMode === 'text' ? (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="caption-text" className="text-[13px] font-medium text-ink-200">
                    Caption text
                  </label>
                  <span className="font-mono text-[11px] text-ink-400">{captionText.length}/600</span>
                </div>
                <textarea
                  id="caption-text"
                  value={captionText}
                  onChange={(event) => setCaptionText(event.target.value.slice(0, 600))}
                  rows={3}
                  placeholder={'Write a headline…\ne.g. "This changed everything"'}
                  className="input resize-y leading-relaxed"
                />
                <p className="mt-1.5 text-[11px] text-ink-400">
                  Stays on screen for the entire clip. Use Subtitles (.srt) for timed captions.
                </p>
              </div>
            ) : null}

            {captionMode === 'srt' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={srtInputRef}
                    type="file"
                    accept=".srt,text/plain"
                    className="hidden"
                    onChange={(event) => void handleSrtFile(event)}
                  />
                  <Button size="sm" variant="secondary" onClick={() => srtInputRef.current?.click()} icon={<Upload className="h-3.5 w-3.5" />}>
                    Upload .srt
                  </Button>
                  <Button size="sm" variant="ghost" onClick={loadSampleSrt} icon={<FileText className="h-3.5 w-3.5" />}>
                    Load sample
                  </Button>
                  {srtText ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSrtText('');
                        setSrtName('');
                      }}
                      className="inline-flex items-center gap-1 text-xs text-ink-400 transition hover:text-rose-300"
                    >
                      <X className="h-3.5 w-3.5" />
                      Clear
                    </button>
                  ) : null}
                  <span className="ml-auto">
                    {srtText.trim() ? (
                      srtCues.length > 0 ? (
                        <span className="chip border-emerald-400/25 bg-emerald-500/10 text-emerald-200">
                          {srtCues.length} cue{srtCues.length === 1 ? '' : 's'}
                          {srtName ? ` · ${srtName}` : ''}
                        </span>
                      ) : (
                        <span className="chip border-amber-400/25 bg-amber-500/10 text-amber-200">No valid cues yet</span>
                      )
                    ) : null}
                  </span>
                </div>
                <textarea
                  value={srtText}
                  onChange={(event) => {
                    setSrtText(event.target.value);
                    if (!srtName && event.target.value.trim()) setSrtName('pasted.srt');
                  }}
                  rows={5}
                  spellCheck={false}
                  placeholder={'1\n00:00:00,500 --> 00:00:03,000\nFirst caption line\n\n2\n00:00:03,200 --> 00:00:06,000\nSecond caption line'}
                  aria-label="SRT subtitle content"
                  className="input resize-y font-mono text-xs leading-relaxed"
                />
                <p className="text-[11px] leading-relaxed text-ink-400">
                  Cue timings are relative to the start of the clip. Cues that begin after the clip ends are ignored.
                  HTML tags are stripped; line breaks are kept.
                </p>
              </div>
            ) : null}

            {captionMode !== 'none' ? (
              <div className="space-y-3.5 border-t border-white/[0.06] pt-4">
                <div>
                  <span className="mb-1.5 block text-[13px] font-medium text-ink-200">Position</span>
                  <Segmented
                    options={POSITION_OPTIONS}
                    value={captionPosition}
                    onChange={setCaptionPosition}
                    size="sm"
                    ariaLabel="Caption position"
                  />
                </div>
                <RangeControl
                  label="Font size"
                  value={captionSize}
                  min={28}
                  max={140}
                  step={1}
                  onChange={(value) => setCaptionSize(Math.round(value))}
                  format={(value) => `${value}px`}
                  hint="Pixel height at the full output resolution. The preview scales it down."
                />
                <div>
                  <span className="mb-1.5 block text-[13px] font-medium text-ink-200">Color</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {COLOR_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        aria-label={`Caption color ${preset}`}
                        aria-pressed={captionColor.toLowerCase() === preset}
                        onClick={() => setCaptionColor(preset)}
                        className={cn(
                          'h-7 w-7 rounded-lg border-2 transition',
                          captionColor.toLowerCase() === preset
                            ? 'border-white shadow-[0_0_0_2px_rgba(124,92,255,0.6)]'
                            : 'border-white/15 hover:border-white/40',
                        )}
                        style={{ backgroundColor: preset }}
                      />
                    ))}
                    <label className="relative inline-flex h-7 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11px] font-medium text-ink-300">
                      <input
                        type="color"
                        className="swatch h-5 w-5"
                        value={captionColor}
                        onChange={(event) => setCaptionColor(event.target.value)}
                        aria-label="Custom caption color"
                      />
                      {captionColor.toUpperCase()}
                    </label>
                  </div>
                </div>
                <Toggle
                  checked={captionBackground}
                  onChange={setCaptionBackground}
                  label="Background box"
                  description="Rounded dark plate behind the text. Off uses a strong outline instead."
                />
              </div>
            ) : null}
          </section>

          {/* Export */}
          <section className="panel space-y-4 p-4 sm:p-5" aria-label="Export clip">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-ink-100">Export</h2>
              <span className="chip border-white/10 bg-white/[0.04] font-mono text-[10px]">{isLive ? 'MP4 · live' : 'MP4 · H.264'}</span>
            </div>

            <div>
              <label htmlFor="clip-title" className="mb-1.5 block text-[13px] font-medium text-ink-200">
                Clip title <span className="font-normal text-ink-400">(optional)</span>
              </label>
              <input
                id="clip-title"
                type="text"
                value={titleDraft}
                onChange={(event) => setTitleDraft(event.target.value.slice(0, 120))}
                placeholder="Auto-generated from source and range"
                className="input"
                maxLength={120}
              />
            </div>

            <dl className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg border border-white/[0.06] bg-white/[0.025] px-3 py-2">
                <dt className="text-ink-400">Length</dt>
                <dd className="mt-0.5 font-mono font-medium text-ink-100">{formatPreciseDuration(clipLength)}</dd>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-white/[0.025] px-3 py-2">
                <dt className="text-ink-400">Output</dt>
                <dd className="mt-0.5 font-mono font-medium text-ink-100">
                  {size.width}×{size.height}
                </dd>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-white/[0.025] px-3 py-2">
                <dt className="text-ink-400">Captions</dt>
                <dd className="mt-0.5 font-medium text-ink-100">
                  {captionMode === 'none' ? 'None' : captionMode === 'text' ? 'Text overlay' : `${srtCues.length} SRT cue${srtCues.length === 1 ? '' : 's'}`}
                </dd>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-white/[0.025] px-3 py-2">
                <dt className="text-ink-400">Format</dt>
                <dd className="mt-0.5 font-medium text-ink-100">{aspect} · {quality}</dd>
              </div>
            </dl>

            {validationError ? (
              <Callout tone={source.clipEnabled ? 'warn' : 'error'}>{validationError}</Callout>
            ) : null}

            <Button
              variant="primary"
              size="lg"
              className="w-full"
              onClick={() => void handleExport()}
              loading={submitting}
              disabled={Boolean(validationError)}
              icon={<Scissors className="h-4 w-4" />}
            >
              {isLive ? `Capture ${liveSeconds}s live now` : jobActive ? 'Render another clip' : 'Render clip'}
            </Button>
            <p className="text-center text-[11px] leading-relaxed text-ink-400">
              FFmpeg runs on the server. Keep this tab open to watch progress — finished clips land in Exports.
            </p>

            {/* Active / finished job */}
            {job ? (
              <div className="space-y-3 rounded-xl border border-white/[0.08] bg-ink-950/60 p-4">
                {jobActive ? (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 text-sm font-semibold text-ink-100">
                          <Loader2 className="h-4 w-4 animate-spin text-brand-300" />
                          {job.stage}
                        </p>
                        <p className="mt-0.5 text-[11px] text-ink-400">
                          {job.input.live ? `Live capture · ${Math.round(job.input.end)}s` : `${formatTimecode(job.input.start)} – ${formatTimecode(job.input.end)}`}{' '}
                          · {job.input.aspect} · {job.input.quality}
                        </p>
                      </div>
                      <span className="font-mono text-lg font-semibold text-brand-200">{Math.round(job.progress)}%</span>
                    </div>
                    <ProgressBar value={job.progress} tone={job.status === 'queued' ? 'amber' : 'brand'} />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-ink-400">
                        {job.status === 'queued' ? 'Waiting for a free render slot…' : 'Encoding with FFmpeg — progress updates automatically.'}
                      </span>
                      <Button size="sm" variant="ghost" onClick={() => void handleCancelJob()} loading={canceling} className="text-ink-300 hover:text-rose-200">
                        Cancel
                      </Button>
                    </div>
                  </>
                ) : null}

                {job.status === 'completed' && job.clip ? (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
                      <CheckCircle2 className="h-4 w-4" />
                      Clip ready
                    </div>
                    <div className="flex gap-3">
                      {job.clip.posterUrl ? (
                        <img
                          src={clipPosterUrl(job.clip)}
                          alt=""
                          className="h-16 w-16 shrink-0 rounded-lg border border-white/10 object-cover"
                        />
                      ) : null}
                      <div className="min-w-0">
                        <p className="line-clamp-2 text-[13px] font-medium leading-snug text-ink-100">{job.clip.title}</p>
                        <p className="mt-1 text-[11px] text-ink-400">
                          {job.clip.width}×{job.clip.height} · {formatBytes(job.clip.sizeBytes)} · {formatPreciseDuration(job.clip.duration)}
                        </p>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="primary"
                        className="flex-1"
                        onClick={() => handleDownload(job)}
                        icon={<Download className="h-4 w-4" />}
                      >
                        Download MP4
                      </Button>
                      <Link to="/exports" className="btn btn-secondary btn-md">
                        Exports
                      </Link>
                    </div>
                  </div>
                ) : null}

                {job.status === 'failed' ? (
                  <div className="space-y-2">
                    <Callout tone="error" title={job.error || 'The render failed.'}>
                      {job.hint || 'Check the Settings → Diagnostics page, then try again.'}
                      {job.errorCode ? (
                        <span className="mt-1 block font-mono text-[10px] uppercase tracking-wider opacity-70">
                          {job.errorCode}
                        </span>
                      ) : null}
                      {['YOUTUBE_COOKIES_INVALID', 'YOUTUBE_FORBIDDEN', 'YOUTUBE_MEDIA_FAILED'].includes(job.errorCode ?? '') ? (
                        <span className="mt-3 block">
                          <Link to="/settings#youtube-cookies" className="btn btn-secondary btn-sm">
                            <Cookie className="h-3.5 w-3.5" />
                            Update YouTube cookies
                          </Link>
                        </span>
                      ) : null}
                    </Callout>
                    <Button size="sm" variant="secondary" onClick={() => setJob(null)}>
                      Dismiss
                    </Button>
                  </div>
                ) : null}

                {job.status === 'canceled' ? (
                  <div className="flex items-center justify-between gap-2 text-sm text-ink-300">
                    <span className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-300" />
                      Render canceled.
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => setJob(null)}>
                      Dismiss
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  );
}

/* ==================================================================== */
/* Timestamp field                                                       */
/* ==================================================================== */

function TimeField({
  label,
  accent,
  value,
  onChange,
  onCommit,
  onUsePlayhead,
  onStep,
  disabled,
}: {
  label: string;
  accent: 'brand' | 'cyan';
  value: string;
  onChange: (value: string) => void;
  onCommit: () => void;
  onUsePlayhead: () => void;
  onStep: (delta: number) => void;
  disabled?: boolean;
}) {
  return (
    <div>
      <label className="mb-1.5 block text-[13px] font-medium text-ink-200">{label}</label>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onStep(-1)}
          disabled={disabled}
          aria-label={`Decrease ${label} by 1 second`}
          className="btn btn-secondary btn-icon h-10 w-9 shrink-0 rounded-lg disabled:opacity-35"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <div className="relative min-w-0 flex-1">
          <input
            type="text"
            inputMode="decimal"
            value={value}
            disabled={disabled}
            spellCheck={false}
            onChange={(event) => onChange(event.target.value)}
            onBlur={onCommit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
            aria-label={label}
            className={cn(
              'input h-10 py-0 text-center font-mono text-[13px] disabled:opacity-45',
              accent === 'brand' ? 'focus:border-brand-400/70' : 'focus:border-cyan-400/70',
            )}
          />
        </div>
        <button
          type="button"
          onClick={() => onStep(1)}
          disabled={disabled}
          aria-label={`Increase ${label} by 1 second`}
          className="btn btn-secondary btn-icon h-10 w-9 shrink-0 rounded-lg disabled:opacity-35"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <Button size="sm" variant="secondary" className="h-10 shrink-0 rounded-lg px-3" onClick={onUsePlayhead} disabled={disabled}>
          At playhead
        </Button>
      </div>
    </div>
  );
}
