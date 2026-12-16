import type { AspectRatio, ClipMaskConfig } from '../types/project';
import type { Canvas2DContext } from '../render/types';
import { evaluateMaskShapeAtTime } from './trackingMath';
import {
  buildAutoHumanMaskKey,
  getCachedAutoHumanMask,
  getNearestCachedAutoHumanMask,
  getOrLoadBrushMaskImage,
  quantizeMaskTimeMs,
} from './maskCache';
import {
  buildPersonPlaceholderMatte,
  getHumanSourceMatteForRender,
  getPersonBoxAt,
  getPersonMatteForRender,
  getPersonMatteRegion,
} from './personMatteCache';

let matteShapeCanvas: HTMLCanvasElement | null = null;
let matteWorkCanvas: HTMLCanvasElement | null = null;

function ensureScratchCanvas(
  slot: 'shape' | 'work',
  width: number,
  height: number,
): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  const target =
    slot === 'shape'
      ? (matteShapeCanvas = matteShapeCanvas || document.createElement('canvas'))
      : (matteWorkCanvas = matteWorkCanvas || document.createElement('canvas'));
  if (target.width !== width) target.width = width;
  if (target.height !== height) target.height = height;
  const ctx = target.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  if ('filter' in ctx) {
    (ctx as CanvasRenderingContext2D).filter = 'none';
  }
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(Math.min(w, h) * 0.5, r));
  ctx.beginPath();
  if (rad <= 0.5) {
    ctx.rect(x, y, w, h);
  } else {
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
  }
  ctx.closePath();
}

export interface ApplyMaskOptions {
  clipId: string;
  localSec: number;
  timelineSec: number;
  aspectRatio: AspectRatio;
  /** Optional explicit AI human matte canvas supplied by export or preview override. */
  explicitHumanCanvas?: HTMLCanvasElement | null;
  /**
   * Draws an image that covers the raw source frame onto `ctx` with the clip's own transform, so
   * source-space mattes (`mode === 'person'`) line up with the picture wherever the clip is placed.
   */
  drawSourceAligned?: (
    ctx: CanvasRenderingContext2D,
    image: CanvasImageSource,
    /** Part of the source frame the image covers (normalized); whole frame when omitted. */
    region?: { x: number; y: number; w: number; h: number },
  ) => void;
  /** Source media time of the frame being drawn (for source-keyed mattes). */
  sourceTimeSec?: number;
  /** Source width / height. */
  sourceAspect?: number;
}

/**
 * Applies `mask` onto `targetCtx` (already populated offscreen scratch layer) via `destination-in`.
 * Returns `true` if a mask was rendered, `false` if skipped (e.g., disabled or uncached frame).
 */
