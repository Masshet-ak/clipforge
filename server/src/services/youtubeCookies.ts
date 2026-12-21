import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import { AppError } from '../lib/errors';
import { log } from '../lib/logger';
import type { YoutubeCookiesStatus } from '../types';
import { storagePaths } from './storage';

/** Maximum accepted Netscape cookies.txt size (the same cap is shown in the UI). */
export const MAX_COOKIES_BYTES = 512 * 1024;

const MAX_COOKIES_LINES = 12000;
const MAX_COOKIE_LINE_LENGTH = 16384;

interface ParsedCookies {
  text: string;
  cookieCount: number;
  youtubeCookieCount: number;
}

function managedCookiesPath(): string {
  return path.join(storagePaths.root, 'youtube-cookies.txt');
}

function invalidCookies(message: string, hint?: string): AppError {
  return new AppError(
    400,
    'YOUTUBE_COOKIES_INVALID',
    message,
    hint ??
      'Export a Netscape cookies.txt from a browser signed in to the YouTube account you are authorized to use. Cookies are optional and never bypass bot checks, DRM, paywalls or memberships.',
  );
}

function isYouTubeDomain(domain: string): boolean {
  const host = domain.replace(/^\./, '').toLowerCase();
  const matches = (base: string) => host === base || host.endsWith(`.${base}`);
  return matches('youtube.com') || matches('youtu.be');
}

/**
 * Validate and normalize a pasted or uploaded Netscape cookies.txt.
 * Cookie values are never included in errors or logs.
 */
export function validateCookiesContent(raw: string): ParsedCookies {
  if (typeof raw !== 'string') {
    throw invalidCookies('Paste or upload a cookies.txt file first.');
  }
  if (Buffer.byteLength(raw, 'utf8') > MAX_COOKIES_BYTES) {
    throw new AppError(
      413,
      'YOUTUBE_COOKIES_TOO_LARGE',
      `The cookies file is too large (maximum ${MAX_COOKIES_BYTES / 1024} KB).`,
      'Export only the cookies needed for YouTube from your browser, then try again.',
    );
  }

  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (normalized.includes('\u0000')) {
    throw invalidCookies(
      'The cookies file looks like a binary file, not a Netscape cookies.txt.',
      'Export cookies as a plain text Netscape cookies.txt file (tab-separated columns).',
    );
  }

  const lines = normalized.split('\n');
  if (lines.length > MAX_COOKIES_LINES) {
    throw new AppError(
      413,
      'YOUTUBE_COOKIES_TOO_LARGE',
      'The cookies file has too many lines.',
      'Export only the cookies needed for YouTube from your browser, then try again.',
    );
  }

  const cookieLines: string[] = [];
  let youtubeCookieCount = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) continue;
    const commentLine = line.trimStart();
    if (commentLine.startsWith('#') && !commentLine.startsWith('#HttpOnly_')) continue;
    if (line.length > MAX_COOKIE_LINE_LENGTH) {
      throw invalidCookies(`Line ${index + 1} in the cookies file is too long.`);
    }

    const httpOnly = line.startsWith('#HttpOnly_');
    const candidate = httpOnly ? line.slice('#HttpOnly_'.length) : line;
    const fields = candidate.split('\t');
    if (fields.length !== 7) {
      throw invalidCookies(
        `Line ${index + 1} is not a valid Netscape cookie line (expected 7 tab-separated fields).`,
      );
    }

    const [domain, includeSubdomains, cookiePath, secure, expires, name, value] = fields;
    if (!/^\.?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(domain) || domain.length > 255) {
      throw invalidCookies(`Line ${index + 1} has an invalid cookie domain.`);
    }
    if (!/^(TRUE|FALSE)$/i.test(includeSubdomains)) {
      throw invalidCookies(`Line ${index + 1} has an invalid include-subdomains flag.`);
    }
    if (!cookiePath.startsWith('/') || /[\u0000-\u001F\u007F]/.test(cookiePath) || cookiePath.length > 1024) {
      throw invalidCookies(`Line ${index + 1} has an invalid cookie path.`);
    }
    if (!/^(TRUE|FALSE)$/i.test(secure)) {
      throw invalidCookies(`Line ${index + 1} has an invalid secure flag.`);
    }
    if (!/^\d{1,16}$/.test(expires)) {
      throw invalidCookies(`Line ${index + 1} has an invalid expiry timestamp.`);
    }
    if (!name || name.length > 256 || /[\u0000-\u0020\u007F;=]/.test(name)) {
      throw invalidCookies(`Line ${index + 1} has an invalid cookie name.`);
    }
    if (value.length > 8192 || /[\u0000-\u001F\u007F]/.test(value)) {
      throw invalidCookies(`Line ${index + 1} has an invalid cookie value.`);
    }

    const prefix = httpOnly ? '#HttpOnly_' : '';
    cookieLines.push(
      `${prefix}${domain}\t${includeSubdomains.toUpperCase()}\t${cookiePath}\t${secure.toUpperCase()}\t${expires}\t${name}\t${value}`,
    );
    if (isYouTubeDomain(domain)) youtubeCookieCount += 1;
  }

  if (cookieLines.length === 0) {
    throw invalidCookies(
      'No cookies were found in that file.',
      'Upload or paste a Netscape cookies.txt exported from a browser signed in to YouTube.',
    );
  }
  if (youtubeCookieCount === 0) {
    throw invalidCookies(
      'That cookies file has no YouTube cookies.',
      'Export cookies for youtube.com from the account you are authorized to use; the file must be in Netscape cookies.txt format.',
    );
  }

  return {
    text: `# Netscape HTTP Cookie File\n${cookieLines.join('\n')}\n`,
    cookieCount: cookieLines.length,
    youtubeCookieCount,
  };
}

