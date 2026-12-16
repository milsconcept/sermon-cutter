import type {
  ClipMaskConfig,
  ClipMaskKeyframeSample,
  ClipMaskMode,
  KeyframePoint,
  MotionTrackSample,
  PlanarQuadPoint,
} from '../types/project';
import { upsertKeyframe } from '../lib/keyframes';

export interface NormBox {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

export interface EvaluatedMaskShape {
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotation: number;
  cornerRadius: number;
  points?: Array<{ x: number; y: number }>;
  scaleMul: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export interface MediaTransformSnapshot {
  posX?: number;
  posY?: number;
  scale?: number;
  rotation?: number;
  flipX?: boolean;
  flipY?: boolean;
}

/**
 * Computes how `drawCoverMedia()` sizes a source asset inside a target canvas of `dstW × dstH`.
 */
export function getCoverDrawSize(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  zoom = 1,
): { drawW: number; drawH: number } {
  const srcRatio = Math.max(0.1, srcW) / Math.max(0.1, srcH);
  const dstRatio = Math.max(0.1, dstW) / Math.max(0.1, dstH);
  if (srcRatio > dstRatio) {
    const drawH = dstH * zoom;
    return { drawW: drawH * srcRatio, drawH };
  }
  const drawW = dstW * zoom;
  return { drawW, drawH: drawW / srcRatio };
}

/**
 * Maps a single raw source normalized point `[0..1]` to preview canvas normalized coordinates `[0..1]`.
 */
export function mapSourceNormPointToCanvasNorm(
  pt: PlanarQuadPoint,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  tx: MediaTransformSnapshot = {},
  zoom = 1,
): PlanarQuadPoint {
  const { drawW, drawH } = getCoverDrawSize(srcW, srcH, dstW, dstH, zoom);
  const scale = tx.scale ?? 1;
  const rotRad = ((tx.rotation ?? 0) * Math.PI) / 180;
  const fx = (pt.x - 0.5) * drawW * (tx.flipX ? -1 : 1) * scale;
  const fy = (pt.y - 0.5) * drawH * (tx.flipY ? -1 : 1) * scale;
  const rx = fx * Math.cos(rotRad) - fy * Math.sin(rotRad);
  const ry = fx * Math.sin(rotRad) + fy * Math.cos(rotRad);
  return {
    x: 0.5 + (tx.posX ?? 0) + rx / Math.max(1, dstW),
    y: 0.5 + (tx.posY ?? 0) + ry / Math.max(1, dstH),
  };
}

/**
 * Inverse maps a preview canvas normalized point `[0..1]` back into raw source media `[0..1]`.
 */
export function mapCanvasNormPointToSourceNorm(
  pt: PlanarQuadPoint,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  tx: MediaTransformSnapshot = {},
  zoom = 1,
): PlanarQuadPoint {
  const { drawW, drawH } = getCoverDrawSize(srcW, srcH, dstW, dstH, zoom);
  const scale = Math.max(0.05, tx.scale ?? 1);
  const rotRad = -((tx.rotation ?? 0) * Math.PI) / 180;
  const rx = (pt.x - 0.5 - (tx.posX ?? 0)) * dstW;
  const ry = (pt.y - 0.5 - (tx.posY ?? 0)) * dstH;
  const fx = rx * Math.cos(rotRad) - ry * Math.sin(rotRad);
  const fy = rx * Math.sin(rotRad) + ry * Math.cos(rotRad);
  return {
    x: clamp(0.5 + fx / (drawW * scale * (tx.flipX ? -1 : 1)), 0.01, 0.99),
    y: clamp(0.5 + fy / (drawH * scale * (tx.flipY ? -1 : 1)), 0.01, 0.99),
  };
}

/**
 * Maps a source-frame normalized box `[0..1]` to destination canvas normalized space `[0..1]`,
 * accounting for cover aspect crop plus clip transform (`posX`, `posY`, `scale`, `rotation`, `flip`).
 */
export function mapSourceNormToCanvasNorm(
  box: NormBox,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  tx: MediaTransformSnapshot = {},
  zoom = 1,
): NormBox {
  const { drawW, drawH } = getCoverDrawSize(srcW, srcH, dstW, dstH, zoom);
  const scale = tx.scale ?? 1;
  const center = mapSourceNormPointToCanvasNorm({ x: box.cx, y: box.cy }, srcW, srcH, dstW, dstH, tx, zoom);

  return {
    cx: center.x,
    cy: center.y,
    w: (box.w * drawW * scale) / Math.max(1, dstW),
    h: (box.h * drawH * scale) / Math.max(1, dstH),
  };
}

/**
 * Inverse maps a preview-canvas normalized box `[0..1]` back into raw source-media normalized coordinates `[0..1]`.
 */
export function mapCanvasNormToSourceNorm(
  box: NormBox,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  tx: MediaTransformSnapshot = {},
  zoom = 1,
  minBoxSize = 0.03,
): NormBox {
  const { drawW, drawH } = getCoverDrawSize(srcW, srcH, dstW, dstH, zoom);
  const scale = Math.max(0.05, tx.scale ?? 1);
  const center = mapCanvasNormPointToSourceNorm({ x: box.cx, y: box.cy }, srcW, srcH, dstW, dstH, tx, zoom);
  const sw = (box.w * dstW) / (drawW * scale);
  const sh = (box.h * dstH) / (drawH * scale);

  return {
    cx: clamp(center.x, 0.02, 0.98),
    cy: clamp(center.y, 0.02, 0.98),
    w: clamp(sw, minBoxSize, 0.96),
    h: clamp(sh, minBoxSize, 0.96),
  };
}

export function createDefaultMaskConfig(mode: ClipMaskMode = 'rect'): ClipMaskConfig {
  const defaultPolygon = [
    { x: 0.5, y: 0.2 },
    { x: 0.78, y: 0.5 },
    { x: 0.5, y: 0.8 },
    { x: 0.22, y: 0.5 },
  ];
  return {
    enabled: mode !== 'none',
    mode,
    shape: {
      cx: 0.5,
      cy: 0.5,
      w: mode === 'rect' ? 0.48 : 0.42,
      h: mode === 'rect' ? 0.48 : 0.54,
      rotation: 0,
      cornerRadius: mode === 'rect' ? 0.04 : 0,
      ...(mode === 'polygon' ? { points: defaultPolygon } : {}),
    },
    featherPx: mode === 'auto-human' || mode === 'ai-subject-brush' || mode === 'person' ? 2 : 8,
    expansionPx: 0,
    invert: false,
    opacity: 1,
    humanThreshold: 0.5,
    aiBackend: 'mediapipe',
  };
}

/**
 * Downsamples RGBA pixel bytes to a normalized grayscale Float32Array `[0..1]` for fast frame correlation.
 */
export function rgbaToGrayDownsampled(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Float32Array {
  const out = new Float32Array(dstW * dstH);
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return out;
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / dstH));
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / dstW));
      const idx = (sy * srcW + sx) * 4;
      const luma = (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) / 255;
      out[y * dstW + x] = luma;
    }
  }
  return out;
}

