import {
  EFFECT_FORMAT,
  type AudioEffectSpec,
  type AudioStep,
  type EffectPayload,
  type EffectSpec,
  type VisualEffectSpec,
  type VisualLayer,
} from '../types/effect';
import type { Clip } from '../types/project';
import { extractJson, slugify } from './customThemes';

/**
 * Effects: built-in recipes, checking imported ones (untrusted LLM output), the user's effect
 * library, the AI prompt, and creating effect clips.
 */

// ── Checking ──────────────────────────────────────────────────────────────────

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : d;
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
function hex(v: unknown, d: string): string {
  if (typeof v !== 'string') return d;
  const m = v.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(m)) return `#${m.split('').map((c) => c + c).join('')}`.toUpperCase();
  if (/^[0-9a-f]{6}$/i.test(m)) return `#${m}`.toUpperCase();
  if (/^[0-9a-f]{8}$/i.test(m)) return `#${m.slice(0, 6)}`.toUpperCase();
  return d;
}

export const MAX_VISUAL_LAYERS = 8;
export const MAX_AUDIO_STEPS = 10;

function visualLayer(raw: unknown): VisualLayer | null {
  const r = obj(raw);
  switch (r.type) {
    case 'grain':
      return { type: 'grain', amount: num(r.amount, 0, 1, 0.3), size: num(r.size, 1, 4, 1.5) };
    case 'vignette':
      return { type: 'vignette', strength: num(r.strength, 0, 1, 0.5), size: num(r.size, 0, 1, 0.5), color: hex(r.color, '#000000') };
    case 'tint':
      return {
        type: 'tint',
        color: hex(r.color, '#FF9A3C'),
        opacity: num(r.opacity, 0, 1, 0.2),
        blend: pick(r.blend, ['normal', 'overlay', 'multiply', 'screen', 'soft-light', 'color'] as const, 'soft-light'),
      };
    case 'grade':
      return {
        type: 'grade',
        brightness: num(r.brightness, 0.3, 2, 1),
        contrast: num(r.contrast, 0.3, 2, 1),
        saturation: num(r.saturation, 0, 2.5, 1),
        warmth: num(r.warmth, -1, 1, 0),
      };
    case 'particles':
      return {
        type: 'particles',
        shape: pick(r.shape, ['dot', 'bokeh', 'sparkle', 'snow', 'ember', 'streak', 'confetti', 'ring'] as const, 'dot'),
        count: Math.round(num(r.count, 1, 300, 40)),
        size: num(r.size, 0.2, 5, 1),
        speed: num(r.speed, 0, 3, 0.5),
        direction: pick(r.direction, ['up', 'down', 'left', 'right', 'float', 'outward'] as const, 'float'),
        color: hex(r.color, '#FFFFFF'),
        opacity: num(r.opacity, 0, 1, 0.7),
        twinkle: bool(r.twinkle, false),
      };
    case 'lightLeak':
      return {
        type: 'lightLeak',
        color: hex(r.color, '#FF9A3C'),
        opacity: num(r.opacity, 0, 1, 0.4),
        position: pick(r.position, ['left', 'right', 'top', 'bottom', 'corners'] as const, 'right'),
        speed: num(r.speed, 0, 3, 0.5),
      };
    case 'letterbox':
      return { type: 'letterbox', amount: num(r.amount, 0, 0.25, 0.1), color: hex(r.color, '#000000') };
    case 'scanlines':
      return { type: 'scanlines', opacity: num(r.opacity, 0, 1, 0.2), spacing: num(r.spacing, 2, 12, 4) };
    case 'flash':
      return {
        type: 'flash',
        color: hex(r.color, '#FFFFFF'),
        at: pick(r.at, ['start', 'end', 'both'] as const, 'start'),
        duration: num(r.duration, 0.05, 3, 0.5),
      };
    case 'bloom':
      return { type: 'bloom', strength: num(r.strength, 0, 1, 0.4), radius: num(r.radius, 0, 1, 0.5) };
    case 'blur':
      return { type: 'blur', amount: num(r.amount, 0, 1, 0.3) };
    case 'glitch':
      return { type: 'glitch', amount: num(r.amount, 0, 1, 0.4), frequency: num(r.frequency, 0, 1, 0.3) };
    default:
      return null;
  }
}

