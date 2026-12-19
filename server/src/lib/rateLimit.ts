import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { AppError } from '../lib/errors';

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
let lastSweep = Date.now();

function sweep(now: number): void {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

/** Small in-memory fixed-window limiter. Adequate for a single-node deployment. */
export function rateLimit(name: string, max: number, windowMs: number) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (config.rateLimitDisabled) return next();
    const now = Date.now();
    sweep(now);
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${name}:${ip}`;
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    existing.count += 1;
    if (existing.count > max) {
      const seconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      return next(
        new AppError(
          429,
          'RATE_LIMITED',
          `Too many requests. Try again in ${seconds} second${seconds === 1 ? '' : 's'}.`,
        ),
      );
    }
    return next();
  };
}