/**
 * Extracts a cropped template patch from a grayscale frame for normalized cross-correlation tracking.
 */
export function extractLumaPatch(
  luma: Float32Array,
  frameW: number,
  frameH: number,
  box: NormBox,
): { patch: Float32Array; pw: number; ph: number } {
  const pw = clamp(Math.round(box.w * frameW), 10, Math.min(frameW, 120));
  const ph = clamp(Math.round(box.h * frameH), 10, Math.min(frameH, 120));
  const startX = clamp(Math.round(box.cx * frameW - pw * 0.5), 0, Math.max(0, frameW - pw));
  const startY = clamp(Math.round(box.cy * frameH - ph * 0.5), 0, Math.max(0, frameH - ph));

  const patch = new Float32Array(pw * ph);
  for (let y = 0; y < ph; y++) {
    const sy = Math.min(frameH - 1, startY + y);
    for (let x = 0; x < pw; x++) {
      const sx = Math.min(frameW - 1, startX + x);
      patch[y * pw + x] = luma[sy * frameW + sx];
    }
  }
  return { patch, pw, ph };
}

/**
 * Computes normalized cross-correlation (NCC in `[-1, 1]`) between a template patch and candidate frame region.
 */
function scorePatchNcc(
  frame: Float32Array,
  fw: number,
  fh: number,
  topLeftX: number,
  topLeftY: number,
  patch: Float32Array,
  pw: number,
  ph: number,
  scaleX = 1,
  scaleY = 1,
  stride = 2,
): number {
  let sumA = 0;
  let sumB = 0;
  let sumAA = 0;
  let sumBB = 0;
  let sumAB = 0;
  let n = 0;

  for (let py = 0; py < ph; py += stride) {
    const fy = Math.round(topLeftY + py * scaleY);
    if (fy < 0 || fy >= fh) continue;
    for (let px = 0; px < pw; px += stride) {
      const fx = Math.round(topLeftX + px * scaleX);
      if (fx < 0 || fx >= fw) continue;
      const a = patch[py * pw + px];
      const b = frame[fy * fw + fx];
      sumA += a;
      sumB += b;
      sumAA += a * a;
      sumBB += b * b;
      sumAB += a * b;
      n++;
    }
  }

  if (n < 6) return -1;
  const meanA = sumA / n;
  const meanB = sumB / n;
  const varA = Math.max(1e-7, sumAA / n - meanA * meanA);
  const varB = Math.max(1e-7, sumBB / n - meanB * meanB);
  const cov = sumAB / n - meanA * meanB;
  return cov / Math.sqrt(varA * varB);
}