function audioStep(raw: unknown): AudioStep | null {
  const r = obj(raw);
  switch (r.type) {
    case 'filter':
      return {
        type: 'filter',
        mode: pick(r.mode, ['lowpass', 'highpass', 'bandpass', 'peaking', 'lowshelf', 'highshelf', 'notch'] as const, 'lowpass'),
        freq: num(r.freq, 20, 20000, 1000),
        q: num(r.q, 0.1, 18, 0.707),
        gainDb: num(r.gainDb, -24, 24, 0),
      };
    case 'compressor':
      return {
        type: 'compressor',
        thresholdDb: num(r.thresholdDb, -60, 0, -18),
        ratio: num(r.ratio, 1, 20, 3),
        attackMs: num(r.attackMs, 0.1, 200, 10),
        releaseMs: num(r.releaseMs, 5, 2000, 150),
        makeupDb: num(r.makeupDb, 0, 24, 3),
      };
    case 'reverb':
      return {
        type: 'reverb',
        size: num(r.size, 0, 1, 0.5),
        damping: num(r.damping, 0, 1, 0.5),
        wet: num(r.wet, 0, 1, 0.3),
        preDelayMs: num(r.preDelayMs, 0, 200, 10),
      };
    case 'echo':
      return { type: 'echo', timeMs: num(r.timeMs, 20, 2000, 300), feedback: num(r.feedback, 0, 0.9, 0.35), wet: num(r.wet, 0, 1, 0.35) };
    case 'distortion':
      return { type: 'distortion', drive: num(r.drive, 0, 1, 0.3) };
    case 'gain':
      return { type: 'gain', db: num(r.db, -24, 12, 0) };
    case 'tremolo':
      return { type: 'tremolo', rateHz: num(r.rateHz, 0.1, 20, 5), depth: num(r.depth, 0, 1, 0.5) };
    case 'bitcrush':
      return { type: 'bitcrush', bits: Math.round(num(r.bits, 2, 16, 8)), downsample: Math.round(num(r.downsample, 1, 32, 1)) };
    case 'stereo':
      return { type: 'stereo', width: num(r.width, 0, 2, 1) };
    default:
      return null;
  }
}

/** Checks and fills in an effect; null when it has nothing usable. Never throws. */
export function normalizeEffect(input: unknown): EffectSpec | null {
  const r = obj(input);
  const name = text(r.name, 40) || 'Imported effect';
  const base = {
    format: EFFECT_FORMAT,
    id: slugify(text(r.id, 60) || name),
    name,
    description: text(r.description, 140) || undefined,
    category: text(r.category, 24) || undefined,
  } as const;
  const layersRaw = Array.isArray(r.layers) ? r.layers : [];
  const chainRaw = Array.isArray(r.chain) ? r.chain : [];
  const kind = r.kind === 'audio' || r.kind === 'visual' ? r.kind : chainRaw.length && !layersRaw.length ? 'audio' : 'visual';
  if (kind === 'audio') {
    const chain = chainRaw.map(audioStep).filter((s): s is AudioStep => s !== null).slice(0, MAX_AUDIO_STEPS);
    return chain.length ? ({ ...base, kind: 'audio', chain } satisfies AudioEffectSpec) : null;
  }
  const layers = layersRaw.map(visualLayer).filter((l): l is VisualLayer => l !== null).slice(0, MAX_VISUAL_LAYERS);
  return layers.length ? ({ ...base, kind: 'visual', layers } satisfies VisualEffectSpec) : null;
}

/** Pulls one or more effects out of whatever was pasted (an AI reply, a file). */
export function parseEffectText(raw: string): { effects: EffectSpec[] } | { error: string } {
  const parsed = extractJson(raw);
  if (parsed === undefined) {
    return { error: 'No effect JSON found. Paste the whole reply from the AI (it should contain { ).' };
  }
  const p = obj(parsed);
  const list = Array.isArray(parsed) ? parsed : Array.isArray(p.effects) ? (p.effects as unknown[]) : [parsed];
  const effects = list.map(normalizeEffect).filter((e): e is EffectSpec => e !== null);
  if (!effects.length) {
    return { error: 'The JSON did not contain a usable effect (it needs "layers" for visual or "chain" for audio).' };
  }
  return { effects };
}

