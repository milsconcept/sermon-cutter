import type {
  ElementColorGrading,
  ElementTransformAndFx,
  KeyframeEasingPreset,
  KeyframePoint,
  KeyframeTrackProperty,
} from '../types/project';

export const DEFAULT_BEZIER_HANDLES: Record<
  KeyframeEasingPreset,
  [number, number, number, number]
> = {
  linear: [0, 0, 1, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
  hold: [0, 0, 1, 1],
  bezier: [0.25, 0.1, 0.25, 1],
};

export interface EvaluatedElementState {
  posX: number;
  posY: number;
  scale: number;
  rotation: number;
  flipX: boolean;
  flipY: boolean;
  opacity: number;
  volume: number;
  speed: number;
  color: Required<Omit<ElementColorGrading, 'preset'>> & { preset?: string };
}

/**
 * Solves cubic-bezier Y at normalized progress X in `[0, 1]` using Newton-Raphson
 * with binary-search fallback so keyframe curves match CSS/NLE Bezier easing closely.
 */
export function solveCubicBezier(
  x: number,
  handles: [number, number, number, number] = DEFAULT_BEZIER_HANDLES['ease-in-out'],
): number {
  const clampedX = Math.max(0, Math.min(1, x));
  if (clampedX <= 0) return 0;
  if (clampedX >= 1) return 1;

  const [x1, y1, x2, y2] = handles;
  if (x1 === y1 && x2 === y2) return clampedX;

  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;

  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;

  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const sampleDX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;

  // Newton-Raphson iterations first
  let t = clampedX;
  for (let i = 0; i < 8; i++) {
    const err = sampleX(t) - clampedX;
    if (Math.abs(err) < 1e-5) return sampleY(t);
    const dx = sampleDX(t);
    if (Math.abs(dx) < 1e-6) break;
    t -= err / dx;
    if (t < 0 || t > 1) break;
  }

  // Binary search fallback on monotonic [0, 1]
  let lo = 0;
  let hi = 1;
  t = clampedX;
  for (let i = 0; i < 14; i++) {
    const cur = sampleX(t);
    if (Math.abs(cur - clampedX) < 1e-5) break;
    if (cur < clampedX) lo = t;
    else hi = t;
    t = (lo + hi) * 0.5;
  }
  return sampleY(t);
}

export function evaluateSegmentEasing(
  normT: number,
  easing: KeyframeEasingPreset,
  bezier?: [number, number, number, number],
): number {
  const t = Math.max(0, Math.min(1, normT));
  if (easing === 'hold') return t >= 1 ? 1 : 0;
  if (easing === 'linear') return t;
  const handles =
    easing === 'bezier' && bezier ? bezier : DEFAULT_BEZIER_HANDLES[easing] ?? [0, 0, 1, 1];
  return solveCubicBezier(t, handles);
}

/**
 * Evaluates a single property across an optional sorted array of `KeyframePoint`s at `localSec`.
 */
export function evaluateKeyframes(
  baseValue: number,
  points: KeyframePoint[] | undefined,
  localSec: number,
): number {
  if (!points || points.length === 0) return baseValue;
  const sorted =
    points.length === 1
      ? points
      : [...points].sort((a, b) => a.time - b.time);

  if (localSec <= sorted[0].time) return sorted[0].value;
  const last = sorted[sorted.length - 1];
  if (localSec >= last.time) return last.value;

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (localSec >= a.time && localSec <= b.time) {
      const span = b.time - a.time;
      if (span <= 1e-6) return b.value;
      const frac = (localSec - a.time) / span;
      const eased = evaluateSegmentEasing(frac, a.easing, a.bezier);
      return a.value + (b.value - a.value) * eased;
    }
  }
  return last.value;
}

/**
 * Inserts or updates a keyframe on `points` at `timeSec` (snapping to any existing point within `tolerance`).
 */
