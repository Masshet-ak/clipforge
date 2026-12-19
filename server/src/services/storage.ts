import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';

export const storagePaths = {
  root: config.storageDir,
  uploads: path.join(config.storageDir, 'uploads'),
  clips: path.join(config.storageDir, 'clips'),
  posters: path.join(config.storageDir, 'posters'),
  tmp: path.join(config.storageDir, 'tmp'),
  sourcesFile: path.join(config.storageDir, 'sources.json'),
  clipsFile: path.join(config.storageDir, 'clips.json'),
};

export function ensureStorage(): void {
  for (const dir of [
    storagePaths.root,
    storagePaths.uploads,
    storagePaths.clips,
    storagePaths.posters,
    storagePaths.tmp,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function resolveInside(baseDir: string, name: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, name);
  if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + path.sep)) {
    throw new Error('Refusing to resolve a path outside of the storage directory.');
  }
  return resolved;
}

export function readJsonFile<T>(file: string, fallback: T): T {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function writeJsonFile(file: string, data: unknown): Promise<void> {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  const payload = JSON.stringify(data, null, 2);
  await fsp.writeFile(temp, payload, 'utf8');
  try {
    await fsp.rename(temp, file);
  } catch {
    // Windows can refuse to replace an existing file with rename.
    await fsp.rm(file, { force: true });
    await fsp.rename(temp, file);
  }
}

export async function fileExists(file: string): Promise<boolean> {
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

export async function fileSize(file: string): Promise<number> {
  try {
    const stat = await fsp.stat(file);
    return stat.size;
  } catch {
    return 0;
  }
}

export async function removeFile(file: string): Promise<void> {
  try {
    await fsp.rm(file, { force: true });
  } catch {
    /* best effort */
  }
}

/** Emptied on server start; each job gets its own folder inside tmp. */
export async function clearTempDirectory(): Promise<void> {
  try {
    const entries = await fsp.readdir(storagePaths.tmp);
    await Promise.all(
      entries.map((entry) =>
        fsp.rm(path.join(storagePaths.tmp, entry), { recursive: true, force: true }).catch(() => {}),
      ),
    );
  } catch {
    /* nothing to clean */
  }
}

export async function cleanupOldTemp(maxAgeMs: number): Promise<number> {
  let removed = 0;
  const now = Date.now();
  try {
    const entries = await fsp.readdir(storagePaths.tmp);
    for (const entry of entries) {
      const full = path.join(storagePaths.tmp, entry);
      try {
        const stat = await fsp.stat(full);
        if (now - stat.mtimeMs > maxAgeMs) {
          await fsp.rm(full, { recursive: true, force: true });
          removed += 1;
        }
      } catch {
        /* entry disappeared */
      }
    }
  } catch {
    /* tmp directory missing */
  }
  return removed;
}

export async function getDiskStats(): Promise<{ freeBytes?: number; totalBytes?: number }> {
  try {
    const stats = await fsp.statfs(storagePaths.root);
    return {
      freeBytes: Number(stats.bavail) * Number(stats.bsize),
      totalBytes: Number(stats.blocks) * Number(stats.bsize),
    };
  } catch {
    return {};
  }
}
