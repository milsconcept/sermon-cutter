/**
 * Synchronous helpers for "Keep Person" mattes used inside `renderFrame()` (no MediaPipe imports).
 * Mattes live in raw source-frame space, keyed by source media time.
 */
import type { ClipMaskConfig, TimelineMediaClip } from '../types/project';
import { integrateSpeedRamp } from '../lib/keyframes';
import {
  buildAutoHumanMaskKey,
  getCachedAutoHumanMask,
  getNearestCachedAutoHumanMask,
  quantizeMaskTimeMs,
} from './maskCache';
import { interpolatePersonTrack, type NormBoxLike } from './personIsolation';

export const PERSON_MASK_VARIANT = 'person';

/** Source media time (seconds) shown by a media clip at `localSec` into the clip. */
export function getClipSourceTimeAt(mc: TimelineMediaClip, localSec: number): number {
  if (mc.kind === 'image') return 0;
  const offset = integrateSpeedRamp(mc.speed ?? 1, mc.keyframes?.speed, Math.max(0, localSec));
  const maxSrc = Math.max(mc.sourceEnd, mc.sourceStart);
  return Math.min(maxSrc, mc.sourceStart + offset);
}

export function personMatteCacheKey(clipId: string, srcTime: number): string {
  return buildAutoHumanMaskKey(clipId, quantizeMaskTimeMs(srcTime, 15), 0.5, 'src', PERSON_MASK_VARIANT);
}

/** Box of the kept person at `srcTime` (tracked when available, else the drawn box). */
export function getPersonBoxAt(
  mask: ClipMaskConfig | undefined,
  srcTime: number,
): NormBoxLike | null {
  if (!mask) return null;
  return interpolatePersonTrack(mask.personTrack, srcTime) ?? mask.personBox ?? null;
}

/**
 * Cached matte for `srcTime`. Falls back to the nearest analysed frame within ±0.5 s for the live
 * preview (export always prepares the exact frame first).
 */
export function getPersonMatteForRender(clipId: string, srcTime: number): HTMLCanvasElement | null {
  return (
    getCachedAutoHumanMask(personMatteCacheKey(clipId, srcTime)) ??
    getNearestCachedAutoHumanMask(clipId, quantizeMaskTimeMs(srcTime, 15), 8, PERSON_MASK_VARIANT)
  );
}

/**
 * Auto Human mattes also live in source space (keyed by source time, not timeline time), so
 * moving, zooming or keyframing the clip never leaves a stale mask behind.
 */
export const HUMAN_SRC_VARIANT = 'human-src';

export function humanSourceMatteKey(clipId: string, srcTime: number, threshold: number): string {
  return buildAutoHumanMaskKey(clipId, quantizeMaskTimeMs(srcTime, 15), threshold, 'src', HUMAN_SRC_VARIANT);
}

/**
 * Auto Human matte for `srcTime`; falls back to the nearest analysed frame within ±0.4 s while the
 * exact one is still being worked out (export always prepares the exact frame first).
 */
export function getHumanSourceMatteForRender(
  clipId: string,
  srcTime: number,
  threshold: number,
): HTMLCanvasElement | null {
  return (
    getCachedAutoHumanMask(humanSourceMatteKey(clipId, srcTime, threshold)) ??
    getNearestCachedAutoHumanMask(clipId, quantizeMaskTimeMs(srcTime, 15), 6, HUMAN_SRC_VARIANT)
  );
}

/** Region of the source frame `{x, y, w, h}` (normalized) that a matte canvas covers. */
export interface MatteRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Mattes are stored as crops around the person (sharper and far smaller than full frames).
const matteRegions = new WeakMap<HTMLCanvasElement, MatteRegion>();

export function setPersonMatteRegion(canvas: HTMLCanvasElement, region: MatteRegion): void {
  matteRegions.set(canvas, region);
}

/** The source-frame region a matte covers (whole frame when not registered). */
export function getPersonMatteRegion(canvas: CanvasImageSource): MatteRegion | undefined {
  return canvas instanceof HTMLCanvasElement ? matteRegions.get(canvas) : undefined;
}

let placeholderCanvas: HTMLCanvasElement | null = null;

/**
 * Soft box matte (source space) shown while the real silhouette for a frame is still being
 * computed, so other people are already hidden instead of the whole frame flashing in.
 */
export function buildPersonPlaceholderMatte(
  box: NormBoxLike,
  sourceAspect: number,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const w = 256;
  const h = Math.max(16, Math.round(w / Math.max(0.1, sourceAspect)));
  placeholderCanvas = placeholderCanvas || document.createElement('canvas');
  if (placeholderCanvas.width !== w) placeholderCanvas.width = w;
  if (placeholderCanvas.height !== h) placeholderCanvas.height = h;
  const ctx = placeholderCanvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, w, h);
  const bw = box.w * w;
  const bh = box.h * h;
  const x = box.cx * w - bw / 2;
  const y = box.cy * h - bh / 2;
  const r = Math.min(bw, bh) * 0.35;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, bw, bh, r);
  } else {
    ctx.rect(x, y, bw, bh);
  }
  ctx.fill();
  return placeholderCanvas;
}