/**
 * Coarse-to-fine optical patch tracker over downsampled luma frames.
 * Combines previous-frame correlation with conservative anchor-template blending to minimize drift.
 */
export function computeTrackPatchMatch(
  nextLuma: Float32Array,
  fw: number,
  fh: number,
  prevBox: NormBox,
  prevPatch: Float32Array,
  pw: number,
  ph: number,
  anchorPatch?: Float32Array,
): { nextBox: NormBox; confidence: number } {
  const prevTopX = prevBox.cx * fw - pw * 0.5;
  const prevTopY = prevBox.cy * fh - ph * 0.5;
  const searchRadiusX = Math.max(14, Math.round(fw * 0.14));
  const searchRadiusY = Math.max(12, Math.round(fh * 0.12));

  let bestScore = -2;
  let bestX = prevTopX;
  let bestY = prevTopY;
  let bestScale = 1;

  // Stage 1: coarse grid search (tighter 2px step for small pixel patches like buttons/rings)
  const coarseStep = Math.min(pw, ph) <= 18 ? 2 : 4;
  const maxX = Math.max(0, fw - pw);
  const maxY = Math.max(0, fh - ph);
  const minGx = clamp(Math.floor(prevTopX - searchRadiusX), 0, maxX);
  const maxGx = clamp(Math.ceil(prevTopX + searchRadiusX), 0, maxX);
  const minGy = clamp(Math.floor(prevTopY - searchRadiusY), 0, maxY);
  const maxGy = clamp(Math.ceil(prevTopY + searchRadiusY), 0, maxY);

  for (let y = minGy; y <= maxGy; y += coarseStep) {
    for (let x = minGx; x <= maxGx; x += coarseStep) {
      const sPrev = scorePatchNcc(nextLuma, fw, fh, x, y, prevPatch, pw, ph, 1, 1, 2);
      const sAnch = anchorPatch
        ? scorePatchNcc(nextLuma, fw, fh, x, y, anchorPatch, pw, ph, 1, 1, 2)
        : sPrev;
      const distPenalty = (Math.abs(x - prevTopX) + Math.abs(y - prevTopY)) / (fw + fh) * 0.08;
      const combined = sPrev * 0.65 + sAnch * 0.35 - distPenalty;
      if (combined > bestScore) {
        bestScore = combined;
        bestX = x;
        bestY = y;
      }
    }
  }

  // Stage 2: fine 1px + mild scale refinement around coarse winner
  const coarseX = bestX;
  const coarseY = bestY;
  for (const scaleCandidate of [0.96, 1, 1.04]) {
    const scaledW = pw * scaleCandidate;
    const scaledH = ph * scaleCandidate;
    for (let dy = -3; dy <= 3; dy++) {
      const y = clamp(Math.round(coarseY + (ph - scaledH) * 0.5 + dy), 0, Math.max(0, fh - Math.ceil(scaledH)));
      for (let dx = -3; dx <= 3; dx++) {
        const x = clamp(Math.round(coarseX + (pw - scaledW) * 0.5 + dx), 0, Math.max(0, fw - Math.ceil(scaledW)));
        const sPrev = scorePatchNcc(nextLuma, fw, fh, x, y, prevPatch, pw, ph, scaleCandidate, scaleCandidate, 1);
        const sAnch = anchorPatch
          ? scorePatchNcc(nextLuma, fw, fh, x, y, anchorPatch, pw, ph, scaleCandidate, scaleCandidate, 1)
          : sPrev;
        const combined = sPrev * 0.65 + sAnch * 0.35;
        if (combined > bestScore) {
          bestScore = combined;
          bestX = x;
          bestY = y;
          bestScale = scaleCandidate;
        }
      }
    }
  }

  // Fallback hold if correlation drops very low (temporary occlusion)
  if (bestScore < 0.25) {
    return { nextBox: { ...prevBox }, confidence: Math.max(0, bestScore) };
  }

  const nextW = clamp(prevBox.w * bestScale, 0.03, 0.95);
  const nextH = clamp(prevBox.h * bestScale, 0.03, 0.95);
  const nextCx = clamp((bestX + (pw * bestScale) * 0.5) / fw, nextW * 0.5, 1 - nextW * 0.5);
  const nextCy = clamp((bestY + (ph * bestScale) * 0.5) / fh, nextH * 0.5, 1 - nextH * 0.5);
  return {
    nextBox: { cx: nextCx, cy: nextCy, w: nextW, h: nextH },
    confidence: clamp(bestScore, 0, 1),
  };
}

