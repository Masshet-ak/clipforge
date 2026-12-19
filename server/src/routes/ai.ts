import { Router } from 'express';
import { asyncHandler } from '../lib/errors';
import { parseWith } from '../lib/http';
import { aiHighlightsSchema, aiSubtitlesSchema } from '../lib/validate';
import { generateSubtitles, getAiStatus, suggestHighlights } from '../services/ai';

export const aiRouter = Router();

aiRouter.get(
  '/status',
  asyncHandler(async (_req, res) => {
    res.json({ ai: await getAiStatus() });
  }),
);

aiRouter.post(
  '/highlights',
  asyncHandler(async (req, res) => {
    const body = parseWith(aiHighlightsSchema, req.body);
    res.json(await suggestHighlights(body));
  }),
);

aiRouter.post(
  '/subtitles',
  asyncHandler(async (req, res) => {
    const body = parseWith(aiSubtitlesSchema, req.body);
    res.json(await generateSubtitles(body));
  }),
);
