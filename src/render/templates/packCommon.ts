import type { Canvas2DContext, FrameContext } from '../types';
import { clamp, easeOutCubic, easeOutQuint } from '../easing';
import {
  drawOverlayBackground,
  fullscreenFallbackColor,
  isLightColor,
  representativeColor,
  shadeHex,
  type ResolvedOverlayDesign,
} from '../overlayDesign';
import {
  drawGlassBlobs,
  takeBackdropSnapshot,
  units,
  type BackdropSnapshot,
  type RichContent,
} from './overlayKit';
import { getSpeakerBox, getSpeakerCutout, type SpeakerCutout } from '../speakerCutout';

/**
 * Everything a theme-pack drawing needs for one overlay on one frame.
 */
export interface PackEnv {
  ctx: Canvas2DContext;
  frame: FrameContext;
  design: ResolvedOverlayDesign;
  /** What was under this overlay before it drew anything (null in tests / without canvas). */
  snap: BackdropSnapshot | null;
  W: number;
  H: number;
  V: boolean;
  u: number;
  /** Seconds since the clip started. */
  t: number;
  /** Eased entrance 0→1. */
  enter: number;
  /** Raw entrance 0→1. */
  inP: number;
  /** Timeline time. */
  now: number;
  /** Extra delay before text reveals (clip setting). */
  textDelay: number;
}

export interface PackAnim {
  t: number;
  alpha: number;
  inP: number;
  outP: number;
  now: number;
  textDelay?: number;
}

export function makePackEnv(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  anim: PackAnim,
): PackEnv {
  const { W, H, V, u } = units(frame);
  return {
    ctx,
    frame,
    design,
    snap: takeBackdropSnapshot(frame),
    W,
    H,
    V,
    u,
    t: anim.t,
    enter: easeOutQuint(anim.inP),
    inP: anim.inP,
    now: anim.now,
    textDelay: anim.textDelay ?? 0,
  };
}

/** Staggered entrance for element `i` (0→1). */
export function stagger(env: PackEnv, i: number, step = 0.08, dur = 0.5): number {
  return easeOutCubic(clamp((env.t - i * step) / dur));
}

/** Full-screen backdrop in the pack's colour (or the user's background). Returns the colour it reads as. */
export function packFullscreenBackground(env: PackEnv): string {
  const { ctx, frame, design } = env;
  const fallbackColor = fullscreenFallbackColor(design.style, design.color);
  const opts = { fallbackColor, styleColor: design.color };
  const bg =
    design.background.kind === 'none'
      ? { ...design.background, dim: design.background.dim ?? (design.style === 'glass' ? 0.15 : 0.45) }
      : design.background;
  drawOverlayBackground(ctx, bg, { x: 0, y: 0, w: frame.width, h: frame.height }, frame, opts);
  // Liquid glass needs something colourful behind it to refract when there's no picture
  if (design.style === 'glass' && bg.kind === 'color' && !bg.color) {
    drawGlassBlobs(ctx, frame, design.color, env.t);
  }
  return representativeColor(bg, opts);
}

export function inkOn(rep: string, darkInk = '#111111', lightInk = '#FFFFFF'): string {
  return isLightColor(rep) ? darkInk : lightInk;
}

/** Deep version of a colour for text on a light surface of the same family. */
export function deepOf(color: string): string {
  return shadeHex(color, -0.62);
}

/** Lower-third anchor: left edge, width, bottom edge. */
export function lowerThirdFrame(env: PackEnv, maxW?: number) {
  const { W, H, V, u } = env;
  const x = V ? W * 0.05 : 5 * u;
  const w = Math.min(V ? W * 0.9 : W - 10 * u, maxW ?? Infinity);
  const bottom = H - (V ? H * 0.13 : 6 * u);
  return { x, w, bottom };
}

/** Slide-up offset for the entrance. */
export function rise(env: PackEnv, amount = 3): number {
  return (1 - env.enter) * amount * env.u;
}

export function cutoutOf(env: PackEnv): SpeakerCutout | null {
  return getSpeakerCutout(env.frame, env.snap);
}

export function personBoxOf(env: PackEnv) {
  return getSpeakerBox(env.frame);
}

const TODAY = new Date();
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Day and month for broadcast date blocks. */
export function dateParts(): { day: string; month: string } {
  return { day: String(TODAY.getDate()).padStart(2, '0'), month: MONTHS[TODAY.getMonth()] };
}

/**
 * Words for the rich-text engine that reveal one after another from `revealStart` (timeline time).
 * `emphasisFrom` defaults to a natural split near the end (the last ~40% of words).
 */
export function richOf(text: string, revealStart: number, perWord = 0.07, emphasisFrom?: number): RichContent {
  const tokens = text.split(/\s+/).filter(Boolean);
  return {
    words: tokens.map((w, i) => ({
      text: w,
      startTime: revealStart + i * perWord,
      endTime: revealStart + i * perWord + perWord,
    })),
    emphasisFrom: emphasisFrom ?? tailSplit(tokens.length),
    verseNumberIdx: new Set(),
    highlight: 'reveal',
  };
}

/** Index where the emphasised tail of a short line starts. */
export function tailSplit(n: number): number {
  if (n <= 1) return n;
  if (n === 2) return 1;
  return Math.max(1, Math.round(n * 0.6));
}

/** Clip-path reveal from the left. */
export function revealX(
  ctx: Canvas2DContext,
  rect: { x: number; y: number; w: number; h: number },
  p: number,
  draw: () => void,
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x - 4, rect.y - 4, (rect.w + 8) * clamp(p), rect.h + 8);
  ctx.clip();
  draw();
  ctx.restore();
}