/**
 * Estimates whether consecutive frames cross a hard camera cut using mean luminance delta + 16-bin histogram distance.
 */
export function detectFrameCutScore(lumaA: Float32Array, lumaB: Float32Array): number {
  const n = Math.min(lumaA.length, lumaB.length);
  if (n === 0) return 0;
  const histA = new Float32Array(16);
  const histB = new Float32Array(16);
  let mad = 0;
  for (let i = 0; i < n; i++) {
    const a = lumaA[i];
    const b = lumaB[i];
    mad += Math.abs(a - b);
    histA[clamp(Math.floor(a * 15.99), 0, 15)]++;
    histB[clamp(Math.floor(b * 15.99), 0, 15)]++;
  }
  mad /= n;
  let l1Hist = 0;
  for (let b = 0; b < 16; b++) {
    l1Hist += Math.abs(histA[b] - histB[b]) / n;
  }
  return mad * 0.6 + l1Hist * 0.4;
}

/**
 * Computes tight normalized bounding box and centroid from an alpha mask buffer (`Uint8Array` or `Float32Array`).
 */
export function computeMaskCentroidAndBox(
  alpha: Uint8ClampedArray | Uint8Array | Float32Array,
  w: number,
  h: number,
  threshold = 0.25,
  isRgba = false,
): NormBox | null {
  if (w <= 0 || h <= 0) return null;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  let sumX = 0;
  let sumY = 0;
  let sumW = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = isRgba ? (y * w + x) * 4 + 3 : y * w + x;
      const raw = alpha[idx];
      const norm = alpha instanceof Float32Array ? raw : raw / 255;
      if (norm >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        sumX += x * norm;
        sumY += y * norm;
        sumW += norm;
      }
    }
  }

  if (sumW <= 0 || maxX < minX || maxY < minY) return null;
  const cx = clamp((sumX / sumW + 0.5) / w, 0.02, 0.98);
  const cy = clamp((sumY / sumW + 0.5) / h, 0.02, 0.98);
  const bw = clamp((maxX - minX + 1) / w, 0.04, 0.98);
  const bh = clamp((maxY - minY + 1) / h, 0.04, 0.98);
  return { cx, cy, w: bw, h: bh };
}

/**
 * Smooths motion track samples in place inside each contiguous non-cut segment so hard camera cuts jump crisply.
 */
export function smoothTrackSamplesCutAware(
  samples: MotionTrackSample[],
  windowRadius = 2,
  deadZoneNorm = 0.015,
): MotionTrackSample[] {
  if (samples.length <= 2) return samples.map((s) => ({ ...s }));
  const sorted = [...samples].sort((a, b) => a.time - b.time);

  // Split into contiguous shot segments at `isCut`
  const segments: MotionTrackSample[][] = [];
  let cur: MotionTrackSample[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].isCut) {
      segments.push(cur);
      cur = [sorted[i]];
    } else {
      cur.push(sorted[i]);
    }
  }
  segments.push(cur);

  const out: MotionTrackSample[] = [];
  for (const seg of segments) {
    let lastCommittedCx = seg[0].cx;
    let lastCommittedCy = seg[0].cy;
    for (let i = 0; i < seg.length; i++) {
      let sx = 0;
      let sy = 0;
      let sw = 0;
      let sh = 0;
      let weightSum = 0;
      for (let k = -windowRadius; k <= windowRadius; k++) {
        const j = i + k;
        if (j < 0 || j >= seg.length) continue;
        const w = (windowRadius + 1 - Math.abs(k)) * Math.max(0.2, seg[j].confidence);
        sx += seg[j].cx * w;
        sy += seg[j].cy * w;
        sw += seg[j].w * w;
        sh += seg[j].h * w;
        weightSum += w;
      }
      let cx = weightSum > 0 ? sx / weightSum : seg[i].cx;
      let cy = weightSum > 0 ? sy / weightSum : seg[i].cy;
      const w = weightSum > 0 ? sw / weightSum : seg[i].w;
      const h = weightSum > 0 ? sh / weightSum : seg[i].h;

      if (Math.hypot(cx - lastCommittedCx, cy - lastCommittedCy) < deadZoneNorm) {
        cx = lastCommittedCx;
        cy = lastCommittedCy;
      } else {
        lastCommittedCx = cx;
        lastCommittedCy = cy;
      }

      out.push({
        ...seg[i],
        cx: Number(cx.toFixed(4)),
        cy: Number(cy.toFixed(4)),
        w: Number(w.toFixed(4)),
        h: Number(h.toFixed(4)),
      });
    }
  }
  return out;
}

