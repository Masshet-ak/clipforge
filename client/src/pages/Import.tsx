import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileVideo,
  FolderOpen,
  Globe,
  HardDrive,
  Info,
  Link2,
  Loader2,
  ShieldCheck,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react';
import { api, isApiError, uploadVideo } from '../lib/api';
import { cn } from '../lib/cn';
import { formatBytes, formatDuration } from '../lib/format';
import type { PublicSource } from '../lib/types';
import { KickGlyph } from '../components/PlatformIcon';
import { SourceCard } from '../components/SourceCard';
import { Button, Callout, ConfirmDialog, EmptyState, PageHeader, ProgressBar, Segmented } from '../components/ui';
import { useLibrary } from '../context/LibraryContext';
import { useToast } from '../context/ToastContext';

type Tab = 'url' | 'upload';

interface ImportError {
  code: string;
  message: string;
  hint?: string;
  isChannel?: boolean;
}

const ALLOWED_EXTENSIONS = [
  '.mp4',
  '.mov',
  '.m4v',
  '.mkv',
  '.webm',
  '.ts',
  '.mts',
  '.m2ts',
  '.avi',
  '.flv',
  '.wmv',
  '.mpg',
  '.mpeg',
];

const ACCEPT_ATTR = ALLOWED_EXTENSIONS.join(',');

function extensionOf(name: string): string {
  const index = name.lastIndexOf('.');
  return index >= 0 ? name.slice(index).toLowerCase() : '';
}

function errorFrom(err: unknown, fallback: string): ImportError {
  if (isApiError(err)) return { code: err.code, message: err.message, hint: err.hint };
  return { code: 'UNKNOWN', message: (err as Error)?.message || fallback };
}

