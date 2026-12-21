param(
  [string]$CacheDir = (Join-Path $env:TEMP 'clipforge-portable-cache'),
  [switch]$SkipZip,
  [string]$FfmpegDir = $env:CLIPFORGE_FFMPEG_DIR,
  [string]$YtDlpExe = $env:CLIPFORGE_YTDLP_EXE,
  [string]$WhisperZip = $env:CLIPFORGE_WHISPER_ZIP,
  [string]$LlamaZip = $env:CLIPFORGE_LLAMA_ZIP,
  [string]$WhisperModelFile = $env:CLIPFORGE_WHISPER_MODEL,
  [string]$LlmModelFile = $env:CLIPFORGE_LLM_MODEL
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$outRoot = Join-Path $root 'dist-portable'
$appName = 'ClipForge-Portable'
$appDir = Join-Path $outRoot $appName
$zipPath = Join-Path $outRoot ($appName + '-win64.zip')

$serverEntry = Join-Path $root 'server\dist\index.js'
$clientEntry = Join-Path $root 'client\dist\index.html'
$launcher = Join-Path $root 'ClipForge.exe'

foreach ($required in @($serverEntry, $clientEntry, $launcher)) {
  if (-not (Test-Path $required)) {
    throw "Missing build output: $required`nRun 'npm run build' and 'npm run desktop:build' first."
  }
}

New-Item -ItemType Directory -Force -Path $CacheDir, $outRoot | Out-Null

function Get-CachedFile {
  param([string]$Url, [string]$Path, [string]$Label)
  if (Test-Path $Path) {
    if ((Get-Item $Path).Length -gt 0) {
      Write-Host "Using cached $Label"
      return
    }
    Remove-Item $Path -Force -ErrorAction SilentlyContinue
  }
  Write-Host "Downloading $Label..."
  $partial = $Path + '.part'
  $httpFailures = 0
  for ($attempt = 1; $attempt -le 40; $attempt++) {
    $curlArgs = @('-L', '--fail', '--silent', '--show-error', '--connect-timeout', '20', '--max-time', '900')
    if ((Test-Path $partial) -and ((Get-Item $partial).Length -gt 0)) {
      $curlArgs += @('-C', '-')
    }
    $curlArgs += @('-o', $partial, $Url)
    & curl.exe @curlArgs
    $code = $LASTEXITCODE
    if ($code -eq 0) {
      Move-Item -Force $partial $Path
      Write-Host ("  downloaded {0} ({1:N1} MB)" -f $Label, ((Get-Item $Path).Length / 1MB))
      return
    }
    if ($code -eq 33) {
      # Server did not accept the resume range; start over.
      Remove-Item $partial -Force -ErrorAction SilentlyContinue
      continue
    }
    if ($code -eq 22) {
      $httpFailures++
      if ($httpFailures -ge 3) {
        Remove-Item $partial -Force -ErrorAction SilentlyContinue
        throw "Failed to download $Label from $Url (HTTP error)."
      }
      Start-Sleep -Seconds 3
      continue
    }
    Start-Sleep -Seconds 2
  }
  throw "Failed to download $Label from $Url after several attempts."
}

# Run a tool and capture stdout + stderr without Windows PowerShell turning
# native stderr lines (help/version output) into terminating errors.
function Invoke-NativeText {
  param([string]$FilePath, [string]$Arguments)
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $FilePath
  $psi.Arguments = $Arguments
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  [void]$proc.Start()
  $outTask = $proc.StandardOutput.ReadToEndAsync()
  $errTask = $proc.StandardError.ReadToEndAsync()
  $proc.WaitForExit()
  return [pscustomobject]@{
    Code = $proc.ExitCode
    Output = (($outTask.Result + "`n" + $errTask.Result).Trim())
  }
}

# --- Downloads (cached between builds) -------------------------------------
$index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -TimeoutSec 30
$nodeRelease = $index | Where-Object { $_.lts -and $_.version -like 'v22.*' } | Select-Object -First 1
if (-not $nodeRelease) { throw 'Could not determine the latest Node.js 22 LTS release.' }
$nodeVersion = $nodeRelease.version
$nodeZip = Join-Path $CacheDir ("node-$nodeVersion-win-x64.zip")
Get-CachedFile -Url ("https://nodejs.org/dist/$nodeVersion/node-$nodeVersion-win-x64.zip") -Path $nodeZip -Label "Node.js $nodeVersion"

$localFfmpeg = $false
if ($FfmpegDir) {
  if (-not (Test-Path (Join-Path $FfmpegDir 'ffmpeg.exe')) -or -not (Test-Path (Join-Path $FfmpegDir 'ffprobe.exe'))) {
    throw "FfmpegDir must contain ffmpeg.exe and ffprobe.exe: $FfmpegDir"
  }
  Write-Host "Using local FFmpeg from $FfmpegDir"
  $localFfmpeg = $true
} else {
  $ffZip = Join-Path $CacheDir 'ffmpeg-release-essentials.zip'
  Get-CachedFile -Url 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' -Path $ffZip -Label 'FFmpeg release essentials build'
}

if ($YtDlpExe) {
  if (-not (Test-Path $YtDlpExe)) { throw "YtDlpExe not found: $YtDlpExe" }
  Write-Host "Using local yt-dlp from $YtDlpExe"
  $ytdlpCache = $YtDlpExe
} else {
  $ytdlpCache = Join-Path $CacheDir 'yt-dlp.exe'
  Get-CachedFile -Url 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -Path $ytdlpCache -Label 'yt-dlp.exe'
}

# --- Built-in local AI (CPU-only llama.cpp + whisper.cpp) ------------------
# Pinned builds from the upstream ggml-org projects. Models are Apache-2.0
# (Qwen2.5) and MIT (OpenAI Whisper ggml conversion).
if ($WhisperZip) {
  if (-not (Test-Path $WhisperZip)) { throw "WhisperZip not found: $WhisperZip" }
  Write-Host "Using local whisper.cpp build from $WhisperZip"
  $whisperZipCache = $WhisperZip
} else {
  $whisperZipCache = Join-Path $CacheDir 'whisper-b5907-bin-x64.zip'
  Get-CachedFile -Url 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip' -Path $whisperZipCache -Label 'whisper.cpp Windows x64 build'
}

if ($LlamaZip) {
  if (-not (Test-Path $LlamaZip)) { throw "LlamaZip not found: $LlamaZip" }
  Write-Host "Using local llama.cpp build from $LlamaZip"
  $llamaZipCache = $LlamaZip
} else {
  $llamaZipCache = Join-Path $CacheDir 'llama-b13525-bin-win-cpu-x64.zip'
  Get-CachedFile -Url 'https://github.com/ggml-org/llama.cpp/releases/download/b13525/llama-b13525-bin-win-cpu-x64.zip' -Path $llamaZipCache -Label 'llama.cpp CPU x64 build'
}

if ($WhisperModelFile) {
  if (-not (Test-Path $WhisperModelFile)) { throw "WhisperModelFile not found: $WhisperModelFile" }
  Write-Host "Using local Whisper model from $WhisperModelFile"
  $whisperModelCache = $WhisperModelFile
} else {
  $whisperModelCache = Join-Path $CacheDir 'ggml-base.bin'
  Get-CachedFile -Url 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin' -Path $whisperModelCache -Label 'Whisper base model'
}

if ($LlmModelFile) {
  if (-not (Test-Path $LlmModelFile)) { throw "LlmModelFile not found: $LlmModelFile" }
  Write-Host "Using local Qwen model from $LlmModelFile"
  $llmModelCache = $LlmModelFile
} else {
  $llmModelCache = Join-Path $CacheDir 'qwen2.5-1.5b-instruct-q4_k_m.gguf'
  Get-CachedFile -Url 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/91cad51170dc346986eccefdc2dd33a9da36ead9/qwen2.5-1.5b-instruct-q4_k_m.gguf' -Path $llmModelCache -Label 'Qwen2.5 1.5B Instruct model'
}

# --- Stage the portable app ------------------------------------------------
if (Test-Path $appDir) { Remove-Item -Recurse -Force $appDir }
$extractDir = Join-Path $outRoot '_extract'
if (Test-Path $extractDir) { Remove-Item -Recurse -Force $extractDir }

New-Item -ItemType Directory -Force -Path $appDir, $extractDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $appDir 'runtime'), (Join-Path $appDir 'bin'), (Join-Path $appDir 'models'), (Join-Path $appDir 'server'), (Join-Path $appDir 'client'), (Join-Path $appDir 'storage'), (Join-Path $appDir 'logs') | Out-Null