/**
 * Computes centroid, bounding size, average scale multiplier, and planar rotation (deg)
 * between an initial 4-corner planar quad and its tracked corners on the current frame.
 */
export function computePlanarTransformFromCorners(
  anchorCorners: PlanarQuadPoint[],
  currentCorners: PlanarQuadPoint[],
): { cx: number; cy: number; w: number; h: number; scaleMul: number; rotationDeg: number } {
  const n = Math.min(anchorCorners.length, currentCorners.length);
  if (n < 3) {
    return { cx: 0.5, cy: 0.5, w: 0.25, h: 0.25, scaleMul: 1, rotationDeg: 0 };
  }
  let acx = 0;
  let acy = 0;
  let ccx = 0;
  let ccy = 0;
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (let i = 0; i < n; i++) {
    acx += anchorCorners[i].x;
    acy += anchorCorners[i].y;
    ccx += currentCorners[i].x;
    ccy += currentCorners[i].y;
    minX = Math.min(minX, currentCorners[i].x);
    maxX = Math.max(maxX, currentCorners[i].x);
    minY = Math.min(minY, currentCorners[i].y);
    maxY = Math.max(maxY, currentCorners[i].y);
  }
  acx /= n;
  acy /= n;
  ccx /= n;
  ccy /= n;

  // Similarity fit: weighted dot/cross over vector pairs from centroid
  let sumDot = 0;
  let sumCross = 0;
  let sumAnchSq = 0;
  let sumCurSq = 0;
  for (let i = 0; i < n; i++) {
    const ax = anchorCorners[i].x - acx;
    const ay = anchorCorners[i].y - acy;
    const bx = currentCorners[i].x - ccx;
    const by = currentCorners[i].y - ccy;
    sumDot += ax * bx + ay * by;
    sumCross += ax * by - ay * bx;
    sumAnchSq += ax * ax + ay * ay;
    sumCurSq += bx * bx + by * by;
  }

  const rotationDeg =
    Math.hypot(sumDot, sumCross) > 1e-6
      ? (Math.atan2(sumCross, sumDot) * 180) / Math.PI
      : 0;
  const scaleMul =
    sumAnchSq > 1e-6 ? clamp(Math.sqrt(sumCurSq / sumAnchSq), 0.2, 4) : 1;

  return {
    cx: clamp(ccx, 0.02, 0.98),
    cy: clamp(ccy, 0.02, 0.98),
    w: clamp(maxX - minX, 0.03, 0.96),
    h: clamp(maxY - minY, 0.03, 0.96),
    scaleMul: Number(scaleMul.toFixed(4)),
    rotationDeg: Number(rotationDeg.toFixed(2)),
  };
}

/**
 * Tracks a 4-corner planar quad across consecutive luma frames by correlating local texture
 * patches at each corner + filtering out low-confidence corners using valid neighbors.
 */
