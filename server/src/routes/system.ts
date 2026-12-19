import { Router } from 'express';
import { asyncHandler } from '../lib/errors';
import { cleanupExpiredClips, clipStats } from '../services/clips';
import { activeJobCount, hasActiveJobForSource, pruneJobs } from '../services/jobs';
import { cleanupSources, listSources } from '../services/sources';
import { getAiStatus } from '../services/ai';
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
    const results = await runDiagnostics();
    try {
      const ai = await getAiStatus();
      results.push({
        id: 'ai-text',
        label: 'AI text assistant (optional)',
        ok: ai.text.provider === 'none' ? true : ai.text.available,
        detail: ai.text.available
          ? `${ai.text.label}${ai.text.local ? ' (local)' : ''}`
          : ai.text.reason || 'Not configured — transcript-based highlights will be used.',
      });
      results.push({
        id: 'ai-transcription',
        label: 'AI transcription (optional)',
        ok: true,
        detail: ai.transcription.available
          ? ai.transcription.label
          : ai.transcription.reason || 'Not configured — upload an .srt or use YouTube captions.',
      });
    } catch {
      /* AI status is optional for diagnostics. */
    }
    res.json({ results });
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
