import { Router } from 'express';
import { asyncHandler } from '../lib/errors';
import { cleanupExpiredClips, clipStats } from '../services/clips';
import { activeJobCount, hasActiveJobForSource, pruneJobs } from '../services/jobs';
import { cleanupSources, listSources } from '../services/sources';
import { getDiskStats } from '../services/storage';
import { getSystemStatus, runDiagnostics } from '../services/system';

export const systemRouter = Router();

systemRouter.get(
  '/system/status',
  asyncHandler(async (_req, res) => {
    res.json({ status: await getSystemStatus() });
  }),
);

systemRouter.post(
  '/system/diagnostics',
  asyncHandler(async (_req, res) => {
    res.json({ results: await runDiagnostics() });
  }),
);

systemRouter.get(
  '/stats',
  asyncHandler(async (_req, res) => {
    const disk = await getDiskStats();
    res.json({
      clips: clipStats(),
      sources: listSources().length,
      activeJobs: activeJobCount(),
      storage: disk,
    });
  }),
);

systemRouter.post(
  '/system/cleanup',
  asyncHandler(async (_req, res) => {
    pruneJobs();
    const sourcesRemoved = await cleanupSources(hasActiveJobForSource);
    const clipsRemoved = await cleanupExpiredClips();
    res.json({ sourcesRemoved, clipsRemoved });
  }),
);