export function trackPlanarQuadFrame(
  prevLuma: Float32Array,
  nextLuma: Float32Array,
  fw: number,
  fh: number,
  anchorCorners: PlanarQuadPoint[],
  prevCorners: PlanarQuadPoint[],
  anchorLuma?: Float32Array,
): { corners: PlanarQuadPoint[]; confidence: number } {
  const cornerSizeX = clamp(Math.round(fw * 0.09) / fw, 0.04, 0.14);
  const cornerSizeY = clamp(Math.round(fh * 0.11) / fh, 0.05, 0.16);
  const extractCornerPatch = (buf: Float32Array, pt: PlanarQuadPoint) => {
    const pw = clamp(Math.round(cornerSizeX * fw), 6, Math.max(8, Math.floor(fw * 0.25)));
    const ph = clamp(Math.round(cornerSizeY * fh), 6, Math.max(8, Math.floor(fh * 0.25)));
    const x0 = clamp(Math.round(pt.x * fw - pw * 0.5), 0, Math.max(0, fw - pw));
    const y0 = clamp(Math.round(pt.y * fh - ph * 0.5), 0, Math.max(0, fh - ph));
    const patch = new Float32Array(pw * ph);
    for (let y = 0; y < ph; y++) {
      for (let x = 0; x < pw; x++) {
        patch[y * pw + x] = buf[(y0 + y) * fw + (x0 + x)];
      }
    }
    return { patch, pw, ph };
  };

  const tracked: Array<{ pt: PlanarQuadPoint; dx: number; dy: number; conf: number }> = [];
  for (let i = 0; i < prevCorners.length; i++) {
    const cPrev = prevCorners[i];
    const pPatch = extractCornerPatch(prevLuma, cPrev);
    const aPatch =
      anchorLuma && anchorCorners[i] ? extractCornerPatch(anchorLuma, anchorCorners[i]).patch : undefined;
    const box: NormBox = { cx: cPrev.x, cy: cPrev.y, w: cornerSizeX, h: cornerSizeY };
    const m = computeTrackPatchMatch(
      nextLuma,
      fw,
      fh,
      box,
      pPatch.patch,
      pPatch.pw,
      pPatch.ph,
      aPatch,
    );
    tracked.push({
      pt: { x: m.nextBox.cx, y: m.nextBox.cy },
      dx: m.nextBox.cx - cPrev.x,
      dy: m.nextBox.cy - cPrev.y,
      conf: m.confidence,
    });
  }

  // Average delta from reliable corners so low-texture corners still follow smoothly
  const good = tracked.filter((t) => t.conf >= 0.4);
  const avgDx =
    good.length > 0 ? good.reduce((s, t) => s + t.dx, 0) / good.length : 0;
  const avgDy =
    good.length > 0 ? good.reduce((s, t) => s + t.dy, 0) / good.length : 0;

  const corners = prevCorners.map((orig, i) => {
    const t = tracked[i];
    if (t && t.conf >= 0.4) {
      return {
        x: clamp(Number(t.pt.x.toFixed(4)), 0.01, 0.99),
        y: clamp(Number(t.pt.y.toFixed(4)), 0.01, 0.99),
      };
    }
    return {
      x: clamp(Number((orig.x + avgDx).toFixed(4)), 0.01, 0.99),
      y: clamp(Number((orig.y + avgDy).toFixed(4)), 0.01, 0.99),
    };
  });

  const meanConf =
    tracked.length > 0
      ? tracked.reduce((s, t) => s + Math.max(0, t.conf), 0) / tracked.length
      : 0;
  return { corners, confidence: clamp(meanConf, 0, 1) };
}

/**
 * Generates `posX` / `posY` / `scale` / `rotation` keyframes that map tracked pixel, box,
 * or planar attributes onto any timeline overlay, shape, caption, or media layer.
 * `followSpeed` (`0.1..2.5`, default `1`) controls smooth trailing follow (`< 1`) vs snappy/amplified response (`> 1`).
 */