function usableFileStat(file: string): fs.Stats | null {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() && stat.size > 0 ? stat : null;
  } catch {
    return null;
  }
}

/**
 * Effective cookies file for yt-dlp. Cookies saved from the app take precedence
 * over YTDLP_COOKIES_FILE so updates apply without editing .env or restarting.
 */
export function getYoutubeCookiesFile(): string {
  const managed = managedCookiesPath();
  if (usableFileStat(managed)) return managed;
  if (config.ytdlpCookiesFile && usableFileStat(config.ytdlpCookiesFile)) {
    return config.ytdlpCookiesFile;
  }
  return '';
}

export function getYoutubeCookiesStatus(): YoutubeCookiesStatus {
  const managed = managedCookiesPath();
  const managedStat = usableFileStat(managed);
  if (managedStat) {
    return {
      configured: true,
      source: 'saved',
      managed: true,
      updatedAt: managedStat.mtime.toISOString(),
    };
  }

  const envStat = config.ytdlpCookiesFile ? usableFileStat(config.ytdlpCookiesFile) : null;
  if (envStat) {
    return {
      configured: true,
      source: 'env',
      managed: false,
      updatedAt: envStat.mtime.toISOString(),
    };
  }

  return { configured: false, source: null, managed: false };
}

export async function saveYoutubeCookies(raw: string): Promise<YoutubeCookiesStatus> {
  const parsed = validateCookiesContent(raw);
  const destination = managedCookiesPath();
  const temp = `${destination}.${process.pid}.${Date.now()}.tmp`;

  try {
    await fsp.mkdir(storagePaths.root, { recursive: true });
    await fsp.writeFile(temp, parsed.text, { encoding: 'utf8', mode: 0o600 });
    try {
      await fsp.rename(temp, destination);
    } catch {
      // Windows can refuse to replace an existing file with rename.
      await fsp.rm(destination, { force: true });
      await fsp.rename(temp, destination);
    }
  } catch {
    await fsp.rm(temp, { force: true }).catch(() => {});
    throw new AppError(
      500,
      'YOUTUBE_COOKIES_SAVE_FAILED',
      'The YouTube cookies could not be saved on the server.',
      'Check that the server storage directory is writable, then try again.',
    );
  }

  log.info(
    `YouTube cookies updated in app storage (${parsed.cookieCount} cookie line(s), ${parsed.youtubeCookieCount} YouTube-related).`,
  );
  return getYoutubeCookiesStatus();
}

export async function clearYoutubeCookies(): Promise<YoutubeCookiesStatus> {
  const destination = managedCookiesPath();
  try {
    await fsp.rm(destination, { force: true });
  } catch {
    throw new AppError(
      500,
      'YOUTUBE_COOKIES_CLEAR_FAILED',
      'The saved YouTube cookies could not be removed.',
      'Check that the server storage directory is writable, then try again.',
    );
  }
  log.info('Saved YouTube cookies cleared from app storage.');
  return getYoutubeCookiesStatus();
}
