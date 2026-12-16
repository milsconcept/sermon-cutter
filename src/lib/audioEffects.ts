import type { AudioEffectSpec, AudioStep, EffectPayload } from '../types/effect';
import type { Clip, Project } from '../types/project';
import { effectEnvelope } from './effects';

/**
 * Audio effects, processed on the mixed PCM (so preview and export sound the same).
 * Each step is a small stateful processor; all are deterministic.
 */

interface Processor {
  /** Processes one stereo sample in place; `tSec` is the timeline time. */
  run(l: number, r: number, tSec: number): [number, number];
}

const dbToGain = (db: number) => Math.pow(10, db / 20);

function biquad(step: Extract<AudioStep, { type: 'filter' }>, sr: number): Processor {
  const w0 = (2 * Math.PI * Math.min(step.freq, sr * 0.45)) / sr;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * Math.max(0.1, step.q));
  const A = Math.pow(10, step.gainDb / 40);
  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  switch (step.mode) {
    case 'lowpass':
      b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'highpass':
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'bandpass':
      b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'notch':
      b0 = 1; b1 = -2 * cos; b2 = 1; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'peaking':
      b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
      break;
    case 'lowshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cos + s); b1 = 2 * A * (A - 1 - (A + 1) * cos); b2 = A * (A + 1 - (A - 1) * cos - s);
      a0 = A + 1 + (A - 1) * cos + s; a1 = -2 * (A - 1 + (A + 1) * cos); a2 = A + 1 + (A - 1) * cos - s;
      break;
    }
    case 'highshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cos + s); b1 = -2 * A * (A - 1 + (A + 1) * cos); b2 = A * (A + 1 + (A - 1) * cos - s);
      a0 = A + 1 - (A - 1) * cos + s; a1 = 2 * (A - 1 - (A + 1) * cos); a2 = A + 1 - (A - 1) * cos - s;
      break;
    }
  }
  const [nb0, nb1, nb2, na1, na2] = [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
  // Two channels of direct form I state
  const s = [0, 0, 0, 0, 0, 0, 0, 0];
  const one = (x: number, o: number) => {
    const y = nb0 * x + nb1 * s[o] + nb2 * s[o + 1] - na1 * s[o + 2] - na2 * s[o + 3];
    s[o + 1] = s[o];
    s[o] = x;
    s[o + 3] = s[o + 2];
    s[o + 2] = Math.abs(y) < 1e-20 ? 0 : y;
    return y;
  };
  return { run: (l, r) => [one(l, 0), one(r, 4)] };
}

function compressor(step: Extract<AudioStep, { type: 'compressor' }>, sr: number): Processor {
  const att = Math.exp(-1 / ((step.attackMs / 1000) * sr));
  const rel = Math.exp(-1 / ((step.releaseMs / 1000) * sr));
  const makeup = dbToGain(step.makeupDb);
  let env = 0;
  return {
    run: (l, r) => {
      const peak = Math.max(Math.abs(l), Math.abs(r));
      env = peak > env ? att * env + (1 - att) * peak : rel * env + (1 - rel) * peak;
      const lvl = 20 * Math.log10(env + 1e-9);
      const over = lvl - step.thresholdDb;
      const g = over > 0 ? dbToGain(-over * (1 - 1 / step.ratio)) * makeup : makeup;
      return [l * g, r * g];
    },
  };
}

/** Freeverb-style reverb (8 combs + 4 allpasses per channel). */
function reverb(step: Extract<AudioStep, { type: 'reverb' }>, sr: number): Processor {
  const scale = sr / 44100;
  const combT = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
  const apT = [556, 441, 341, 225];
  const spread = 23;
  const feedback = 0.7 + step.size * 0.28;
  const damp = step.damping * 0.4;
  const make = (len: number) => ({ buf: new Float32Array(Math.max(1, Math.round(len * scale))), i: 0, store: 0 });
  const combs = [combT.map(make), combT.map((t) => make(t + spread))];
  const aps = [apT.map(make), apT.map((t) => make(t + spread))];
  const preLen = Math.max(1, Math.round((step.preDelayMs / 1000) * sr));
  const pre = [new Float32Array(preLen), new Float32Array(preLen)];
  let pi = 0;
  const wet = step.wet * 3;
  const dry = 1 - step.wet * 0.5;
  const channel = (x: number, c: number) => {
    let out = 0;
    for (const cb of combs[c]) {
      const y = cb.buf[cb.i];
      cb.store = y * (1 - damp) + cb.store * damp;
      cb.buf[cb.i] = x + cb.store * feedback;
      if (++cb.i >= cb.buf.length) cb.i = 0;
      out += y;
    }
    for (const ap of aps[c]) {
      const b = ap.buf[ap.i];
      ap.buf[ap.i] = out + b * 0.5;
      if (++ap.i >= ap.buf.length) ap.i = 0;
      out = b - out;
    }
    return out;
  };
  return {
    run: (l, r) => {
      const il = pre[0][pi];
      const ir = pre[1][pi];
      pre[0][pi] = l;
      pre[1][pi] = r;
      if (++pi >= preLen) pi = 0;
      const input = (il + ir) * 0.015;
      return [l * dry + channel(input, 0) * wet, r * dry + channel(input, 1) * wet];
    },
  };
}