# Node.js runtime
$nodeExtract = Join-Path $extractDir 'node'
Expand-Archive -LiteralPath $nodeZip -DestinationPath $nodeExtract -Force
$nodeExe = Get-ChildItem -Path $nodeExtract -Recurse -Filter 'node.exe' | Select-Object -First 1
if (-not $nodeExe) { throw 'node.exe was not found inside the Node.js archive.' }
Copy-Item $nodeExe.FullName (Join-Path $appDir 'runtime\node.exe')

# FFmpeg + ffprobe (+ any shared DLLs if a local shared build is supplied)
if ($localFfmpeg) {
  Copy-Item (Join-Path $FfmpegDir 'ffmpeg.exe') (Join-Path $appDir 'bin\ffmpeg.exe')
  Copy-Item (Join-Path $FfmpegDir 'ffprobe.exe') (Join-Path $appDir 'bin\ffprobe.exe')
  Get-ChildItem -Path $FfmpegDir -Filter '*.dll' -ErrorAction SilentlyContinue | ForEach-Object {
    Copy-Item $_.FullName (Join-Path $appDir 'bin')
  }
} else {
  $ffExtract = Join-Path $extractDir 'ffmpeg'
  Expand-Archive -LiteralPath $ffZip -DestinationPath $ffExtract -Force
  $ffmpegExe = Get-ChildItem -Path $ffExtract -Recurse -Filter 'ffmpeg.exe' | Select-Object -First 1
  $ffprobeExe = Get-ChildItem -Path $ffExtract -Recurse -Filter 'ffprobe.exe' | Select-Object -First 1
  if (-not $ffmpegExe -or -not $ffprobeExe) { throw 'ffmpeg.exe / ffprobe.exe were not found inside the FFmpeg archive.' }
  $ffBinDir = $ffmpegExe.Directory.FullName
  Copy-Item $ffmpegExe.FullName (Join-Path $appDir 'bin\ffmpeg.exe')
  Copy-Item $ffprobeExe.FullName (Join-Path $appDir 'bin\ffprobe.exe')
  Get-ChildItem -Path $ffBinDir -Filter '*.dll' | ForEach-Object {
    Copy-Item $_.FullName (Join-Path $appDir 'bin')
  }
}

