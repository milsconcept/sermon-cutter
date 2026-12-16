/**
 * Pure (DOM-free) logic behind "Keep Person" masking:
 *  - choosing which detected person instance the user meant with a box or click,
 *  - following that person frame-to-frame by box overlap with a constant-velocity prediction,
 *  - turning per-person segmentation confidences into one alpha matte that keeps only the chosen
 *    person (other people are suppressed even where their silhouettes touch).
 *
 * All boxes are normalized `{cx, cy, w, h}` in [0..1] of the frame they were measured in.
 */
import type { PersonTrackSample } from '../types/project';

export interface NormBoxLike {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

export interface PersonInstance {
  box: NormBoxLike;
  /**
   * Optional fraction [0..1] of this person's mask mass that falls inside the user's box.
   * More reliable than box overlap when people stand close together.
   */
  inside?: number;
}

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function boxIntersection(a: NormBoxLike, b: NormBoxLike): number {
  const ix =
    Math.min(a.cx + a.w / 2, b.cx + b.w / 2) - Math.max(a.cx - a.w / 2, b.cx - b.w / 2);
  const iy =
    Math.min(a.cy + a.h / 2, b.cy + b.h / 2) - Math.max(a.cy - a.h / 2, b.cy - b.h / 2);
  return Math.max(0, ix) * Math.max(0, iy);
}

export function boxIoU(a: NormBoxLike, b: NormBoxLike): number {
  const inter = boxIntersection(a, b);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function pointInBox(x: number, y: number, b: NormBoxLike): boolean {
  return Math.abs(x - b.cx) <= b.w / 2 && Math.abs(y - b.cy) <= b.h / 2;
}

/**
 * How well a detected person matches the box the user drew. 0 means no overlap at all.
 */
export function scorePersonForBox(inst: PersonInstance, target: NormBoxLike): number {
  const inter = boxIntersection(inst.box, target);
  if (inter <= 0) return 0;
  const instArea = Math.max(1e-6, inst.box.w * inst.box.h);
  const targetArea = Math.max(1e-6, target.w * target.h);
  const iou = boxIoU(inst.box, target);
  // Share of the person that lies inside the drawn box.
  const containment = inst.inside ?? inter / instArea;
  // Share of the drawn box the person fills (a loose box should still pick the person in it).
  const fill = inter / targetArea;
  const centerInside = pointInBox(inst.box.cx, inst.box.cy, target) ? 1 : 0;
  const dist =
    Math.hypot(inst.box.cx - target.cx, inst.box.cy - target.cy) /
    Math.max(0.05, Math.sqrt(targetArea));
  return 0.35 * iou + 0.35 * containment + 0.1 * fill + 0.2 * centerInside - 0.08 * Math.min(2, dist);
}

/**
 * Picks the person instance the user meant with `target`. Returns -1 when nobody overlaps it enough.
 */
export function selectPersonInstance(
  instances: PersonInstance[],
  target: NormBoxLike,
  minScore = 0.12,
): number {
  let best = -1;
  let bestScore = minScore;
  instances.forEach((inst, i) => {
    const s = scorePersonForBox(inst, target);
    if (s > bestScore) {
      bestScore = s;
      best = i;
    }
  });
  return best;
}

/**
 * Picks the person under a single click. Prefers instances whose box contains the point; among those
 * the smallest box wins (the person in front). Falls back to the nearest centre within `maxDist`.
 */
export function selectPersonAtPoint(
  instances: PersonInstance[],
  x: number,
  y: number,
  maxDist = 0.12,
): number {
  let best = -1;
  let bestArea = Infinity;
  instances.forEach((inst, i) => {
    if (!pointInBox(x, y, inst.box)) return;
    const area = inst.box.w * inst.box.h;
    if (area < bestArea) {
      bestArea = area;
      best = i;
    }
  });
  if (best >= 0) return best;
  let bestDist = maxDist;
  instances.forEach((inst, i) => {
    const d = Math.hypot(inst.box.cx - x, inst.box.cy - y);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return best;
}

export interface PersonTrackStep {
  /** Index of the matched instance, or -1 when the person was not found on this frame. */
  index: number;
  box: NormBoxLike;
  lost: boolean;
}

/**
 * Follows one person through a sequence of frames by matching each frame's detections against a
 * constant-velocity prediction of the previous box (IoU + centre distance + size consistency).
 * When nobody matches, the box coasts on the prediction and the search radius widens.
 */
export class PersonTracker {
  box: NormBoxLike;
  private vx = 0;
  private vy = 0;
  lostSteps = 0;

  constructor(initial: NormBoxLike) {
    this.box = { ...initial };
  }

  predict(): NormBoxLike {
    return {
      cx: clamp(this.box.cx + this.vx, 0, 1),
      cy: clamp(this.box.cy + this.vy, 0, 1),
      w: this.box.w,
      h: this.box.h,
    };
  }

  /** Match score of a detection against the predicted box; -Infinity when it fails the gate. */
  matchScore(candidate: NormBoxLike, predicted = this.predict()): number {
    const iou = boxIoU(candidate, predicted);
    const scale = Math.max(0.04, Math.sqrt(predicted.w * predicted.h));
    const centerDist = Math.hypot(candidate.cx - predicted.cx, candidate.cy - predicted.cy) / scale;
    const sizeRatio =
      Math.max(1e-4, candidate.w * candidate.h) / Math.max(1e-4, predicted.w * predicted.h);
    const sizePenalty = Math.abs(Math.log(sizeRatio));
    // Search radius grows while the person is lost so they can be re-acquired nearby.
    const gateDist = 0.6 + Math.min(1.2, this.lostSteps * 0.15);
    if (iou < 0.12 && centerDist > gateDist) return -Infinity;
    if (sizePenalty > Math.log(3)) return -Infinity;
    return iou + 0.5 * (1 - Math.min(1, centerDist / gateDist)) - 0.3 * sizePenalty;
  }

  step(instances: PersonInstance[]): PersonTrackStep {
    const predicted = this.predict();
    let best = -1;
    let bestScore = -Infinity;
    instances.forEach((inst, i) => {
      const s = this.matchScore(inst.box, predicted);
      if (s > bestScore) {
        bestScore = s;
        best = i;
      }
    });

    if (best < 0) {
      this.box = predicted;
      this.vx *= 0.5;
      this.vy *= 0.5;
      this.lostSteps += 1;
      return { index: -1, box: { ...this.box }, lost: true };
    }

    const det = instances[best].box;
    const prev = this.box;
    // Trust the detection, lightly smoothed against the prediction to avoid jitter.
    const a = 0.8;
    const next: NormBoxLike = {
      cx: det.cx * a + predicted.cx * (1 - a),
      cy: det.cy * a + predicted.cy * (1 - a),
      w: det.w * a + predicted.w * (1 - a),
      h: det.h * a + predicted.h * (1 - a),
    };
    this.vx = 0.6 * this.vx + 0.4 * (next.cx - prev.cx);
    this.vy = 0.6 * this.vy + 0.4 * (next.cy - prev.cy);
    this.box = next;
    this.lostSteps = 0;
    return { index: best, box: { ...next }, lost: false };
  }
}

/**
 * Runs `PersonTracker` over pre-computed detections, forward and backward from the anchor frame.
 * `frames` must be sorted by `srcTime`. Returns one sample per frame (plus the anchor), sorted.
 */
export function trackPersonThroughFrames(
  frames: Array<{ srcTime: number; instances: PersonInstance[] }>,
  anchorSrcTime: number,
  anchorBox: NormBoxLike,
): PersonTrackSample[] {
  const out: PersonTrackSample[] = [{ srcTime: anchorSrcTime, ...anchorBox }];
  const forward = frames.filter((f) => f.srcTime > anchorSrcTime + 1e-4);
  const backward = frames.filter((f) => f.srcTime < anchorSrcTime - 1e-4).reverse();
  for (const chain of [forward, backward]) {
    const tracker = new PersonTracker(anchorBox);
    for (const f of chain) {
      const r = tracker.step(f.instances);
      out.push({ srcTime: f.srcTime, ...r.box, ...(r.lost ? { lost: true } : {}) });
    }
  }
  return out.sort((a, b) => a.srcTime - b.srcTime);
}

/** Linear interpolation of the tracked box at `srcTime` (held at the ends). */
export function interpolatePersonTrack(
  track: PersonTrackSample[] | undefined,
  srcTime: number,
): NormBoxLike | null {
  if (!track || track.length === 0) return null;
  if (srcTime <= track[0].srcTime) return pickBox(track[0]);
  const last = track[track.length - 1];
  if (srcTime >= last.srcTime) return pickBox(last);
  let lo = 0;
  let hi = track.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (track[mid].srcTime <= srcTime) lo = mid;
    else hi = mid;
  }
  const a = track[lo];
  const b = track[hi];
  const t = (srcTime - a.srcTime) / Math.max(1e-6, b.srcTime - a.srcTime);
  return {
    cx: a.cx + (b.cx - a.cx) * t,
    cy: a.cy + (b.cy - a.cy) * t,
    w: a.w + (b.w - a.w) * t,
    h: a.h + (b.h - a.h) * t,
  };
}

function pickBox(s: NormBoxLike): NormBoxLike {
  return { cx: s.cx, cy: s.cy, w: s.w, h: s.h };
}

/**
 * Region of the frame to analyse around a person box: generous margins so the pose model sees
 * the whole body and the person can move between samples, clamped to the frame.
 */
export function computePersonCropRegion(box: NormBoxLike, margin = 1): CropRect {
  const w = clamp(box.w * (1 + 1.2 * margin) + 0.08, 0.3, 1);
  const h = clamp(box.h * (1 + 0.6 * margin) + 0.08, 0.35, 1);
  const x = clamp(box.cx - w / 2, 0, 1 - w);
  const y = clamp(box.cy - h / 2, 0, 1 - h);
  return { x, y, w, h };
}

export function frameBoxToCrop(box: NormBoxLike, crop: CropRect): NormBoxLike {
  return {
    cx: (box.cx - crop.x) / crop.w,
    cy: (box.cy - crop.y) / crop.h,
    w: box.w / crop.w,
    h: box.h / crop.h,
  };
}

export function cropBoxToFrame(box: NormBoxLike, crop: CropRect): NormBoxLike {
  return {
    cx: crop.x + box.cx * crop.w,
    cy: crop.y + box.cy * crop.h,
    w: box.w * crop.w,
    h: box.h * crop.h,
  };
}

/** Bounding box of mask values >= `threshold`, or null if the mask is (nearly) empty. */
export function boxFromConfidence(
  conf: ArrayLike<number>,
  w: number,
  h: number,
  threshold = 0.5,
  minPixels = 12,
): NormBoxLike | null {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  let count = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (conf[row + x] >= threshold) {
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (count < minPixels || maxX < 0) return null;
  return {
    cx: (minX + maxX + 1) / 2 / w,
    cy: (minY + maxY + 1) / 2 / h,
    w: (maxX - minX + 1) / w,
    h: (maxY - minY + 1) / h,
  };
}

/** Fraction [0..1] of the mask's confidence mass that lies inside `box`. */
export function confidenceMassInsideBox(
  conf: ArrayLike<number>,
  w: number,
  h: number,
  box: NormBoxLike,
): number {
  const x0 = Math.floor((box.cx - box.w / 2) * w);
  const x1 = Math.ceil((box.cx + box.w / 2) * w);
  const y0 = Math.floor((box.cy - box.h / 2) * h);
  const y1 = Math.ceil((box.cy + box.h / 2) * h);
  let total = 0;
  let inside = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const yIn = y >= y0 && y < y1;
    for (let x = 0; x < w; x++) {
      const v = conf[row + x];
      if (v <= 0.05) continue;
      total += v;
      if (yIn && x >= x0 && x < x1) inside += v;
    }
  }
  return total > 0 ? inside / total : 0;
}

/** Soft attenuation [0..1] for pixel (x, y) relative to an expanded gate box with a soft margin. */
function gateWeight(
  px: number,
  py: number,
  gate: NormBoxLike | undefined,
  softness: number,
): number {
  if (!gate) return 1;
  const dx = Math.abs(px - gate.cx) - gate.w / 2;
  const dy = Math.abs(py - gate.cy) - gate.h / 2;
  const d = Math.max(dx, dy);
  if (d <= 0) return 1;
  return clamp(1 - d / Math.max(1e-4, softness), 0, 1);
}

export interface PersonMatteOptions {
  /** Confidence ramp: below `lo` is fully transparent, above `hi` fully opaque. */
  lo?: number;
  hi?: number;
  /** Optional box (in mask coordinates) outside of which everything is removed. */
  gate?: NormBoxLike;
  /** Width of the soft fade outside `gate`, normalized. */
  gateSoftness?: number;
}

/**
 * Builds an alpha matte (0..255 per pixel) keeping only `instanceMasks[chosen]`. Wherever another
 * person's confidence beats the chosen one, the pixel is removed, so touching or overlapping
 * neighbours do not bleed into the cut-out.
 */
export function composePersonMatte(
  instanceMasks: ArrayLike<number>[],
  chosen: number,
  w: number,
  h: number,
  opts: PersonMatteOptions = {},
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  const mine = instanceMasks[chosen];
  if (!mine) return out;
  const lo = opts.lo ?? 0.35;
  const hi = Math.max(lo + 0.01, opts.hi ?? 0.65);
  const soft = opts.gateSoftness ?? 0.04;
  for (let y = 0; y < h; y++) {
    const py = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = mine[i] ?? 0;
      if (p <= lo) continue;
      let other = 0;
      for (let k = 0; k < instanceMasks.length; k++) {
        if (k === chosen) continue;
        const v = instanceMasks[k][i] ?? 0;
        if (v > other) other = v;
      }
      let a = clamp((p - lo) / (hi - lo), 0, 1);
      if (other > lo) {
        // Contested pixel: it belongs to whoever is more confident (soft over a narrow band).
        a *= clamp((p - other) * 8 + 0.5, 0, 1);
      }
      if (a > 0 && opts.gate) a *= gateWeight((x + 0.5) / w, py, opts.gate, soft);
      out[i] = Math.round(a * 255);
    }
  }
  return out;
}

/**
 * Fallback when the pose model cannot isolate the person (too small, back turned, heavily cropped):
 * keep generic "person" pixels from a whole-scene segmenter, but only inside the person's box and
 * never where another detected person is.
 */
export function composeBoxedPeopleMatte(
  allPeople: ArrayLike<number>,
  otherInstances: ArrayLike<number>[],
  w: number,
  h: number,
  box: NormBoxLike,
  opts: PersonMatteOptions = {},
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  const lo = opts.lo ?? 0.35;
  const hi = Math.max(lo + 0.01, opts.hi ?? 0.65);
  const soft = opts.gateSoftness ?? 0.03;
  for (let y = 0; y < h; y++) {
    const py = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = allPeople[i] ?? 0;
      if (p <= lo) continue;
      let other = 0;
      for (const m of otherInstances) {
        const v = m[i] ?? 0;
        if (v > other) other = v;
      }
      if (other >= 0.5) continue;
      const a = clamp((p - lo) / (hi - lo), 0, 1) * gateWeight((x + 0.5) / w, py, box, soft);
      out[i] = Math.round(a * 255);
    }
  }
  return out;
}
