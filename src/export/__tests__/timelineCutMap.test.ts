// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Project } from '../../types/project';
import {
  buildSplicedAudioWindow,
  createEditedToTimelineMapper,
  findActiveCutAt,
  getTimelineKeptSegments,
  getTimelinePlaybackEnd,
  getTimelinePlaybackRanges,
} from '../timelineCutMap';

const cut = (start: number, end: number, applied = true) =>
  ({ id: `c${start}`, start, end, applied }) as unknown as Project['cuts'][number];

const proj = (clipRange: { start: number; end: number }, cuts: Project['cuts']) =>
  ({ clipRange, cuts }) as unknown as Project;

describe('timeline preview playback ranges', () => {
  it('skips applied cuts only, and plays everything in Original mode', () => {
    const p = proj({ start: 0, end: 60 }, [cut(10, 20), cut(18, 25), cut(30, 35, false)]);
    expect(getTimelinePlaybackRanges(p, 5, 40, true)).toEqual([
      { start: 5, end: 10 },
      { start: 25, end: 40 },
    ]);
    expect(getTimelinePlaybackRanges(p, 5, 40, false)).toEqual([{ start: 5, end: 40 }]);
    // Starting inside a red area begins right after it
    expect(getTimelinePlaybackRanges(p, 12, 40, true)[0]).toEqual({ start: 25, end: 40 });
  });

  it('finds the whole red area under the playhead, following touching cuts', () => {
    const p = proj({ start: 0, end: 60 }, [cut(10, 20), cut(20, 25), cut(30, 35, false)]);
    expect(findActiveCutAt(p, 12)).toEqual({ start: 10, end: 25 });
    expect(findActiveCutAt(p, 32)).toBeNull();
    expect(findActiveCutAt(p, 26)).toBeNull();
  });

  it('stops at the Out point when it is set', () => {
    expect(getTimelinePlaybackEnd(proj({ start: 0, end: 50 }, []), 100)).toBe(50);
    expect(getTimelinePlaybackEnd(proj({ start: 0, end: 0 }, []), 100)).toBe(100);
    expect(getTimelinePlaybackEnd(proj({ start: 0, end: 500 }, []), 100)).toBe(100);
  });
});

describe('timeline export cut map', () => {
  it('keeps only In/Out minus applied cuts', () => {
    const segs = getTimelineKeptSegments(proj({ start: 2, end: 50 }, [cut(10, 20), cut(30, 35, false)]), 100);
    expect(segs.map((s) => [s.sourceStart, s.sourceEnd])).toEqual([
      [2, 10],
      [20, 50],
    ]);
    expect(segs.at(-1)!.editedEnd).toBe(38);
  });

  it('clamps Out to the timeline and ignores an unset range', () => {
    expect(getTimelineKeptSegments(proj({ start: 0, end: 500 }, []), 100).at(-1)!.editedEnd).toBe(100);
    expect(getTimelineKeptSegments(proj({ start: 0, end: 0 }, []), 100).at(-1)!.editedEnd).toBe(100);
  });

  it('maps output time across cuts', () => {
    const segs = getTimelineKeptSegments(proj({ start: 2, end: 50 }, [cut(10, 20)]), 100);
    const map = createEditedToTimelineMapper(segs);
    expect(map(0)).toBe(2);
    expect(map(7.5)).toBeCloseTo(9.5);
    expect(map(8)).toBe(20);
    expect(map(38)).toBe(50);
    expect(map(1)).toBe(3); // going backwards still works
  });

  it('splices audio windows with the cut removed', async () => {
    const sr = 1000;
    // Timeline "audio" whose sample value is its timeline second
    const mix = async (s: number, e: number) => {
      const n = Math.ceil((e - s) * sr);
      const left = new Float32Array(n);
      for (let i = 0; i < n; i++) left[i] = s + i / sr;
      return { left, right: left };
    };
    const segs = getTimelineKeptSegments(proj({ start: 0, end: 10 }, [cut(4, 8)]), 10);
    const total = 6 * sr;
    const opts = { crossfadeSec: 0, endFadeSec: 0 };
    // Two windows that split the join
    const a = await buildSplicedAudioWindow(segs, sr, 0, 3000, total, mix, opts);
    const b = await buildSplicedAudioWindow(segs, sr, 3000, 3000, total, mix, opts);
    expect(a.left[1000]).toBeCloseTo(1);
    expect(b.left[999]).toBeCloseTo(3.999); // output 3.999 s -> timeline 3.999 s
    expect(b.left[1000]).toBeCloseTo(8); // output 4 s -> timeline 8 s (cut skipped)
    expect(b.left[2999]).toBeCloseTo(9.999);
  });

  it('crossfades keep constant power across a join', async () => {
    const sr = 1000;
    const ones = async (s: number, e: number) => {
      const left = new Float32Array(Math.ceil((e - s) * sr)).fill(1);
      return { left, right: left };
    };
    const segs = getTimelineKeptSegments(proj({ start: 0, end: 10 }, [cut(4, 8)]), 10);
    const out = await buildSplicedAudioWindow(segs, sr, 0, 6000, 6000, ones, { endFadeSec: 0 });
    // Equal-power: amplitudes at the join sum to between 1 and sqrt(2)
    for (let n = 3900; n < 4100; n++) {
      expect(out.left[n]).toBeGreaterThanOrEqual(0.99);
      expect(out.left[n]).toBeLessThanOrEqual(1.42);
    }
  });
});