# Verify the bundled FFmpeg can burn ASS captions and encode H.264/AAC.
$filterProbe = Invoke-NativeText -FilePath (Join-Path $appDir 'bin\ffmpeg.exe') -Arguments '-hide_banner -filters'
if ($filterProbe.Code -ne 0 -or $filterProbe.Output -notmatch 'Render ASS subtitles') {
  throw 'The bundled FFmpeg build does not include libass (ASS subtitles).'
}
$encoderProbe = Invoke-NativeText -FilePath (Join-Path $appDir 'bin\ffmpeg.exe') -Arguments '-hide_banner -encoders'
if ($encoderProbe.Code -ne 0 -or $encoderProbe.Output -notmatch 'libx264' -or $encoderProbe.Output -notmatch '\baac\b') {
  throw 'The bundled FFmpeg build does not include the libx264 and AAC encoders.'
}
$ffprobeProbe = Invoke-NativeText -FilePath (Join-Path $appDir 'bin\ffprobe.exe') -Arguments '-hide_banner -version'
if ($ffprobeProbe.Code -ne 0 -or $ffprobeProbe.Output -notmatch 'ffprobe version') {
  throw 'The bundled ffprobe.exe did not run correctly.'
}

# yt-dlp
Copy-Item $ytdlpCache (Join-Path $appDir 'bin\yt-dlp.exe')
$ytdlpProbe = Invoke-NativeText -FilePath (Join-Path $appDir 'bin\yt-dlp.exe') -Arguments '--version'
$ytdlpVersion = $ytdlpProbe.Output.Trim()
if ($ytdlpProbe.Code -ne 0 -or -not $ytdlpVersion) {
  throw 'The bundled yt-dlp.exe did not run correctly.'
}
Write-Host "Bundled yt-dlp version: $ytdlpVersion"