export default function ImportPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const library = useLibrary();
  const { status, sources, upsertSource, removeSourceLocal, refreshStats } = library;
  const { toast, errorToast } = useToast();

  const tab: Tab = searchParams.get('tab') === 'upload' ? 'upload' : 'url';
  const setTab = (next: Tab) => {
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  const maxUploadMb = status?.limits.maxUploadMb ?? 2048;

  /* ------------------------------ URL import ------------------------------ */
  const [url, setUrl] = useState('');
  const [resolving, setResolving] = useState(false);
  const [urlError, setUrlError] = useState<ImportError | null>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);

  const handleResolve = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (resolving) return;
    const raw = url.trim();
    if (!raw) {
      setUrlError({ code: 'EMPTY_URL', message: 'Paste a media URL or a YouTube / Kick link first.' });
      urlInputRef.current?.focus();
      return;
    }
    setResolving(true);
    setUrlError(null);
    try {
      const result = await api.resolve(raw);
      if (result.kind === 'source') {
        upsertSource(result.source);
        void refreshStats();
        toast({
          variant: 'success',
          title: result.source.sourceType === 'live' ? 'Live source ready' : 'Source ready',
          description: result.source.title,
        });
        navigate(`/editor/${result.source.id}`);
        return;
      }
      setUrlError({
        code: 'KICK_CHANNEL',
        message: `${result.channel.displayName} is a Kick channel, not a single video.`,
        hint: 'Open the Kick clipper to browse its recent VODs or start a live capture.',
        isChannel: true,
      });
    } catch (err) {
      setUrlError(errorFrom(err, 'The link could not be imported.'));
    } finally {
      setResolving(false);
    }
  };

  /* ------------------------------ File upload ------------------------------ */
  const [file, setFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadError, setUploadError] = useState<ImportError | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  const resetUpload = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setUploading(false);
    setProgress(0);
    setUploadError(null);
    setFile(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  const startUpload = useCallback(
    async (selected: File) => {
      const ext = extensionOf(selected.name);
      if (!ALLOWED_EXTENSIONS.includes(ext)) {
        setFile(null);
        setUploadError({
          code: 'UNSUPPORTED_FILE_TYPE',
          message: `“${selected.name}” is not a supported video file.`,
          hint: 'Upload MP4, MOV, MKV, WebM, TS, AVI, FLV, WMV, or MPEG video files.',
        });
        return;
      }
      if (selected.size === 0) {
        setFile(null);
        setUploadError({ code: 'EMPTY_FILE', message: 'That file is empty (0 bytes).' });
        return;
      }
      if (selected.size > maxUploadMb * 1024 * 1024) {
        setFile(null);
        setUploadError({
          code: 'FILE_TOO_LARGE',
          message: `That file is ${formatBytes(selected.size)} — the limit is ${maxUploadMb} MB.`,
          hint: 'Compress or trim the recording first, or raise MAX_UPLOAD_MB on the server and restart it.',
        });
        return;
      }

      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      setFile(selected);
      setUploadError(null);
      setUploading(true);
      setProgress(0);

      try {
        const source = await uploadVideo(selected, {
          onProgress: (fraction) => setProgress(fraction),
          signal: controller.signal,
        });
        if (controllerRef.current !== controller) return;
        controllerRef.current = null;
        setUploading(false);
        setProgress(1);
        upsertSource(source);
        void refreshStats();
        toast({
          variant: 'success',
          title: 'Upload ready',
          description: `${source.width}×${source.height} · ${source.title}`,
        });
        navigate(`/editor/${source.id}`);
      } catch (err) {
        if (controllerRef.current !== controller) return;
        controllerRef.current = null;
        setUploading(false);
        if (isApiError(err) && err.code === 'UPLOAD_ABORTED') {
          toast({ variant: 'info', title: 'Upload canceled', description: 'The partial file was removed from the server.' });
          setFile(null);
          setProgress(0);
          if (inputRef.current) inputRef.current.value = '';
          return;
        }
        setUploadError(errorFrom(err, 'The upload failed.'));
        setProgress(0);
      }
    },
    [maxUploadMb, navigate, refreshStats, toast, upsertSource],
  );

  const handleFiles = (files: FileList | null) => {
    if (uploading) return;
    const next = files?.[0];
    if (!next) return;
    void startUpload(next);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (uploading) return;
    handleFiles(event.dataTransfer.files);
  };

  /* ------------------------------ Recent imports --------------------------- */
  const recent = sources.filter((source) => source.platform === 'upload' || source.platform === 'url');
  const [deleteTarget, setDeleteTarget] = useState<PublicSource | null>(null);
  const [deleting, setDeleting] = useState(false);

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
        eyebrow="Workspace · Import"
        icon={
          <span className="grid h-11 w-11 place-items-center rounded-2xl border border-cyan-400/25 bg-cyan-500/10 text-cyan-300">
            <Upload className="h-5 w-5" />
          </span>
        }
        title="Import media"
        description="Bring in a recording you own, or point ClipForge at a direct video or HLS link. No account, no cloud upload beyond your own server."
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          <section className="panel overflow-hidden p-5 sm:p-6">
            <Segmented
              options={[
                { value: 'url', label: 'From URL', icon: <Globe className="h-3.5 w-3.5" /> },
                { value: 'upload', label: 'Upload file', icon: <UploadCloud className="h-3.5 w-3.5" /> },
              ]}
              value={tab}
              onChange={setTab}
              ariaLabel="Import method"
              className="max-w-sm"
            />

            {tab === 'url' ? (
              <div className="mt-5">
                <h2 className="font-display text-lg font-semibold text-white">Import from a link</h2>
                <p className="mt-1 text-sm leading-relaxed text-ink-400">
                  Paste a direct MP4 / WebM / MOV file or an HLS <span className="font-mono text-ink-300">.m3u8</span>{' '}
                  playlist you are allowed to use. YouTube and Kick links work here too.
                </p>
                <form onSubmit={handleResolve} className="mt-4 flex flex-col gap-2.5 sm:flex-row">
                  <div className="relative min-w-0 flex-1">
                    <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                    <input
                      ref={urlInputRef}
                      type="url"
                      inputMode="url"
                      value={url}
                      onChange={(event) => {
                        setUrl(event.target.value);
                        if (urlError) setUrlError(null);
                      }}
                      placeholder="https://example.com/recording.mp4"
                      aria-label="Media URL"
                      spellCheck={false}
                      autoComplete="off"
                      disabled={resolving}
                      className="input h-12 pl-10 pr-3 text-[15px]"
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    loading={resolving}
                    icon={<Globe className="h-4 w-4" />}
                    className="sm:w-auto"
                  >
                    {resolving ? 'Inspecting link…' : 'Import link'}
                  </Button>
                </form>

                {resolving ? (
                  <div className="mt-4 flex items-center gap-3 rounded-xl border border-cyan-400/20 bg-cyan-500/[0.06] p-4 text-sm text-cyan-100">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <div>
                      <p className="font-medium">Checking the media…</p>
                      <p className="mt-0.5 text-xs text-cyan-200/70">
                        FFprobe reads the duration and resolution. HLS playlists are inspected for a playable variant.
                      </p>
                    </div>
                  </div>
                ) : null}

                {urlError ? (
                  <Callout tone={urlError.isChannel ? 'info' : 'error'} title={urlError.message} className="mt-4">
                    {urlError.hint ? <p>{urlError.hint}</p> : null}
                    <p className="mt-1.5 font-mono text-[10px] uppercase tracking-wider opacity-70">{urlError.code}</p>
                    {urlError.isChannel ? (
                      <div className="mt-3">
                        <Link to="/kick" className="btn btn-secondary btn-sm">
                          <KickGlyph className="h-3.5 w-3.5 text-[#53fc18]" />
                          Open Kick clipper
                        </Link>
                      </div>
                    ) : (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" onClick={() => setTab('upload')} className="btn btn-secondary btn-sm">
                          <Upload className="h-3.5 w-3.5" />
                          Upload a file instead
                        </button>
                        <Link to="/settings" className="btn btn-ghost btn-sm">
                          Server setup
                        </Link>
                      </div>
                    )}
                  </Callout>
                ) : null}

                <div className="mt-5 grid gap-2 sm:grid-cols-2">
                  {[
                    { label: 'Direct files', value: '.mp4 · .webm · .mov · .mkv · .ts' },
                    { label: 'Streams', value: 'HLS (.m3u8) — VOD or live' },
                  ].map((item) => (
                    <div key={item.label} className="rounded-xl border border-white/[0.06] bg-white/[0.025] px-3.5 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-400">{item.label}</p>
                      <p className="mt-1 font-mono text-xs text-ink-200">{item.value}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mt-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-white">Upload a recording</h2>
                    <p className="mt-1 text-sm leading-relaxed text-ink-400">
                      Drop an MP4, MOV, MKV, WebM or TS file you own. It is stored temporarily on this server and analysed
                      with FFprobe.
                    </p>
                  </div>
                  <span className="chip border-white/10 bg-white/[0.04] font-mono text-[10px]">Max {maxUploadMb} MB</span>
                </div>

                <div
                  onDragEnter={(event) => {
                    event.preventDefault();
                    if (!uploading) setDragActive(true);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    if (!uploading) setDragActive(true);
                  }}
                  onDragLeave={(event) => {
                    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                    setDragActive(false);
                  }}
                  onDrop={handleDrop}
                  className={cn(
                    'mt-4 rounded-2xl border-2 border-dashed transition duration-200',
                    dragActive
                      ? 'border-brand-400/80 bg-brand-500/[0.10]'
                      : 'border-white/10 bg-white/[0.02] hover:border-white/20',
                    uploading && 'pointer-events-none opacity-80',
                  )}
                >
                  <input
                    ref={inputRef}
                    type="file"
                    accept={ACCEPT_ATTR}
                    className="hidden"
                    onChange={(event) => {
                      handleFiles(event.target.files);
                      event.target.value = '';
                    }}
                  />

                  {!file && !uploadError ? (
                    <button
                      type="button"
                      onClick={() => inputRef.current?.click()}
                      className="flex w-full flex-col items-center px-6 py-10 text-center"
                    >
                      <span
                        className={cn(
                          'grid h-14 w-14 place-items-center rounded-2xl border transition',
                          dragActive
                            ? 'scale-105 border-brand-300/50 bg-brand-500/20 text-brand-100'
                            : 'border-white/10 bg-white/[0.04] text-ink-200',
                        )}
                      >
                        {dragActive ? <UploadCloud className="h-6 w-6" /> : <FolderOpen className="h-6 w-6" />}
                      </span>
                      <span className="mt-3.5 font-display text-base font-semibold text-white">
                        {dragActive ? 'Drop to upload' : 'Drag & drop your video here'}
                      </span>
                      <span className="mt-1 text-xs text-ink-400">
                        or <span className="font-medium text-brand-300">browse files</span> from your device
                      </span>
                      <span className="mt-3 font-mono text-[11px] text-ink-500">
                        MP4 · MOV · M4V · MKV · WebM · TS · AVI · FLV · WMV · MPG
                      </span>
                    </button>
                  ) : null}

                  {file ? (
                    <div className="p-4 sm:p-5">
                      <div className="flex items-start gap-3">
                        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-cyan-400/20 bg-cyan-500/10 text-cyan-200">
                          <FileVideo className="h-5 w-5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-ink-100" title={file.name}>
                            {file.name}
                          </p>
                          <p className="mt-0.5 text-xs text-ink-400">
                            {formatBytes(file.size)}
                            {uploading
                              ? ` · ${Math.round(progress * 100)}% uploaded`
                              : uploadError
                                ? ' · upload did not finish'
                                : ' · uploaded'}
                          </p>
                        </div>
                        {uploading ? (
                          <Button size="sm" variant="ghost" onClick={resetUpload} icon={<X className="h-3.5 w-3.5" />}>
                            Cancel upload
                          </Button>
                        ) : (
                          <Button size="sm" variant="secondary" onClick={resetUpload}>
                            Choose another
                          </Button>
                        )}
                      </div>
                      <ProgressBar
                        value={Math.round(progress * 100)}
                        tone={uploadError ? 'amber' : uploading ? 'brand' : 'green'}
                        className="mt-3.5"
                      />
                      {uploading ? (
                        <p className="mt-2.5 text-[11px] leading-relaxed text-ink-400">
                          Keep this tab open while the file uploads. When it finishes, FFprobe analyses the video and opens
                          the editor.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {uploadError ? (
                  <Callout tone="error" title={uploadError.message} className="mt-4">
                    {uploadError.hint ? <p>{uploadError.hint}</p> : null}
                    <p className="mt-1.5 font-mono text-[10px] uppercase tracking-wider opacity-70">{uploadError.code}</p>
                    <div className="mt-3">
                      <Button size="sm" variant="secondary" onClick={() => inputRef.current?.click()}>
                        Choose another file
                      </Button>
                    </div>
                  </Callout>
                ) : null}

                <p className="mt-4 flex items-start gap-2 text-[11px] leading-relaxed text-ink-400">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-500" />
                  Uploads are temporary: sources older than the configured TTL (72 hours by default) are removed
                  automatically along with their cached files. Finished exports stay in Exports.
                </p>
              </div>
            )}
          </section>

          {/* Recent imports */}
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-white">Recent imports</h2>
              {recent.length > 0 ? <span className="text-xs text-ink-400">{recent.length} cached</span> : null}
            </div>
            {recent.length === 0 ? (
              <div className="panel">
                <EmptyState
                  icon={HardDrive}
                  title="Nothing imported yet"
                  description="Uploaded recordings and direct-URL sources show up here so you can reopen them in the editor."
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
              What can be imported
            </h2>
            <ul className="mt-3.5 space-y-3 text-xs leading-relaxed text-ink-300">
              <li className="flex gap-2.5">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />
                <span>
                  <span className="font-medium text-ink-100">Your own recordings</span> — screen captures, OBS exports,
                  camera files and stream archives.
                </span>
              </li>
              <li className="flex gap-2.5">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />
                <span>
                  <span className="font-medium text-ink-100">Public direct links</span> — a plain video file or an HLS
                  playlist that the server can reach without logging in.
                </span>
              </li>
              <li className="flex gap-2.5">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />
                <span>
                  <span className="font-medium text-ink-100">YouTube &amp; Kick pages</span> — resolved with the same
                  rules as their dedicated pages.
                </span>
              </li>
            </ul>
          </section>

          <section className="panel p-5">
            <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-ink-100">
              <AlertTriangle className="h-4 w-4 text-amber-300" />
              What is not supported
            </h2>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-ink-300">
              {[
                'DRM-protected, paywalled, private or login-only media. ClipForge never bypasses access controls.',
                'Local or private-network addresses, unless the server operator explicitly enables ALLOW_PRIVATE_MEDIA_URLS.',
                'Page links that are not direct media files (for example a random website). Paste the .mp4 or .m3u8 URL instead.',
              ].map((text) => (
                <li key={text} className="flex gap-2">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-ink-400" />
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="panel p-5">
            <h2 className="font-display text-sm font-semibold text-ink-100">Server limits right now</h2>
            <dl className="mt-3.5 space-y-2.5 text-xs">
              {[
                { label: 'Max upload size', value: `${maxUploadMb} MB` },
                { label: 'Max source length', value: formatDuration(status?.limits.maxSourceSeconds ?? 21600) },
                { label: 'Max clip length', value: `${status?.limits.maxClipSeconds ?? 300} seconds` },
                { label: 'Direct URLs', value: status ? (status.directUrlEnabled ? 'Enabled' : 'Disabled by server') : 'Checking…' },
                { label: 'Private-network URLs', value: 'Blocked' },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between gap-3">
                  <dt className="text-ink-400">{row.label}</dt>
                  <dd className="font-mono text-ink-200">{row.value}</dd>
                </div>
              ))}
            </dl>
            {status?.directUrlEnabled === false ? (
              <Callout tone="warn" className="mt-3">
                Direct URL imports are turned off on this server (ALLOW_DIRECT_URL=false). Uploads and YouTube still work.
              </Callout>
            ) : null}
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to="/youtube" className="btn btn-secondary btn-sm">
                YouTube clipper
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link to="/kick" className="btn btn-secondary btn-sm">
                Kick clipper
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </section>
        </aside>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove this source?"
        description={
          deleteTarget
            ? `“${deleteTarget.title}” will be removed from the workspace and its cached file deleted. Finished exports are not affected.`
            : ''
        }
        confirmLabel="Remove source"
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