function echo(step: Extract<AudioStep, { type: 'echo' }>, sr: number): Processor {
  const len = Math.max(1, Math.round((step.timeMs / 1000) * sr));
  const bl = new Float32Array(len);
  const br = new Float32Array(len);
  let i = 0;
  return {
    run: (l, r) => {
      const dl = bl[i];
      const dr = br[i];
      bl[i] = l + dl * step.feedback;
      br[i] = r + dr * step.feedback;
      if (++i >= len) i = 0;
      return [l + dl * step.wet, r + dr * step.wet];
    },
  };
}

function processorFor(step: AudioStep, sr: number): Processor {
  switch (step.type) {
    case 'filter':
      return biquad(step, sr);
    case 'compressor':
      return compressor(step, sr);
    case 'reverb':
      return reverb(step, sr);
    case 'echo':
      return echo(step, sr);
    case 'distortion': {
      const k = 1 + step.drive * 24;
      const norm = Math.tanh(k) || 1;
      const out = 1 / (1 + step.drive * 0.6);
      return { run: (l, r) => [(Math.tanh(l * k) / norm) * out, (Math.tanh(r * k) / norm) * out] };
    }
    case 'gain': {
      const g = dbToGain(step.db);
      return { run: (l, r) => [l * g, r * g] };
    }
    case 'tremolo':
      return {
        run: (l, r, t) => {
          const g = 1 - step.depth * (0.5 + 0.5 * Math.sin(2 * Math.PI * step.rateHz * t));
          return [l * g, r * g];
        },
      };
    case 'bitcrush': {
      const levels = Math.pow(2, step.bits - 1);
      let n = 0;
      let hl = 0;
      let hr = 0;
      return {
        run: (l, r) => {
          if (n++ % step.downsample === 0) {
            hl = Math.round(l * levels) / levels;
            hr = Math.round(r * levels) / levels;
          }
          return [hl, hr];
        },
      };
    }
    case 'stereo':
      return {
        run: (l, r) => {
          const m = (l + r) / 2;
          const s = ((l - r) / 2) * step.width;
          return [m + s, m - s];
        },
      };
  }
}

/** Longest warm-up any audio effect needs (reverb tails, echoes), in seconds. */
export const AUDIO_EFFECT_PREROLL_SEC = 2;

export interface ActiveAudioEffect {
  clip: Clip;
  data: EffectPayload & { spec: AudioEffectSpec };
}

export function audioEffectClips(project: Project): ActiveAudioEffect[] {
  const vis = project.settings?.overlayVisibility;
  if (vis?.effect === false) return [];
  return (project.clips ?? [])
    .filter((c) => c.status !== 'rejected' && c.payload.type === 'effect' && c.payload.data.spec.kind === 'audio')
    .map((c) => ({ clip: c, data: (c.payload as { data: ActiveAudioEffect['data'] }).data }));
}

/**
 * Applies every audio effect clip that overlaps the buffer, in place.
 * `bufStartSec` is the timeline time of sample 0. Each effect blends from the dry sound to the
 * processed sound with its intensity and fades, so effect edges never click.
 */
export function applyAudioEffects(
  effects: ActiveAudioEffect[],
  left: Float32Array,
  right: Float32Array,
  bufStartSec: number,
  sampleRate: number,
): void {
  const bufEndSec = bufStartSec + left.length / sampleRate;
  const ordered = [...effects].sort((a, b) => a.clip.start - b.clip.start);
  for (const { clip, data } of ordered) {
    if (clip.end <= bufStartSec || clip.start >= bufEndSec) continue;
    if (data.intensity <= 0.001) continue;
    const procs = data.spec.chain.map((s) => processorFor(s, sampleRate));
    const i0 = Math.max(0, Math.floor((clip.start - bufStartSec) * sampleRate));
    const i1 = Math.min(left.length, Math.ceil((clip.end - bufStartSec) * sampleRate));
    for (let i = i0; i < i1; i++) {
      const t = bufStartSec + i / sampleRate;
      const dl = left[i];
      const dr = right[i];
      let l = dl;
      let r = dr;
      for (const p of procs) [l, r] = p.run(l, r, t);
      if (!Number.isFinite(l) || !Number.isFinite(r)) {
        l = dl;
        r = dr;
      }
      const e = effectEnvelope(clip, data, t);
      left[i] = dl + (l - dl) * e;
      right[i] = dr + (r - dr) * e;
    }
  }
}
