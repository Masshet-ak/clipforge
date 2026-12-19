import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { config } from '../config';
import { AppError, asyncHandler } from '../lib/errors';
import { parseWith, requireUuidParam } from '../lib/http';
import { kickLiveSchema, resolveSchema } from '../lib/validate';
import { hasActiveJobForSource, listPublicJobs } from '../services/jobs';
import {
  addSource,
  createKickLive,
  createUploadSource,
  deleteSource,
  deleteSourcesExcept,
  getSourceMedia,
  getSourcePosterPath,
  listSources,
  requireSource,
  resolveInput,
  sourceToPublic,
} from '../services/sources';
import { storagePaths } from '../services/storage';

const ALLOWED_EXTENSIONS = new Set([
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
]);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, storagePaths.tmp),
    filename: (_req, file, callback) => {
      const ext = path.extname(file.originalname).toLowerCase();
      callback(null, `upload-${Date.now()}-${Math.random().toString(36).slice(2, 10)}${ext}`);
    },
  }),
  limits: {
    fileSize: config.maxUploadBytes,
    files: 1,
    fields: 5,
  },
  fileFilter: (_req, file, callback) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      callback(
        new AppError(
          400,
          'UNSUPPORTED_FILE_TYPE',
          'That file type is not supported for upload.',
          'Upload MP4, MOV, MKV, WebM, TS, AVI, FLV, WMV, or MPEG video files.',
        ),
      );
      return;
    }
    callback(null, true);
  },
});

export const sourcesRouter = Router();

sourcesRouter.post(
  '/resolve',
  asyncHandler(async (req, res) => {
    const { url } = parseWith(resolveSchema, req.body);
    const result = await resolveInput(url);
    res.json(result);
  }),
);

sourcesRouter.post(
  '/kick-live',
  asyncHandler(async (req, res) => {
    const { slug } = parseWith(kickLiveSchema, req.body);
    const source = await createKickLive(slug);
    await addSource(source);
    res.status(201).json({ source: sourceToPublic(source) });
  }),
);

sourcesRouter.post('/upload', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      throw new AppError(400, 'NO_FILE', 'Choose a video file to upload.');
    }
    const originalName = req.file.originalname || 'recording.mp4';
    const source = await createUploadSource({
      tempPath: req.file.path,
      originalName,
      extension: path.extname(originalName) || '.mp4',
    });
    res.status(201).json({ source });
  } catch (error) {
    if (req.file?.path) {
      fs.promises.rm(req.file.path, { force: true }).catch(() => {});
    }
    next(error);
  }
});

sourcesRouter.get('/', (_req, res) => {
  const sorted = listSources().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  res.json({ sources: sorted.slice(0, 50).map(sourceToPublic) });
});

sourcesRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = requireUuidParam(req.params.id, 'source id');
    const source = requireSource(id);
    res.json({ source: sourceToPublic(source) });
  }),
);

sourcesRouter.get(
  '/:id/media',
  asyncHandler(async (req, res) => {
    const id = requireUuidParam(req.params.id, 'source id');
    const media = await getSourceMedia(id);
    if (media.type === 'file') {
      res.setHeader('Content-Type', media.contentType);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.sendFile(media.path);
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, media.url);
  }),
);

sourcesRouter.get(
  '/:id/poster',
  asyncHandler(async (req, res) => {
    const id = requireUuidParam(req.params.id, 'source id');
    const poster = getSourcePosterPath(id);
    if (!poster || !fs.existsSync(poster)) {
      throw new AppError(404, 'POSTER_NOT_FOUND', 'No poster is available for this source.');
    }
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(poster);
  }),
);

sourcesRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = requireUuidParam(req.params.id, 'source id');
    if (hasActiveJobForSource(id)) {
      throw new AppError(409, 'SOURCE_IN_USE', 'This source is being used by an active render job.');
    }
    const deleted = await deleteSource(id);
    if (!deleted) throw new AppError(404, 'SOURCE_NOT_FOUND', 'That source no longer exists.');
    res.status(204).end();
  }),
);

sourcesRouter.delete(
  '/',
  asyncHandler(async (_req, res) => {
    const activeIds = new Set(listPublicJobs(true).map((job) => job.sourceId));
    const deleted = await deleteSourcesExcept(activeIds);
    res.json({ deleted });
  }),
);