// ── Built-in effects ──────────────────────────────────────────────────────────

const V = (id: string, name: string, category: string, description: string, layers: VisualLayer[]): VisualEffectSpec => ({
  format: EFFECT_FORMAT,
  id,
  name,
  category,
  description,
  kind: 'visual',
  layers,
});
const A = (id: string, name: string, category: string, description: string, chain: AudioStep[]): AudioEffectSpec => ({
  format: EFFECT_FORMAT,
  id,
  name,
  category,
  description,
  kind: 'audio',
  chain,
});

export const BUILTIN_VISUAL_EFFECTS: VisualEffectSpec[] = [
  V('film-grain', 'Film grain', 'Film', 'Fine moving grain for a filmic texture', [{ type: 'grain', amount: 0.35, size: 1.5 }]),
  V('soft-vignette', 'Soft vignette', 'Film', 'Gently darkened edges that pull the eye to the speaker', [
    { type: 'vignette', strength: 0.55, size: 0.55, color: '#000000' },
  ]),
  V('cinematic', 'Cinematic', 'Film', 'Wide-screen bars with a warm, punchy grade', [
    { type: 'grade', brightness: 1, contrast: 1.12, saturation: 1.1, warmth: 0.3 },
    { type: 'vignette', strength: 0.35, size: 0.5, color: '#000000' },
    { type: 'letterbox', amount: 0.1, color: '#000000' },
  ]),
  V('black-white', 'Black & white', 'Film', 'Classic monochrome with grain', [
    { type: 'grade', brightness: 1.02, contrast: 1.2, saturation: 0, warmth: 0 },
    { type: 'grain', amount: 0.3, size: 1.5 },
    { type: 'vignette', strength: 0.4, size: 0.5, color: '#000000' },
  ]),
  V('golden-hour', 'Golden hour', 'Light', 'Warm glow drifting in from the side', [
    { type: 'grade', brightness: 1.03, contrast: 1.02, saturation: 1.08, warmth: 0.55 },
    { type: 'lightLeak', color: '#FFB347', opacity: 0.45, position: 'right', speed: 0.4 },
  ]),
  V('heavenly-glow', 'Heavenly glow', 'Light', 'Soft bloom with slow golden sparkles, for worship moments', [
    { type: 'bloom', strength: 0.45, radius: 0.6 },
    { type: 'particles', shape: 'sparkle', count: 28, size: 1.1, speed: 0.25, direction: 'up', color: '#FFE7A3', opacity: 0.8, twinkle: true },
    { type: 'tint', color: '#FFE2A8', opacity: 0.12, blend: 'soft-light' },
  ]),
  V('floating-dust', 'Floating dust', 'Particles', 'Specks of dust drifting through the light', [
    { type: 'particles', shape: 'dot', count: 70, size: 0.6, speed: 0.25, direction: 'float', color: '#FFF4DC', opacity: 0.55, twinkle: true },
  ]),
  V('bokeh-lights', 'Bokeh lights', 'Particles', 'Out-of-focus circles of light floating up', [
    { type: 'particles', shape: 'bokeh', count: 22, size: 3.2, speed: 0.2, direction: 'up', color: '#FFC872', opacity: 0.4, twinkle: false },
  ]),
  V('snowfall', 'Snowfall', 'Particles', 'Soft snow falling, for Christmas services', [
    { type: 'particles', shape: 'snow', count: 120, size: 1, speed: 0.6, direction: 'down', color: '#FFFFFF', opacity: 0.85, twinkle: false },
  ]),
  V('rising-embers', 'Rising embers', 'Particles', 'Glowing embers rising, for fire and revival themes', [
    { type: 'particles', shape: 'ember', count: 60, size: 0.9, speed: 0.9, direction: 'up', color: '#FF7A2E', opacity: 0.9, twinkle: true },
    { type: 'vignette', strength: 0.35, size: 0.5, color: '#1A0700' },
  ]),
  V('celebration', 'Celebration', 'Particles', 'Confetti falling, for testimonies and announcements', [
    { type: 'particles', shape: 'confetti', count: 90, size: 1.2, speed: 1, direction: 'down', color: '#FFD23F', opacity: 0.95, twinkle: false },
  ]),
  V('vhs', 'VHS tape', 'Retro', 'Scanlines, colour bleed and the odd glitch', [
    { type: 'grade', brightness: 1.05, contrast: 0.92, saturation: 1.25, warmth: 0.1 },
    { type: 'scanlines', opacity: 0.18, spacing: 4 },
    { type: 'glitch', amount: 0.35, frequency: 0.25 },
    { type: 'grain', amount: 0.25, size: 2 },
  ]),
  V('flash-white', 'Flash in', 'Transitions', 'A quick white flash at the start', [{ type: 'flash', color: '#FFFFFF', at: 'start', duration: 0.5 }]),
  V('dreamy', 'Dreamy', 'Light', 'Soft focus with a gentle glow, for reflective moments', [
    { type: 'blur', amount: 0.25 },
    { type: 'bloom', strength: 0.35, radius: 0.7 },
    { type: 'tint', color: '#F7D9FF', opacity: 0.12, blend: 'soft-light' },
  ]),
];

