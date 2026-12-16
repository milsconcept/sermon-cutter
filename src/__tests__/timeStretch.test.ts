import { describe, expect, it } from 'vitest';
import { TimeStretchStream, clampOutputSpeed } from '../export/timeStretch';

const SR = 48000;

function sineReader(freq: number, lengthSamples: number) {
  return async (start: number, count: number) => {
    const left = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const n = start + i;
      left[i] = n >= 0 && n < lengthSamples ? 0.5 * Math.sin((2 * Math.PI * freq * n) / SR) : 0;
    }
    return { left, right: left.slice() };
  };
}

async function readAll(stream: TimeStretchStream, chunk = 20000) {
  const out = new Float32Array(stream.outputLength);
  for (let pos = 0; pos < out.length; pos += chunk) {
    const got = await stream.next(Math.min(chunk, out.length - pos));
    out.set(got.left, pos);
  }
  return out;
}

/** Upward zero crossings per second over the middle of the signal. */
function pitchHz(a: Float32Array): number {
  const from = Math.floor(a.length * 0.2);
  const to = Math.floor(a.length * 0.8);
  let crossings = 0;
  for (let i = from + 1; i < to; i++) if (a[i - 1] < 0 && a[i] >= 0) crossings++;
  return crossings / ((to - from) / SR);
}

describe('TimeStretchStream', () => {
  for (const speed of [1.25, 1.5, 2, 0.75]) {
    it(`changes length but keeps pitch at ${speed}x`, async () => {
      const len = SR * 4;
      const stream = new TimeStretchStream(sineReader(220, len), len, speed);
      expect(stream.outputLength).toBe(Math.ceil(len / speed));
      const out = await readAll(stream);
      expect(pitchHz(out)).toBeGreaterThan(214);
      expect(pitchHz(out)).toBeLessThan(226);
      // No clicks: sample-to-sample jumps stay near what a 220 Hz sine can do
      const maxStep = 0.5 * 2 * Math.PI * (220 / SR);
      let worst = 0;
      for (let i = Math.floor(out.length * 0.05); i < out.length * 0.95; i++) {
        worst = Math.max(worst, Math.abs(out[i] - out[i - 1]));
      }
      expect(worst).toBeLessThan(maxStep * 2.5);
    });
  }

  it('gives the same result whatever size the reads are', async () => {
    const len = SR * 2;
    const a = await readAll(new TimeStretchStream(sineReader(330, len), len, 1.25), 4096);
    const b = await readAll(new TimeStretchStream(sineReader(330, len), len, 1.25), 30000);
    expect(Array.from(a.subarray(0, 50000))).toEqual(Array.from(b.subarray(0, 50000)));
  });

  it('clamps speeds to 0.5–2', () => {
    expect(clampOutputSpeed(undefined)).toBe(1);
    expect(clampOutputSpeed(5)).toBe(2);
    expect(clampOutputSpeed(0.1)).toBe(0.5);
    expect(clampOutputSpeed(1.25)).toBe(1.25);
  });
});
