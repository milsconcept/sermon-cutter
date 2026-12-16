/**
 * Auto Human masking in source space (browser only).
 *
 * The old Auto Human mask was worked out on the transformed picture and stored by timeline time,
 * so it went stale whenever the clip was moved, zoomed or keyframed, and while playing it borrowed
 * masks from up to 3 s away. Now each matte is worked out on the raw source frame (just the part
 * that is on screen, so the person stays large for the model), stored by source time, and placed
 * with the clip's live transform when drawn, exactly like "Keep Person".
 */
import type { TimelineMediaClip } from '../types/project';
import type { ResolvedMediaAsset } from '../render/types';
import { evaluateElementTransformAndFx } from '../lib/keyframes';
import { getMediaClipBaseBox } from '../render/previewElements';
import { syncVideoAssetToTime } from '../render/mediaCache';
import { computeAutoHumanMaskFromCanvas, type VisionProgressCallback } from './aiVisionEngine';
import { getCachedAutoHumanMask, notifyMaskCacheReady, putCachedAutoHumanMask } from './maskCache';
import {
  getClipSourceTimeAt,
  getPersonMatteRegion,
  humanSourceMatteKey,
  setPersonMatteRegion,
  type MatteRegion,
} from './personMatteCache';
import { computeVisibleSourceRegion, regionCovers } from './visibleRegion';

/** Longest side of the crop fed to the segmenter. */
const ANALYSIS_MAX_DIM = 512;

/** Part of the source on screen for `mc` at `timelineSec` in a `frameW`×`frameH` output. */
export function getClipVisibleSourceRegion(
  mc: TimelineMediaClip,
  asset: ResolvedMediaAsset,
  frameW: number,
  frameH: number,
  timelineSec: number,
): MatteRegion {
  const state = evaluateElementTransformAndFx(mc, Math.max(0, timelineSec - mc.timelineStart), 1);
  const base = getMediaClipBaseBox(frameW, frameH);
  return computeVisibleSourceRegion({
    frameW,
    frameH,
    srcW: asset.width,
    srcH: asset.height,
    zoom: asset.kind === 'image' ? 1.03 : 1,
    baseCx: base.baseCx,
    baseCy: base.baseCy,
    posX: state.posX,
    posY: state.posY,
    rotationDeg: state.rotation,
    scale: state.scale,
    flipX: state.flipX,
    flipY: state.flipY,
  });
}

/** Matte for the source region currently shown by `asset` (call right after the frame is ready). */
async function computeHumanMatte(
  asset: ResolvedMediaAsset,
  region: MatteRegion,
  threshold: number,
  onProgress?: VisionProgressCallback,
): Promise<HTMLCanvasElement | null> {
  if (typeof document === 'undefined' || !asset.width || !asset.height) return null;
  const pxW = Math.max(1, region.w * asset.width);
  const pxH = Math.max(1, region.h * asset.height);
  const s = Math.min(1, ANALYSIS_MAX_DIM / Math.max(pxW, pxH));
  const crop = document.createElement('canvas');
  crop.width = Math.max(32, Math.round(pxW * s));
  crop.height = Math.max(32, Math.round(pxH * s));
  const ctx = crop.getContext('2d');
  if (!ctx) return null;
  try {
    // Copy synchronously, before any await, so the frame can't change under us
    ctx.drawImage(asset.source, region.x * asset.width, region.y * asset.height, pxW, pxH, 0, 0, crop.width, crop.height);
  } catch {
    return null;
  }
  const matte = await computeAutoHumanMaskFromCanvas(crop, threshold, onProgress);
  if (matte) setPersonMatteRegion(matte, region);
  return matte;
}

/** A cached matte is reusable if it covers everything on screen now. */
function cachedMatteFits(key: string, region: MatteRegion): boolean {
  const cached = getCachedAutoHumanMask(key);
  return Boolean(cached && regionCovers(getPersonMatteRegion(cached), region));
}

let liveInflight = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleRetry(): void {
  if (retryTimer) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    notifyMaskCacheReady(); // makes the preview redraw, which calls ensure… again
  }, 120);
}

/**
 * Live preview: works out the matte for the frame on screen in the background (one at a time)
 * and asks the preview to redraw when it's ready.
 */
