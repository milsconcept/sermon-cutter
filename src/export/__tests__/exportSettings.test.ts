// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { evenDimension, h264LevelFor, keyFrameInterval, videoBitrateFor } from '../exportSettings';
import { resolveExportDimensions } from '../mp4Exporter';

describe('export settings', () => {
  it('sizes every preset with even dimensions', () => {
    expect(resolveExportDimensions('2160p', '16:9')).toMatchObject({ width: 3840, height: 2160 });
    expect(resolveExportDimensions('1440p', '16:9')).toMatchObject({ width: 2560, height: 1440 });
    expect(resolveExportDimensions('360p', '16:9')).toMatchObject({ width: 640, height: 360 });
    for (const p of ['480p', '240p', '540p'] as const) {
      for (const a of ['16:9', '9:16', '4:3', '1:1'] as const) {
        const d = resolveExportDimensions(p, a);
        expect(d.width % 2).toBe(0);
        expect(d.height % 2).toBe(0);
      }
    }
    expect(evenDimension(427)).toBe(428);
  });

  it('picks an H.264 level that fits the size and frame rate', () => {
    expect(h264LevelFor(1920, 1080, 30)).toBe('28'); // 4.0
    expect(h264LevelFor(1920, 1080, 60)).toBe('2a'); // 4.2
    expect(h264LevelFor(3840, 2160, 30)).toBe('33'); // 5.1
    expect(h264LevelFor(3840, 2160, 60)).toBe('34'); // 5.2
    expect(h264LevelFor(640, 360, 30)).toBe('1e'); // 3.0
  });

  it('keeps keyframes about two seconds apart for fractional rates', () => {
    expect(keyFrameInterval(29.97)).toBe(60);
    expect(keyFrameInterval(23.976)).toBe(48);
  });

  it('scales bitrate with size, rate and quality', () => {
    const std1080 = videoBitrateFor(1920, 1080, 30, 'standard');
    expect(std1080).toBeGreaterThan(6_000_000);
    expect(std1080).toBeLessThan(8_000_000);
    expect(videoBitrateFor(3840, 2160, 30, 'standard')).toBeCloseTo(std1080 * 4, -3);
    expect(videoBitrateFor(1920, 1080, 60, 'standard')).toBeGreaterThan(std1080);
    expect(videoBitrateFor(1920, 1080, 30, 'draft')).toBeLessThan(std1080);
    expect(videoBitrateFor(1920, 1080, 30, 'max')).toBeGreaterThan(std1080);
  });
});
