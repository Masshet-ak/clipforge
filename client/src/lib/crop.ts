import type { Aspect, Quality } from './types';

/**
 * Crop math mirrored from server/src/services/ffmpeg.ts so the editor preview
 * matches the rendered MP4. Keep both implementations in sync.
 */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function evenFloor(value: number): number {
  return Math.max(2, Math.floor(value / 2) * 2);
}

export interface CropGeometry {
  crop: { width: number; height: number; x: number; y: number };
  output: { width: number; height: number };
}

const RATIOS: Record<Aspect, number> = {
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
};

export const OUTPUT_SIZES: Record<Aspect, Record<Quality, { width: number; height: number }>> = {
  '16:9': {
    high: { width: 1920, height: 1080 },
    medium: { width: 1280, height: 720 },
    low: { width: 854, height: 480 },
  },
  '9:16': {
    high: { width: 1080, height: 1920 },
    medium: { width: 720, height: 1280 },
    low: { width: 540, height: 960 },
  },
  '1:1': {
    high: { width: 1080, height: 1080 },
    medium: { width: 720, height: 720 },
    low: { width: 540, height: 540 },
  },
};

export function outputSize(aspect: Aspect, quality: Quality): { width: number; height: number } {
  return OUTPUT_SIZES[aspect][quality];
}

export function computeGeometry(
  sourceWidth: number,
  sourceHeight: number,
  aspect: Aspect,
  zoom: number,
  offsetX: number,
  offsetY: number,
  quality: Quality = 'high',
): CropGeometry {
  const srcW = Number.isFinite(sourceWidth) && sourceWidth > 0 ? sourceWidth : 1920;
  const srcH = Number.isFinite(sourceHeight) && sourceHeight > 0 ? sourceHeight : 1080;
  const ratio = RATIOS[aspect];
  const output = OUTPUT_SIZES[aspect][quality];

  let cropW: number;
  let cropH: number;
  if (srcW / srcH > ratio) {
    cropH = srcH;
    cropW = cropH * ratio;
  } else {
    cropW = srcW;
    cropH = cropW / ratio;
  }
  const safeZoom = clamp(zoom, 1, 4);
  cropW = evenFloor(cropW / safeZoom);
  cropH = evenFloor(cropH / safeZoom);
  cropW = Math.min(cropW, evenFloor(srcW));
  cropH = Math.min(cropH, evenFloor(srcH));

  const maxX = Math.max(0, srcW - cropW);
  const maxY = Math.max(0, srcH - cropH);
  const x = clamp(Math.round(clamp(offsetX, 0, 1) * maxX), 0, maxX);
  const y = clamp(Math.round(clamp(offsetY, 0, 1) * maxY), 0, maxY);

  return { crop: { width: cropW, height: cropH, x, y }, output };
}

export interface PreviewLayout {
  /** Style for the media element inside the stage (percentages relative to stage). */
  media: { width: string; height: string; left: string; top: string };
  crop: { width: number; height: number; x: number; y: number };
  output: { width: number; height: number };
}

export function computePreviewLayout(
  srcW: number,
  srcH: number,
  aspect: Aspect,
  zoom: number,
  offsetX: number,
  offsetY: number,
  quality: Quality,
): PreviewLayout {
  const width = Number.isFinite(srcW) && srcW > 0 ? srcW : 1920;
  const height = Number.isFinite(srcH) && srcH > 0 ? srcH : 1080;
  const geometry = computeGeometry(width, height, aspect, zoom, offsetX, offsetY, quality);
  const { crop } = geometry;
  return {
    crop,
    output: geometry.output,
    media: {
      width: `${(width / crop.width) * 100}%`,
      height: `${(height / crop.height) * 100}%`,
      left: `${-(crop.x / crop.width) * 100}%`,
      top: `${-(crop.y / crop.height) * 100}%`,
    },
  };
}

/** Converts a drag delta (in stage pixels) into offset changes for panning. */
export function panDeltaToOffset(
  dxPx: number,
  dyPx: number,
  stageWidthPx: number,
  stageHeightPx: number,
  srcW: number,
  srcH: number,
  cropW: number,
  cropH: number,
  startOffsetX: number,
  startOffsetY: number,
): { offsetX: number; offsetY: number } {
  const maxX = Math.max(0, srcW - cropW);
  const maxY = Math.max(0, srcH - cropH);
  const stageW = Math.max(1, stageWidthPx);
  const stageH = Math.max(1, stageHeightPx);
  const deltaX = maxX > 0 ? (-dxPx * (cropW / stageW)) / maxX : 0;
  const deltaY = maxY > 0 ? (-dyPx * (cropH / stageH)) / maxY : 0;
  return {
    offsetX: clamp(startOffsetX + deltaX, 0, 1),
    offsetY: clamp(startOffsetY + deltaY, 0, 1),
  };
}
