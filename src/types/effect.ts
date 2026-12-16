/**
 * Effects ("sermon-cutter-effect@1").
 *
 * An effect is plain JSON: a short list of visual layers or audio processing steps chosen from a
 * fixed menu, so any large language model can write one and the user can paste it into the app.
 * Nothing in it is executed. Effect clips carry a copy of their recipe, so a project plays the
 * same anywhere even if the effect was imported on another computer.
 */

export const EFFECT_FORMAT = 'sermon-cutter-effect@1';

export type ParticleShape = 'dot' | 'bokeh' | 'sparkle' | 'snow' | 'ember' | 'streak' | 'confetti' | 'ring';
export type ParticleDirection = 'up' | 'down' | 'left' | 'right' | 'float' | 'outward';
export type TintBlend = 'normal' | 'overlay' | 'multiply' | 'screen' | 'soft-light' | 'color';

export type VisualLayer =
  /** Moving film grain. amount 0–1, size 1–4. */
  | { type: 'grain'; amount: number; size: number }
  /** Darkened edges. strength 0–1, size 0–1 (how far in it reaches). */
  | { type: 'vignette'; strength: number; size: number; color: string }
  /** Flat colour wash over the picture. */
  | { type: 'tint'; color: string; opacity: number; blend: TintBlend }
  /** Colour grade. 1 = unchanged for brightness/contrast/saturation; warmth −1 (cool) … 1 (warm). */
  | { type: 'grade'; brightness: number; contrast: number; saturation: number; warmth: number }
  | {
      type: 'particles';
      shape: ParticleShape;
      /** 1–300 */
      count: number;
      /** 0.2–5 (relative size) */
      size: number;
      /** 0–3 */
      speed: number;
      direction: ParticleDirection;
      color: string;
      opacity: number;
      twinkle: boolean;
    }
  /** Soft moving glow from an edge. */
  | { type: 'lightLeak'; color: string; opacity: number; position: 'left' | 'right' | 'top' | 'bottom' | 'corners'; speed: number }
  /** Cinema bars. amount 0–0.25 of the height. */
  | { type: 'letterbox'; amount: number; color: string }
  /** TV lines. */
  | { type: 'scanlines'; opacity: number; spacing: number }
  /** Flash of colour at the start and/or end of the effect. */
  | { type: 'flash'; color: string; at: 'start' | 'end' | 'both'; duration: number }
  /** Bright parts glow. strength 0–1, radius 0–1. */
  | { type: 'bloom'; strength: number; radius: number }
  /** Soft focus. amount 0–1. */
  | { type: 'blur'; amount: number }
  /** Digital glitches. amount 0–1, frequency 0–1 (how often). */
  | { type: 'glitch'; amount: number; frequency: number };

export type AudioFilterMode = 'lowpass' | 'highpass' | 'bandpass' | 'peaking' | 'lowshelf' | 'highshelf' | 'notch';

export type AudioStep =
  | { type: 'filter'; mode: AudioFilterMode; freq: number; q: number; gainDb: number }
  | { type: 'compressor'; thresholdDb: number; ratio: number; attackMs: number; releaseMs: number; makeupDb: number }
  /** size 0–1 (small room … cathedral), damping 0–1, wet 0–1. */
  | { type: 'reverb'; size: number; damping: number; wet: number; preDelayMs: number }
  | { type: 'echo'; timeMs: number; feedback: number; wet: number }
  /** drive 0–1 */
  | { type: 'distortion'; drive: number }
  | { type: 'gain'; db: number }
  | { type: 'tremolo'; rateHz: number; depth: number }
  | { type: 'bitcrush'; bits: number; downsample: number }
  /** 0 = mono, 1 = unchanged, 2 = extra wide. */
  | { type: 'stereo'; width: number };

interface EffectBase {
  format: typeof EFFECT_FORMAT;
  /** Lower-case slug (a-z, 0-9, dashes). */
  id: string;
  name: string;
  description?: string;
  /** Group shown in the Effects tab. */
  category?: string;
}

export interface VisualEffectSpec extends EffectBase {
  kind: 'visual';
  layers: VisualLayer[];
}

export interface AudioEffectSpec extends EffectBase {
  kind: 'audio';
  chain: AudioStep[];
}

export type EffectSpec = VisualEffectSpec | AudioEffectSpec;

/** Payload of an effect clip on the timeline. */
export interface EffectPayload {
  /** Copy of the recipe (built-in or imported). */
  spec: EffectSpec;
  /** 0–1: how strongly the effect applies. */
  intensity: number;
  /** Seconds to ease the effect in / out. */
  fadeInSec: number;
  fadeOutSec: number;
}
