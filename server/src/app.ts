import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { config } from './config';
import { AppError, errorBody, isAppError } from './lib/errors';
import { log } from './lib/logger';
import { rateLimit } from './lib/rateLimit';
import { aiRouter } from './routes/ai';
import { clipsRouter } from './routes/jobs';
import { sourcesRouter } from './routes/sources';
import { systemRouter } from './routes/system';
import { getTools } from './services/system';

function securityMiddleware() {
  const cspDirectives = {
    defaultSrc: ["'self'"],
    scriptSrc: [
      "'self'",
      "'unsafe-inline'",
      'https://www.youtube.com',
      'https://s.ytimg.com',
      'https://www.google.com',
    ],
    styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
    fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
    imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
    mediaSrc: ["'self'", 'blob:', 'https:'],
    connectSrc: ["'self'", 'https:'],
    frameSrc: ['https://www.youtube.com', 'https://www.youtube-nocookie.com'],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'self'"],
    upgradeInsecureRequests: null,
  };

  return helmet({
    contentSecurityPolicy: config.isProduction ? { directives: cspDirectives } : false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });
}

function basicAuthMiddleware() {
  if (!config.basicAuth) return (_req: Request, _res: Response, next: NextFunction) => next();
  const expected = Buffer.from(`${config.basicAuth.user}:${config.basicAuth.pass}`, 'utf8');

  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS' || req.path === '/api/health') return next();
    const header = req.headers.authorization || '';
    const [scheme, encoded] = header.split(' ');
    let ok = false;
    if (scheme === 'Basic' && encoded) {
      const decoded = Buffer.from(encoded, 'base64');
      ok = decoded.length === expected.length && crypto.timingSafeEqual(decoded, expected);
    }
    if (!ok) {
      res.setHeader('WWW-Authenticate', 'Basic realm="ClipForge", charset="UTF-8"');
      res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Authentication is required to use this deployment.' },
      });
      return;
    }
    return next();
  };
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use(securityMiddleware());

  const allowedOrigins = new Set(config.clientOrigins);
  if (!config.isProduction) {
    allowedOrigins.add('http://localhost:5173');
    allowedOrigins.add('http://127.0.0.1:5173');
  }
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (allowedOrigins.has('*') || allowedOrigins.has(origin)) return callback(null, true);
        return callback(null, false);
      },
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    const tools = getTools();
    const ok = tools.ffmpeg.available && tools.ffprobe.available;
    res.status(ok ? 200 : 503).json({
      ok,
      version: config.version,
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  app.use(basicAuthMiddleware());

  // Rate limits (in-memory, per IP).
  app.use('/api', rateLimit('api', 1200, 60_000));
  app.use('/api/sources/resolve', rateLimit('resolve', 40, 60_000));
  app.use('/api/sources/kick-live', rateLimit('resolve', 40, 60_000));
  app.use('/api/sources/upload', rateLimit('upload', 20, 10 * 60_000));
  app.post('/api/clips', rateLimit('render', 30, 60_000));
  app.use('/api/ai', rateLimit('ai', 30, 60_000));
  app.post('/api/system/diagnostics', rateLimit('diagnostics', 6, 60_000));
  app.use('/api/system/youtube/cookies', rateLimit('youtube-cookies', 30, 10 * 60_000));

  app.use('/api/sources', sourcesRouter);
  app.use('/api/ai', aiRouter);
  app.use('/api', clipsRouter);
  app.use('/api', systemRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'That API route does not exist.' } });
  });

  const indexHtml = path.join(config.clientDist, 'index.html');
  const hasClient = fs.existsSync(indexHtml);

  if (hasClient) {
    app.use(
      express.static(config.clientDist, {
        index: false,
        setHeaders(res, filePath) {
          if (/[\\/]assets[\\/]/.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (req.method !== 'GET') return next();
      if (req.path.startsWith('/api')) return next();
      if (/\.[a-zA-Z0-9]+$/.test(req.path)) return next();
      if (!req.accepts('html')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .status(200)
        .type('text/plain')
        .send(
          'ClipForge API is running. Build the frontend with "npm run build" (or run "npm run dev" for development).',
        );
    });
  }

  app.use((req, res) => {
    res.status(404).type('text/plain').send('Not found');
  });

  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;

    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        const appError = new AppError(
          413,
          'UPLOAD_TOO_LARGE',
          `The upload exceeds the ${config.maxUploadMb} MB limit.`,
          'Upload a smaller file, trim it first, or raise MAX_UPLOAD_MB on the server.',
        );
        res.status(appError.status).json(errorBody(appError));
        return;
      }
      const appError = new AppError(400, 'UPLOAD_ERROR', `The upload could not be processed (${error.code}).`);
      res.status(appError.status).json(errorBody(appError));
      return;
    }

    const maybeType = (error as { type?: string })?.type;
    if (maybeType === 'entity.too.large') {
      const isCookies = req.path.includes('/system/youtube/cookies');
      res.status(413).json(
        errorBody(
          new AppError(
            413,
            'PAYLOAD_TOO_LARGE',
            'The request body is too large.',
            isCookies ? 'Cookie files are limited to 512 KB.' : 'Subtitle files are limited to 256 KB.',
          ),
        ),
      );
      return;
    }
    if (error instanceof SyntaxError && 'body' in (error as object)) {
      res.status(400).json(errorBody(new AppError(400, 'INVALID_JSON', 'The request body is not valid JSON.')));
      return;
    }

    if (isAppError(error)) {
      if (error.status >= 500) {
        log.error(`${req.method} ${req.path} -> ${error.status} ${error.code}: ${error.message}`);
      }
      res.status(error.status).json(errorBody(error));
      return;
    }

    log.error(`Unhandled error on ${req.method} ${req.path}:`, (error as Error)?.stack ?? error);
    res.status(500).json(errorBody(error));
  });

  return app;
}
