import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import Hls from 'hls.js';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { apiUrl } from '../lib/api';
import { cn } from '../lib/cn';
import { computePreviewLayout, panDeltaToOffset } from '../lib/crop';
import type { Aspect, CaptionPosition, PublicSource } from '../lib/types';

export interface VideoStageHandle {
  play: () => void;
  pause: () => void;
  seek: (seconds: number) => void;
}

export interface CaptionOverlayStyle {
  position: CaptionPosition;
  fontSize: number;
  color: string;
  background: boolean;
}

interface VideoStageProps {
  source: PublicSource;
  aspect: Aspect;
  zoom: number;
  offsetX: number;
  offsetY: number;
  outputWidth: number;
  onOffsetChange: (offsetX: number, offsetY: number) => void;
  playing: boolean;
  onPlayRequest: () => void;
  onTimeUpdate: (seconds: number) => void;
  onDuration: (seconds: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onEnded: () => void;
  muted: boolean;
  captionText: string | null;
  captionStyle: CaptionOverlayStyle;
  showSafeArea: boolean;
}

interface YouTubeMessage {
  event?: string;
  id?: string;
  info?: { playerState?: number; currentTime?: number; duration?: number } | number;
}

const YT_ORIGINS = ['https://www.youtube.com', 'https://www.youtube-nocookie.com'];

export const VideoStage = forwardRef<VideoStageHandle, VideoStageProps>(function VideoStage(props, ref) {
  const {
    source,
    aspect,
    zoom,
    offsetX,
    offsetY,
    outputWidth,
    onOffsetChange,
    playing,
    onPlayRequest,
    onTimeUpdate,
    onDuration,
    onPlayingChange,
    onEnded,
    muted,
    captionText,
    captionStyle,
    showSafeArea,
  } = props;

  const isYouTube = source.previewKind === 'youtube' && Boolean(source.youtubeId);
  const isHls = source.previewKind === 'hls';
  const mediaSrc = source.previewUrl ? apiUrl(source.previewUrl) : '';

  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const playerIdRef = useRef(`cf-yt-${Math.random().toString(36).slice(2, 10)}`);

  const [stageWidth, setStageWidth] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [buffering, setBuffering] = useState(false);
  const [ytReady, setYtReady] = useState(false);
  const [dragging, setDragging] = useState(false);

  // Refs mirroring latest values for imperative/async handlers.
  const latest = useRef(props);
  latest.current = props;
  const ytAnchor = useRef({ time: 0, at: 0, valid: false });
  const playingRef = useRef(playing);
  playingRef.current = playing;

  // Reset transient state whenever the source changes.
  useEffect(() => {
    setMediaError(null);
    setBuffering(false);
    setYtReady(false);
    ytAnchor.current = { time: 0, at: 0, valid: false };
  }, [source.id, reloadKey]);

  // Measure stage width for proportional caption sizing.
  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const update = () => setStageWidth(element.clientWidth);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(
    () => computePreviewLayout(source.width, source.height, aspect, zoom, offsetX, offsetY, 'high'),
    [source.width, source.height, aspect, zoom, offsetX, offsetY],
  );

  /* ---------------------------------------------------------------- */
  /* Native / HLS media                                                 */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    if (isYouTube) return;
    const video = videoRef.current;
    if (!video) return;

    let hls: Hls | null = null;
    let cancelled = false;

    if (!mediaSrc) {
      setMediaError('This source has no playable media URL.');
      return;
    }

    if (isHls) {
      if (Hls.isSupported()) {
        let networkRetries = 0;
        let mediaRetries = 0;
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          backBufferLength: 30,
          maxBufferLength: 30,
          manifestLoadingTimeOut: 20000,
          levelLoadingTimeOut: 20000,
          fragLoadingTimeOut: 45000,
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (cancelled || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 2) {
            networkRetries += 1;
            hls?.startLoad();
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
            mediaRetries += 1;
            hls?.recoverMediaError();
            return;
          }
          setMediaError(
            'The HLS stream could not be loaded in the preview player. The signed URL may have expired, or the CDN refused this browser.',
          );
          hls?.destroy();
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled) return;
          setMediaError(null);
          if (!source.isLive && Number.isFinite(video.duration) && video.duration > 0) {
            latest.current.onDuration(video.duration);
          }
        });
        hls.loadSource(mediaSrc);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = mediaSrc;
      } else {
        setMediaError('HLS playback is not supported in this browser.');
      }
    } else {
      video.src = mediaSrc;
    }

    return () => {
      cancelled = true;
      if (hls) {
        hls.destroy();
        hls = null;
      }
      video.removeAttribute('src');
      try {
        video.load();
      } catch {
        /* ignore */
      }
    };
  }, [isYouTube, isHls, mediaSrc, source.isLive, reloadKey]);

  useEffect(() => {
    if (isYouTube) return;
    const video = videoRef.current;
    if (video) video.muted = muted;
  }, [muted, isYouTube, reloadKey]);

  /* ---------------------------------------------------------------- */
  /* YouTube embed via the official IFrame postMessage API             */
  /* ---------------------------------------------------------------- */

  const ytPost = useCallback((payload: Record<string, unknown>) => {
    const frame = iframeRef.current;
    if (!frame?.contentWindow) return;
    frame.contentWindow.postMessage(JSON.stringify(payload), 'https://www.youtube.com');
  }, []);

  const ytCommand = useCallback(
    (func: string, args: unknown[] = []) => {
      ytPost({ event: 'command', func, args, id: playerIdRef.current, channel: 'widget' });
    },
    [ytPost],
  );

  const ytListen = useCallback(() => {
    ytPost({ event: 'listening', id: playerIdRef.current, channel: 'widget' });
    ytPost({
      event: 'addEventListener',
      id: playerIdRef.current,
      channel: 'widget',
      type: 'onStateChange',
    });
  }, [ytPost]);

  useEffect(() => {
    if (!isYouTube) return;

    const applyYtState = (state: number) => {
      if (state === 1) {
        const anchor = ytAnchor.current;
        if (!anchor.valid) {
          anchor.time = 0;
          anchor.valid = true;
        }
        anchor.at = performance.now();
        latest.current.onPlayingChange(true);
      } else if (state === 2) {
        latest.current.onPlayingChange(false);
      } else if (state === 0) {
        latest.current.onPlayingChange(false);
        latest.current.onEnded();
      }
    };

    const handleMessage = (event: MessageEvent) => {
      if (!YT_ORIGINS.some((origin) => event.origin === origin)) return;
      let data: unknown = event.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (!data || typeof data !== 'object') return;
      // Only handle messages that belong to our iframe id when an id is present.
      const record = data as YouTubeMessage;
      if (record.id && record.id !== playerIdRef.current) return;

      if (record.event === 'onReady') {
        setYtReady(true);
        if (playingRef.current) ytCommand('playVideo');
        return;
      }
      if (record.event === 'onStateChange') {
        if (typeof record.info === 'number') applyYtState(record.info);
        return;
      }
      if (record.event === 'infoDelivery' && record.info && typeof record.info === 'object') {
        const info = record.info;
        if (typeof info.currentTime === 'number' && Number.isFinite(info.currentTime)) {
          ytAnchor.current = { time: info.currentTime, at: performance.now(), valid: true };
          latest.current.onTimeUpdate(info.currentTime);
        }
        if (typeof info.duration === 'number' && Number.isFinite(info.duration) && info.duration > 0) {
          latest.current.onDuration(info.duration);
        }
        if (typeof info.playerState === 'number') applyYtState(info.playerState);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [isYouTube, ytCommand]);

  // Apply mute state and initial commands once the player is ready.
  useEffect(() => {
    if (!isYouTube) return;
    if (!ytReady) return;
    ytCommand(muted ? 'mute' : 'unMute');
  }, [isYouTube, ytReady, muted, ytCommand]);

  // Smoothly advance the playhead between YouTube infoDelivery events.
  useEffect(() => {
    if (!isYouTube || !playing) return;
    const timer = setInterval(() => {
      const anchor = ytAnchor.current;
      if (!anchor.valid) return;
      const time = anchor.time + (performance.now() - anchor.at) / 1000;
      const duration = latest.current.source.duration;
      latest.current.onTimeUpdate(duration > 0 ? Math.min(time, duration) : time);
    }, 150);
    return () => clearInterval(timer);
  }, [isYouTube, playing]);

  /* ---------------------------------------------------------------- */
  /* Imperative handle                                                 */
  /* ---------------------------------------------------------------- */

  useImperativeHandle(
    ref,
    () => ({
      play: () => {
        if (isYouTube) {
          if (!ytAnchor.current.valid) ytAnchor.current = { time: 0, at: performance.now(), valid: true };
          ytCommand('playVideo');
          return;
        }
        const video = videoRef.current;
        if (video) void video.play().catch(() => {});
      },
      pause: () => {
        if (isYouTube) {
          ytCommand('pauseVideo');
          return;
        }
        videoRef.current?.pause();
      },
      seek: (seconds: number) => {
        const target = Math.max(0, seconds);
        if (isYouTube) {
          ytAnchor.current = { time: target, at: performance.now(), valid: true };
          ytCommand('seekTo', [target, true]);
          onTimeUpdate(target);
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        try {
          video.currentTime = target;
        } catch {
          /* metadata may not be loaded yet */
        }
        onTimeUpdate(target);
      },
    }),
    [isYouTube, ytCommand, onTimeUpdate],
  );

  /* ---------------------------------------------------------------- */
  /* Drag-to-pan (and click-to-toggle playback)                        */
  /* ---------------------------------------------------------------- */

  const dragState = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
    rect: DOMRect;
  } | null>(null);

  const canPan = layout.crop.width < source.width || layout.crop.height < source.height;

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const rect = event.currentTarget.getBoundingClientRect();
    dragState.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX,
      offsetY,
      moved: false,
      rect,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragState.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true;
      setDragging(true);
    }
    if (!drag.moved) return;
    const next = panDeltaToOffset(
      dx,
      dy,
      drag.rect.width,
      drag.rect.height,
      source.width,
      source.height,
      layout.crop.width,
      layout.crop.height,
      drag.offsetX,
      drag.offsetY,
    );
    onOffsetChange(next.offsetX, next.offsetY);
  };

  const finishDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragState.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragState.current = null;
    setDragging(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    if (!drag.moved) onPlayRequest();
  };

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  const aspectValue = aspect === '16:9' ? 16 / 9 : aspect === '9:16' ? 9 / 16 : 1;
  const embeddable = source.embeddable !== false;
  const fontPx =
    stageWidth > 0 && outputWidth > 0
      ? Math.max(9, captionStyle.fontSize * (stageWidth / outputWidth))
      : 16;

  const ytSrc = source.youtubeId
    ? `https://www.youtube.com/embed/${encodeURIComponent(source.youtubeId)}?${new URLSearchParams({
        enablejsapi: '1',
        controls: '0',
        rel: '0',
        playsinline: '1',
        disablekb: '1',
        fs: '0',
        iv_load_policy: '3',
        modestbranding: '1',
      }).toString()}`
    : '';

  return (
    <div className="flex w-full justify-center">
      <div
        ref={stageRef}
        role="application"
        aria-label="Clip preview. Drag to reframe, click to play or pause."
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        className={cn(
          'relative select-none overflow-hidden rounded-2xl border border-white/10 bg-black shadow-[0_30px_80px_-30px_rgba(0,0,0,0.9)] ring-1 ring-inset ring-white/[0.04]',
          canPan ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-pointer',
        )}
        style={{
          width: `min(100%, calc(min(58vh, 540px) * ${aspectValue}))`,
          aspectRatio: `${layout.output.width} / ${layout.output.height}`,
          touchAction: 'none',
        }}
      >
        {/* Media layer positioned by crop math */}
        <div className="pointer-events-none absolute" style={layout.media}>
          {isYouTube ? (
            embeddable ? (
              <iframe
                key={`${source.youtubeId}-${reloadKey}`}
                ref={iframeRef}
                id={playerIdRef.current}
                src={ytSrc}
                title={source.title}
                allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture"
                referrerPolicy="strict-origin-when-cross-origin"
                onLoad={() => {
                  ytListen();
                  window.setTimeout(() => {
                    if (!ytAnchor.current.valid) ytListen();
                  }, 700);
                }}
                className="h-full w-full border-0 bg-black"
                style={{ pointerEvents: 'none' }}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-ink-950">
                <div className="max-w-xs p-6 text-center">
                  <AlertTriangle className="mx-auto h-7 w-7 text-amber-300" />
                  <p className="mt-3 text-sm font-semibold text-ink-100">Embedding is disabled</p>
                  <p className="mt-1 text-xs leading-relaxed text-ink-400">
                    The uploader blocked playback on other sites, so the in-app preview cannot show this video.
                    YouTube rendering still uses the official media segment when available.
                  </p>
                  {source.pageUrl ? (
                    <a
                      href={source.pageUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="btn btn-secondary btn-sm pointer-events-auto mt-4"
                    >
                      Open on YouTube
                    </a>
                  ) : null}
                </div>
              </div>
            )
          ) : (
            <video
              key={`${source.id}-${reloadKey}`}
              ref={videoRef}
              className="h-full w-full bg-black object-fill"
              playsInline
              preload="metadata"
              onLoadedMetadata={(event) => {
                const video = event.currentTarget;
                if (!source.isLive && Number.isFinite(video.duration) && video.duration > 0) {
                  onDuration(video.duration);
                }
              }}
              onDurationChange={(event) => {
                const video = event.currentTarget;
                if (!source.isLive && Number.isFinite(video.duration) && video.duration > 0) {
                  onDuration(video.duration);
                }
              }}
              onTimeUpdate={(event) => {
                if (!source.isLive || Number.isFinite(event.currentTarget.currentTime)) {
                  onTimeUpdate(event.currentTarget.currentTime);
                }
              }}
              onPlay={() => onPlayingChange(true)}
              onPause={() => onPlayingChange(false)}
              onPlaying={() => setBuffering(false)}
              onWaiting={() => setBuffering(true)}
              onEnded={() => {
                onPlayingChange(false);
                onEnded();
              }}
              onError={() => {
                setMediaError(
                  isHls
                    ? 'The HLS stream could not be loaded. The signed link may have expired or the host blocked playback.'
                    : 'This video file could not be played in the browser. It may use a codec this browser does not support.',
                );
              }}
            />
          )}
        </div>

        {/* Buffering indicator */}
        {buffering && !mediaError ? (
          <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-black/25">
            <Loader2 className="h-8 w-8 animate-spin text-white/80" />
          </div>
        ) : null}

        {/* YouTube loading */}
        {isYouTube && embeddable && !ytReady ? (
          <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-ink-950/60">
            <div className="flex items-center gap-2 rounded-full border border-white/10 bg-black/60 px-3.5 py-1.5 text-xs font-medium text-ink-200 backdrop-blur">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Connecting to YouTube player…
            </div>
          </div>
        ) : null}

        {/* Caption preview */}
        {captionText ? (
          <div
            className="pointer-events-none absolute inset-x-0 z-[5] flex justify-center px-[5%]"
            style={{
              top: captionStyle.position === 'top' ? '7%' : captionStyle.position === 'middle' ? '50%' : undefined,
              bottom: captionStyle.position === 'bottom' ? '7%' : undefined,
              transform: captionStyle.position === 'middle' ? 'translateY(-50%)' : undefined,
            }}
          >
            <span
              className="max-w-full whitespace-pre-line break-words text-center font-bold leading-[1.2]"
              style={{
                fontSize: `${fontPx}px`,
                color: captionStyle.color,
                backgroundColor: captionStyle.background ? 'rgba(0,0,0,0.58)' : 'transparent',
                padding: captionStyle.background ? '0.14em 0.4em' : '0.05em 0.15em',
                borderRadius: '0.2em',
                textShadow: captionStyle.background
                  ? '0 1px 2px rgba(0,0,0,0.65)'
                  : '0 0 0.12em rgba(0,0,0,0.95), 0 0.06em 0.22em rgba(0,0,0,0.9), 0 0 0.4em rgba(0,0,0,0.75)',
              }}
            >
              {captionText}
            </span>
          </div>
        ) : null}

        {/* Safe area guides */}
        {showSafeArea ? (
          <div className="pointer-events-none absolute inset-0 z-[6]">
            <div className="absolute inset-[5%] rounded-[3px] border border-dashed border-cyan-300/70" />
            <div className="absolute inset-[10%] rounded-[3px] border border-dashed border-white/35" />
            <div className="absolute inset-y-[10%] left-1/3 w-px bg-white/15" />
            <div className="absolute inset-y-[10%] left-2/3 w-px bg-white/15" />
            <div className="absolute inset-x-[10%] top-1/3 h-px bg-white/15" />
            <div className="absolute inset-x-[10%] top-2/3 h-px bg-white/15" />
            <span className="absolute left-[5.5%] top-[5.5%] rounded bg-black/55 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-cyan-200">
              Title 90%
            </span>
            <span className="absolute bottom-[10.5%] left-[10.5%] hidden rounded bg-black/55 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-white/60 sm:block">
              Action 80%
            </span>
          </div>
        ) : null}

        {/* Error overlay */}
        {mediaError ? (
          <div className="absolute inset-0 z-20 grid place-items-center bg-ink-950/92 p-4">
            <div className="max-w-[260px] text-center">
              <AlertTriangle className="mx-auto h-7 w-7 text-amber-300" />
              <p className="mt-2.5 text-sm font-semibold text-ink-100">Preview unavailable</p>
              <p className="mt-1 text-xs leading-relaxed text-ink-400">{mediaError}</p>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setMediaError(null);
                  setReloadKey((key) => key + 1);
                }}
                onPointerDown={(event) => event.stopPropagation()}
                className="btn btn-secondary btn-sm mt-3"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry preview
              </button>
            </div>
          </div>
        ) : null}

        {/* Corner hint */}
        {canPan && !mediaError ? (
          <div className="pointer-events-none absolute bottom-2.5 right-2.5 z-[7] hidden rounded-full border border-white/10 bg-black/55 px-2.5 py-1 text-[10px] font-medium text-white/70 backdrop-blur sm:block">
            Drag to reframe
          </div>
        ) : null}
      </div>
    </div>
  );
});