export function buildOverlayPinKeyframes(
  samples: MotionTrackSample[],
  baseCenterNorm: { cx: number; cy: number } = { cx: 0.5, cy: 0.5 },
  opts?: {
    offsetX?: number;
    offsetY?: number;
    trackPosition?: boolean;
    trackScale?: boolean;
    trackRotation?: boolean;
    baseScale?: number;
    baseRotation?: number;
    followSpeed?: number;
    smoothingWindow?: number;
  },
): {
  posX?: KeyframePoint[];
  posY?: KeyframePoint[];
  scale?: KeyframePoint[];
  rotation?: KeyframePoint[];
} {
  const smoothed = smoothTrackSamplesCutAware(
    samples,
    opts?.smoothingWindow ?? 1,
    0.003,
  );
  if (smoothed.length === 0) return {};

  const followSpeed = clamp(opts?.followSpeed ?? 1, 0.1, 2.5);
  const trackPosition = opts?.trackPosition !== false;
  const trackScale = Boolean(opts?.trackScale);
  const trackRotation = Boolean(opts?.trackRotation);

  let posX: KeyframePoint[] = [];
  let posY: KeyframePoint[] = [];
  let scale: KeyframePoint[] = [];
  let rotation: KeyframePoint[] = [];

  const offX = opts?.offsetX ?? 0;
  const offY = opts?.offsetY ?? 0;
  const baseW = Math.max(0.03, smoothed[0]?.w ?? 0.2);
  const baseScale = opts?.baseScale ?? 1;
  const baseRotation = opts?.baseRotation ?? 0;

  const anchorSampleX = smoothed[0].cx + offX - baseCenterNorm.cx;
  const anchorSampleY = smoothed[0].cy + offY - baseCenterNorm.cy;
  const emaAlpha = followSpeed < 0.99 ? clamp(followSpeed * 0.65, 0.08, 0.95) : 1;

  let filtX = anchorSampleX;
  let filtY = anchorSampleY;
  let filtScale = baseScale;
  let filtRot = baseRotation + (smoothed[0].rotationDeg ?? 0);

  for (let i = 0; i < smoothed.length; i++) {
    const s = smoothed[i];
    const easing = s.isCut ? 'hold' : 'ease-in-out';

    if (trackPosition) {
      const targetX = s.cx + offX - baseCenterNorm.cx;
      const targetY = s.cy + offY - baseCenterNorm.cy;
      if (i === 0 || s.isCut) {
        filtX = targetX;
        filtY = targetY;
      } else if (followSpeed < 0.99) {
        filtX = filtX + emaAlpha * (targetX - filtX);
        filtY = filtY + emaAlpha * (targetY - filtY);
      } else {
        filtX = anchorSampleX + (targetX - anchorSampleX) * followSpeed;
        filtY = anchorSampleY + (targetY - anchorSampleY) * followSpeed;
      }
      const px = Number(clamp(filtX, -1.45, 1.45).toFixed(4));
      const py = Number(clamp(filtY, -1.45, 1.45).toFixed(4));
      posX = upsertKeyframe(posX, s.time, px, easing, undefined, 0.02);
      posY = upsertKeyframe(posY, s.time, py, easing, undefined, 0.02);
    }

    if (trackScale) {
      const rawRatio = s.scaleMul ?? (s.w / baseW);
      const targetScale = baseScale * (1 + (rawRatio - 1) * followSpeed);
      if (i === 0 || s.isCut) {
        filtScale = targetScale;
      } else if (followSpeed < 0.99) {
        filtScale = filtScale + emaAlpha * (targetScale - filtScale);
      } else {
        filtScale = targetScale;
      }
      const nextScale = Number(clamp(filtScale, 0.15, 4).toFixed(3));
      scale = upsertKeyframe(scale, s.time, nextScale, easing, undefined, 0.02);
    }

    if (trackRotation) {
      const targetRot = baseRotation + (s.rotationDeg ?? 0) * followSpeed;
      if (i === 0 || s.isCut) {
        filtRot = targetRot;
      } else if (followSpeed < 0.99) {
        filtRot = filtRot + emaAlpha * (targetRot - filtRot);
      } else {
        filtRot = targetRot;
      }
      const nextRot = Number(clamp(filtRot, -360, 360).toFixed(2));
      rotation = upsertKeyframe(rotation, s.time, nextRot, easing, undefined, 0.02);
    }
  }

  return {
    ...(trackPosition ? { posX, posY } : {}),
    ...(trackScale ? { scale } : {}),
    ...(trackRotation ? { rotation } : {}),
  };
}

/**
 * Generates cameraman-smoothed, edge-clamped Auto-Reframe (`16:9` → `9:16` / `1:1`) `posX` / `posY` keyframes
 * keeping the tracked human or subject centered in frame without exposing black edge margins.
 */
export function buildAutoReframeKeyframes(
  samples: MotionTrackSample[],
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  opts?: {
    deadZoneNorm?: number;
    smoothingWindow?: number;
    verticalFollow?: boolean;
    followSpeed?: number;
  },
): { posX: KeyframePoint[]; posY: KeyframePoint[] } {
  const smoothed = smoothTrackSamplesCutAware(
    samples,
    opts?.smoothingWindow ?? 3,
    opts?.deadZoneNorm ?? 0.022,
  );
  if (smoothed.length === 0) return { posX: [], posY: [] };

  const followSpeed = clamp(opts?.followSpeed ?? 1, 0.1, 2.5);
  const emaAlpha = followSpeed < 0.99 ? clamp(followSpeed * 0.65, 0.08, 0.95) : 1;

  const srcRatio = Math.max(0.1, srcW) / Math.max(0.1, srcH);
  const dstRatio = Math.max(0.1, dstW) / Math.max(0.1, dstH);

  // Match `drawCoverMedia()` scaling geometry exactly:
  const drawW = srcRatio > dstRatio ? dstH * srcRatio : dstW;
  const drawH = srcRatio > dstRatio ? dstH : dstW / srcRatio;

  const coverRatioX = drawW / dstW;
  const coverRatioY = drawH / dstH;
  const maxPanX = Math.max(0, (drawW - dstW) / (2 * dstW));
  const maxPanY = Math.max(0, (drawH - dstH) / (2 * dstH));

  let posX: KeyframePoint[] = [];
  let posY: KeyframePoint[] = [];
  let filtX = (0.5 - smoothed[0].cx) * coverRatioX;
  let filtY = opts?.verticalFollow ? (0.45 - smoothed[0].cy) * coverRatioY : 0;

  for (let i = 0; i < smoothed.length; i++) {
    const s = smoothed[i];
    const easing = s.isCut ? 'hold' : 'ease-in-out';
    const rawPosX = (0.5 - s.cx) * coverRatioX;
    const rawPosY = opts?.verticalFollow ? (0.45 - s.cy) * coverRatioY : 0;

    if (i === 0 || s.isCut) {
      filtX = rawPosX;
      filtY = rawPosY;
    } else if (followSpeed < 0.99) {
      filtX = filtX + emaAlpha * (rawPosX - filtX);
      filtY = filtY + emaAlpha * (rawPosY - filtY);
    } else {
      filtX = rawPosX * Math.min(1.5, followSpeed);
      filtY = rawPosY * Math.min(1.5, followSpeed);
    }

    const clampedPosX = Number(clamp(filtX, -maxPanX, maxPanX).toFixed(4));
    posX = upsertKeyframe(posX, s.time, clampedPosX, easing, undefined, 0.02);

    const clampedPosY = Number(clamp(filtY, -maxPanY, maxPanY).toFixed(4));
    posY = upsertKeyframe(posY, s.time, clampedPosY, easing, undefined, 0.02);
  }

  return { posX, posY };
}

