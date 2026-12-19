import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api } from '../lib/api';
import type {
  Platform,
  Prefs,
  PublicClip,
  PublicJob,
  PublicSource,
  StatsResponse,
  SystemStatus,
} from '../lib/types';

const PREFS_KEY = 'clipforge.prefs.v1';

export const DEFAULT_PREFS: Prefs = {
  defaultAspect: '9:16',
  defaultQuality: 'high',
  loopPreview: true,
  captionPosition: 'bottom',
  captionSize: 64,
  captionBackground: true,
};

function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    return {
      defaultAspect:
        parsed.defaultAspect === '16:9' || parsed.defaultAspect === '1:1' || parsed.defaultAspect === '9:16'
          ? parsed.defaultAspect
          : DEFAULT_PREFS.defaultAspect,
      defaultQuality:
        parsed.defaultQuality === 'high' || parsed.defaultQuality === 'medium' || parsed.defaultQuality === 'low'
          ? parsed.defaultQuality
          : DEFAULT_PREFS.defaultQuality,
      loopPreview: typeof parsed.loopPreview === 'boolean' ? parsed.loopPreview : DEFAULT_PREFS.loopPreview,
      captionPosition:
        parsed.captionPosition === 'top' || parsed.captionPosition === 'middle' || parsed.captionPosition === 'bottom'
          ? parsed.captionPosition
          : DEFAULT_PREFS.captionPosition,
      captionSize:
        typeof parsed.captionSize === 'number' && Number.isFinite(parsed.captionSize)
          ? Math.min(140, Math.max(28, parsed.captionSize))
          : DEFAULT_PREFS.captionSize,
      captionBackground:
        typeof parsed.captionBackground === 'boolean'
          ? parsed.captionBackground
          : DEFAULT_PREFS.captionBackground,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function isActiveJob(job: PublicJob): boolean {
  return job.status === 'queued' || job.status === 'running';
}

interface LibraryContextValue {
  status: SystemStatus | null;
  statusError: string | null;
  sources: PublicSource[];
  clips: PublicClip[];
  jobs: PublicJob[];
  activeJobs: PublicJob[];
  stats: StatsResponse | null;
  loaded: boolean;
  prefs: Prefs;
  updatePrefs: (patch: Partial<Prefs>) => void;
  resetPrefs: () => void;
  refreshStatus: () => Promise<void>;
  refreshSources: () => Promise<void>;
  refreshClips: () => Promise<void>;
  refreshJobs: () => Promise<void>;
  refreshStats: () => Promise<void>;
  refreshAll: () => Promise<void>;
  upsertSource: (source: PublicSource) => void;
  removeSourceLocal: (id: string) => void;
}

const LibraryContext = createContext<LibraryContextValue | null>(null);

export function LibraryProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [sources, setSources] = useState<PublicSource[]>([]);
  const [clips, setClips] = useState<PublicClip[]>([]);
  const [jobs, setJobs] = useState<PublicJob[]>([]);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs());
  const hadActiveRef = useRef(false);

  const refreshStatus = useCallback(async () => {
    try {
      const { status: next } = await api.getStatus();
      setStatus(next);
      setStatusError(null);
    } catch (error) {
      setStatusError((error as Error)?.message || 'Server status unavailable');
    }
  }, []);

  const refreshSources = useCallback(async () => {
    try {
      const { sources: next } = await api.listSources();
      setSources(next);
    } catch {
      /* keep previous list */
    }
  }, []);

  const refreshClips = useCallback(async () => {
    try {
      const { clips: next } = await api.listClips();
      setClips(next);
    } catch {
      /* keep previous list */
    }
  }, []);

  const refreshJobs = useCallback(async () => {
    try {
      const { jobs: next } = await api.listJobs();
      setJobs(next);
    } catch {
      /* keep previous list */
    }
  }, []);

  const refreshStats = useCallback(async () => {
    try {
      setStats(await api.getStats());
    } catch {
      /* stats are non-critical */
    }
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.allSettled([
      refreshStatus(),
      refreshSources(),
      refreshClips(),
      refreshJobs(),
      refreshStats(),
    ]);
    setLoaded(true);
  }, [refreshStatus, refreshSources, refreshClips, refreshJobs, refreshStats]);

  useEffect(() => {
    void refreshAll();
    // Load once on mount; individual pages refresh as needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeJobs = useMemo(() => jobs.filter(isActiveJob), [jobs]);

  // While any render is active, poll the job list so every page stays in sync.
  useEffect(() => {
    if (activeJobs.length === 0) return;
    let stopped = false;
    const tick = async () => {
      try {
        const { jobs: next } = await api.listJobs();
        if (stopped) return;
        setJobs(next);
        const stillActive = next.some(isActiveJob);
        if (!stillActive) {
          void refreshClips();
          void refreshStats();
        }
      } catch {
        /* transient polling errors are ignored */
      }
    };
    const interval = setInterval(() => void tick(), 1400);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [activeJobs.length, refreshClips, refreshStats]);

  // Safety net: when active jobs finish, refresh derived data once.
  useEffect(() => {
    if (hadActiveRef.current && activeJobs.length === 0) {
      void refreshClips();
      void refreshStats();
      void refreshJobs();
    }
    hadActiveRef.current = activeJobs.length > 0;
  }, [activeJobs.length, refreshClips, refreshStats, refreshJobs]);

  const upsertSource = useCallback((source: PublicSource) => {
    setSources((current) => [source, ...current.filter((item) => item.id !== source.id)].slice(0, 50));
  }, []);

  const removeSourceLocal = useCallback((id: string) => {
    setSources((current) => current.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      /* storage may be unavailable (private mode) */
    }
  }, [prefs]);

  const updatePrefs = useCallback((patch: Partial<Prefs>) => {
    setPrefs((current) => ({ ...current, ...patch }));
  }, []);

  const resetPrefs = useCallback(() => {
    setPrefs({ ...DEFAULT_PREFS });
  }, []);

  const value = useMemo<LibraryContextValue>(
    () => ({
      status,
      statusError,
      sources,
      clips,
      jobs,
      activeJobs,
      stats,
      loaded,
      prefs,
      updatePrefs,
      resetPrefs,
      refreshStatus,
      refreshSources,
      refreshClips,
      refreshJobs,
      refreshStats,
      refreshAll,
      upsertSource,
      removeSourceLocal,
    }),
    [
      status,
      statusError,
      sources,
      clips,
      jobs,
      activeJobs,
      stats,
      loaded,
      prefs,
      updatePrefs,
      resetPrefs,
      refreshStatus,
      refreshSources,
      refreshClips,
      refreshJobs,
      refreshStats,
      refreshAll,
      upsertSource,
      removeSourceLocal,
    ],
  );

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): LibraryContextValue {
  const context = useContext(LibraryContext);
  if (!context) throw new Error('useLibrary must be used inside LibraryProvider.');
  return context;
}

export function filterSourcesByPlatform(sources: PublicSource[], platform: Platform): PublicSource[] {
  return sources.filter((source) => source.platform === platform);
}