# Built-in AI runtimes and models (kept in separate folders so each tool's DLLs stay isolated).
$modelsDir = Join-Path $appDir 'models'
$whisperExtract = Join-Path $extractDir 'whisper-ai'
Expand-Archive -LiteralPath $whisperZipCache -DestinationPath $whisperExtract -Force
$whisperCliExe = Get-ChildItem -Path $whisperExtract -Recurse -Filter 'whisper-cli.exe' | Select-Object -First 1
if (-not $whisperCliExe) { throw 'whisper-cli.exe was not found inside the whisper.cpp archive.' }
$whisperBinDir = Join-Path $appDir 'bin\whisper'
New-Item -ItemType Directory -Force -Path $whisperBinDir | Out-Null
Copy-Item $whisperCliExe.FullName (Join-Path $whisperBinDir 'whisper-cli.exe')
Get-ChildItem -Path $whisperCliExe.DirectoryName -Filter '*.dll' | ForEach-Object {
  Copy-Item $_.FullName (Join-Path $whisperBinDir $_.Name)
}
$whisperProbe = Invoke-NativeText -FilePath (Join-Path $whisperBinDir 'whisper-cli.exe') -Arguments '--help'
if ($whisperProbe.Code -ne 0 -or $whisperProbe.Output -notmatch 'usage:') {
  throw 'The bundled whisper-cli.exe did not run correctly.'
}

$llamaExtract = Join-Path $extractDir 'llama-ai'
Expand-Archive -LiteralPath $llamaZipCache -DestinationPath $llamaExtract -Force
$llamaServerExe = Get-ChildItem -Path $llamaExtract -Recurse -Filter 'llama-server.exe' | Select-Object -First 1
if (-not $llamaServerExe) { throw 'llama-server.exe was not found inside the llama.cpp archive.' }
$llamaBinDir = Join-Path $appDir 'bin\llama'
New-Item -ItemType Directory -Force -Path $llamaBinDir | Out-Null
Copy-Item $llamaServerExe.FullName (Join-Path $llamaBinDir 'llama-server.exe')
Get-ChildItem -Path $llamaServerExe.DirectoryName -Filter '*.dll' | ForEach-Object {
  Copy-Item $_.FullName (Join-Path $llamaBinDir $_.Name)
}
$llamaProbe = Invoke-NativeText -FilePath (Join-Path $llamaBinDir 'llama-server.exe') -Arguments '--version'
if ($llamaProbe.Code -ne 0 -or $llamaProbe.Output -notmatch 'version:') {
  throw 'The bundled llama-server.exe did not run correctly.'
}
Write-Host ("Bundled llama.cpp: {0}" -f (($llamaProbe.Output -split "`n" | Where-Object { $_ -match 'version:' } | Select-Object -First 1).Trim()))

