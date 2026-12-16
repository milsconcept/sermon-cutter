// @vitest-environment node
// (Node's Blob supports slice().arrayBuffer(), jsdom's doesn't)
import { describe, expect, it } from 'vitest';
import { decodeAudioRangeForExport } from '../audioEngine';
import { mixTimelineAudioTracksToPcm } from '../../export/multiTrackAudio';
import { createDefaultProject } from '../defaults';
import type { Project } from '../../types/project';

/** 16-bit stereo WAV where left = sample index pattern and right = its negative, so positions are checkable */
function makeWav(seconds: number, sampleRate: number): { blob: Blob; valueAt: (sec: number) => number } {
  const frames = Math.round(seconds * sampleRate);
  const buf = new ArrayBuffer(44 + frames * 4);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + frames * 4, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, frames * 4, true);
  // Slow ramp that repeats every 10 s: value encodes the position inside each 10 s block
  const val = (f: number) => Math.round((((f / sampleRate) % 10) / 10) * 30000 - 15000);
  for (let f = 0; f < frames; f++) {
    v.setInt16(44 + f * 4, val(f), true);
    v.setInt16(44 + f * 4 + 2, -val(f), true);
  }
  return { blob: new Blob([buf], { type: 'audio/wav' }), valueAt: (sec) => val(Math.round(sec * sampleRate)) / 32768 };
}

describe('range-limited audio decoding', () => {
  it('reads just the requested stretch of a WAV', async () => {
    const { blob, valueAt } = makeWav(120, 8000);
    const out = await decodeAudioRangeForExport(blob, 33, 36, 8000);
    expect(out.left.length).toBe(3 * 8000);
    for (const t of [0, 0.5, 1.25, 2.9]) {
      const i = Math.round(t * 8000);
      expect(out.left[i]).toBeCloseTo(valueAt(33 + t), 3);
      expect(out.right[i]).toBeCloseTo(-valueAt(33 + t), 3);
    }
  });

  it('timeline playback window plays the right part of a long clip', async () => {
    const { blob, valueAt } = makeWav(600, 8000);
    const p: Project = createDefaultProject('Mix');
    p.mediaLibrary = [{ id: 'm1', kind: 'audio', name: 'sermon.wav', blobRef: 'b1', mimeType: 'audio/wav', fileSize: blob.size, durationSec: 600, addedAt: 0 }];
    p.mediaClips = [
      { id: 'c1', trackId: 'a1', kind: 'audio', mediaId: 'm1', name: 'sermon', timelineStart: 0, sourceStart: 0, sourceEnd: 600, mediaDurationSec: 600 },
    ];
    const mixed = await mixTimelineAudioTracksToPcm(p, 300, 310, 8000, async () => blob);
    expect(mixed.left.length).toBe(10 * 8000);
    for (const t of [0.1, 4, 9.5]) {
      expect(mixed.left[Math.round(t * 8000)]).toBeCloseTo(valueAt(300 + t), 3);
    }
  });
});
