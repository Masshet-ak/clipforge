import fs from 'node:fs';
import { Router } from 'express';
import { AppError, asyncHandler } from '../lib/errors';
import { parseWith, requireUuidParam } from '../lib/http';
import { clipSchema } from '../lib/validate';
import {
  clipFilePath,
  clipPosterPath,
  deleteAllClips,
  deleteClip,
  getClip,
  listClips,
  toPublicClip,
} from '../services/clips';
import { cancelJob, createClipJob, getPublicJob, listPublicJobs } from '../services/jobs';

function downloadName(title: string, id: string): string {
  const cleaned = title
    .normalize('NFKD')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 70);
  return `${cleaned || `clip-${id.slice(0, 8)}`}.mp4`;
}

export const clipsRouter = Router();

clipsRouter.post(
  '/clips',
  asyncHandler(async (req, res) => {
    const input = parseWith(clipSchema, req.body);
    const result = createClipJob(input);
    res.status(202).json(result);
  }),
);

clipsRouter.get('/clips', (_req, res) => {
  res.json({ clips: listClips().map(toPublicClip) });
});

clipsRouter.delete(
  '/clips',
  asyncHandler(async (_req, res) => {
    const deleted = await deleteAllClips();
    res.json({ deleted });
  }),
);

clipsRouter.get(
  '/clips/:id/download',
  asyncHandler(async (req, res, next) => {
    const id = requireUuidParam(req.params.id, 'clip id');
    const clip = getClip(id);
    if (!clip) throw new AppError(404, 'CLIP_NOT_FOUND', 'That export no longer exists.');
    const file = clipFilePath(clip);
    if (!fs.existsSync(file)) {
      throw new AppError(404, 'CLIP_FILE_MISSING', 'The export file is missing from storage.');
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.download(file, downloadName(clip.title, clip.id), (error) => {
      if (error && !res.headersSent) next(error);
    });
  }),
);

clipsRouter.get(
  '/clips/:id/poster',
  asyncHandler(async (req, res) => {
    const id = requireUuidParam(req.params.id, 'clip id');
    const clip = getClip(id);
    if (!clip) throw new AppError(404, 'CLIP_NOT_FOUND', 'That export no longer exists.');
    const poster = clipPosterPath(clip);
    if (!poster || !fs.existsSync(poster)) {
      throw new AppError(404, 'POSTER_NOT_FOUND', 'No poster is available for this export.');
    }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(poster);
  }),
);

clipsRouter.delete(
  '/clips/:id',
  asyncHandler(async (req, res) => {
    const id = requireUuidParam(req.params.id, 'clip id');
    const deleted = await deleteClip(id);
    if (!deleted) throw new AppError(404, 'CLIP_NOT_FOUND', 'That export no longer exists.');
    res.status(204).end();
  }),
);

clipsRouter.get('/jobs', (req, res) => {
  const activeOnly = req.query.active === '1' || req.query.active === 'true';
  res.json({ jobs: listPublicJobs(activeOnly) });
});

clipsRouter.get(
  '/jobs/:id',
  asyncHandler(async (req, res) => {
    const id = requireUuidParam(req.params.id, 'job id');
    res.json({ job: getPublicJob(id) });
  }),
);

clipsRouter.post(
  '/jobs/:id/cancel',
  asyncHandler(async (req, res) => {
    const id = requireUuidParam(req.params.id, 'job id');
    res.json({ job: cancelJob(id) });
  }),
);