if ((Get-Item $whisperModelCache).Length -lt 100MB) {
  throw 'The Whisper model file looks incomplete (expected roughly 140 MB).'
}
if ((Get-Item $llmModelCache).Length -lt 800MB) {
  throw 'The Qwen model file looks incomplete (expected roughly 1.1 GB).'
}
Copy-Item $whisperModelCache (Join-Path $modelsDir 'ggml-base.bin')
Copy-Item $llmModelCache (Join-Path $modelsDir 'qwen2.5-1.5b-instruct-q4_k_m.gguf')
Write-Host "Bundled built-in AI: Whisper base + Qwen2.5 1.5B Instruct (CPU)"

# App launcher, server, client
Copy-Item $launcher (Join-Path $appDir 'ClipForge.exe')
Copy-Item (Join-Path $root '.env.example') (Join-Path $appDir '.env.example')
Copy-Item (Join-Path $root 'server\dist') (Join-Path $appDir 'server\dist') -Recurse
Copy-Item (Join-Path $root 'client\dist') (Join-Path $appDir 'client\dist') -Recurse

# Production-only server dependencies (root layout, matching the repo).
$npmStage = Join-Path $extractDir 'npm-stage'
New-Item -ItemType Directory -Force -Path $npmStage, (Join-Path $npmStage 'server'), (Join-Path $npmStage 'client') | Out-Null
Copy-Item (Join-Path $root 'package.json') $npmStage
Copy-Item (Join-Path $root 'package-lock.json') $npmStage
Copy-Item (Join-Path $root 'server\package.json') (Join-Path $npmStage 'server')
Copy-Item (Join-Path $root 'client\package.json') (Join-Path $npmStage 'client')

Push-Location $npmStage
try {
  & npm ci --omit=dev --ignore-scripts --workspace @clipforge/server --include-workspace-root --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'npm ci failed while preparing portable dependencies.' }
} finally {
  Pop-Location
}
Copy-Item (Join-Path $npmStage 'node_modules') (Join-Path $appDir 'node_modules') -Recurse
$workspaceLink = Join-Path $appDir 'node_modules\@clipforge'
if (Test-Path $workspaceLink) { Remove-Item -Recurse -Force $workspaceLink }

# Portable README
$readme = @'
ClipForge Portable (Windows x64)
================================

Run
---
1. Extract this whole folder somewhere you can write to, for example:
   C:\Users\<you>\ClipForge-Portable
2. Double-click ClipForge.exe.
   It starts the local server and opens ClipForge in an app window.
   A ClipForge icon stays in the system tray while it is running.

No Node.js, Python, FFmpeg, yt-dlp, Ollama or other installation is
needed on this PC. Everything is inside this folder, including the
built-in AI model used for highlight suggestions and automatic captions.

Built-in AI (works offline, no setup)
-------------------------------------
- Highlight finder: ranks moments with the bundled Qwen2.5 1.5B model
  and automatically falls back to transcript-based heuristics if needed.
- Automatic captions: transcribes uploads and Kick recordings with the
  bundled Whisper base model. YouTube videos use YouTube captions when
  available.
- No API key, account or internet connection is needed for these AI
  features. The first AI request can take 10-60 seconds on a CPU as the
  model loads; later requests are faster. Keep the PC plugged in and
  avoid closing ClipForge while a model is working.

Optional settings (.env)
------------------------
Right-click the tray icon -> "Edit settings (.env)", add values, save,
then exit and reopen ClipForge.

    YOUTUBE_API_KEY=your-key-here

Everything else is optional. You can override the built-in AI in .env:
set AI_PROVIDER=openai (or an OpenAI-compatible URL with AI_BASE_URL,
AI_API_KEY and AI_MODEL) to use a hosted model, or AI_PROVIDER=ollama
for a local Ollama server. AI_TRANSCRIBE_BASE_URL + AI_TRANSCRIBE_API_KEY
switch captions to a hosted Whisper-compatible service. AI_PROVIDER=off
disables AI text calls (heuristic highlights and manual .srt files still
work). See .env.example inside this folder for all variables.

Keep .env private. Never upload it to GitHub or share it.