/**
 * Converts motion track samples into per-frame mask tracking keyframes so shape/brush mattes move with a subject.
 */
export function buildMaskKeyframesFromTrack(
  samples: MotionTrackSample[],
): ClipMaskKeyframeSample[] {
  const smoothed = smoothTrackSamplesCutAware(samples, 1, 0.004);
  const baseW = Math.max(0.04, smoothed[0]?.w ?? 0.25);
  return smoothed.map((s) => ({
    time: Number(s.time.toFixed(3)),
    cx: s.cx,
    cy: s.cy,
    w: s.w,
    h: s.h,
    scale: Number(clamp(s.w / baseW, 0.25, 3).toFixed(3)),
  }));
}

/**
 * Evaluates an animated clip mask's geometric center, dimensions, rotation, and scale factor at `localSec`.
 */
export function evaluateMaskShapeAtTime(
  mask: ClipMaskConfig,
  localSec: number,
): EvaluatedMaskShape {
  const kfs = mask.keyframes;
  const base = mask.shape;
  if (!kfs || kfs.length === 0) {
    return {
      cx: base.cx,
      cy: base.cy,
      w: base.w,
      h: base.h,
      rotation: base.rotation ?? 0,
      cornerRadius: base.cornerRadius ?? 0,
      points: base.points,
      scaleMul: 1,
    };
  }

  const sorted = kfs.length === 1 ? kfs : [...kfs].sort((a, b) => a.time - b.time);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  let cx = base.cx;
  let cy = base.cy;
  let w = base.w;
  let h = base.h;
  let scaleMul = 1;

  if (localSec <= first.time) {
    cx = first.cx;
    cy = first.cy;
    w = first.w ?? base.w;
    h = first.h ?? base.h;
    scaleMul = first.scale ?? 1;
  } else if (localSec >= last.time) {
    cx = last.cx;
    cy = last.cy;
    w = last.w ?? base.w;
    h = last.h ?? base.h;
    scaleMul = last.scale ?? 1;
  } else {
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (localSec >= a.time && localSec <= b.time) {
        const span = Math.max(0.0001, b.time - a.time);
        const t = clamp((localSec - a.time) / span, 0, 1);
        cx = a.cx + (b.cx - a.cx) * t;
        cy = a.cy + (b.cy - a.cy) * t;
        const wa = a.w ?? base.w;
        const wb = b.w ?? base.w;
        const ha = a.h ?? base.h;
        const hb = b.h ?? base.h;
        const sa = a.scale ?? 1;
        const sb = b.scale ?? 1;
        w = wa + (wb - wa) * t;
        h = ha + (hb - ha) * t;
        scaleMul = sa + (sb - sa) * t;
        break;
      }
    }
  }

  // Shift polygon points relative to initial shape center if polygon exists
  const dx = cx - base.cx;
  const dy = cy - base.cy;
  const points = base.points?.map((p) => ({
    x: base.cx + (p.x - base.cx) * scaleMul + dx,
    y: base.cy + (p.y - base.cy) * scaleMul + dy,
  }));

  return {
    cx,
    cy,
    w,
    h,
    rotation: base.rotation ?? 0,
    cornerRadius: base.cornerRadius ?? 0,
    points,
    scaleMul,
  };
}
