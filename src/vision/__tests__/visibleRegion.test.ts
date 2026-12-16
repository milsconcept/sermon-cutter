// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { computeVisibleSourceRegion, regionCovers } from '../visibleRegion';

const base = (frameW: number, frameH: number) => ({
  frameW,
  frameH,
  srcW: 1920,
  srcH: 1080,
  zoom: 1,
  baseCx: frameW / 2,
  baseCy: frameH / 2,
  posX: 0,
  posY: 0,
  rotationDeg: 0,
  scale: 1,
  pad: 0,
});

describe('visible part of the source', () => {
  it('is the whole picture for a 16:9 clip in a 16:9 frame', () => {
    const r = computeVisibleSourceRegion(base(1920, 1080));
    expect(r.x).toBeCloseTo(0);
    expect(r.w).toBeCloseTo(1);
    expect(r.h).toBeCloseTo(1);
  });

  it('is the centre strip for a 16:9 clip in a 9:16 frame', () => {
    const r = computeVisibleSourceRegion(base(1080, 1920));
    // Cover-fit: 1920 tall → 3413 wide, 1080 of it visible = 31.6 % in the middle
    expect(r.w).toBeCloseTo(1080 / 3413.33, 2);
    expect(r.x + r.w / 2).toBeCloseTo(0.5, 3);
  });

  it('follows zoom and position (zoom 2× shifted right shows a smaller, left-of-centre area)', () => {
    const r = computeVisibleSourceRegion({ ...base(1920, 1080), scale: 2, posX: 0.25 });
    expect(r.w).toBeCloseTo(0.5, 3);
    expect(r.h).toBeCloseTo(0.5, 3);
    // Moving the picture right by a quarter frame reveals more of its left side
    expect(r.x + r.w / 2).toBeCloseTo(0.375, 3);
  });

  it('checks whether a stored matte still covers the screen', () => {
    expect(regionCovers({ x: 0.2, y: 0, w: 0.5, h: 1 }, { x: 0.25, y: 0.1, w: 0.4, h: 0.8 })).toBe(true);
    expect(regionCovers({ x: 0.2, y: 0, w: 0.3, h: 1 }, { x: 0.25, y: 0.1, w: 0.4, h: 0.8 })).toBe(false);
    expect(regionCovers(undefined, { x: 0.25, y: 0.1, w: 0.4, h: 0.8 })).toBe(true);
  });
});