YouTube captions and built-in AI
--------------------------------
If YouTube temporarily refuses captions or rate-limits them, ClipForge
automatically falls back to audio transcription using the bundled Whisper
model. If the built-in AI files are missing, re-extract the complete
portable folder (bin\ and models\ must stay next to ClipForge.exe).

YouTube cookies (optional)
--------------------------
If YouTube temporarily refuses downloads or captions for your signed-in
session, open Settings -> YouTube cookies in the app. Upload or paste a
Netscape cookies.txt exported from an account you are authorized to use
and click Update YouTube cookies. Cookies are stored only on the server
in storage\ and apply to new requests immediately, with no .env edit or
restart. Never share cookies or use them to bypass access controls.

What is inside
--------------
  ClipForge.exe     Desktop launcher (tray icon + Chrome/Edge app window)
  runtime\node.exe  Node.js runtime
  bin\              FFmpeg, FFprobe, yt-dlp and FFmpeg DLLs
  bin\whisper\      Built-in whisper.cpp speech-to-text engine
  bin\llama\        Built-in llama.cpp local AI engine
  models\           Whisper base + Qwen2.5 1.5B model files
  server\           ClipForge API server
  client\           ClipForge web interface
  storage\          Your uploaded sources, clips, posters and settings
  logs\             Server log (desktop-server.log)

Notes
-----
- Windows 10/11 x64. An unsigned local build may trigger Windows SmartScreen
  ("More info" -> "Run anyway") or an antivirus prompt for bundled yt-dlp/FFmpeg.
- Built-in AI runs on the CPU and works best on a PC with at least 8 GB RAM.
  If the model cannot load, ClipForge still provides transcript-based
  highlights, YouTube captions and manual .srt subtitles.
- YouTube may ask cloud/datacenter IPs to verify they are not a bot. This app
  runs on your PC's own connection; it does not bypass YouTube or Kick access
  controls. Only clip content you own or have permission to reuse.
- Keep the folder together. To remove the app, delete the extracted folder
  (this also deletes anything stored in storage\).

Bundled third-party software
----------------------------
- Node.js (MIT) - https://nodejs.org/
- FFmpeg release essentials build (GPL) - https://www.gyan.dev/ffmpeg/builds/
  Source: https://ffmpeg.org/ and https://www.gyan.dev/ffmpeg/builds/#sources
- yt-dlp (Unlicense) - https://github.com/yt-dlp/yt-dlp
- whisper.cpp (MIT) - https://github.com/ggml-org/whisper.cpp
- Whisper base ggml model (MIT, OpenAI Whisper) - https://huggingface.co/ggerganov/whisper.cpp
- llama.cpp (MIT) - https://github.com/ggml-org/llama.cpp
- Qwen2.5 1.5B Instruct GGUF model (Apache-2.0) - https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF
- ClipForge is MIT licensed - https://github.com/Masshet-ak/clipforge
'@
Set-Content -LiteralPath (Join-Path $appDir 'README.txt') -Value $readme -Encoding UTF8

# Ensure no local secrets or runtime data leak into the package.
foreach ($forbidden in @('.env', 'server\.env', 'storage\sources.json')) {
  $target = Join-Path $appDir $forbidden
  if (Test-Path $target) { Remove-Item -Recurse -Force $target }
}

Remove-Item -Recurse -Force $extractDir -ErrorAction SilentlyContinue

$appSize = (Get-ChildItem $appDir -Recurse -File -Force | Measure-Object Length -Sum).Sum
Write-Host ("Portable folder: {0} ({1:N1} MB)" -f $appDir, ($appSize / 1MB))

if (-not $SkipZip) {
  if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::CreateFromDirectory(
    $appDir,
    $zipPath,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $true)
  $zipSize = (Get-Item $zipPath).Length
  Write-Host ("Portable ZIP:    {0} ({1:N1} MB)" -f $zipPath, ($zipSize / 1MB))
}