export function upsertKeyframe(
  points: KeyframePoint[] | undefined,
  timeSec: number,
  value: number,
  easing: KeyframeEasingPreset = 'ease-in-out',
  bezier?: [number, number, number, number],
  tolerance = 0.08,
): KeyframePoint[] {
  const t = Math.max(0, Number(timeSec.toFixed(3)));
  const existing = [...(points ?? [])].sort((a, b) => a.time - b.time);
  const hitIdx = existing.findIndex((k) => Math.abs(k.time - t) <= tolerance);
  if (hitIdx >= 0) {
    existing[hitIdx] = {
      ...existing[hitIdx],
      value: Number(value.toFixed(4)),
    };
    return existing;
  }
  existing.push({
    id: crypto.randomUUID(),
    time: t,
    value: Number(value.toFixed(4)),
    easing,
    bezier: easing === 'bezier' ? (bezier ?? [0.25, 0.1, 0.25, 1]) : bezier,
  });
  return existing.sort((a, b) => a.time - b.time);
}

export function removeKeyframeNear(
  points: KeyframePoint[] | undefined,
  timeSec: number,
  tolerance = 0.08,
): KeyframePoint[] {
  if (!points || points.length === 0) return [];
  return points.filter((k) => Math.abs(k.time - timeSec) > tolerance);
}

export function hasKeyframeNear(
  points: KeyframePoint[] | undefined,
  timeSec: number,
  tolerance = 0.08,
): boolean {
  if (!points || points.length === 0) return false;
  return points.some((k) => Math.abs(k.time - timeSec) <= tolerance);
}

export function evaluateElementTransformAndFx(
  element: ElementTransformAndFx & { opacity?: number; gain?: number },
  localSec: number,
  fallbackOpacity = 1,
): EvaluatedElementState {
  const k = element.keyframes;
  const c = element.color ?? {};
  return {
    posX: evaluateKeyframes(element.posX ?? 0, k?.posX, localSec),
    posY: evaluateKeyframes(element.posY ?? 0, k?.posY, localSec),
    scale: Math.max(0.05, Math.min(8, evaluateKeyframes(element.scale ?? 1, k?.scale, localSec))),
    rotation: evaluateKeyframes(element.rotation ?? 0, k?.rotation, localSec),
    flipX: Boolean(element.flipX),
    flipY: Boolean(element.flipY),
    opacity: Math.max(
      0,
      Math.min(1, evaluateKeyframes(element.opacity ?? fallbackOpacity, k?.opacity, localSec)),
    ),
    volume: Math.max(
      0,
      Math.min(2, evaluateKeyframes(element.gain ?? 1, k?.volume, localSec)),
    ),
    speed: Math.max(
      0.25,
      Math.min(4, evaluateKeyframes(element.speed ?? 1, k?.speed, localSec)),
    ),
    color: {
      brightness: evaluateKeyframes(c.brightness ?? 0, k?.brightness, localSec),
      contrast: evaluateKeyframes(c.contrast ?? 0, k?.contrast, localSec),
      saturation: evaluateKeyframes(c.saturation ?? 0, k?.saturation, localSec),
      temperature: evaluateKeyframes(c.temperature ?? 0, k?.temperature, localSec),
      hueRotate: evaluateKeyframes(c.hueRotate ?? 0, k?.hueRotate, localSec),
      blur: Math.max(0, evaluateKeyframes(c.blur ?? 0, k?.blur, localSec)),
      vignette: Math.max(0, Math.min(1, evaluateKeyframes(c.vignette ?? 0, k?.vignette, localSec))),
      preset: c.preset,
    },
  };
}

/**
 * Integrates source elapsed time across a constant or keyframed Speed Ramp curve
 * over `[0, localTimelineSec]` using trapezoidal quadrature.
 */