export const BUILTIN_AUDIO_EFFECTS: AudioEffectSpec[] = [
  A('voice-clarity', 'Voice clarity', 'Voice', 'Cuts rumble, lifts presence and evens out the level', [
    { type: 'filter', mode: 'highpass', freq: 90, q: 0.707, gainDb: 0 },
    { type: 'filter', mode: 'peaking', freq: 3200, q: 1, gainDb: 3 },
    { type: 'compressor', thresholdDb: -20, ratio: 3, attackMs: 8, releaseMs: 160, makeupDb: 4 },
  ]),
  A('warm-broadcast', 'Warm broadcast', 'Voice', 'Full, close radio-presenter sound', [
    { type: 'filter', mode: 'highpass', freq: 70, q: 0.707, gainDb: 0 },
    { type: 'filter', mode: 'lowshelf', freq: 180, q: 0.707, gainDb: 3 },
    { type: 'filter', mode: 'highshelf', freq: 8000, q: 0.707, gainDb: 2 },
    { type: 'compressor', thresholdDb: -24, ratio: 4, attackMs: 5, releaseMs: 120, makeupDb: 6 },
  ]),
  A('cathedral', 'Cathedral', 'Space', 'Large, long reverb, as if preaching in a cathedral', [
    { type: 'reverb', size: 0.92, damping: 0.35, wet: 0.38, preDelayMs: 30 },
  ]),
  A('small-chapel', 'Small chapel', 'Space', 'A short, warm room sound', [{ type: 'reverb', size: 0.45, damping: 0.6, wet: 0.22, preDelayMs: 8 }]),
  A('echo', 'Echo', 'Space', 'Repeating echo for emphasis on a key line', [{ type: 'echo', timeMs: 360, feedback: 0.4, wet: 0.4 }]),
  A('telephone', 'Telephone', 'Character', 'Thin, narrow phone-call voice', [
    { type: 'filter', mode: 'highpass', freq: 400, q: 0.9, gainDb: 0 },
    { type: 'filter', mode: 'lowpass', freq: 3200, q: 0.9, gainDb: 0 },
    { type: 'distortion', drive: 0.25 },
    { type: 'stereo', width: 0 },
  ]),
  A('old-radio', 'Old radio', 'Character', 'Crackly vintage wireless', [
    { type: 'filter', mode: 'bandpass', freq: 1400, q: 0.8, gainDb: 0 },
    { type: 'distortion', drive: 0.35 },
    { type: 'bitcrush', bits: 10, downsample: 2 },
    { type: 'stereo', width: 0 },
  ]),
  A('muffled', 'Next room', 'Character', 'Muffled, as if heard through a wall', [
    { type: 'filter', mode: 'lowpass', freq: 650, q: 0.8, gainDb: 0 },
    { type: 'gain', db: -3 },
  ]),
  A('megaphone', 'Megaphone', 'Character', 'Loud, gritty bullhorn', [
    { type: 'filter', mode: 'highpass', freq: 600, q: 1, gainDb: 0 },
    { type: 'filter', mode: 'peaking', freq: 2000, q: 1.2, gainDb: 6 },
    { type: 'filter', mode: 'lowpass', freq: 4500, q: 0.9, gainDb: 0 },
    { type: 'distortion', drive: 0.6 },
  ]),
];

