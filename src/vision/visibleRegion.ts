/**
 * Which part of a clip's source picture is on screen, given the clip's transform. Pure maths (no
 * DOM), shared by Auto Human masking so it can analyse just the visible part of the source frame at
 * full model resolution while keeping the matte in source space.
 */
import type { MatteRegion } from './personMatteCache';

export interface VisibleRegionInput {
  frameW: number;
  frameH: number;
  srcW: number;
  srcH: number;
  /** Cover zoom used when drawing (1.03 for images, 1 for video). */
  zoom: number;
  baseCx: number;
  baseCy: number;
  posX: number;
  posY: number;
  rotationDeg: number;
  scale: number;
  flipX?: boolean;
  flipY?: boolean;
  /** Extra margin around the visible area, as a fraction of its size (default 0.08). */
  pad?: number;
}

/** Same sizing as drawCoverMedia(): the source scaled to cover the frame, centred. */
function coverSize(srcW: number, srcH: number, dw: number, dh: number, zoom: number) {
  const srcRatio = srcW / srcH;
  const dstRatio = dw / dh;
  let drawW: number;
  let drawH: number;
  if (srcRatio > dstRatio) {
    drawH = dh * zoom;
    drawW = drawH * srcRatio;
  } else {
    drawW = dw * zoom;
    drawH = drawW / srcRatio;
  }
  return { drawW, drawH };
}

/**
 * Normalized source rectangle {x, y, w, h} that covers everything visible in the output frame,
 * clamped to the source. Returns the whole source if the maths can't be done.
 */
export function computeVisibleSourceRegion(i: VisibleRegionInput): MatteRegion {
  const whole = { x: 0, y: 0, w: 1, h: 1 };
  if (!(i.frameW > 0 && i.frameH > 0 && i.srcW > 0 && i.srcH > 0)) return whole;
  const sx = (i.scale || 1) * (i.flipX ? -1 : 1);
  const sy = (i.scale || 1) * (i.flipY ? -1 : 1);
  if (Math.abs(sx) < 1e-4 || Math.abs(sy) < 1e-4) return whole;
  const { drawW, drawH } = coverSize(i.srcW, i.srcH, i.frameW, i.frameH, i.zoom || 1);
  const x0 = (i.frameW - drawW) / 2;
  const y0 = (i.frameH - drawH) / 2;
  const cx = i.baseCx + i.posX * i.frameW;
  const cy = i.baseCy + i.posY * i.frameH;
  const rad = (-(i.rotationDeg || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Canvas point -> source-normalized point (inverse of translate(c)·rotate·scale·translate(-base))
  const toSource = (qx: number, qy: number) => {
    const dx = qx - cx;
    const dy = qy - cy;
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    const px = rx / sx + i.baseCx;
    const py = ry / sy + i.baseCy;
    return { u: (px - x0) / drawW, v: (py - y0) / drawH };
  };
  const corners = [
    toSource(0, 0),
    toSource(i.frameW, 0),
    toSource(0, i.frameH),
    toSource(i.frameW, i.frameH),
  ];
  let minU = Math.min(...corners.map((c) => c.u));
  let maxU = Math.max(...corners.map((c) => c.u));
  let minV = Math.min(...corners.map((c) => c.v));
  let maxV = Math.max(...corners.map((c) => c.v));
  if (![minU, maxU, minV, maxV].every(Number.isFinite)) return whole;
  const pad = i.pad ?? 0.08;
  const padU = (maxU - minU) * pad;
  const padV = (maxV - minV) * pad;
  minU = Math.max(0, minU - padU);
  maxU = Math.min(1, maxU + padU);
  minV = Math.max(0, minV - padV);
  maxV = Math.min(1, maxV + padV);
  if (maxU - minU < 0.01 || maxV - minV < 0.01) return whole;
  return { x: minU, y: minV, w: maxU - minU, h: maxV - minV };
}

/** True when `outer` covers `inner` (with a small tolerance). */
export function regionCovers(outer: MatteRegion | undefined, inner: MatteRegion, tol = 0.02): boolean {
  const o = outer ?? { x: 0, y: 0, w: 1, h: 1 };
  return (
    inner.x >= o.x - tol &&
    inner.y >= o.y - tol &&
    inner.x + inner.w <= o.x + o.w + tol &&
    inner.y + inner.h <= o.y + o.h + tol
  );
}
