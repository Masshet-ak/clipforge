import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Captions,
  Check,
  Clock,
  Crop,
  Download,
  FileText,
  Film,
  Globe,
  KeyRound,
  Layers,
  Monitor,
  Radio,
  Scissors,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Square,
  Type,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { cn } from '../lib/cn';
import { Logo } from '../components/Logo';
import { KickGlyph, YouTubeGlyph } from '../components/PlatformIcon';

const NAV_LINKS = [
  { href: '#platforms', label: 'Platforms' },
  { href: '#editor', label: 'Editor' },
  { href: '#how', label: 'How it works' },
  { href: '#limits', label: 'Limits' },
  { href: '#faq', label: 'FAQ' },
];

const PLATFORMS = [
  {
    key: 'youtube',
    name: 'YouTube clipper',
    to: '/youtube',
    cta: 'Clip a YouTube video',
    accent: 'from-rose-500/20 via-rose-500/[0.06] to-transparent border-rose-400/20',
    iconWrap: 'border-rose-400/25 bg-rose-500/10 text-[#ff6b6b]',
    icon: <YouTubeGlyph className="h-5 w-5" />,
    description:
      'Paste a watch, youtu.be, Shorts or live-replay link. ClipForge pulls the title, channel, thumbnail and duration — then lets you trim a segment into a post-ready MP4.',
    bullets: [
      'Official IFrame player preview with scrub, play and loop',
      'Server-side segment downloads with yt-dlp when available',
      'Official YouTube Data API metadata when a key is configured',
    ],
  },
  {
    key: 'kick',
    name: 'Kick clipper',
    to: '/kick',
    cta: 'Open the Kick clipper',
    accent: 'from-lime-500/20 via-lime-500/[0.06] to-transparent border-lime-400/20',
    iconWrap: 'border-lime-400/25 bg-lime-500/10 text-[#53fc18]',
    icon: <KickGlyph className="h-[18px] w-[18px]" />,
    description:
      'Open any Kick channel to see live status and recent VODs, or capture the live stream as it happens. Kick streams are clipped straight from their HLS manifests.',
    bullets: [
      'Browse a channel’s public VOD library and jump into any replay',
      'Live capture records the next 15–300 seconds in real time',
      'HLS playback in the preview player with automatic fallbacks',
    ],
  },
  {
    key: 'import',
    name: 'Uploads & direct links',
    to: '/import?tab=upload',
    cta: 'Import media',
    accent: 'from-cyan-500/20 via-cyan-500/[0.06] to-transparent border-cyan-400/20',
    iconWrap: 'border-cyan-400/25 bg-cyan-500/10 text-cyan-300',
    icon: <Upload className="h-5 w-5" />,
    description:
      'Already have the recording? Drop in an MP4, MOV, MKV or WebM, or import a direct video / HLS link you are allowed to use. No platform cooperation required.',
    bullets: [
      'Drag & drop uploads with live progress and cancel support',
      'Direct MP4 / WebM / MOV and HLS (.m3u8) URL imports',
      'Best path when a platform blocks server-side fetching',
    ],
  },
];

const EDITOR_FEATURES = [
  {
    icon: SlidersHorizontal,
    title: 'Zoomable timeline',
    text: 'Drag in/out handles, slide the selection, zoom into exact frames and pan long VODs with the overview bar.',
  },
  {
    icon: Crop,
    title: 'Smart crop & reframe',
    text: 'Pick 9:16, 16:9 or 1:1 — then zoom up to 4× and drag the preview to decide what stays in frame.',
  },
  {
    icon: Type,
    title: 'Text overlay captions',
    text: 'Bold headline captions with position, size, color and background controls, previewed live on the stage.',
  },
  {
    icon: Captions,
    title: 'SRT subtitles',
    text: 'Upload or paste an .srt file and ClipForge burns the timed cues in with libass — previewed as you scrub.',
  },
  {
    icon: Layers,
    title: 'Three quality presets',
    text: 'High, medium or low — always H.264 MP4 with AAC audio that plays everywhere, sized for each format.',
  },
  {
    icon: Radio,
    title: 'Live stream capture',
    text: 'Record the next N seconds of a live Kick or HLS stream in real time and export it like any other clip.',
  },
  {
    icon: Zap,
    title: 'Async render queue',
    text: 'FFmpeg runs in the background with real-time progress. Duplicate jobs are deduplicated automatically.',
  },
  {
    icon: ShieldCheck,
    title: 'Yours, self-hosted',
    text: 'One Express server serves the app and API. Files live in your storage folder and are cleaned up on a schedule.',
  },
];