export const BUILTIN_EFFECTS: EffectSpec[] = [...BUILTIN_VISUAL_EFFECTS, ...BUILTIN_AUDIO_EFFECTS];

// ── Library (app-wide, survives restarts) ─────────────────────────────────────

const LIBRARY_KEY = 'sermoncutter.effectLibrary';
const listeners = new Set<() => void>();
let version = 0;

export function subscribeEffectLibrary(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function effectLibraryVersion(): number {
  return version;
}

export function loadEffectLibrary(): EffectSpec[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LIBRARY_KEY) : null;
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(normalizeEffect).filter((e): e is EffectSpec => e !== null) : [];
  } catch {
    return [];
  }
}

function saveEffectLibrary(list: EffectSpec[]): void {
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(list));
  } catch {
    // Storage unavailable: effects still work for this session
  }
  version++;
  listeners.forEach((l) => l());
}

/** Adds effects (same id replaces the older copy; ids never clash with built-ins). */
export function addToEffectLibrary(specs: EffectSpec[]): EffectSpec[] {
  let next = loadEffectLibrary();
  const added: EffectSpec[] = [];
  for (const s of specs) {
    let spec = s;
    const clash = (id: string) =>
      BUILTIN_EFFECTS.some((b) => b.id === id) || next.some((e) => e.id === id && (e.name !== spec.name || e.kind !== spec.kind));
    if (clash(spec.id)) {
      let n = 2;
      while (clash(`${s.id}-${n}`) || next.some((e) => e.id === `${s.id}-${n}`)) n++;
      spec = { ...spec, id: `${s.id}-${n}` };
    }
    next = [...next.filter((e) => e.id !== spec.id), spec];
    added.push(spec);
  }
  saveEffectLibrary(next);
  return added;
}

export function removeFromEffectLibrary(id: string): void {
  saveEffectLibrary(loadEffectLibrary().filter((e) => e.id !== id));
}

// ── Clips ─────────────────────────────────────────────────────────────────────

export const DEFAULT_EFFECT_SECONDS = { visual: 6, audio: 10 } as const;

export function defaultEffectPayload(spec: EffectSpec): EffectPayload {
  const flashOnly = spec.kind === 'visual' && spec.layers.every((l) => l.type === 'flash');
  return {
    spec,
    intensity: 1,
    fadeInSec: flashOnly ? 0 : spec.kind === 'audio' ? 0.25 : 0.6,
    fadeOutSec: flashOnly ? 0 : spec.kind === 'audio' ? 0.4 : 0.6,
  };
}

export function createEffectClip(opts: { spec: EffectSpec; startSec: number; endSec?: number; trackId?: string }): Clip {
  const start = Number(Math.max(0, opts.startSec).toFixed(3));
  const end =
    opts.endSec && opts.endSec > start + 0.3
      ? Number(opts.endSec.toFixed(3))
      : Number((start + DEFAULT_EFFECT_SECONDS[opts.spec.kind]).toFixed(3));
  return {
    id: crypto.randomUUID(),
    track: 'effect',
    ...(opts.trackId ? { trackId: opts.trackId } : {}),
    start,
    end,
    status: 'accepted',
    confidence: 1,
    source: 'manual',
    warnings: [],
    payload: { type: 'effect', data: defaultEffectPayload(opts.spec) },
  };
}

/** 0–1 strength of an effect clip at a timeline time (intensity × fade in/out). */
export function effectEnvelope(clip: Pick<Clip, 'start' | 'end'>, data: EffectPayload, timeSec: number): number {
  if (timeSec < clip.start || timeSec > clip.end) return 0;
  const dur = Math.max(0.01, clip.end - clip.start);
  const fin = Math.min(data.fadeInSec, dur / 2);
  const fout = Math.min(data.fadeOutSec, dur / 2);
  let e = 1;
  if (fin > 0.001) e = Math.min(e, (timeSec - clip.start) / fin);
  if (fout > 0.001) e = Math.min(e, (clip.end - timeSec) / fout);
  return Math.max(0, Math.min(1, e)) * Math.max(0, Math.min(1, data.intensity));
}

