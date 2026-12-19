import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { config } from '../config';
import { log } from '../lib/logger';
import type { ClipRecord, PublicClip } from '../types';
import { readJsonFile, resolveInside, storagePaths, writeJsonFile } from './storage';

const clips = new Map<string, ClipRecord>();
let persistChain: Promise<void> = Promise.resolve();

export function initClips(): void {
  clips.clear();
  const data = readJsonFile<{ clips?: ClipRecord[] }>(storagePaths.clipsFile, { clips: [] });
  for (const clip of data.clips ?? []) {
    if (!clip?.id || !clip.filename) continue;
    const file = resolveInside(storagePaths.clips, clip.filename);
    if (!fs.existsSync(file)) continue;
    clips.set(clip.id, clip);
  }
  log.info(`Loaded ${clips.size} exported clip(s).`);
}

function persistClips(): Promise<void> {
  persistChain = persistChain
    .then(async () => {
      await writeJsonFile(storagePaths.clipsFile, { clips: Array.from(clips.values()) });
    })
    .catch((error) => {
      log.error(`Failed to persist clips: ${(error as Error).message}`);
    });
  return persistChain;
}

export function clipFilePath(clip: ClipRecord): string {
  return resolveInside(storagePaths.clips, clip.filename);
}

export function clipPosterPath(clip: ClipRecord): string | null {
  if (!clip.posterFilename) return null;
  return resolveInside(storagePaths.clips, clip.posterFilename);
}

export function toPublicClip(clip: ClipRecord): PublicClip {
  return {
    ...clip,
    downloadUrl: `/api/clips/${clip.id}/download`,
    posterUrl: clip.posterFilename ? `/api/clips/${clip.id}/poster` : undefined,
  };
}

export function getClip(id: string): ClipRecord | undefined {
  return clips.get(id);
}

export async function addClip(clip: ClipRecord): Promise<void> {
  clips.set(clip.id, clip);
  await persistClips();
}

export function listClips(): ClipRecord[] {
  return Array.from(clips.values()).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function deleteClip(id: string): Promise<boolean> {
  const clip = clips.get(id);
  if (!clip) return false;
  clips.delete(id);
  await fsp.rm(clipFilePath(clip), { force: true }).catch(() => {});
  const poster = clipPosterPath(clip);
  if (poster) await fsp.rm(poster, { force: true }).catch(() => {});
  await persistClips();
  return true;
}

export async function deleteAllClips(): Promise<number> {
  const all = Array.from(clips.values());
  for (const clip of all) {
    await fsp.rm(clipFilePath(clip), { force: true }).catch(() => {});
    const poster = clipPosterPath(clip);
    if (poster) await fsp.rm(poster, { force: true }).catch(() => {});
  }
  clips.clear();
  await persistClips();
  return all.length;
}

export async function cleanupExpiredClips(): Promise<number> {
  if (config.clipTtlDays <= 0) return 0;
  const cutoff = Date.now() - config.clipTtlDays * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const clip of Array.from(clips.values())) {
    if (Date.parse(clip.createdAt) < cutoff) {
      await deleteClip(clip.id);
      removed += 1;
    }
  }
  return removed;
}

export function clipStats(): { count: number; totalBytes: number; totalDuration: number } {
  let totalBytes = 0;
  let totalDuration = 0;
  for (const clip of clips.values()) {
    totalBytes += clip.sizeBytes || 0;
    totalDuration += clip.duration || 0;
  }
  return { count: clips.size, totalBytes, totalDuration };
}
