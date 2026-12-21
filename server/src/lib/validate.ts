import { z } from 'zod';

export const youtubeCookiesSchema = z.object({
  content: z
    .string()
    .min(1, 'Paste or upload a cookies.txt file first.')
    .max(700_000, 'The cookies file is too large (maximum 512 KB).'),
});

export const resolveSchema = z.object({
  url: z.string().trim().min(5, 'Paste a video URL.').max(2048),
});

export const kickLiveSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9_]+$/, 'Invalid Kick channel name.'),
});

export const captionSchema = z.object({
  enabled: z.boolean(),
  text: z.string().max(600).default(''),
  position: z.enum(['top', 'middle', 'bottom']).default('bottom'),
  fontSize: z.number().min(24).max(200).default(72),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Caption color must be a hex value like #ffffff.')
    .default('#ffffff'),
  background: z.boolean().default(true),
});

export const clipSchema = z
  .object({
    sourceId: z.string().uuid(),
    start: z.number().min(0).max(86400),
    end: z.number().min(0).max(86400),
    aspect: z.enum(['16:9', '9:16', '1:1']),
    quality: z.enum(['high', 'medium', 'low']).default('high'),
    zoom: z.number().min(1).max(4).default(1),
    offsetX: z.number().min(0).max(1).default(0.5),
    offsetY: z.number().min(0).max(1).default(0.5),
    caption: captionSchema.optional(),
    srt: z.string().max(262144).optional(),
    title: z.string().trim().max(120).optional(),
    liveCaptureSeconds: z.number().min(5).max(300).optional(),
  })
  .refine((value) => value.end > value.start, {
    message: 'End time must be after the start time.',
    path: ['end'],
  });

export type ClipRequest = z.infer<typeof clipSchema>;

const languageSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/, 'Use a language code like en or en-US.');

export const aiHighlightsSchema = z
  .object({
    sourceId: z.string().uuid(),
    start: z.number().min(0).max(86400).optional(),
    end: z.number().min(0).max(86400).optional(),
    srt: z.string().max(262144).optional(),
    maxSuggestions: z.number().int().min(1).max(8).optional(),
  })
  .refine((value) => value.start === undefined || value.end === undefined || value.end > value.start, {
    message: 'End time must be after the start time.',
    path: ['end'],
  });

export const aiSubtitlesSchema = z
  .object({
    sourceId: z.string().uuid(),
    start: z.number().min(0).max(86400).optional(),
    end: z.number().min(0).max(86400).optional(),
    language: languageSchema.optional(),
  })
  .refine((value) => value.start === undefined || value.end === undefined || value.end > value.start, {
    message: 'End time must be after the start time.',
    path: ['end'],
  });