export function applyClipMaskToCanvas(
  targetCtx: Canvas2DContext,
  width: number,
  height: number,
  mask: ClipMaskConfig | undefined,
  opts: ApplyMaskOptions,
): boolean {
  if (!mask || !mask.enabled || mask.mode === 'none') return false;
  const shapeCtx = ensureScratchCanvas('shape', width, height);
  const workCtx = ensureScratchCanvas('work', width, height);
  if (!shapeCtx || !workCtx || !matteShapeCanvas || !matteWorkCanvas) return false;

  const evalShape = evaluateMaskShapeAtTime(mask, opts.localSec);
  const expFracX = ((mask.expansionPx ?? 0) * (width / 1920)) * 2;
  const expFracY = ((mask.expansionPx ?? 0) * (height / 1080)) * 2;
  const featherScaled = Math.max(0, mask.featherPx * (Math.min(width, height) / 1080));

  let drewShape = false;

  if (mask.mode === 'rect') {
    const pxW = Math.max(6, evalShape.w * width + expFracX);
    const pxH = Math.max(6, evalShape.h * height + expFracY);
    const cx = evalShape.cx * width;
    const cy = evalShape.cy * height;
    const cornerR = (evalShape.cornerRadius ?? 0) * Math.min(pxW, pxH);
    shapeCtx.save();
    shapeCtx.translate(cx, cy);
    if (Math.abs(evalShape.rotation) > 0.01) {
      shapeCtx.rotate((evalShape.rotation * Math.PI) / 180);
    }
    shapeCtx.fillStyle = '#ffffff';
    traceRoundedRect(shapeCtx, -pxW * 0.5, -pxH * 0.5, pxW, pxH, cornerR);
    shapeCtx.fill();
    shapeCtx.restore();
    drewShape = true;
  } else if (mask.mode === 'ellipse') {
    const rx = Math.max(4, (evalShape.w * width + expFracX) * 0.5);
    const ry = Math.max(4, (evalShape.h * height + expFracY) * 0.5);
    const cx = evalShape.cx * width;
    const cy = evalShape.cy * height;
    shapeCtx.save();
    shapeCtx.translate(cx, cy);
    if (Math.abs(evalShape.rotation) > 0.01) {
      shapeCtx.rotate((evalShape.rotation * Math.PI) / 180);
    }
    shapeCtx.beginPath();
    shapeCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    shapeCtx.fillStyle = '#ffffff';
    shapeCtx.fill();
    shapeCtx.restore();
    drewShape = true;
  } else if (mask.mode === 'polygon') {
    const pts = evalShape.points ?? [];
    if (pts.length >= 3) {
      shapeCtx.save();
      shapeCtx.beginPath();
      shapeCtx.moveTo(pts[0].x * width, pts[0].y * height);
      for (let i = 1; i < pts.length; i++) {
        shapeCtx.lineTo(pts[i].x * width, pts[i].y * height);
      }
      shapeCtx.closePath();
      shapeCtx.fillStyle = '#ffffff';
      shapeCtx.fill();
      shapeCtx.restore();
      drewShape = true;
    }
  } else if (mask.mode === 'brush' || mask.mode === 'ai-subject-brush') {
    const bucket = quantizeMaskTimeMs(opts.timelineSec, 15);
    const dynamicSubjectCanvas =
      mask.mode === 'ai-subject-brush'
        ? (getCachedAutoHumanMask(
            buildAutoHumanMaskKey(opts.clipId, bucket, 0.5, opts.aspectRatio, 'subject'),
          ) ?? getNearestCachedAutoHumanMask(opts.clipId, bucket, 45, 'subject'))
        : null;
    if (dynamicSubjectCanvas) {
      shapeCtx.drawImage(dynamicSubjectCanvas, 0, 0, width, height);
      drewShape = true;
    } else if (mask.brushMaskDataUrl) {
      const img = getOrLoadBrushMaskImage(mask.brushMaskDataUrl);
      if (img) {
        const anchor = mask.brushAnchor ?? { cx: 0.5, cy: 0.5, w: 0.4, h: 0.4 };
        const dx = (evalShape.cx - anchor.cx) * width;
        const dy = (evalShape.cy - anchor.cy) * height;
        const sMul = evalShape.scaleMul || 1;
        shapeCtx.save();
        shapeCtx.translate(anchor.cx * width + dx, anchor.cy * height + dy);
        shapeCtx.scale(sMul, sMul);
        shapeCtx.translate(-anchor.cx * width, -anchor.cy * height);
        shapeCtx.drawImage(img, 0, 0, width, height);
        shapeCtx.restore();
        drewShape = true;
      }
    }
  } else if (mask.mode === 'auto-human' && opts.drawSourceAligned && !opts.explicitHumanCanvas) {
    // Source-space matte placed with the clip's live transform, so it stays on the person
    const matte = getHumanSourceMatteForRender(
      opts.clipId,
      opts.sourceTimeSec ?? 0,
      mask.humanThreshold ?? 0.5,
    );
    if (matte) {
      opts.drawSourceAligned(shapeCtx, matte, getPersonMatteRegion(matte));
      drewShape = true;
    }
  } else if (mask.mode === 'auto-human') {
    let humanCanvas = opts.explicitHumanCanvas ?? null;
    if (!humanCanvas) {
      const thresh = mask.humanThreshold ?? 0.5;
      const bucket = quantizeMaskTimeMs(opts.timelineSec, 15);
      const exactKey = buildAutoHumanMaskKey(opts.clipId, bucket, thresh, opts.aspectRatio, 'human');
      humanCanvas =
        getCachedAutoHumanMask(exactKey) ??
        getNearestCachedAutoHumanMask(opts.clipId, bucket, 45, 'human');
    }
    if (humanCanvas) {
      shapeCtx.drawImage(humanCanvas, 0, 0, width, height);
      drewShape = true;
    }
  } else if (mask.mode === 'person') {
    if (opts.drawSourceAligned) {
      const srcT = opts.sourceTimeSec ?? 0;
      const matte = getPersonMatteForRender(opts.clipId, srcT);
      if (matte) {
        opts.drawSourceAligned(shapeCtx, matte, getPersonMatteRegion(matte));
        drewShape = true;
      } else {
        const box = getPersonBoxAt(mask, srcT);
        const placeholder = box
          ? buildPersonPlaceholderMatte(box, opts.sourceAspect ?? width / height)
          : null;
        if (placeholder) {
          opts.drawSourceAligned(shapeCtx, placeholder);
          drewShape = true;
        }
      }
    }
  }

  if (!drewShape) return false;

  // Apply feather blur & optional inversion into matteWorkCanvas
  workCtx.save();
  if (mask.invert) {
    workCtx.fillStyle = '#ffffff';
    workCtx.fillRect(0, 0, width, height);
    workCtx.globalCompositeOperation = 'destination-out';
  }
  if (featherScaled > 0.3 && 'filter' in workCtx) {
    (workCtx as CanvasRenderingContext2D).filter = `blur(${featherScaled.toFixed(1)}px)`;
  }
  workCtx.drawImage(matteShapeCanvas, 0, 0, width, height);
  workCtx.restore();

  // Handle sub-1.0 mask opacity by keeping `(1 - maskOpacity)` floor alpha
  const maskOpacity = Math.max(0, Math.min(1, mask.opacity ?? 1));
  if (maskOpacity < 0.999) {
    shapeCtx.save();
    shapeCtx.clearRect(0, 0, width, height);
    shapeCtx.fillStyle = `rgba(255,255,255,${(1 - maskOpacity).toFixed(3)})`;
    shapeCtx.fillRect(0, 0, width, height);
    shapeCtx.globalCompositeOperation = 'lighter';
    shapeCtx.globalAlpha = maskOpacity;
    shapeCtx.drawImage(matteWorkCanvas, 0, 0, width, height);
    shapeCtx.restore();

    targetCtx.save();
    targetCtx.globalCompositeOperation = 'destination-in';
    targetCtx.drawImage(matteShapeCanvas, 0, 0, width, height);
    targetCtx.restore();
    return true;
  }

  targetCtx.save();
  targetCtx.globalCompositeOperation = 'destination-in';
  targetCtx.drawImage(matteWorkCanvas, 0, 0, width, height);
  targetCtx.restore();
  return true;
}