const STEPS = [
  {
    number: '01',
    title: 'Bring the source',
    text: 'Paste a YouTube or Kick link, import a direct URL, or upload your own recording. ClipForge fetches metadata and probes the media automatically.',
    icon: Globe,
  },
  {
    number: '02',
    title: 'Frame the moment',
    text: 'Scrub the preview, set start and end with the timeline or exact timecodes, choose a format, reframe the crop and add captions or subtitles.',
    icon: Scissors,
  },
  {
    number: '03',
    title: 'Render & download',
    text: 'The server crops, scales, burns captions and encodes an H.264 MP4 with FFmpeg. Watch progress live, then download — your clip is ready to post.',
    icon: Download,
  },
];

const DO_LIST = [
  'Resolve public YouTube videos with yt-dlp and the official IFrame preview',
  'Clip Kick VODs and live streams from their public HLS playlists',
  'Accept your own uploads and direct MP4 / HLS links',
  'Burn in text captions and SRT subtitles on the server with FFmpeg',
  'Keep API keys and optional cookies files server-side only',
];

const DONT_LIST = [
  'Bypass DRM, paywalls, logins, memberships or age gates',
  'Ship or commit cookies, tokens or credentials with the app',
  'Scrape private content or bypass bot checks with tricks',
  'Send your API keys or server secrets to the browser',
  'Store files forever — expired sources are cleaned up automatically',
];

const FAQS = [
  {
    q: 'Do I need API keys or accounts to use ClipForge?',
    a: 'No. YouTube and Kick resolution work without any keys. An optional YouTube Data API key (YOUTUBE_API_KEY) makes metadata more reliable from cloud servers, and an optional cookies file on your own server can help yt-dlp on networks where YouTube asks for a sign-in check. Neither is required to self-host.',
  },
  {
    q: 'Why does YouTube sometimes fail from a server?',
    a: 'YouTube may ask datacenter IP addresses to confirm they are not a bot, or require sign-in for some videos. ClipForge never bypasses those checks. When it happens, the editor shows the exact error and you can add an official API key for metadata, point YTDLP_COOKIES_FILE at an authorized cookies file, or import a recording you own instead.',
  },
  {
    q: 'Can I clip Kick livestreams as well as VODs?',
    a: 'Yes. Open a Kick channel to see its live status and public VOD library. VODs are clipped directly from their HLS manifest. Live capture records the next 15–300 seconds in real time, then processes the clip with the same editor options. Kick’s endpoints are unofficial and can change; when they do, direct HLS import and uploads are always available.',
  },
  {
    q: 'Which output formats and codecs are supported?',
    a: 'Every export is an H.264 MP4 with AAC audio. Choose 9:16 (vertical, 1080×1920 at high), 16:9 (widescreen, 1920×1080 at high) or 1:1 (square, 1080×1080 at high), with high, medium and low quality presets. Audio is kept so your clips are not silent.',
  },
  {
    q: 'Where do my files go and how long are they kept?',
    a: 'Everything stays on the server you deploy. Sources are cached temporarily and cleaned up after SOURCE_TTL_HOURS (72 hours by default). Finished exports stay until you delete them, unless you set CLIP_TTL_DAYS. You can trigger cleanup or wipe cached sources from Settings at any time.',
  },
  {
    q: 'How do I deploy ClipForge?',
    a: 'Run it locally with npm install and npm run dev, or deploy the included Dockerfile / docker-compose.yml to any container host. A single Node process serves both the built React app and the API, with FFmpeg, yt-dlp and fonts installed in the image. See the README for environment variables and one-click deploy notes.',
  },
];