export function ensureHumanSourceMatteAsync(
  mc: TimelineMediaClip,
  asset: ResolvedMediaAsset,
  timelineSec: number,
  frameW: number,
  frameH: number,
): void {
  if (liveInflight || typeof document === 'undefined') return;
  const threshold = mc.mask?.humanThreshold ?? 0.5;
  const wanted = getClipSourceTimeAt(mc, timelineSec - mc.timelineStart);
  const region = getClipVisibleSourceRegion(mc, asset, frameW, frameH, timelineSec);
  if (cachedMatteFits(humanSourceMatteKey(mc.id, wanted, threshold), region)) return;
  // File the matte under the frame the video element is actually showing (while playing it runs
  // a little ahead of or behind the clock). After a jump it is often still seeking, or far from
  // the wanted frame: ask the preview to look again shortly.
  let srcTime = wanted;
  if (asset.kind === 'video') {
    const vid = asset.source as HTMLVideoElement;
    if (vid.readyState < 2 || vid.seeking || Math.abs(vid.currentTime - wanted) > 0.35) {
      scheduleRetry();
      return;
    }
    srcTime = vid.currentTime;
  }
  const key = humanSourceMatteKey(mc.id, srcTime, threshold);
  if (cachedMatteFits(key, region)) return;
  liveInflight = true;
  void computeHumanMatte(asset, region, threshold)
    .then((matte) => {
      if (matte) {
        putCachedAutoHumanMask(key, matte);
        notifyMaskCacheReady();
      }
    })
    .finally(() => {
      liveInflight = false;
    });
}

/** Export: makes sure the exact frame's matte is cached before the frame is drawn. */
export async function prepareHumanSourceMatteAt(
  mc: TimelineMediaClip,
  asset: ResolvedMediaAsset,
  timelineSec: number,
  frameW: number,
  frameH: number,
): Promise<void> {
  const threshold = mc.mask?.humanThreshold ?? 0.5;
  const srcTime = getClipSourceTimeAt(mc, timelineSec - mc.timelineStart);
  const key = humanSourceMatteKey(mc.id, srcTime, threshold);
  const region = getClipVisibleSourceRegion(mc, asset, frameW, frameH, timelineSec);
  if (cachedMatteFits(key, region)) return;
  const matte = await computeHumanMatte(asset, region, threshold);
  if (matte) putCachedAutoHumanMask(key, matte);
}

/**
 * Works out the matte for every 1/15 s of the clip up front so playback is smooth.
 * Returns how many frames now have a matte (already-cached ones included).
 */
export async function bakeHumanSourceMattesForClip(opts: {
  mc: TimelineMediaClip;
  asset: ResolvedMediaAsset;
  clipDuration: number;
  frameW: number;
  frameH: number;
  signal?: AbortSignal;
  onProgress?: VisionProgressCallback;
}): Promise<number> {
  const { mc, asset } = opts;
  const threshold = mc.mask?.humanThreshold ?? 0.5;
  const fps = 15;
  const total = Math.max(1, Math.ceil(opts.clipDuration * fps));
  let ready = 0;
  for (let i = 0; i <= total; i++) {
    if (opts.signal?.aborted) break;
    const localSec = Math.min(opts.clipDuration, i / fps);
    const timelineSec = mc.timelineStart + localSec;
    const srcTime = getClipSourceTimeAt(mc, localSec);
    const key = humanSourceMatteKey(mc.id, srcTime, threshold);
    const region = getClipVisibleSourceRegion(mc, asset, opts.frameW, opts.frameH, timelineSec);
    if (!cachedMatteFits(key, region)) {
      if (asset.kind === 'video') {
        await syncVideoAssetToTime(asset.source as HTMLVideoElement, srcTime, true);
      }
      const matte = await computeHumanMatte(asset, region, threshold, opts.onProgress);
      if (matte) putCachedAutoHumanMask(key, matte);
    }
    if (getCachedAutoHumanMask(key)) ready++;
    if (i % 5 === 0 || i === total) {
      notifyMaskCacheReady();
      opts.onProgress?.({
        progress: Math.min(0.99, 0.05 + ((i + 1) / (total + 1)) * 0.94),
        message: `Following people for Auto Human mask (${i + 1}/${total + 1})…`,
        activeModel: 'SelfieSegmenter',
      });
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  notifyMaskCacheReady();
  return ready;
}
