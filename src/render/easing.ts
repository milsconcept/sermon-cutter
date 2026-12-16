export function clamp(val: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, val));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function easeOutCubic(t: number): number {
  const x = clamp(t);
  return 1 - Math.pow(1 - x, 3);
}

export function easeInCubic(t: number): number {
  const x = clamp(t);
  return x * x * x;
}

export function easeOutQuint(t: number): number {
  const x = clamp(t);
  return 1 - Math.pow(1 - x, 5);
}

export function easeInOutQuart(t: number): number {
  const x = clamp(t);
  return x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2;
}

export function easeOutBack(t: number, overshoot = 1.55): number {
  const x = clamp(t);
  const c3 = overshoot + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + overshoot * Math.pow(x - 1, 2);
}

/**
 * Closed-form underdamped/critically-damped spring evaluator from 0 -> 1.
 * Completely deterministic and seekable at any timestamp t >= 0.
 */
export function springEvaluate(
  tSec: number,
  stiffness = 220,
  damping = 22,
  mass = 1,
): number {
  if (tSec <= 0) return 0;
  const omega0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));

  if (zeta < 1) {
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const env = Math.exp(-zeta * omega0 * tSec);
    return (
      1 -
      env *
        (Math.cos(omegaD * tSec) +
          ((zeta * omega0) / omegaD) * Math.sin(omegaD * tSec))
    );
  }
  const env = Math.exp(-omega0 * tSec);
  return 1 - env * (1 + omega0 * tSec);
}

/**
 * Computes normalized [inAlpha, outAlpha] envelope for an overlay clip using fixed second durations
 * (only scaling proportionally if inDur + outDur > clip duration so extending a clip tail never slows fades).
 */
export function clipEnvelope(
  t: number,
  duration: number,
  inDur = 0.6,
  outDur = 0.4,
): { inProgress: number; outProgress: number; alpha: number } {
  const safeDur = Math.max(0.05, duration);
  const reqIn = Math.max(0, inDur);
  const reqOut = Math.max(0, outDur);
  const sum = reqIn + reqOut;
  const scale = sum > safeDur && sum > 0 ? safeDur / sum : 1;
  const safeIn = reqIn * scale;
  const safeOut = reqOut * scale;

  const inProgress = safeIn <= 0.001 ? 1 : clamp(t / safeIn);
  const remaining = safeDur - t;
  const outProgress =
    safeOut <= 0.001
      ? remaining >= 0
        ? 1
        : 0
      : remaining < safeOut
        ? clamp(remaining / safeOut)
        : 1;
  const alpha = easeOutCubic(inProgress) * easeOutCubic(outProgress);
  return { inProgress, outProgress, alpha };
}
