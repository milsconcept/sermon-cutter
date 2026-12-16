// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { clampShiftFrames, nudgedTime } from '../nudgePrefs';

describe('arrow-key nudging', () => {
  it('steps one frame at a time without stalling over many presses', () => {
    let t = 55;
    for (let i = 0; i < 90; i++) t = nudgedTime(t, 1, 1, 30, 77);
    expect(t).toBeCloseTo(58, 6);
    for (let i = 0; i < 30; i++) t = nudgedTime(t, -1, 1, 30, 77);
    expect(t).toBeCloseTo(57, 6);
  });

  it('works on fractional frame rates and snaps off-grid playheads to the next frame first', () => {
    let t = 10;
    for (let i = 0; i < 300; i++) t = nudgedTime(t, 1, 1, 29.97, 999);
    // 10 s is frame 299.7: the first press lands on frame 300, then one frame per press
    expect(Math.round(t * 29.97)).toBe(Math.floor(10 * 29.97) + 300);
    expect(nudgedTime(1.01, 1, 1, 30, 99)).toBeCloseTo(31 / 30, 6);
    expect(nudgedTime(1.01, -1, 1, 30, 99)).toBeCloseTo(30 / 30, 6);
  });

  it('moves the Shift amount and stays inside the timeline', () => {
    expect(nudgedTime(5, 1, 10, 30, 99)).toBeCloseTo(5 + 10 / 30, 6);
    expect(nudgedTime(0.1, -1, 10, 30, 99)).toBe(0);
    expect(nudgedTime(76.99, 1, 10, 30, 77)).toBe(77);
    expect(clampShiftFrames(0)).toBe(1);
    expect(clampShiftFrames(Number.NaN)).toBe(10);
  });
});
