import fs from 'node:fs';
import type http from 'node:http';
import { createApp } from './app';
import { config } from './config';
import { log } from './lib/logger';
import { cleanupExpiredClips, initClips } from './services/clips';
import { hasActiveJobForSource, pruneJobs } from './services/jobs';
import { stopLocalLlmServer } from './services/localAi';
import { cleanupSources, initSources } from './services/sources';
import {
  cleanupOldTemp,
  clearTempDirectory,
  ensureStorage,
  storagePaths,
} from './services/storage';
import { getTools, initTools } from './services/system';

async function runCleanup(label: string): Promise<void> {
  try {
    pruneJobs();
    const sources = await cleanupSources(hasActiveJobForSource);
    const clips = await cleanupExpiredClips();
    const tmp = await cleanupOldTemp(2 * 60 * 60 * 1000);
    if (sources || clips || tmp) {
      log.info(
        `Cleanup (${label}): removed ${sources} source(s), ${clips} clip(s), ${tmp} temp item(s).`,
      );
    }
  } catch (error) {
    log.warn(`Cleanup (${label}) failed: ${(error as Error).message}`);
  }
}

async function main(): Promise<void> {
  log.info(`ClipForge v${config.version} starting (${config.env})`);
  ensureStorage();

  try {
    fs.accessSync(storagePaths.root, fs.constants.W_OK);
  } catch {
    log.error(`Storage directory is not writable: ${storagePaths.root}`);
  }

  await clearTempDirectory();
  const tools = await initTools();
  initSources();
  initClips();

  const app = createApp();
  const server = app.listen(config.port, '0.0.0.0', () => {
    log.info(`Server listening on http://localhost:${config.port}`);
    log.info(`Storage: ${storagePaths.root}`);
    log.info(
      `Tools: ffmpeg=${tools.ffmpeg.available ? 'yes' : 'NO'} ffprobe=${tools.ffprobe.available ? 'yes' : 'NO'} yt-dlp=${tools.ytdlp.available ? tools.ytdlp.version : 'NO'} libass=${tools.libass ? 'yes' : 'NO'}`,
    );
    log.info(
      `YouTube media mode: ${config.youtubeMediaMode}; API key: ${config.youtubeApiKey ? 'configured' : 'not set'}; Basic auth: ${config.basicAuth ? 'enabled' : 'disabled'}`,
    );
    void runCleanup('startup');
  });

  const timer = setInterval(() => void runCleanup('scheduled'), config.cleanupIntervalMs);
  timer.unref?.();

  const shutdown = (signal: string, instance: http.Server) => {
    log.info(`Received ${signal}; shutting down.`);
    stopLocalLlmServer();
    instance.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT', server));
  process.on('SIGTERM', () => shutdown('SIGTERM', server));
  process.on('unhandledRejection', (reason) => {
    log.error(`Unhandled promise rejection: ${(reason as Error)?.stack ?? String(reason)}`);
  });
}

main().catch((error) => {
  log.error(`Fatal startup error: ${(error as Error)?.stack ?? String(error)}`);
  process.exit(1);
});
