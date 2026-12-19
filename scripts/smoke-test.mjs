#!/usr/bin/env node
/**
 * End-to-end smoke test against a running ClipForge server.
 *
 * Generates a short synthetic clip with FFmpeg, uploads it, renders a vertical
 * captioned MP4, verifies the output with ffprobe, downloads it, and cleans up.
 *
 * Usage:
 *   SMOKE_BASE_URL=http://localhost:8787 node scripts/smoke-test.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const BASE = (process.env.SMOKE_BASE_URL || 'http://localhost:8787').replace(/\/+$/, '');
const API = `${BASE}/api`;
const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'clipforge-smoke-'));

function log(message) {
  console.log(`[smoke] ${message}`);
}

function assert(condition, message, detail) {
  if (!condition) {
    throw new Error(`${message}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
  }
  log(`PASS ${message}`);
}

async function request(pathname, { method = 'GET', body, timeout = 30000 } = {}) {
  const headers = {};
  let payload;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const response = await fetch(pathname.startsWith('http') ? pathname : `${API}${pathname}`, {
    method,
    headers,
    body: payload,
    signal: AbortSignal.timeout(timeout),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, headers: response.headers, json, text };
}

async function pollJob(id, timeoutMs = 180000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const { json } = await request(`/jobs/${id}`, { timeout: 15000 });
    const job = json?.job;
    if (!job) return null;
    if (!['queued', 'running'].includes(job.status)) return job;
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  throw new Error(`Timed out waiting for job ${id}`);
}

let sourceId;
let clipId;

try {
  // 1. Health
  const health = await request('/health');
  assert(health.status === 200 && health.json?.ok === true, 'server health check', health.json);

  // 2. Generate a synthetic source
  const sample = path.join(workDir, 'sample.mp4');
  log('generating 8s test recording with FFmpeg');
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=960x540:rate=30',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000',
      '-t',
      '8',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      sample,
    ],
    { stdio: 'inherit' },
  );

  // 3. Upload
  const form = new FormData();
  form.append('file', new Blob([await fsp.readFile(sample)], { type: 'video/mp4' }), 'smoke-sample.mp4');
  const upload = await request('/sources/upload', { method: 'POST', body: form, timeout: 60000 });
  const source = upload.json?.source;
  assert(upload.status === 201 && Boolean(source?.id), 'upload creates a source', upload.json);
  sourceId = source.id;
  assert(Math.abs(source.duration - 8) < 1, `probed duration ~8s (got ${source.duration})`);

  // 4. Render vertical MP4 with caption
  const render = await request('/clips', {
    method: 'POST',
    body: {
      sourceId,
      start: 1,
      end: 4,
      aspect: '9:16',
      quality: 'low',
      zoom: 1.1,
      offsetX: 0.5,
      offsetY: 0.45,
      caption: {
        enabled: true,
        text: 'CLIPFORGE SMOKE TEST',
        position: 'bottom',
        fontSize: 64,
        color: '#ffffff',
        background: true,
      },
      title: 'Smoke Test Clip',
    },
  });
  assert(render.status === 202 && Boolean(render.json?.job?.id), 'render job accepted', render.json);
  const job = await pollJob(render.json.job.id);
  assert(job?.status === 'completed' && Boolean(job.clip?.id), 'render job completed', job);
  clipId = job.clip.id;
  assert(job.clip.width === 540 && job.clip.height === 960, `vertical dimensions 540x960 (got ${job.clip.width}x${job.clip.height})`);

  // 5. Download + verify with ffprobe
  const download = await fetch(`${BASE}${job.clip.downloadUrl}`, { signal: AbortSignal.timeout(60000) });
  assert(download.status === 200 && (download.headers.get('content-type') || '').includes('video/mp4'), 'download returns video/mp4');
  assert((download.headers.get('content-disposition') || '').includes('attachment'), 'download is sent as an attachment');
  const output = path.join(workDir, 'smoke-clip.mp4');
  await fsp.writeFile(output, Buffer.from(await download.arrayBuffer()));

  const info = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', output], {
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    }),
  );
  const video = info.streams.find((stream) => stream.codec_type === 'video');
  const audio = info.streams.find((stream) => stream.codec_type === 'audio');
  assert(video?.codec_name === 'h264' && video?.width === 540 && video?.height === 960, 'ffprobe confirms H.264 540x960 video');
  assert(audio?.codec_name === 'aac', 'ffprobe confirms AAC audio');
  const duration = Number(info.format.duration);
  assert(Math.abs(duration - 3) < 0.35, `ffprobe duration ~3s (got ${duration.toFixed(2)}s)`);

  // 6. Poster + cleanup
  if (job.clip.posterUrl) {
    const poster = await fetch(`${BASE}${job.clip.posterUrl}`, { signal: AbortSignal.timeout(15000) });
    assert(poster.status === 200 && (poster.headers.get('content-type') || '').startsWith('image/'), 'clip poster is served');
    await poster.arrayBuffer();
  }

  log('all checks passed');
} finally {
  try {
    if (clipId) await request(`/clips/${clipId}`, { method: 'DELETE' });
    if (sourceId) await request(`/sources/${sourceId}`, { method: 'DELETE' });
  } catch (error) {
    log(`cleanup warning: ${error.message}`);
  }
  await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
}
