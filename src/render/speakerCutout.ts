import type { Canvas2DContext, FrameContext } from './types';
import {
  buildAutoHumanMaskKey,
  getAutoHumanInflight,
  getCachedAutoHumanMask,
  getNearestCachedAutoHumanMask,
  notifyMaskCacheReady,
  putCachedAutoHumanMask,
  quantizeMaskTimeMs,
  setAutoHumanInflight,
} from '../vision/maskCache';
import { computeMaskCentroidAndBox, type NormBox } from '../vision/trackingMath';
import { makeCanvas, type BackdropSnapshot } from './templates/overlayKit';

/**
 * Cuts the preacher out of the frame (MediaPipe selfie segmentation) so theme packs can put
 * type and cards *behind* them. renderFrame stays synchronous: masks are computed in the
 * background and cached; export awaits them (see flushSpeakerCutouts) and re-renders the frame.
 */

const CUTOUT_ID = 'speaker-cutout';
const CUTOUT_TAG = 'cutout';
const MASK_FPS = 10;
const THRESHOLD = 0.5;

const pending = new Set<Promise<unknown>>();
const boxCache = new WeakMap<object, NormBox | null>();
let exportMode = false;
let personCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;

/** Export: never use a neighbouring frame's mask, always wait for this frame's. */
export function setSpeakerCutoutExportMode(on: boolean): void {
  exportMode = on;
}

export function hasPendingSpeakerCutouts(): boolean {
  return pending.size > 0;
}

/** Waits for every mask that was requested while rendering. Returns true if any were pending. */
export async function flushSpeakerCutouts(): Promise<boolean> {
  if (pending.size === 0) return false;
  await Promise.allSettled([...pending]);
  return true;
}

export interface SpeakerCutout {
  /** The preacher's pixels (same size as the snapshot) with everything else transparent. */
  canvas: HTMLCanvasElement | OffscreenCanvas;
  /** Snapshot px per frame px. */
  scale: number;
  /** Normalised box around the preacher. */
  box: NormBox;
}

function maskBox(mask: HTMLCanvasElement): NormBox | null {
  if (boxCache.has(mask)) return boxCache.get(mask) ?? null;
  let box: NormBox | null = null;
  try {
    const mctx = mask.getContext('2d');
    if (mctx) {
      const data = mctx.getImageData(0, 0, mask.width, mask.height).data;
      box = computeMaskCentroidAndBox(data, mask.width, mask.height, 0.5, true);
      // Ignore specks: a person should cover a reasonable share of the frame
      if (box && box.w * box.h < 0.01) box = null;
    }
  } catch {
    box = null;
  }
  boxCache.set(mask, box);
  return box;
}

function requestMask(key: string, snap: BackdropSnapshot): void {
  if (getAutoHumanInflight(key)) return;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  // The snapshot canvas is pooled and reused next frame, so segment a private copy
  // (computeAutoHumanMaskFromCanvas wants an HTMLCanvasElement).
  let source: HTMLCanvasElement | null = null;
  try {
    source = document.createElement('canvas');
    source.width = snap.canvas.width;
    source.height = snap.canvas.height;
    source.getContext('2d')?.drawImage(snap.canvas as CanvasImageSource, 0, 0);
  } catch {
    return;
  }
  const p = import('../vision/aiVisionEngine')
    .then(({ computeAutoHumanMaskFromCanvas }) => computeAutoHumanMaskFromCanvas(source!, THRESHOLD))
    .then((mask) => {
      if (mask) {
        putCachedAutoHumanMask(key, mask);
        if (!exportMode) notifyMaskCacheReady();
      }
      return mask;
    })
    .catch(() => null)
    .finally(() => {
      setAutoHumanInflight(key, null);
      pending.delete(p);
    });
  setAutoHumanInflight(key, p);
  pending.add(p);
}

/**
 * The preacher cut out of the snapshot, or null while the mask is still being computed
 * (callers fall back to a framed crop) or when nobody is in shot.
 */
export function getSpeakerCutout(frame: FrameContext, snap: BackdropSnapshot | null): SpeakerCutout | null {
  if (!snap || !frame.hasVideo) return null;
  const bucket = quantizeMaskTimeMs(frame.currentTimeSec, MASK_FPS);
  const key = buildAutoHumanMaskKey(CUTOUT_ID, bucket, THRESHOLD, frame.aspectRatio, CUTOUT_TAG);
  let mask = getCachedAutoHumanMask(key);
  if (!mask) {
    requestMask(key, snap);
    if (!exportMode) mask = getNearestCachedAutoHumanMask(CUTOUT_ID, bucket, MASK_FPS * 2, CUTOUT_TAG);
  }
  if (!mask) return null;
  const box = maskBox(mask);
  if (!box) return null;

  const w = snap.canvas.width;
  const h = snap.canvas.height;
  if (!personCanvas || personCanvas.width !== w || personCanvas.height !== h) {
    personCanvas = makeCanvas(w, h);
    if (!personCanvas) return null;
  }
  const pctx = personCanvas.getContext('2d') as Canvas2DContext | null;
  if (!pctx) return null;
  pctx.save();
  pctx.globalCompositeOperation = 'source-over';
  pctx.clearRect(0, 0, w, h);
  pctx.drawImage(snap.canvas as CanvasImageSource, 0, 0);
  pctx.globalCompositeOperation = 'destination-in';
  pctx.drawImage(mask, 0, 0, w, h);
  pctx.restore();
  return { canvas: personCanvas, scale: snap.scale, box };
}

/** Where the preacher is, if a mask is ready (used to aim live avatar crops). */
export function getSpeakerBox(frame: FrameContext): NormBox | null {
  if (!frame.hasVideo) return null;
  const bucket = quantizeMaskTimeMs(frame.currentTimeSec, MASK_FPS);
  const mask = getNearestCachedAutoHumanMask(CUTOUT_ID, bucket, MASK_FPS * 3, CUTOUT_TAG);
  return mask ? maskBox(mask) : null;
}

/**
 * Draws the cut-out preacher. Without `target` they sit exactly where they are in the video (so type
 * drawn first appears behind them). With `target`, their box is scaled to stand in that rectangle,
 * feet on its bottom edge.
 */
export function drawSpeakerCutout(
  ctx: Canvas2DContext,
  frame: FrameContext,
  cut: SpeakerCutout,
  target?: { x: number; y: number; w: number; h: number },
  shadow = true,
): void {
  const s = cut.scale;
  ctx.save();
  if (shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = Math.min(frame.width, frame.height) * 0.02;
    ctx.shadowOffsetY = Math.min(frame.width, frame.height) * 0.006;
  }
  if (!target) {
    ctx.drawImage(cut.canvas as CanvasImageSource, 0, 0, cut.canvas.width, cut.canvas.height, 0, 0, frame.width, frame.height);
  } else {
    const bx = (cut.box.cx - cut.box.w / 2) * frame.width;
    const by = (cut.box.cy - cut.box.h / 2) * frame.height;
    const bw = cut.box.w * frame.width;
    const bh = cut.box.h * frame.height;
    const k = Math.min(target.w / bw, target.h / bh);
    const dw = bw * k;
    const dh = bh * k;
    const dx = target.x + (target.w - dw) / 2;
    const dy = target.y + target.h - dh;
    ctx.drawImage(cut.canvas as CanvasImageSource, bx * s, by * s, bw * s, bh * s, dx, dy, dw, dh);
  }
  ctx.restore();
}