export default function Landing() {
  return (
    <div className="min-h-screen overflow-x-hidden">
      {/* ------------------------------- Navbar ------------------------------- */}
      <header className="sticky top-0 z-50 border-b border-white/[0.06] bg-ink-950/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link to="/" aria-label="ClipForge home" className="shrink-0">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-1 md:flex" aria-label="Landing navigation">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="rounded-lg px-3 py-2 text-sm font-medium text-ink-300 transition hover:bg-white/[0.05] hover:text-white"
              >
                {link.label}
              </a>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <Link to="/dashboard" className="btn btn-primary btn-sm h-9 px-4">
              Open studio
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* -------------------------------- Hero -------------------------------- */}
      <section className="relative">
        <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[680px] overflow-hidden">
          <div className="absolute left-1/2 top-[-260px] h-[560px] w-[900px] -translate-x-1/2 rounded-full bg-brand-600/25 blur-[130px]" />
          <div className="absolute right-[6%] top-[180px] h-[320px] w-[320px] rounded-full bg-cyan-500/15 blur-[100px]" />
          <div className="absolute left-[2%] top-[280px] h-[280px] w-[280px] rounded-full bg-rose-500/10 blur-[100px]" />
        </div>

        <div className="mx-auto grid w-full max-w-7xl items-center gap-12 px-4 pb-12 pt-12 sm:px-6 sm:pt-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-10 lg:px-8 lg:pb-20 lg:pt-20">
          {/* Copy */}
          <div className="relative z-10 animate-fade-up">
            <span className="eyebrow">
              <Sparkles className="h-3.5 w-3.5" />
              YouTube + Kick clipping studio
            </span>
            <h1 className="mt-5 font-display text-[40px] font-bold leading-[1.04] tracking-tight text-white sm:text-5xl lg:text-[62px]">
              Turn long streams into <span className="text-gradient">scroll-stopping clips.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-ink-300 sm:text-lg">
              ClipForge turns YouTube and Kick livestreams and VODs into vertical Shorts, square posts and widescreen
              clips — with captions burned in. Self-hosted, powered by FFmpeg, and built to stay out of your way.
            </p>

            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Link to="/dashboard" className="btn btn-primary btn-lg">
                <Scissors className="h-4 w-4" />
                Start clipping — it’s free
              </Link>
              <Link to="/youtube" className="btn btn-secondary btn-lg">
                <YouTubeGlyph className="h-4 w-4 text-[#ff6b6b]" />
                Paste a YouTube link
              </Link>
            </div>

            <ul className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-400">
              {['No sign-up required', 'No watermark', '9:16 · 16:9 · 1:1', 'SRT captions', 'Self-hosted'].map((item) => (
                <li key={item} className="inline-flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-emerald-300" />
                  {item}
                </li>
              ))}
            </ul>

            <div className="mt-8 flex flex-wrap items-center gap-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-500">Works with</span>
              <span className="chip border-rose-400/20 bg-rose-500/[0.08] text-rose-100">
                <YouTubeGlyph className="h-3.5 w-3.5 text-[#ff6b6b]" />
                YouTube videos &amp; Shorts
              </span>
              <span className="chip border-lime-400/20 bg-lime-500/[0.08] text-lime-100">
                <KickGlyph className="h-3 w-3 text-[#53fc18]" />
                Kick VODs &amp; live
              </span>
              <span className="chip border-cyan-400/20 bg-cyan-500/[0.08] text-cyan-100">
                <Upload className="h-3.5 w-3.5" />
                Uploads &amp; direct URLs
              </span>
            </div>
          </div>

          {/* Editor mock */}
          <div className="relative z-10 animate-fade-up [animation-delay:120ms]">
            <EditorMock />
          </div>
        </div>
      </section>

      {/* ------------------------------ Platforms ----------------------------- */}
      <section id="platforms" className="scroll-mt-20 py-14 sm:py-20">
        <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="eyebrow">Three ways in</p>
            <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
              One studio for every source you’re allowed to clip.
            </h2>
            <p className="mt-3 text-base leading-relaxed text-ink-400">
              Start from a YouTube link, a Kick channel, or a file you already own. Every path lands in the same editor
              with the same formats, crop tools and captions.
            </p>
          </div>

          <div className="mt-9 grid gap-4 lg:grid-cols-3">
            {PLATFORMS.map((platform) => (
              <article
                key={platform.key}
                className={cn(
                  'panel-interactive relative flex flex-col overflow-hidden bg-gradient-to-b p-6',
                  platform.accent,
                )}
              >
                <div className="flex items-center gap-3">
                  <span className={cn('grid h-11 w-11 place-items-center rounded-2xl border', platform.iconWrap)}>
                    {platform.icon}
                  </span>
                  <h3 className="font-display text-xl font-semibold text-white">{platform.name}</h3>
                </div>
                <p className="mt-4 text-sm leading-relaxed text-ink-300">{platform.description}</p>
                <ul className="mt-5 flex-1 space-y-2.5">
                  {platform.bullets.map((bullet) => (
                    <li key={bullet} className="flex gap-2.5 text-[13px] leading-relaxed text-ink-300">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
                <Link to={platform.to} className="btn btn-secondary btn-md mt-6 w-full">
                  {platform.cta}
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------- Editor ------------------------------- */}
      <section id="editor" className="scroll-mt-20 border-y border-white/[0.05] bg-ink-950/40 py-14 sm:py-20">
        <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <p className="eyebrow">The editor</p>
              <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
                Everything you need to make a clip land.
              </h2>
            </div>
            <p className="max-w-md text-sm leading-relaxed text-ink-400">
              A focused timeline, a live preview that matches the render, and plain-language controls — no NLE degree
              required.
            </p>
          </div>

          <div className="mt-9 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {EDITOR_FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <article key={feature.title} className="panel p-5 transition duration-200 hover:border-white/[0.14]">
                  <span className="grid h-9 w-9 place-items-center rounded-xl border border-brand-400/20 bg-brand-500/10 text-brand-300">
                    <Icon className="h-4 w-4" />
                  </span>
                  <h3 className="mt-3.5 text-sm font-semibold text-white">{feature.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-400">{feature.text}</p>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* ----------------------------- How it works --------------------------- */}
      <section id="how" className="scroll-mt-20 py-14 sm:py-20">
        <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="eyebrow">How it works</p>
            <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
              Link to downloadable MP4 in three steps.
            </h2>
          </div>

          <div className="relative mt-10 grid gap-4 lg:grid-cols-3">
            <div className="pointer-events-none absolute left-[16%] right-[16%] top-10 hidden h-px bg-gradient-to-r from-brand-400/0 via-brand-400/40 to-cyan-400/0 lg:block" />
            {STEPS.map((step) => {
              const Icon = step.icon;
              return (
                <article key={step.number} className="panel relative p-6">
                  <div className="flex items-center justify-between">
                    <span className="relative z-10 grid h-11 w-11 place-items-center rounded-2xl border border-brand-400/30 bg-ink-900 text-brand-200 shadow-[0_0_30px_-8px_rgba(124,92,255,0.7)]">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="font-mono text-2xl font-semibold text-white/[0.12]">{step.number}</span>
                  </div>
                  <h3 className="mt-5 font-display text-lg font-semibold text-white">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-400">{step.text}</p>
                </article>
              );
            })}
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link to="/kick" className="btn btn-secondary btn-md">
              <KickGlyph className="h-3.5 w-3.5 text-[#53fc18]" />
              Try the Kick clipper
            </Link>
            <Link to="/import?tab=upload" className="btn btn-secondary btn-md">
              <Upload className="h-4 w-4" />
              Upload a recording
            </Link>
            <Link to="/youtube" className="btn btn-primary btn-md">
              Clip a YouTube video
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* -------------------------------- Limits ------------------------------ */}
      <section id="limits" className="scroll-mt-20 border-y border-white/[0.05] bg-ink-950/40 py-14 sm:py-20">
        <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:items-start">
            <div>
              <p className="eyebrow">Honest by default</p>
              <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
                Powerful clipping, clear boundaries.
              </h2>
              <p className="mt-4 text-sm leading-relaxed text-ink-300">
                ClipForge is built for creators clipping their own streams, content they have permission to reuse, and
                media that is publicly accessible. It uses official players and public endpoints — and when a platform
                says no, it tells you why instead of quietly working around it.
              </p>
              <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
                {[
                  { icon: Clock, label: 'Async queue', value: 'Long renders never block the UI' },
                  { icon: Server, label: 'One process', value: 'Serves app, API and media' },
                  { icon: KeyRound, label: 'Server-side secrets', value: 'Keys never reach the browser' },
                  { icon: Film, label: 'Universal output', value: 'H.264 MP4 + AAC audio' },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <div key={item.label} className="panel-soft flex items-start gap-3 p-3.5">
                      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-brand-300" />
                      <div>
                        <p className="text-[13px] font-semibold text-ink-100">{item.label}</p>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-ink-400">{item.value}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="panel border-emerald-400/15 p-5">
                <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-emerald-200">
                  <span className="grid h-6 w-6 place-items-center rounded-lg bg-emerald-500/15">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                  What ClipForge does
                </h3>
                <ul className="mt-4 space-y-3">
                  {DO_LIST.map((item) => (
                    <li key={item} className="flex gap-2.5 text-[13px] leading-relaxed text-ink-300">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="panel border-rose-400/15 p-5">
                <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-rose-200">
                  <span className="grid h-6 w-6 place-items-center rounded-lg bg-rose-500/15">
                    <X className="h-3.5 w-3.5" />
                  </span>
                  What it never does
                </h3>
                <ul className="mt-4 space-y-3">
                  {DONT_LIST.map((item) => (
                    <li key={item} className="flex gap-2.5 text-[13px] leading-relaxed text-ink-300">
                      <X className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* --------------------------------- FAQ -------------------------------- */}
      <section id="faq" className="scroll-mt-20 py-14 sm:py-20">
        <div className="mx-auto w-full max-w-4xl px-4 sm:px-6 lg:px-8">
          <div className="text-center">
            <p className="eyebrow">FAQ</p>
            <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
              Questions, answered plainly.
            </h2>
          </div>
          <div className="mt-9 space-y-3">
            {FAQS.map((faq, index) => (
              <details
                key={faq.q}
                open={index === 0}
                className="panel group p-0 transition hover:border-white/[0.13] [&_summary::-webkit-details-marker]:hidden"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4">
                  <span className="text-[15px] font-semibold text-ink-100">{faq.q}</span>
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-ink-300 transition group-open:rotate-45 group-open:border-brand-400/40 group-open:text-brand-200">
                    <span className="relative block h-3.5 w-3.5">
                      <span className="absolute left-1/2 top-1/2 h-[1.5px] w-3.5 -translate-x-1/2 -translate-y-1/2 rounded bg-current" />
                      <span className="absolute left-1/2 top-1/2 h-3.5 w-[1.5px] -translate-x-1/2 -translate-y-1/2 rounded bg-current" />
                    </span>
                  </span>
                </summary>
                <p className="px-5 pb-5 text-sm leading-relaxed text-ink-300">{faq.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* -------------------------------- CTA --------------------------------- */}
      <section className="pb-16 sm:pb-24">
        <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="relative overflow-hidden rounded-3xl border border-brand-400/20 bg-gradient-to-br from-brand-600/25 via-ink-900 to-cyan-500/10 px-6 py-10 text-center shadow-panel sm:px-12 sm:py-14">
            <div className="pointer-events-none absolute -left-20 -top-24 h-64 w-64 rounded-full bg-brand-500/30 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-24 -right-16 h-64 w-64 rounded-full bg-cyan-500/20 blur-3xl" />
            <div className="relative">
              <span className="mx-auto inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-white/80">
                <Zap className="h-3.5 w-3.5 text-amber-300" />
                Ready when you are
              </span>
              <h2 className="mx-auto mt-5 max-w-2xl font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
                Your next viral moment is already in the VOD.
              </h2>
              <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-ink-300 sm:text-base">
                Open the studio, paste a link, and render your first clip in under a minute.
              </p>
              <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Link to="/dashboard" className="btn btn-primary btn-lg w-full sm:w-auto">
                  <Scissors className="h-4 w-4" />
                  Open the studio
                </Link>
                <Link to="/kick" className="btn btn-secondary btn-lg w-full sm:w-auto">
                  <KickGlyph className="h-3.5 w-3.5 text-[#53fc18]" />
                  Browse Kick channels
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------- Footer ------------------------------- */}
      <footer className="border-t border-white/[0.06] bg-ink-950/60">
        <div className="mx-auto w-full max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <div className="grid gap-8 md:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))]">
            <div>
              <Logo />
              <p className="mt-3 max-w-xs text-sm leading-relaxed text-ink-400">
                A self-hosted clipping studio for YouTube and Kick. Paste a link, frame the moment, render an MP4.
              </p>
            </div>
            <FooterColumn
              title="Studio"
              links={[
                { to: '/dashboard', label: 'Dashboard' },
                { to: '/youtube', label: 'YouTube clipper' },
                { to: '/kick', label: 'Kick clipper' },
                { to: '/import', label: 'Import media' },
              ]}
            />
            <FooterColumn
              title="Workspace"
              links={[
                { to: '/exports', label: 'Exports' },
                { to: '/settings', label: 'Settings' },
                { to: '/settings', label: 'Diagnostics' },
              ]}
            />
            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-400">Under the hood</h3>
              <ul className="mt-3 space-y-2 text-sm text-ink-400">
                <li>React · Vite · Tailwind</li>
                <li>Node · Express · TypeScript</li>
                <li>FFmpeg · yt-dlp · libass</li>
                <li>
                  <a href="/api/health" target="_blank" rel="noreferrer noopener" className="link text-xs">
                    API health check
                  </a>
                </li>
              </ul>
            </div>
          </div>
          <div className="mt-9 flex flex-col gap-2 border-t border-white/[0.06] pt-6 text-xs text-ink-500 sm:flex-row sm:items-center sm:justify-between">
            <p>© {new Date().getFullYear()} ClipForge. Built with FFmpeg, React and Express.</p>
            <p>Only clip videos you own or have permission to use.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}

function FooterColumn({ title, links }: { title: string; links: Array<{ to: string; label: string }> }) {
  return (
    <div>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-400">{title}</h3>
      <ul className="mt-3 space-y-2">
        {links.map((link) => (
          <li key={link.label}>
            <Link to={link.to} className="text-sm text-ink-300 transition hover:text-white">
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ====================================================================== */
/* Hero editor mock                                                        */
/* ====================================================================== */

function EditorMock() {
  const ticks = Array.from({ length: 41 }, (_, index) => index);
  return (
    <div className="relative" role="img" aria-label="Preview of the ClipForge editor turning a widescreen stream into a vertical clip with captions">
      <div className="pointer-events-none absolute -inset-6 -z-10 rounded-[36px] bg-gradient-to-br from-brand-500/20 via-transparent to-cyan-500/15 blur-2xl" />

      <div className="panel overflow-hidden border-white/10 bg-ink-900/85 shadow-panel">
        {/* Window chrome */}
        <div className="flex items-center gap-3 border-b border-white/[0.06] bg-ink-950/70 px-4 py-2.5">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
          </div>
          <div className="mx-auto flex items-center gap-1.5 rounded-md border border-white/[0.05] bg-white/[0.035] px-3 py-1 font-mono text-[10px] text-ink-400">
            <ShieldCheck className="h-3 w-3 text-emerald-300/80" />
            clipforge / editor
          </div>
          <div className="hidden items-center gap-1.5 sm:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span className="font-mono text-[10px] text-ink-500">FFmpeg ready</span>
          </div>
        </div>

        <div className="grid gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_142px] sm:p-4">
          {/* Left: stage + timeline */}
          <div className="min-w-0 space-y-3">
            {/* Stage */}
            <div className="stage-grid relative flex h-[290px] items-center justify-center overflow-hidden rounded-xl border border-white/[0.07] sm:h-[320px]">
              {/* Wide "source" layer, dimmed */}
              <div className="absolute inset-0 opacity-45">
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      'radial-gradient(120% 90% at 15% 20%, #3b2f8f 0%, transparent 55%), radial-gradient(90% 90% at 85% 30%, #0e7490 0%, transparent 55%), radial-gradient(100% 90% at 55% 100%, #7c2d5b 0%, transparent 60%), #0b0e17',
                  }}
                />
                <div
                  className="absolute inset-0 opacity-40"
                  style={{
                    backgroundImage:
                      'linear-gradient(to right, rgba(255,255,255,0.07) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.07) 1px, transparent 1px)',
                    backgroundSize: '36px 36px',
                  }}
                />
                {/* Fake reaction face / streamer shape */}
                <div className="absolute left-[8%] top-[24%] h-[46%] w-[26%] rounded-full bg-gradient-to-br from-fuchsia-300/60 to-indigo-500/40 blur-[2px]" />
                <div className="absolute left-[12%] top-[70%] h-[16%] w-[34%] rounded-full bg-indigo-950/80 blur-[1px]" />
                {/* Fake chat column */}
                <div className="absolute right-[4%] top-[16%] hidden w-[16%] space-y-1.5 sm:block">
                  {[70, 52, 84, 44, 62].map((width, index) => (
                    <div key={index} className="h-1.5 rounded-full bg-white/20" style={{ width: `${width}%` }} />
                  ))}
                </div>
              </div>

              {/* Labels */}
              <div className="absolute left-3 top-3 flex items-center gap-2">
                <span className="rounded-md border border-white/10 bg-black/50 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-ink-300 backdrop-blur">
                  Source · 1920×1080
                </span>
              </div>
              <div className="absolute right-3 top-3">
                <span className="rounded-md border border-brand-300/30 bg-brand-500/20 px-2 py-1 font-mono text-[9px] font-semibold uppercase tracking-wider text-brand-100 backdrop-blur">
                  Crop · 9:16 · 1080×1920
                </span>
              </div>

              {/* Vertical crop frame */}
              <div className="relative h-[88%] overflow-hidden rounded-[14px] border-2 border-brand-300/90 shadow-[0_0_0_1px_rgba(0,0,0,0.6),0_20px_50px_-12px_rgba(124,92,255,0.65)]" style={{ aspectRatio: '9 / 16' }}>
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      'radial-gradient(90% 60% at 30% 14%, #ff7ab8 0%, transparent 55%), radial-gradient(100% 70% at 85% 36%, #22d3ee 0%, transparent 55%), radial-gradient(110% 80% at 50% 100%, #6a45f5 0%, transparent 65%), linear-gradient(160deg, #2a1158 0%, #101326 55%, #071a24 100%)',
                  }}
                />
                {/* Bright streamer silhouette inside the crop */}
                <div className="absolute left-1/2 top-[30%] h-[30%] w-[52%] -translate-x-1/2 rounded-full bg-gradient-to-br from-amber-200 via-rose-300 to-fuchsia-400 opacity-90 blur-[1px]" />
                <div className="absolute left-1/2 top-[57%] h-[20%] w-[74%] -translate-x-1/2 rounded-t-[40%] bg-gradient-to-b from-indigo-400/80 to-indigo-900/80 blur-[1px]" />

                {/* Crop corner handles */}
                {['left-1 top-1 border-l-2 border-t-2', 'right-1 top-1 border-r-2 border-t-2', 'bottom-1 left-1 border-b-2 border-l-2', 'bottom-1 right-1 border-b-2 border-r-2'].map(
                  (position) => (
                    <span
                      key={position}
                      className={cn('absolute z-20 h-3 w-3 rounded-[2px] border-cyan-300', position)}
                    />
                  ),
                )}

                {/* Play chip */}
                <div className="absolute left-1/2 top-[20%] grid h-11 w-11 -translate-x-1/2 place-items-center rounded-full border border-white/25 bg-black/40 backdrop-blur">
                  <svg viewBox="0 0 24 24" className="ml-0.5 h-4 w-4 fill-white" aria-hidden="true">
                    <path d="M8 5.5v13l11-6.5-11-6.5Z" />
                  </svg>
                </div>

                {/* Caption */}
                <div className="absolute inset-x-2 bottom-[8%] z-10 flex justify-center">
                  <span
                    className="rounded-[5px] bg-black/60 px-2 py-1 text-center font-display font-bold uppercase leading-[1.15] tracking-tight text-white"
                    style={{ fontSize: 'clamp(11px, 2.4vw, 17px)', textShadow: '0 2px 6px rgba(0,0,0,0.8)' }}
                  >
                    This changed <span className="text-cyan-300">everything</span>
                  </span>
                </div>
              </div>

              {/* Format hint pills */}
              <div className="absolute bottom-3 left-3 hidden items-center gap-1.5 sm:flex">
                <MockPill icon={<Smartphone className="h-3 w-3" />} label="9:16" active />
                <MockPill icon={<Monitor className="h-3 w-3" />} label="16:9" />
                <MockPill icon={<Square className="h-3 w-3" />} label="1:1" />
              </div>
            </div>

            {/* Timeline mock */}
            <div className="rounded-xl border border-white/[0.07] bg-ink-950/60 p-3">
              {/* Overview */}
              <div className="relative mb-2.5 h-5 overflow-hidden rounded-md border border-white/[0.06] bg-ink-950">
                <div
                  className="absolute inset-0 opacity-50"
                  style={{
                    backgroundImage:
                      'repeating-linear-gradient(to right, rgba(255,255,255,0.13) 0, rgba(255,255,255,0.13) 1px, transparent 1px, transparent 8.3333%)',
                  }}
                />
                <div className="absolute inset-y-0 left-[34%] w-[36%] border-x border-brand-300/70 bg-brand-500/40" />
                <div className="absolute inset-y-0 left-[16%] w-[46%] rounded-[4px] border border-cyan-300/60 bg-cyan-300/10" />
                <div className="absolute inset-y-0 left-[39%] w-[2px] -translate-x-1/2 bg-cyan-200 shadow-[0_0_8px_rgba(34,211,238,0.9)]" />
              </div>
              {/* Detail track */}
              <div className="relative h-[54px] overflow-hidden rounded-lg border border-white/[0.07] bg-ink-950/80">
                {ticks.map((tick) => (
                  <div
                    key={tick}
                    className="absolute top-0"
                    style={{ left: `${(tick / (ticks.length - 1)) * 100}%` }}
                  >
                    <div
                      className={cn(
                        'w-px -translate-x-1/2',
                        tick % 5 === 0 ? 'h-[7px] bg-white/35' : 'h-[4px] bg-white/15',
                      )}
                    />
                    {tick % 10 === 0 ? (
                      <span className="absolute left-1 top-[11px] -translate-x-1/2 font-mono text-[8px] text-ink-500">
                        {tick === 0 ? '0:00' : tick === 40 ? '12:00' : `${Math.floor((tick / 40) * 12)}:00`}
                      </span>
                    ) : null}
                  </div>
                ))}
                {/* Dim outside */}
                <div className="absolute bottom-0 left-0 top-[22px] bg-black/50" style={{ width: '36%' }} />
                <div className="absolute bottom-0 right-0 top-[22px] bg-black/50" style={{ width: '42%' }} />
                {/* Selection */}
                <div className="absolute bottom-0 top-[22px] rounded-[3px] border border-brand-300/60 bg-gradient-to-b from-brand-500/40 via-brand-500/20 to-cyan-400/15" style={{ left: '36%', width: '22%' }}>
                  <div className="absolute inset-x-0 top-0 h-[3px] rounded-t bg-brand-300/90" />
                </div>
                {/* Handles */}
                <div className="absolute bottom-0 top-[16px] z-20 w-[5px] -translate-x-1/2 rounded-full border border-white/80 bg-gradient-to-b from-white to-brand-200 shadow-[0_0_12px_rgba(124,92,255,0.9)]" style={{ left: '36%' }} />
                <div className="absolute bottom-0 top-[16px] z-20 w-[5px] -translate-x-1/2 rounded-full border border-white/80 bg-gradient-to-b from-white to-brand-200 shadow-[0_0_12px_rgba(124,92,255,0.9)]" style={{ left: '58%' }} />
                {/* Playhead */}
                <div className="absolute bottom-0 top-0 z-30 w-[2px] -translate-x-1/2 bg-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.9)]" style={{ left: '45%' }}>
                  <span className="absolute -left-[5px] top-0 h-0 w-0 border-x-[6px] border-t-[8px] border-x-transparent border-t-cyan-300" />
                </div>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="rounded-full border border-brand-400/25 bg-brand-500/10 px-2 py-0.5 font-mono text-[10px] text-brand-100">
                  00:42.20 → 01:18.00
                </span>
                <span className="font-mono text-[10px] text-ink-500">35.8s clip · loop on</span>
              </div>
            </div>
          </div>

          {/* Right rail */}
          <div className="hidden min-w-0 flex-col gap-2.5 sm:flex">
            <div className="rounded-xl border border-white/[0.07] bg-ink-950/50 p-2.5">
              <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-ink-400">Format</p>
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                {[
                  { label: '9:16', active: true, icon: <Smartphone className="h-3.5 w-3.5" /> },
                  { label: '16:9', active: false, icon: <Monitor className="h-3.5 w-3.5" /> },
                  { label: '1:1', active: false, icon: <Square className="h-3.5 w-3.5" /> },
                ].map((item) => (
                  <div
                    key={item.label}
                    className={cn(
                      'flex flex-col items-center gap-1 rounded-lg border px-1 py-2',
                      item.active
                        ? 'border-brand-400/50 bg-brand-500/15 text-brand-100'
                        : 'border-white/[0.07] bg-white/[0.02] text-ink-400',
                    )}
                  >
                    {item.icon}
                    <span className="font-mono text-[9px] font-semibold">{item.label}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-ink-950/50 p-2.5">
              <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-ink-400">Crop &amp; zoom</p>
              <MockSlider label="Zoom" value="1.40×" percent={44} />
              <MockSlider label="Position X" value="58%" percent={58} />
              <MockSlider label="Position Y" value="42%" percent={42} />
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-ink-950/50 p-2.5">
              <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-ink-400">Captions</p>
              <div className="mt-2 flex items-center gap-1.5">
                {['#ffffff', '#ffe14d', '#53fc18', '#22d3ee', '#ff7ab8'].map((color, index) => (
                  <span
                    key={color}
                    className={cn(
                      'h-4 w-4 rounded-md border',
                      index === 0 ? 'border-white shadow-[0_0_0_2px_rgba(124,92,255,0.65)]' : 'border-white/15',
                    )}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
              <div className="mt-2.5 flex items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.03] px-2 py-1.5">
                <span className="inline-flex items-center gap-1 text-[10px] font-medium text-ink-300">
                  <FileText className="h-3 w-3 text-brand-300" />
                  captions.srt
                </span>
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-emerald-200">
                  6 cues
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-brand-400/20 bg-brand-500/[0.08] p-2.5">
              <div className="flex items-center justify-between text-[10px]">
                <span className="inline-flex items-center gap-1 font-medium text-brand-100">
                  <Sparkles className="h-3 w-3" />
                  Rendering
                </span>
                <span className="font-mono font-semibold text-brand-100">64%</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className="h-full w-[64%] rounded-full bg-gradient-to-r from-brand-400 to-cyan-300" />
              </div>
            </div>

            <div className="mt-auto flex h-9 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-brand-500 to-brand-600 text-[11px] font-semibold text-white shadow-[0_10px_24px_-10px_rgba(124,92,255,0.9)]">
              <Scissors className="h-3.5 w-3.5" />
              Render clip
            </div>
          </div>
        </div>
      </div>

      {/* Floating badges */}
      <div className="absolute -right-3 top-24 hidden animate-float items-center gap-2.5 rounded-2xl border border-white/10 bg-ink-850/95 px-3.5 py-2.5 shadow-panel backdrop-blur-xl lg:flex">
        <span className="grid h-8 w-8 place-items-center rounded-xl border border-emerald-400/25 bg-emerald-500/10 text-emerald-300">
          <Check className="h-4 w-4" />
        </span>
        <div>
          <p className="text-xs font-semibold text-ink-100">MP4 ready</p>
          <p className="font-mono text-[10px] text-ink-400">1080×1920 · 8.4 MB</p>
        </div>
      </div>

      <div className="absolute -bottom-5 -left-3 hidden animate-float items-center gap-2.5 rounded-2xl border border-white/10 bg-ink-850/95 px-3.5 py-2.5 shadow-panel backdrop-blur-xl [animation-delay:1.5s] lg:flex">
        <span className="grid h-8 w-8 place-items-center rounded-xl border border-cyan-400/25 bg-cyan-500/10 text-cyan-300">
          <Captions className="h-4 w-4" />
        </span>
        <div>
          <p className="text-xs font-semibold text-ink-100">Captions burned in</p>
          <p className="font-mono text-[10px] text-ink-400">SRT · 6 cues · bottom</p>
        </div>
      </div>
    </div>
  );
}

function MockPill({ icon, label, active = false }: { icon: ReactNode; label: string; active?: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-1 font-mono text-[9px] font-semibold backdrop-blur',
        active
          ? 'border-brand-300/50 bg-brand-500/25 text-brand-100'
          : 'border-white/10 bg-black/45 text-ink-400',
      )}
    >
      {icon}
      {label}
    </span>
  );
}

function MockSlider({ label, value, percent }: { label: string; value: string; percent: number }) {
  return (
    <div className="mt-2">
      <div className="flex items-center justify-between text-[9px]">
        <span className="text-ink-400">{label}</span>
        <span className="font-mono text-ink-200">{value}</span>
      </div>
      <div className="mt-1 h-1 rounded-full bg-white/10">
        <div
          className="relative h-full rounded-full bg-gradient-to-r from-brand-500 to-brand-300"
          style={{ width: `${percent}%` }}
        >
          <span className="absolute -right-1 -top-[3px] h-2.5 w-2.5 rounded-full border-2 border-brand-500 bg-white" />
        </div>
      </div>
    </div>
  );
}
