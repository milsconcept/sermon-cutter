// @vitest-environment node
// (Node's Blob supports slice().arrayBuffer(), jsdom's doesn't)
import { describe, expect, it } from 'vitest';
import { mixTimelineAudioTracksToPcm } from '../../export/multiTrackAudio';
import { BUILTIN_AUDIO_EFFECTS, createEffectClip, normalizeEffect } from '../effects';
import { applyAudioEffects, audioEffectClips } from '../audioEffects';
import { createDefaultProject } from '../defaults';
import type { AudioEffectSpec } from '../../types/effect';
import type { Project } from '../../types/project';

const SR = 16000;

/** Stereo 16-bit WAV of a sine tone. */
function toneWav(seconds: number, freq: number): Blob {
  const frames = Math.round(seconds * SR);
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
  v.setUint32(24, SR, true);
  v.setUint32(28, SR * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, frames * 4, true);
  for (let f = 0; f < frames; f++) {
    const s = Math.round(Math.sin((2 * Math.PI * freq * f) / SR) * 12000);
    v.setInt16(44 + f * 4, s, true);
    v.setInt16(44 + f * 4 + 2, s, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

function projectWith(blob: Blob, seconds: number): Project {
  const p = createDefaultProject('Fx audio');
  p.mediaLibrary = [{ id: 'm1', kind: 'audio', name: 'tone.wav', blobRef: 'b1', mimeType: 'audio/wav', fileSize: blob.size, durationSec: seconds, addedAt: 0 }];
  p.mediaClips = [
    { id: 'c1', trackId: 'a1', kind: 'audio', mediaId: 'm1', name: 'tone', timelineStart: 0, sourceStart: 0, sourceEnd: seconds, mediaDurationSec: seconds },
  ];
  return p;
}

const rms = (a: Float32Array, from: number, to: number) => {
  let s = 0;
  const i0 = Math.round(from * SR);
  const i1 = Math.round(to * SR);
  for (let i = i0; i < i1; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, i1 - i0));
};

describe('Audio effects in the mix', () => {
  it('a low-pass effect quietens a high tone only while the clip lasts', async () => {
    const blob = toneWav(8, 3000);
    const p = projectWith(blob, 8);
    const muffled = BUILTIN_AUDIO_EFFECTS.find((e) => e.id === 'muffled')!;
    p.clips.push(createEffectClip({ spec: muffled, startSec: 2, endSec: 6 }));
    const out = await mixTimelineAudioTracksToPcm(p, 0, 8, SR, async () => blob);
    const before = rms(out.left, 0.5, 1.5);
    const during = rms(out.left, 3, 5);
    const after = rms(out.left, 6.5, 7.5);
    expect(during).toBeLessThan(before * 0.15);
    expect(after).toBeCloseTo(before, 2);
  });

  it('sounds the same when playback starts in the middle of an effect', async () => {
    const blob = toneWav(10, 440);
    const p = projectWith(blob, 10);
    const echo = BUILTIN_AUDIO_EFFECTS.find((e) => e.id === 'echo')!;
    p.clips.push(createEffectClip({ spec: echo, startSec: 3, endSec: 8 }));
    const whole = await mixTimelineAudioTracksToPcm(p, 0, 10, SR, async () => blob);
    const part = await mixTimelineAudioTracksToPcm(p, 4.5, 6, SR, async () => blob);
    const off = Math.round(4.5 * SR);
    let maxDiff = 0;
    for (let i = 0; i < part.left.length; i++) maxDiff = Math.max(maxDiff, Math.abs(part.left[i] - whole.left[off + i]));
    expect(maxDiff).toBeLessThan(1e-4);
  });

  it('every built-in audio effect produces finite, bounded sound', () => {
    for (const spec of BUILTIN_AUDIO_EFFECTS) {
      const n = SR * 3;
      const l = new Float32Array(n);
      const r = new Float32Array(n);
      for (let i = 0; i < n; i++) l[i] = r[i] = Math.sin((2 * Math.PI * 220 * i) / SR) * 0.5 + (i % 97 === 0 ? 0.4 : 0);
      const clip = createEffectClip({ spec, startSec: 0, endSec: 3 });
      applyAudioEffects(audioEffectClips({ ...createDefaultProject('x'), clips: [clip] }), l, r, 0, SR);
      let worst = 0;
      for (let i = 0; i < n; i++) worst = Number.isFinite(l[i]) && Number.isFinite(r[i]) ? Math.max(worst, Math.abs(l[i]), Math.abs(r[i])) : Infinity;
      expect(worst, spec.id).toBeLessThan(8);
    }
  });

  it('windows that start mid-clip line up sample-for-sample (no clicks at window edges)', async () => {
    const blob = toneWav(10, 440);
    const p = projectWith(blob, 10);
    const whole = await mixTimelineAudioTracksToPcm(p, 0, 10, SR, async () => blob);
    for (const [a, b] of [
      [3, 10],
      [2.95, 6],
      [4.5, 6],
    ]) {
      const part = await mixTimelineAudioTracksToPcm(p, a, b, SR, async () => blob);
      const off = Math.round(a * SR);
      let maxDiff = 0;
      for (let i = 0; i < part.left.length && off + i < whole.left.length; i++) {
        maxDiff = Math.max(maxDiff, Math.abs(part.left[i] - whole.left[off + i]));
      }
      expect(maxDiff, `window ${a}-${b}`).toBeLessThan(1e-6);
    }
  });

  it('an imported effect with wild numbers stays safe', () => {
    const spec = normalizeEffect({
      kind: 'audio',
      name: 'Loud',
      chain: [
        { type: 'gain', db: 400 },
        { type: 'echo', timeMs: -5, feedback: 3, wet: 9 },
        { type: 'filter', mode: 'peaking', freq: 1e9, q: 0, gainDb: 99 },
      ],
    }) as AudioEffectSpec;
    expect(spec.chain[0]).toEqual({ type: 'gain', db: 12 });
    const n = SR * 2;
    const l = new Float32Array(n).fill(0.3);
    const r = new Float32Array(n).fill(0.3);
    applyAudioEffects(audioEffectClips({ ...createDefaultProject('x'), clips: [createEffectClip({ spec, startSec: 0, endSec: 2 })] }), l, r, 0, SR);
    expect(l.every((x) => Number.isFinite(x))).toBe(true);
  });
});