export function integrateSpeedRamp(
  baseSpeed: number,
  speedKeyframes: KeyframePoint[] | undefined,
  localTimelineSec: number,
): number {
  const safeT = Math.max(0, localTimelineSec);
  if (safeT <= 1e-6) return 0;
  const clampedBase = Math.max(0.25, Math.min(4, baseSpeed || 1));
  if (!speedKeyframes || speedKeyframes.length === 0) {
    return safeT * clampedBase;
  }

  const steps = Math.max(12, Math.min(240, Math.ceil(safeT * 30)));
  const dt = safeT / steps;
  let sum = 0;
  let prevVal = Math.max(0.25, Math.min(4, evaluateKeyframes(clampedBase, speedKeyframes, 0)));
  for (let i = 1; i <= steps; i++) {
    const curT = i * dt;
    const curVal = Math.max(
      0.25,
      Math.min(4, evaluateKeyframes(clampedBase, speedKeyframes, curT)),
    );
    sum += (prevVal + curVal) * 0.5 * dt;
    prevVal = curVal;
  }
  return sum;
}

/**
 * Builds a deterministic Canvas2D `ctx.filter` string for color grading & blur.
 * Returns empty string when all adjustments are neutral to avoid unnecessary GPU overhead.
 */
export function buildCanvasColorFilter(
  color: EvaluatedElementState['color'],
): string {
  const parts: string[] = [];
  if (Math.abs(color.brightness) > 0.5) {
    parts.push(`brightness(${Math.max(0, 100 + color.brightness).toFixed(1)}%)`);
  }
  if (Math.abs(color.contrast) > 0.5) {
    parts.push(`contrast(${Math.max(0, 100 + color.contrast).toFixed(1)}%)`);
  }
  if (Math.abs(color.saturation) > 0.5) {
    parts.push(`saturate(${Math.max(0, 100 + color.saturation).toFixed(1)}%)`);
  }
  if (color.temperature > 0.5) {
    parts.push(`sepia(${Math.min(70, color.temperature * 0.55).toFixed(1)}%)`);
  } else if (color.temperature < -0.5) {
    parts.push(`hue-rotate(${Math.max(-35, color.temperature * 0.3).toFixed(1)}deg)`);
  }
  if (Math.abs(color.hueRotate) > 0.5) {
    parts.push(`hue-rotate(${color.hueRotate.toFixed(1)}deg)`);
  }
  if (color.blur > 0.1) {
    parts.push(`blur(${color.blur.toFixed(1)}px)`);
  }
  return parts.join(' ');
}

export const COLOR_GRADING_PRESETS: Array<{
  id: string;
  label: string;
  color: ElementColorGrading;
}> = [
  {
    id: 'neutral',
    label: 'Neutral',
    color: { brightness: 0, contrast: 0, saturation: 0, temperature: 0, hueRotate: 0, blur: 0, vignette: 0 },
  },
  {
    id: 'warm-pulpit',
    label: 'Warm Pulpit',
    color: { brightness: 5, contrast: 12, saturation: 14, temperature: 22, hueRotate: 0, blur: 0, vignette: 0.2 },
  },
  {
    id: 'crisp-broadcast',
    label: 'Broadcast',
    color: { brightness: 4, contrast: 16, saturation: 8, temperature: -4, hueRotate: 0, blur: 0, vignette: 0.08 },
  },
  {
    id: 'moody-cinema',
    label: 'Moody Film',
    color: { brightness: -6, contrast: 24, saturation: -12, temperature: -10, hueRotate: 0, blur: 0, vignette: 0.42 },
  },
  {
    id: 'vibrant-reel',
    label: 'Vibrant Reel',
    color: { brightness: 6, contrast: 14, saturation: 28, temperature: 8, hueRotate: 0, blur: 0, vignette: 0.12 },
  },
  {
    id: 'bw-dramatic',
    label: 'B&W Drama',
    color: { brightness: 2, contrast: 32, saturation: -100, temperature: 0, hueRotate: 0, blur: 0, vignette: 0.35 },
  },
];

export const KEYFRAME_PROP_LABELS: Record<KeyframeTrackProperty, string> = {
  posX: 'Position X',
  posY: 'Position Y',
  scale: 'Scale',
  rotation: 'Rotation',
  opacity: 'Opacity',
  volume: 'Volume',
  speed: 'Speed Ramp',
  brightness: 'Brightness',
  contrast: 'Contrast',
  saturation: 'Saturation',
  temperature: 'Temperature',
  hueRotate: 'Hue Rotate',
  blur: 'Blur',
  vignette: 'Vignette',
};
