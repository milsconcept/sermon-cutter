import { describe, expect, it } from 'vitest';
import { spliceAudioWithCrossfades } from '../audioSplicer';
import { resolveExportDimensions } from '../mp4Exporter';
import type { Cut } from '../../types/project';

describe('Milestone 6: Audio Splicer & Export Dimensions', () => {
  it('splices out applied cuts with 120ms crossfades and 1.5s fade-out', () => {
    const sr = 1000; // 1kHz test rate for crisp sample verification
    const dur = 10;
    const L = new Float32Array(dur * sr).fill(1);
    const R = new Float32Array(dur * sr).fill(-1);

    const cuts: Cut[] = [
      {
        id: 'cut1',
        start: 3,
        end: 5,
        words: 'middle cut',
        category: 'year',
        risk: 'high',
        suggestion: 'cut',
        reason: 'test',
        status: 'accepted',
        applied: true,
        inClipRange: true,
      },
    ];

    const out = spliceAudioWithCrossfades(L, R, sr, cuts, { start: 0, end: 10 });
    expect(out.durationSec).toBeCloseTo(8, 3);
    expect(out.left.length).toBe(8000);
    // Start should remain 1.0
    expect(out.left[100]).toBeCloseTo(1, 3);
    // Crossfade midpoint around 3.0s should be ~sqrt(2) or smoothly continuous (cos(PI/4) + sin(PI/4) = ~1.414)
    expect(out.left[3000]).toBeGreaterThan(0.9);
    // End sample after 1.5s fade-out should decay cleanly to 0
    expect(Math.abs(out.left[out.left.length - 1])).toBeLessThan(0.01);
  });

  it('computes exact output dimensions for 1080p, 720p, and Vertical presets', () => {
    expect(resolveExportDimensions('1080p', '16:9')).toEqual({
      width: 1920,
      height: 1080,
      aspect: '16:9',
    });
    expect(resolveExportDimensions('720p', '16:9')).toEqual({
      width: 1280,
      height: 720,
      aspect: '16:9',
    });
    expect(resolveExportDimensions('vertical', '16:9')).toEqual({
      width: 1080,
      height: 1920,
      aspect: '9:16',
    });
  });
});