// ── AI prompt ─────────────────────────────────────────────────────────────────

export function buildEffectPrompt(kind: 'visual' | 'audio'): string {
  const example = kind === 'visual' ? BUILTIN_VISUAL_EFFECTS[5] : BUILTIN_AUDIO_EFFECTS[1];
  const visualMenu = `Visual layers (drawn in order, over the video; use 1–${MAX_VISUAL_LAYERS}):
  { "type": "grain", "amount": 0-1, "size": 1-4 }
  { "type": "vignette", "strength": 0-1, "size": 0-1, "color": "#hex" }
  { "type": "tint", "color": "#hex", "opacity": 0-1, "blend": ["normal","overlay","multiply","screen","soft-light","color"] }
  { "type": "grade", "brightness": 0.3-2 (1 = same), "contrast": 0.3-2, "saturation": 0-2.5, "warmth": -1 (cool) to 1 (warm) }
  { "type": "particles", "shape": ["dot","bokeh","sparkle","snow","ember","streak","confetti","ring"], "count": 1-300, "size": 0.2-5, "speed": 0-3,
    "direction": ["up","down","left","right","float","outward"], "color": "#hex", "opacity": 0-1, "twinkle": true|false }
  { "type": "lightLeak", "color": "#hex", "opacity": 0-1, "position": ["left","right","top","bottom","corners"], "speed": 0-3 }
  { "type": "letterbox", "amount": 0-0.25, "color": "#hex" }
  { "type": "scanlines", "opacity": 0-1, "spacing": 2-12 }
  { "type": "flash", "color": "#hex", "at": ["start","end","both"], "duration": 0.05-3 }
  { "type": "bloom", "strength": 0-1, "radius": 0-1 }
  { "type": "blur", "amount": 0-1 }
  { "type": "glitch", "amount": 0-1, "frequency": 0-1 }`;
  const audioMenu = `Audio steps (processed in order on the sermon audio; use 1–${MAX_AUDIO_STEPS}):
  { "type": "filter", "mode": ["lowpass","highpass","bandpass","peaking","lowshelf","highshelf","notch"], "freq": 20-20000, "q": 0.1-18, "gainDb": -24 to 24 }
  { "type": "compressor", "thresholdDb": -60 to 0, "ratio": 1-20, "attackMs": 0.1-200, "releaseMs": 5-2000, "makeupDb": 0-24 }
  { "type": "reverb", "size": 0-1, "damping": 0-1, "wet": 0-1, "preDelayMs": 0-200 }
  { "type": "echo", "timeMs": 20-2000, "feedback": 0-0.9, "wet": 0-1 }
  { "type": "distortion", "drive": 0-1 }
  { "type": "gain", "db": -24 to 12 }
  { "type": "tremolo", "rateHz": 0.1-20, "depth": 0-1 }
  { "type": "bitcrush", "bits": 2-16, "downsample": 1-32 }
  { "type": "stereo", "width": 0 (mono) to 2 (wide) }`;
  return `You are designing a ${kind} effect for "Sermon Cutter", a sermon video editor.
${kind === 'visual' ? 'I may attach a reference image or describe the look I want.' : 'I will describe the sound I want.'} Recreate it as ONE effect in JSON.

Rules:
- Reply with JSON only (no explanation), using exactly the keys shown.
- Colours are 6-digit hex like "#1A2B3C".
- Keep it tasteful: this is for church services and sermon clips.${kind === 'visual' ? '\n- Effects sit over real video of a preacher, so keep faces visible.' : '\n- Speech must stay clear and understandable.'}

Format:
{
  "format": "${EFFECT_FORMAT}",
  "kind": "${kind}",
  "id": "short-lowercase-slug",
  "name": "Effect name (max 40 chars)",
  "category": "One word group, e.g. ${kind === 'visual' ? 'Light, Film, Particles, Retro' : 'Voice, Space, Character'}",
  "description": "One line describing it",
  ${kind === 'visual' ? '"layers": [ ... ]' : '"chain": [ ... ]'}
}

${kind === 'visual' ? visualMenu : audioMenu}

Example of a valid reply:
${JSON.stringify(example, null, 2)}`;
}
