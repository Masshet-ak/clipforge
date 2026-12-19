param(
  [string]$CacheDir = (Join-Path $env:TEMP 'clipforge-portable-cache'),
  [switch]$SkipZip,
  [string]$FfmpegDir = $env:CLIPFORGE_FFMPEG_DIR,
  [string]$YtDlpExe = $env:CLIPFORGE_YTDLP_EXE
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
    $curlArgs = @('-L', '--fail', '--silent', '--show-error', '--connect-timeout', '20', '--max-time', '300')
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

# --- Stage the portable app ------------------------------------------------
if (Test-Path $appDir) { Remove-Item -Recurse -Force $appDir }
$extractDir = Join-Path $outRoot '_extract'
if (Test-Path $extractDir) { Remove-Item -Recurse -Force $extractDir }

New-Item -ItemType Directory -Force -Path $appDir, $extractDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $appDir 'runtime'), (Join-Path $appDir 'bin'), (Join-Path $appDir 'server'), (Join-Path $appDir 'client'), (Join-Path $appDir 'storage'), (Join-Path $appDir 'logs') | Out-Null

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
$filterText = (& (Join-Path $appDir 'bin\ffmpeg.exe') -hide_banner -filters 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0 -or $filterText -notmatch 'Render ASS subtitles') {
  throw 'The bundled FFmpeg build does not include libass (ASS subtitles).'
}
$encoderText = (& (Join-Path $appDir 'bin\ffmpeg.exe') -hide_banner -encoders 2>&1 | Out-String)
if ($encoderText -notmatch 'libx264' -or $encoderText -notmatch '\baac\b') {
  throw 'The bundled FFmpeg build does not include the libx264 and AAC encoders.'
}
$ffprobeVersion = (& (Join-Path $appDir 'bin\ffprobe.exe') -hide_banner -version 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0 -or $ffprobeVersion -notmatch 'ffprobe version') {
  throw 'The bundled ffprobe.exe did not run correctly.'
}

# yt-dlp
Copy-Item $ytdlpCache (Join-Path $appDir 'bin\yt-dlp.exe')
$ytdlpVersion = (& (Join-Path $appDir 'bin\yt-dlp.exe') --version 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or -not $ytdlpVersion) {
  throw 'The bundled yt-dlp.exe did not run correctly.'
}
Write-Host "Bundled yt-dlp version: $ytdlpVersion"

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

No Node.js, Python, FFmpeg or yt-dlp installation is needed on this PC.

Optional settings (.env)
------------------------
Right-click the tray icon -> "Edit settings (.env)", add values, save,
then exit and reopen ClipForge.

    YOUTUBE_API_KEY=your-key-here

AI helpers are optional too. If Ollama is running on this PC with a chat
model (for example "ollama pull qwen3.5:4b"), ClipForge finds it
automatically at http://127.0.0.1:11434. For OpenAI or another
OpenAI-compatible API, set AI_BASE_URL, AI_API_KEY and AI_MODEL. For
automatic captions on uploads and Kick recordings, set
AI_TRANSCRIBE_BASE_URL and AI_TRANSCRIBE_API_KEY (Whisper-compatible).
Without AI, highlight suggestions fall back to transcript heuristics,
and .srt subtitles can be uploaded manually. See .env.example inside
this folder for all variables.

Keep .env private. Never upload it to GitHub or share it.

What is inside
--------------
  ClipForge.exe     Desktop launcher (tray icon + Chrome/Edge app window)
  runtime\node.exe  Node.js runtime
  bin\              FFmpeg, FFprobe, yt-dlp and FFmpeg DLLs
  server\           ClipForge API server
  client\           ClipForge web interface
  storage\          Your uploaded sources, clips, posters and settings
  logs\             Server log (desktop-server.log)

Notes
-----
- Windows 10/11 x64. An unsigned local build may trigger Windows SmartScreen
  ("More info" -> "Run anyway") or an antivirus prompt for bundled yt-dlp/FFmpeg.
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
