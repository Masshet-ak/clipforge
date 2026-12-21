# ClipForge

A self-hosted clipping studio for **YouTube** and **Kick** livestreams and VODs. Paste a link (or upload a recording), scrub the moment on a timeline, pick a format, reframe the crop, add captions or SRT subtitles, and render a downloadable H.264 MP4 with FFmpeg.

![Stack](https://img.shields.io/badge/React_18-Vite-Tailwind-7c5cff) ![Server](https://img.shields.io/badge/Node.js-Express-TypeScript-0ea5e9) ![Media](https://img.shields.io/badge/FFmpeg-H.264_%2B_AAC-22c55e) ![License](https://img.shields.io/badge/license-MIT-blue)

---

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [Quick start (local)](#quick-start-local)
- [Configuration](#configuration)
- [AI assistant](#ai-assistant)
- [How to upload to GitHub](#how-to-upload-to-github)
- [How to deploy from GitHub](#how-to-deploy-from-github)
  - [Option A — Render Blueprint (recommended public URL)](#option-a--render-blueprint-recommended-public-url)
  - [Option B — GitHub Actions builds the image, you run it anywhere](#option-b--github-actions-builds-the-image-you-run-it-anywhere)
  - [Option C — GitHub Codespaces (full-stack preview inside GitHub)](#option-c--github-codespaces-full-stack-preview-inside-github)
  - [Why not GitHub Pages?](#why-not-github-pages)
- [Docker](#docker)
- [API reference](#api-reference)
- [Platform notes: YouTube & Kick](#platform-notes-youtube--kick)
- [Limits, cleanup and safety](#limits-cleanup-and-safety)
- [Testing](#testing)
- [Project structure](#project-structure)
- [License](#license)

---

## Features

- **YouTube clipper** — paste a `watch`, `youtu.be`, `shorts`, `live` or `embed` link. Metadata comes from the official YouTube Data API when `YOUTUBE_API_KEY` is set, with public oEmbed / yt-dlp fallbacks. Preview uses the official IFrame player; exports are downloaded with yt-dlp when the server permits it.
- **Kick clipper** — paste a channel or VOD URL to browse live status and recent public VODs. VODs are previewed and clipped from their HLS playlists; live streams can be captured in real time.
- **Import anything you own** — drag-and-drop uploads (MP4, MOV, MKV, WebM, TS, etc.) with progress and cancel, or import a direct MP4 / WebM / HLS URL you are allowed to use.
- **Timeline editor** — zoomable timeline with a full-VOD overview, draggable in/out handles, click-to-seek, and keyboard nudging (`1s`, or `0.1s` with Shift). Exact timecode fields for both ends.
- **Preview that matches the render** — live crop/zoom/pan preview in 9:16, 16:9 or 1:1, plus text captions and burned-in SRT subtitles with position, size, colour and background controls.
- **Background render queue** — async jobs with FFmpeg, live progress, cancellation, concurrency limits, duplicate-job deduplication and clear error messages.
- **Exports library** — stats, storage usage, posters, downloads (always as an attachment), per-clip delete and bulk cleanup.
- **Settings & diagnostics** — tool checks (FFmpeg, ffprobe, yt-dlp, libass, storage, YouTube/Kick reachability), cleanup controls and editor defaults.
- **AI assistant** — find ranked high-engagement moments from a transcript using an included built-in local model on the portable app (or your own Ollama / OpenAI-compatible provider), falling back automatically to transcript-based heuristics; generate clip-relative SRT captions from YouTube captions or built-in Whisper transcription on the portable app (or a configured Whisper-compatible service).
- **One server process** — Express serves both the API and the built React app, so production deployment is a single container.

## Architecture

```
client/   React 18 + Vite 6 + Tailwind CSS 3 + TypeScript
          Landing, Dashboard, YouTube, Kick, Import, Editor, Exports, Settings
          Preview: file <video>, HLS via hls.js, YouTube official IFrame API
server/   Node.js + Express 4 + TypeScript (CommonJS)
          REST API, zod validation, rate limits, SSRF guards, async render queue
          AI: built-in llama.cpp / whisper.cpp local models, or Ollama / OpenAI-compatible endpoints
          FFmpeg: crop / scale / zoom, drawtext caption, libass subtitles, H.264 + AAC
          yt-dlp and HLS capture for Kick live streams
```

In production, `npm run build` compiles the client into `client/dist` and the server into `server/dist`. `node server/dist/index.js` serves the SPA and `/api` on one port (`8787` by default) and binds to `0.0.0.0`.

## Quick start (local)

### Prerequisites

- **Node.js 20.11+** (22 LTS recommended) and npm
- **FFmpeg + ffprobe** on `PATH` (a full build with `libass`, `drawtext`/freetype, `libx264` and `aac`)
- **yt-dlp** (optional but recommended): either `yt-dlp` on `PATH`, or Python with `python -m yt_dlp` / `python3 -m yt_dlp`

```bash
npm install
cp .env.example .env        # optional; defaults work for local development
npm run dev
```

- Studio UI: http://localhost:5173 (Vite dev server, proxies `/api` to the server)
- API: http://localhost:8787/api/health

### Production build locally

```bash
npm run build
NODE_ENV=production npm start
# open http://localhost:8787
```

On Windows PowerShell:

```powershell
npm run build
$env:NODE_ENV = "production"; npm start
```

Use **Settings → Diagnostics** in the app (or `POST /api/system/diagnostics`) to confirm FFmpeg, ffprobe, yt-dlp, libass, storage and network access.

### Windows desktop app

The `desktop/` folder contains a small Windows launcher that starts the local server and opens ClipForge in a clean app window, with a tray icon to reopen or stop it.

```powershell
npm run build
npm run desktop:build
.\ClipForge.exe
```

- `ClipForge.exe` is created in the project root. Keep it there — it is a launcher, not a portable bundle, and uses this project's `server/dist`, `client/dist`, `storage` and installed Node/FFmpeg/yt-dlp.
- If ClipForge is already running on port 8787, the launcher reuses it instead of starting a second server.
- Right-click the tray icon for **Open ClipForge**, **Open exports folder**, **Open server log**, and **Stop server and exit**.
- This runs on your PC's network, so direct YouTube/Kick clipping works where those platforms allow your connection. It does not change Render's datacenter-IP limits.
- Launcher source: `desktop/ClipForgeLauncher.cs`; build script: `scripts/build-desktop.ps1`.

### Portable build for another Windows PC

The launcher above needs Node.js, FFmpeg and yt-dlp installed. To run on another Windows 10/11 x64 PC without installing anything, build the portable bundle:

```powershell
npm ci
npm run build
npm run desktop:build
npm run portable:build
```

Outputs:

- `dist-portable/ClipForge-Portable/` — ready-to-run folder
- `dist-portable/ClipForge-Portable-win64.zip` — copy this to the other PC

The script downloads and bundles Node.js 22 LTS, an FFmpeg/FFprobe release-essentials build with `libass`, `libx264` and `aac`, `yt-dlp.exe`, a CPU-only llama.cpp server with the Qwen2.5 1.5B Instruct model, whisper.cpp with the Whisper base model, production-only server dependencies, the built client/server and `ClipForge.exe`. AI highlight ranking and automatic captions therefore work out of the box without Ollama, Python, Node.js or any API key. Downloads are cached in `%TEMP%\clipforge-portable-cache` between builds and resume if interrupted. If you already have the tools/models locally, pass `-FfmpegDir`, `-YtDlpExe`, `-WhisperZip`, `-LlamaZip`, `-WhisperModelFile` and/or `-LlmModelFile` (or set the matching `CLIPFORGE_*` environment variables) to skip those downloads.

On the other PC:

1. Extract `ClipForge-Portable-win64.zip` to a writable folder.
2. Run `ClipForge.exe`. No Node.js, Python, FFmpeg, yt-dlp, Ollama, API key or other installation is needed.
3. Optional: right-click the tray icon → **Edit settings (.env)** to add `YOUTUBE_API_KEY` or override the built-in AI with a hosted provider, then restart ClipForge.
4. Exports, uploads and settings stay inside that folder's `storage\` directory. Delete the folder to remove the app and its data.

The first AI request loads the local model and can take 10–60 seconds on a CPU; later requests are faster. Keep the folder together and allow at least 3 GB of free disk space while extracting (about 1.6 GB afterward), plus room for your clips. If the local model cannot load on a low-memory PC, ClipForge still falls back to transcript-based highlight picks, YouTube captions and manually uploaded `.srt` files.

Notes:

- `.env`, `storage/` and logs are never included in the bundle; check before sharing a portable folder.
- The portable bundle includes CPU-only `llama-server.exe` + Qwen2.5 1.5B Instruct (`models\qwen2.5-1.5b-instruct-q4_k_m.gguf`) for highlight ranking and `whisper-cli.exe` + Whisper base (`models\ggml-base.bin`) for automatic captions. They run locally on your PC; no media or transcript is sent to a third-party AI service unless you explicitly configure an external provider in `.env`. Models and runtime are pinned in `scripts/build-portable.ps1`.
- The ZIP is large because it carries Node.js, FFmpeg, yt-dlp and the local AI models. The local build is unsigned, so Windows SmartScreen may ask for confirmation (**More info → Run anyway**).
- Bundled third-party software: Node.js (MIT), FFmpeg release essentials GPL build from gyan.dev, yt-dlp (Unlicense), whisper.cpp (MIT), Whisper base model (MIT), llama.cpp (MIT) and Qwen2.5 1.5B Instruct (Apache-2.0). See `README.txt` inside the bundle for links and notices.
- You can also build the portable ZIP in GitHub: **Actions → Build portable Windows app → Run workflow**, then download the `ClipForge-Portable-win64` artifact. The workflow also runs on `v*` tags.

## Configuration

All configuration is server-side. Copy `.env.example` to `.env`; browser code never receives secrets.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP port (Render/Railway inject their own). |
| `NODE_ENV` | `development` | `production` enables strict CSP and serves `client/dist`. |
| `STORAGE_DIR` | `./storage` | Uploads, cached clips, posters and temp files. Use `/data` in containers. |
| `CLIENT_DIST` | `client/dist` | Optional override for the built client. |
| `CLIENT_ORIGIN` | – | Comma-separated browser origins allowed by CORS (only needed for split deployments). |
| `TRUST_PROXY` | `false` | Set `true` behind a trusted reverse proxy (Render, Nginx, Fly, etc.). |
| `MAX_UPLOAD_MB` | `2048` | Maximum upload size. |
| `MAX_SOURCE_SECONDS` | `21600` | Maximum length of an uploaded/imported source (6 hours). |
| `MAX_CLIP_SECONDS` | `300` | Maximum exported clip length. |
| `MAX_DOWNLOAD_MB` | `2048` | Guard for server-side downloads. |
| `MAX_CONCURRENT_JOBS` | `2` | Simultaneous FFmpeg renders; the rest queue. |
| `JOB_TIMEOUT_MINUTES` | `20` | Hard timeout per render job. |
| `SOURCE_TTL_HOURS` | `72` | Cached sources older than this are auto-removed. |
| `CLIP_TTL_DAYS` | `0` | `0` keeps exports forever; otherwise auto-delete after N days. |
| `CLEANUP_INTERVAL_MINUTES` | `30` | Scheduled cleanup interval. |
| `FFMPEG_PATH` / `FFPROBE_PATH` | `ffmpeg` / `ffprobe` | Binary overrides. |
| `YTDLP_PATH` | auto-detect | Binary or command override for yt-dlp. |
| `YOUTUBE_API_KEY` | – | Optional official YouTube Data API v3 key for reliable metadata. |
| `YOUTUBE_MEDIA_MODE` | `auto` | `auto` lets yt-dlp download authorized segments; `off` disables server-side YouTube media extraction (metadata + upload flow still work). |
| `YTDLP_COOKIES_FILE` | – | Optional fallback **server-side** path to a cookies file you are authorized to use. You can also upload or paste Netscape cookies in **Settings → YouTube cookies**; app-saved cookies live in `STORAGE_DIR`, take priority over this path and apply immediately without a restart. Never commit cookies. Not a workaround for bot checks or access controls. |
| `ALLOW_DIRECT_URL` | `true` | Allow direct MP4/HLS URL imports. |
| `ALLOW_PRIVATE_MEDIA_URLS` | `false` | Keep `false` on public deployments to block SSRF to private networks. |
| `AI_PROVIDER` | `auto` | AI text provider: `auto` uses `AI_BASE_URL`/`AI_API_KEY` if set, otherwise a bundled local model, otherwise local Ollama; `local`, `ollama`, `openai` or `off`. |
| `AI_BASE_URL` | – | Ollama root URL (no `/v1`), or an OpenAI-compatible base URL ending in `/v1`. |
| `AI_API_KEY` | – | Server-side key for an OpenAI-compatible text provider. Never sent to the browser. |
| `AI_MODEL` | auto | Chat model name. Empty auto-picks an installed Ollama model; OpenAI defaults to `gpt-4o-mini`. |
| `AI_TIMEOUT_SECONDS` | `240` | Timeout for one AI text-model request. |
| `AI_MAX_ANALYZE_MINUTES` | `30` | Longest range sent for highlight analysis in one request (2–240). |
| `AI_CAPTION_LANG` | `en` | Default language requested from YouTube captions and transcription. |
| `AI_TRANSCRIBE_BASE_URL` | – | Optional Whisper-compatible transcription base URL (for example `https://api.openai.com/v1` or a local faster-whisper server). Overrides the built-in Whisper when set. |
| `AI_TRANSCRIBE_API_KEY` | – | Key for the transcription endpoint. With only this set (no base URL), requests target OpenAI. |
| `AI_TRANSCRIBE_MODEL` | `whisper-1` | Transcription model name. |
| `AI_TRANSCRIBE_TIMEOUT_MINUTES` | `10` | Timeout for one transcription request (including built-in Whisper). |
| `LOCAL_LLM_SERVER_PATH` | auto in portable | Path to bundled `bin\llama\llama-server.exe`; the portable launcher sets it automatically. |
| `LOCAL_LLM_MODEL_PATH` | auto in portable | Path to bundled `models\qwen2.5-1.5b-instruct-q4_k_m.gguf`; must be set with the server path for built-in AI outside the portable app. |
| `LOCAL_LLM_MODEL_NAME` | `qwen2.5-1.5b-instruct` | Model alias exposed by the bundled llama.cpp server. |
| `LOCAL_LLM_CONTEXT_SIZE` | `16384` | Context window for the built-in local model. |
| `LOCAL_LLM_THREADS` | `0` | CPU threads for the built-in model (`0` = llama.cpp auto). |
| `LOCAL_LLM_STARTUP_TIMEOUT_SECONDS` | `90` | How long to wait for the built-in model to load. |
| `WHISPER_CLI_PATH` | auto in portable | Path to bundled `bin\whisper\whisper-cli.exe`; the portable launcher sets it automatically. |
| `WHISPER_MODEL_PATH` | auto in portable | Path to bundled `models\ggml-base.bin`; the portable launcher sets it automatically. |
| `WHISPER_THREADS` | `0` | CPU threads for built-in Whisper (`0` = half of logical CPUs, capped at 8). |
| `CAPTION_FONT` | `DejaVu Sans` (Linux) / `Arial` (Windows) | Font used for captions and subtitles; must exist on the host. |
| `BASIC_AUTH_USER` / `BASIC_AUTH_PASS` | – | Optional HTTP Basic auth for the whole app (health check stays public). |
| `RATE_LIMIT_DISABLED` | `false` | Only set `true` for tests/local development. |

No API keys, cookies, tokens or credentials are included in this repository. `.gitignore` excludes `.env`, cookie files, `storage/`, `node_modules/` and build output.

## AI assistant

ClipForge's editor can rank highlight moments and generate SRT captions. The portable Windows bundle includes local CPU models (`llama.cpp` + Qwen2.5 1.5B for highlights, `whisper.cpp` + Whisper base for captions), so both features work immediately with no account, key, install or internet connection for the models.

In a source checkout or server deployment (for example Render) these helpers are optional: configure an Ollama / OpenAI-compatible text provider and/or a Whisper-compatible transcription service, or rely on the built-in fallbacks — transcript-based highlight heuristics, YouTube captions via yt-dlp, and uploaded `.srt` files.

### Transcript sources

1. **Built-in Whisper (portable default)** — the bundled `whisper-cli.exe` + `ggml-base.bin` transcribe the extracted clip audio locally. Long Whisper segments are split into shorter readable caption cues with proportional timing. In a source checkout or server deployment, point `WHISPER_CLI_PATH` / `WHISPER_MODEL_PATH` at your own copies to use local Whisper there; `AI_TRANSCRIBE_BASE_URL` takes precedence everywhere, and in the portable app replace the files in `bin\whisper\` / `models\` to customize the bundled engine.
2. **SRT in the editor** — when Subtitles (.srt) is active with valid cues, highlight analysis uses those cues (treated as relative to the clip start).
3. **YouTube captions** — for YouTube sources, yt-dlp fetches manual captions first, then auto-generated captions in `AI_CAPTION_LANG`. It uses app-saved cookies from Settings → YouTube cookies first, then `YTDLP_COOKIES_FILE`, and still surfaces bot-check, private, age and membership errors instead of bypassing them. If YouTube rate-limits caption downloads (HTTP 429) or captions cannot be fetched, highlight analysis and automatic captions fall back to audio transcription (built-in Whisper when available) so they keep working without manual setup.
4. **Whisper-compatible transcription** — for uploads, Kick recordings, direct URLs, or YouTube videos without captions. Set `AI_TRANSCRIBE_BASE_URL` (for example `https://api.openai.com/v1` or a local faster-whisper/Whisper server), `AI_TRANSCRIBE_API_KEY`, and optionally `AI_TRANSCRIBE_MODEL` (default `whisper-1`). ClipForge extracts the selected range as 16 kHz mono audio with FFmpeg and sends `POST {base}/audio/transcriptions`. `verbose_json` is requested first with an automatic `srt` retry. For the official OpenAI endpoint, `AI_API_KEY` is reused when no transcription key is set, and with only `AI_TRANSCRIBE_API_KEY` set (no base URL) requests target `https://api.openai.com/v1`. An explicit `AI_TRANSCRIBE_BASE_URL` takes precedence over built-in Whisper.

### Text model (highlight ranking)

- **Built-in local model (portable default):** `ClipForge.exe` detects `bin\llama\llama-server.exe` and `models\qwen2.5-1.5b-instruct-q4_k_m.gguf` and starts the CPU server on demand at a random loopback port, with a 16384-token context and JSON response format. The server stops with ClipForge. It needs no network, GPU or API key; on a CPU the first request can take 10–60 seconds, later requests are faster. In a source checkout or server deployment, set `LOCAL_LLM_SERVER_PATH` + `LOCAL_LLM_MODEL_PATH` (plus optional `LOCAL_LLM_CONTEXT_SIZE`, `LOCAL_LLM_THREADS`, `LOCAL_LLM_STARTUP_TIMEOUT_SECONDS`) to use your own llama.cpp build/model, or set `AI_PROVIDER=local` in `.env` to require it. In the portable app the bundled paths and files are used; replace the files in `bin\llama\` / `models\` to customize them.
- **Local Ollama:** run Ollama and `ollama pull qwen3.5:4b` (any chat model works; ClipForge picks an installed model when `AI_MODEL` is empty). Set `AI_PROVIDER=ollama`; with `AI_PROVIDER=auto` and no hosted endpoint/bundled model, ClipForge probes `http://127.0.0.1:11434/api/tags`. Native `/api/chat` is called with `think:false` and a JSON format; if an endpoint rejects `think`, it retries without it. CPU-only Ollama models can be slow — lower `AI_MAX_ANALYZE_MINUTES` or raise `AI_TIMEOUT_SECONDS` (default 240).
- **Remote Ollama:** set `AI_PROVIDER=ollama`, `AI_BASE_URL=http://host:11434`, and optionally `AI_MODEL`.
- **OpenAI or any OpenAI-compatible API:** set `AI_PROVIDER=openai` (or `auto`), `AI_BASE_URL` (for example `https://api.openai.com/v1`, OpenRouter, Groq, LM Studio, vLLM), `AI_API_KEY`, and `AI_MODEL`. Keys are read only by the server and are never returned by status endpoints or included in the client bundle. For Ollama's own OpenAI-compatible `/v1` endpoint, prefer `AI_PROVIDER=ollama` with `AI_BASE_URL` and `AI_MODEL`. A configured `AI_BASE_URL`/`AI_API_KEY` takes precedence over the built-in portable model in `auto` mode.
- **Turn it off:** `AI_PROVIDER=off`.

In the editor, **Find highlights** analyzes the whole video or the selected range. The server caps analysis at `AI_MAX_ANALYZE_MINUTES` and 24,000 transcript characters per request, ranks up to 6 moments, clamps suggestions to the analyzed range, and returns a title, opening hook, short reason and 1–100 score. **Use clip** loads a suggestion into the timeline. If the model is unavailable, times out, or returns unusable JSON, ClipForge falls back to transcript-based heuristic picks (hook keywords, pacing, sentence flow) and explains why in the response note.

**Generate captions** runs on the current clip range, uses YouTube captions or built-in/configured transcription, shifts cue times so the SRT starts at `00:00`, clamps cues to the clip and `MAX_CLIP_SECONDS`, and loads the result into Subtitles (.srt) where it can be edited before rendering. AI highlight analysis and automatic captions are unavailable for live captures; use the VOD or an upload. Settings shows live AI status (text model, transcription, yt-dlp captions) and diagnostics include AI rows. `/api/ai/*` requests share a 30/minute per-IP rate limit. On Render (datacenter IPs), YouTube caption requests can still hit the platform bot check — configure a hosted transcription endpoint for uploaded recordings there.

## How to upload to GitHub

> **Never upload `node_modules/`, `storage/`, `.env`, or cookie files.** The included `.gitignore` already excludes them. The repository is small once those are excluded. Dotfiles matter: `.github/`, `.devcontainer/`, `.gitattributes`, `.gitignore`, `.dockerignore` and `.env.example` must be included (Git or GitHub Desktop handles this automatically; the GitHub website uploader can silently skip hidden folders).

### With Git (recommended)

1. Create an empty repository on GitHub (for example `clipforge`). Do not add a README or `.gitignore` there.
2. From this folder:

```bash
git init
git add .
git commit -m "Initial commit: ClipForge"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/clipforge.git
git push -u origin main
```

If you use GitHub CLI, `gh repo create clipforge --public --source=. --remote=origin --push` does all of it.

### With GitHub Desktop

1. **File → Add local repository** → choose this folder → **Create repository**.
2. Review the file list: none of `node_modules`, `storage`, `.env` should appear.
3. **Publish repository** to your account.

### With the GitHub website

Create a repository, then use **Add file → Upload files** and drag in the project files and folders (excluding `node_modules`, `storage`, `.env`, `client/dist`, `server/dist`). Remember that `.github/`, `.devcontainer/`, `.gitattributes`, `.env.example`, `.gitignore` and `.dockerignore` are dotfiles — they must be included because the CI workflows, Render deploy and Docker builds rely on them. Uploading via Git or GitHub Desktop is safer because it preserves every dotfile automatically.

Once pushed, open the **Actions** tab: the `CI` workflow runs typecheck, build, an FFmpeg smoke test and SPA checks automatically.

## How to deploy from GitHub

ClipForge needs a long-running **Node.js process with FFmpeg** and persistent disk for files. GitHub hosts the code, CI and container image registry — it does not run a Node/FFmpeg server through GitHub Pages. Choose one of the following:

| Option | What runs | Public URL | Best for |
| --- | --- | --- | --- |
| **A. Render Blueprint** | Docker web service built from your GitHub repo | `https://<name>.onrender.com` | Easiest real deployment |
| **B. GHCR image** | GitHub Actions builds the image; you run it on any container host/VPS | Your host | Full control and persistence |
| **C. Codespaces** | Full stack inside a GitHub Codespace | Private forwarded port | Preview/testing straight from GitHub |

### Option A — Render Blueprint (recommended public URL)

The repository contains [`render.yaml`](render.yaml), which tells Render to build the included [`Dockerfile`](Dockerfile) and health-check `/api/health`.

1. Push the repo to GitHub (see above).
2. Sign in at <https://render.com> with your GitHub account.
3. Click **New + → Blueprint**.
4. Connect your GitHub account and select the `clipforge` repository. Render reads `render.yaml`.
5. Give the service a name (the blueprint uses `clipforge`) and click **Apply** — the blueprint has no secrets or required prompts, so it deploys immediately.
6. Optional settings can be added later in the service's **Environment** tab, for example:
   - `YOUTUBE_API_KEY` — official YouTube Data API v3 key for reliable metadata
   - `BASIC_AUTH_USER` + `BASIC_AUTH_PASS` — set **both** to protect your deployment with HTTP Basic auth (only use over HTTPS; Render provides HTTPS automatically)
   - `MAX_CONCURRENT_JOBS`, `MAX_CLIP_SECONDS`, `YOUTUBE_MEDIA_MODE` — tuning and limits
7. Wait for the first Docker build and health check to pass, then open the `https://<your-service>.onrender.com` URL.

What happens on Render:

- The image installs FFmpeg, ffprobe, yt-dlp, DejaVu fonts and gosu, builds the client + server, and serves everything from one container on Render's `$PORT`.
- **YouTube & Kick cloud-IP limits:** Render uses datacenter IPs. YouTube usually answers yt-dlp with a "confirm you're not a bot" check, and Kick's Cloudflare protection often returns HTTP 403 for page requests. Those are platform-side blocks that ClipForge does not bypass. On Render you can still preview YouTube through the official player and upload your own recordings to render clips. For direct YouTube/Kick link clipping, run ClipForge on your own PC — see [Platform notes](#platform-notes-youtube--kick). Upgrading the Render plan does not change the IP and will not lift these blocks.
- **Free plan caveat:** storage is ephemeral, so uploads and exports disappear when the service restarts or spins down, and free services sleep after inactivity (the first visit may take ~30–60 seconds to wake). Free instances also have limited CPU/RAM, so long renders can be interrupted — keep the page open while rendering and prefer short clips or medium quality. For persistent exports, upgrade the instance (for example by choosing a paid instance type in the dashboard or changing `plan` in `render.yaml`) and uncomment the `disk:` block in `render.yaml` (mount path `/data`).
- Small instances have limited RAM. If large clips fail with memory/OOM errors, lower `MAX_CONCURRENT_JOBS` to `1` and reduce `MAX_CLIP_SECONDS` in the Render dashboard's environment variables.
- Render redeploys automatically whenever you push to `main`.

### Option B — GitHub Actions builds the image, you run it anywhere

The [`Publish container image to GHCR`](.github/workflows/docker-publish.yml) workflow runs on every push to `main` and on `v*` tags. It builds the Docker image and pushes it to the **GitHub Container Registry**:

```
ghcr.io/<your-github-username>/clipforge:latest
```

> GHCR image names are always lowercase. The workflow lowercases the repository owner automatically, so use the lowercase form in commands even if your GitHub username contains uppercase letters.

1. Push to `main` and wait for the workflow to finish (Actions tab → **Publish container image to GHCR**).
2. Make the package accessible: GitHub → your profile/packages → `clipforge` → **Package settings** → change visibility to **Public**, or log in on your server with a PAT that has `read:packages`.
3. Run it on any Docker host (VPS, Fly.io, Railway, Northflank, etc.):

```bash
docker login ghcr.io -u <YOUR_GITHUB_USERNAME>     # skip if package is public
docker run -d --name clipforge \
  -p 8787:8787 \
  -v clipforge-data:/data \
  -e NODE_ENV=production \
  -e TRUST_PROXY=true \
  -e BASIC_AUTH_USER=admin \
  -e BASIC_AUTH_PASS='change-me-to-something-strong' \
  --restart unless-stopped \
  ghcr.io/<your-github-username>/clipforge:latest
```

Put it behind HTTPS (Caddy, Nginx, Cloudflare Tunnel or your host's load balancer). Uploads/exports persist in the `clipforge-data` volume. Only enable Basic auth over HTTPS, and add `YOUTUBE_API_KEY` etc. as `-e` flags if needed. To update later, push to `main` and re-run `docker pull` + restart, or use a watchtower-style updater.

### Option C — GitHub Codespaces (full-stack preview inside GitHub)

This repository includes [`.devcontainer/devcontainer.json`](.devcontainer/devcontainer.json). It installs FFmpeg, yt-dlp and npm dependencies, then starts `npm run dev`.

1. On your GitHub repo, click **Code → Codespaces → Create codespace on main**.
2. Wait for setup to finish; the **ClipForge UI** port `5173` opens automatically (or open the Ports tab and click the forwarded address for `5173`).
3. To share the preview, right-click port `5173` in the Ports tab → **Port Visibility → Public**. The Vite dev server proxies `/api` to the API server on port `8787`.

Codespaces is meant for development and demos, not permanent production hosting: the environment stops when idle and everything not committed is lost.

### Why not GitHub Pages?

GitHub Pages only serves static files. ClipForge's YouTube/Kick resolution, FFmpeg rendering, uploads and persistent exports require a Node.js server with FFmpeg — they cannot run in a static page. Use Option A or B for a working public deployment; GitHub still hosts your source, CI, container images and (optionally) Codespaces.

## Docker

```bash
docker compose up --build
# open http://localhost:8787
```

Or without Compose:

```bash
docker build -t clipforge .
docker run -d --name clipforge -p 8787:8787 -v clipforge-data:/data clipforge
```

The image is multi-stage:

- **build**: `npm ci`, `npm run build`, `npm prune --omit=dev`
- **runtime**: Debian slim + Node 22 + FFmpeg + Python/yt-dlp + fonts; starts as root only long enough for `docker-entrypoint.sh` to fix `/data` ownership, then drops to the unprivileged `node` user via `gosu`.

Pass optional settings with `-e` or a Compose environment block. `YOUTUBE_API_KEY`, `BASIC_AUTH_*` and `YTDLP_COOKIES_FILE` are never baked into the image. If you use a cookies file, mount it read-only (e.g. `-v /secure/cookies.txt:/run/secrets/ytdlp-cookies.txt:ro -e YTDLP_COOKIES_FILE=/run/secrets/ytdlp-cookies.txt`).

## API reference

All errors use `{ "error": { "code", "message", "hint?" } }`.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness plus FFmpeg/ffprobe availability (public even with Basic auth). |
| `GET` | `/api/system/status` | Tools, YouTube/Kick config, limits, storage usage. |
| `POST` | `/api/system/diagnostics` | Runs live checks for ffmpeg, ffprobe, yt-dlp, storage, libass, YouTube, Kick. |
| `POST` | `/api/system/cleanup` | Removes expired sources and clips. |
| `GET` | `/api/stats` | Counts, sizes, durations and storage info. |
| `POST` | `/api/sources/resolve` | `{ url }` → `{ kind: "source", source }` or `{ kind: "channel", channel, vods }`. |
| `POST` | `/api/sources/kick-live` | `{ slug }` → starts a live capture source (201). |
| `POST` | `/api/sources/upload` | Multipart `file` upload (201) with FFprobe probing. |
| `GET` | `/api/sources` | List cached sources. |
| `GET` | `/api/sources/:id` | Single source. |
| `GET` | `/api/sources/:id/media` | Serves an uploaded file or redirects to HLS media. |
| `GET` | `/api/sources/:id/poster` | Poster image. |
| `DELETE` | `/api/sources/:id` | Delete a source (409 if used by an active job). |
| `DELETE` | `/api/sources` | Delete all sources except those used by active jobs. |
| `POST` | `/api/clips` | Create a render job (202 `{ job, deduplicated }`). |
| `GET` | `/api/clips` | List completed exports, newest first. |
| `GET` | `/api/clips/:id/download` | Download the MP4 as an attachment. |
| `GET` | `/api/clips/:id/poster` | Clip poster. |
| `DELETE` | `/api/clips/:id` | Delete an export. |
| `DELETE` | `/api/clips` | Delete all exports. |
| `GET` | `/api/jobs` | Recent jobs (`?active=1` for queued/running only). |
| `GET` | `/api/jobs/:id` | Poll job status, progress stage, result or error. |
| `POST` | `/api/jobs/:id/cancel` | Cancel a queued/running job. |
| `GET` | `/api/ai/status` | AI provider status: text model, transcription, yt-dlp YouTube captions and limits. |
| `POST` | `/api/ai/highlights` | `{ sourceId, start?, end?, srt?, maxSuggestions? }` → ranked highlight suggestions with AI or heuristic fallback. |
| `POST` | `/api/ai/subtitles` | `{ sourceId, start?, end?, language? }` → clip-relative SRT `{ srt, cueCount, source, language, duration }`. |

`POST /api/clips` payload:

```json
{
  "sourceId": "uuid",
  "start": 42.2,
  "end": 78.0,
  "aspect": "9:16",
  "quality": "high",
  "zoom": 1.4,
  "offsetX": 0.58,
  "offsetY": 0.42,
  "caption": {
    "enabled": true,
    "text": "THIS CHANGED EVERYTHING",
    "position": "bottom",
    "fontSize": 72,
    "color": "#ffffff",
    "background": true
  },
  "srt": "1\n00:00:00,500 --> 00:00:02,000\nSubtitle line\n",
  "title": "My clip"
}
```

- `aspect`: `9:16` (1080×1920 high), `16:9` (1920×1080 high) or `1:1` (1080×1080 high); `quality`: `high` / `medium` / `low`.
- `zoom`: `1`–`4`; `offsetX` / `offsetY`: `0`–`1` (crop centre, `0.5` is centred).
- For live sources, send `liveCaptureSeconds` (5–300; the server records that many seconds in real time). `start`/`end` are still required by the schema; use `start: 0, end: liveCaptureSeconds`.

`POST /api/ai/highlights` returns `{ suggestions: [{ id, start, end, duration, title, hook, reason, score, source }], mode: "ai" | "heuristic", provider?, model?, analyzed: { start, end, truncated }, note? }`. Suggestion times are absolute source seconds; an `srt` body field is treated as relative to `start`.

`POST /api/ai/subtitles` returns `{ srt, cueCount, source: "youtube" | "transcription", language, duration }` with cue timestamps shifted so the clip range starts at `00:00`.

## Platform notes: YouTube & Kick

ClipForge is built for creators clipping **their own streams, content they have permission to reuse, and publicly accessible media**. It does not bypass DRM, paywalls, logins, memberships or access controls.

### YouTube

- Resolution accepts `youtube.com/watch?v=…`, `youtu.be/…`, `/shorts/…`, `/live/…` and `/embed/…`.
- Metadata order: official YouTube Data API v3 (when `YOUTUBE_API_KEY` is set) → yt-dlp → public oEmbed. No API key is required.
- Preview always uses the official YouTube IFrame player (`https://www.youtube.com/embed/…`). If the uploader disables embedding or the video is unavailable, the server returns a clear error telling you so.
- Exports are downloaded by yt-dlp in `YOUTUBE_MEDIA_MODE=auto`. On datacenter/cloud IPs (including Render), YouTube typically asks yt-dlp to "confirm you're not a bot". ClipForge never works around that check. When it happens:
  - the video stays preview-only in the editor (the official YouTube player still works);
  - upload a recording you own through **Import → Upload** to render clips on that host;
  - or run ClipForge on your own PC/home connection, where direct clipping of public YouTube videos works.
- `YOUTUBE_API_KEY` improves metadata reliability (title, thumbnail, duration) and does not bypass the media check. `YOUTUBE_MEDIA_MODE=off` disables server-side YouTube media downloads entirely while keeping metadata and upload/import flows.
- ClipForge passes its own Node runtime to yt-dlp (`--js-runtimes node:…`) so YouTube's JavaScript challenges can be solved; without it, authenticated/cookie requests can return storyboard-only formats and fail with "Requested format is not available" or "No compatible MP4 format". Updates to YouTube cookies in **Settings → YouTube cookies** apply to new requests immediately.
- If YouTube rate-limits caption downloads (HTTP 429), ClipForge automatically extracts audio and transcribes it with bundled Whisper (or a configured transcription provider) for highlights and generated captions.

### Kick

- Kick resolution accepts `kick.com/<channel>`, `kick.com/<channel>/videos` and `kick.com/<channel>/videos/<uuid>`.
- Channel pages show live status, follower/viewer info and up to 30 recent public VODs from Kick's public web endpoints.
- VODs are probed and clipped directly from their HLS playlists; previews use `hls.js`.
- `POST /api/sources/kick-live` records the next N seconds of a live HLS stream in real time and then renders it like any other clip.
- Kick's web endpoints are unofficial and can change, rate-limit, or return HTTP 403 to datacenter IPs (including Render) via Cloudflare. When that happens, upload your own recording or run ClipForge on your own PC; **Import → From URL** works with any public direct HLS/MP4 link that is not tied to a browser session. Clip links (`kick.com/.../clips/...`) are intentionally rejected with guidance to use a VOD or channel link.

## Limits, cleanup and safety

- **Validation everywhere**: zod schemas on the server, URL parsing with scheme checks, upload extension checks, `start < end`, duration vs. source length, clip length, aspect, zoom, crop offsets, caption colour/size and SRT size limits.
- **SSRF protection**: direct URL imports and remote probes resolve DNS and block private/loopback/link-local addresses unless `ALLOW_PRIVATE_MEDIA_URLS=true` is explicitly set.
- **Rate limits** (per IP, in-memory): global API 1200/min, resolve 40/min, uploads 20 per 10 minutes, renders 30/min, diagnostics 6/min, AI 30/min.
- **Queue**: up to `MAX_CONCURRENT_JOBS` renders run at once; duplicates of an active render (same source, cut, format, crop, captions and title) are deduplicated to the same job.
- **AI safety**: AI providers are optional and server-side only. Suggestion ranges are validated and clamped to the analyzed window, transcript timestamps come only from the supplied SRT, YouTube captions or transcription, and provider failures fall back to heuristics with a clear note. Prompts never include server secrets.
- **Failures**: FFmpeg/yt-dlp errors become friendly messages with a `hint` and code; temp job folders are deleted in `finally`; canceled jobs are aborted and never produce exports.
- **Cleanup**: temp files older than 2 hours, stale sources after `SOURCE_TTL_HOURS`, and old clips after `CLIP_TTL_DAYS` (if non-zero) are removed on a schedule and at startup. Settings → Maintenance can trigger cleanup or wipe cached data manually.
- **Security headers**: Helmet with a production CSP that allows only self, YouTube IFrame, Google Fonts and HTTPS media/thumbnails; no secrets or server paths are returned in API payloads.
- **Basic auth** is optional but recommended on public deployments (`BASIC_AUTH_USER` + `BASIC_AUTH_PASS`).

## Testing

```bash
npm run typecheck   # server + client TypeScript checks
npm run build       # builds client and server

# with a production server running on http://localhost:8787:
npm run smoke       # uploads a generated FFmpeg sample, renders a 9:16 captioned clip, verifies with ffprobe, deletes test data
```

The GitHub **CI** workflow runs typecheck, build, starts the production server, runs the smoke test and checks SPA fallback routing. The smoke test needs `ffmpeg` and `ffprobe`; it uses only synthetic media and no platform credentials.

## Project structure

```
.
├── .devcontainer/devcontainer.json    # Codespaces / dev container (FFmpeg + yt-dlp + npm)
├── .github/workflows/
│   ├── ci.yml                         # typecheck, build, smoke test, SPA check
│   ├── docker-publish.yml             # build + push image to GHCR
│   └── portable-windows.yml           # build ClipForge-Portable-win64.zip artifact
├── .gitattributes                     # LF line endings for the entrypoint and CI
├── client/
│   ├── public/favicon.svg
│   ├── index.html
│   ├── tailwind.config.js
│   └── src/
│       ├── App.tsx, main.tsx, index.css
│       ├── components/                # AppShell, VideoStage, Timeline, SourceCard, JobCard, ui primitives
│       ├── context/                   # Toast + Library (prefs, polling, data refresh)
│       ├── lib/                       # api client, crop math, time formatting, SRT parsing, shared types
│       └── pages/                     # Landing, Dashboard, YouTube, Kick, Import, Editor, Exports, Settings, NotFound
├── server/
│   └── src/
│       ├── app.ts, index.ts, config.ts, types.ts
│       ├── lib/                       # errors, exec, http, logger, net/SSRF, rateLimit, urls, zod schemas
│       ├── routes/                    # sources, jobs/clips, system, ai
│       └── services/                  # ffmpeg, jobs queue, sources, youtube, kick, clips, storage, system, ai
├── scripts/
│   ├── smoke-test.mjs
│   ├── build-desktop.ps1              # compile the Windows launcher with csc.exe
│   └── build-portable.ps1             # bundle launcher + Node + FFmpeg + yt-dlp + app
├── desktop/                           # Windows launcher (C# WinForms, tray icon, bundled-tool support)
├── Dockerfile
├── docker-entrypoint.sh
├── docker-compose.yml
├── render.yaml
├── .env.example
├── package.json                       # npm workspaces + concurrently dev script
└── README.md
```

## License

MIT — see [LICENSE](LICENSE). You are responsible for ensuring you have the rights and permissions to clip and redistribute any content you process with ClipForge, and for complying with the terms of service of the platforms you use.
