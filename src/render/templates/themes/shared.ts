import type { Canvas2DContext } from '../../types';
import { clamp, easeOutBack } from '../../easing';
import { drawRoundedRectPath } from '../../textEffects';
import { mixHex, shadeHex } from '../../overlayDesign';
import {
  avatarKind,
  blurredOf,
  drawPill,
  fillAvatar,
  font,
  splitHonorific,
  type AvatarSource,
} from '../overlayKit';
import { stagger, type PackEnv } from '../packCommon';
import type { EditorialAnim, EditorialContent } from '../editorialOverlay';
import type { TitleContent } from '../packTitle';
import type { SpeakerContent } from '../packSpeaker';

/**
 * Helpers for the third batch of theme packs (Workshop, Spotlight, Profile card, Frames,
 * Notification, Rings). Each pack is one module that draws every card type in both layouts.
 */
export interface ThemeKit {
  editorialFull(env: PackEnv, c: EditorialContent, anim: EditorialAnim): void;
  editorialLower(env: PackEnv, c: EditorialContent, anim: EditorialAnim): void;
  titleFull(env: PackEnv, c: TitleContent): void;
  titleLower(env: PackEnv, c: TitleContent): void;
  speakerFull(env: PackEnv, c: SpeakerContent): void;
  speakerLower(env: PackEnv, c: SpeakerContent): void;
}

export type Rect = { x: number; y: number; w: number; h: number };

/** Word timing for titles / names: start revealing shortly after the clip starts. */
export const revealStart = (env: PackEnv, delay = 0.15) => env.now - env.t + delay + env.textDelay;
export const textAnim = (env: PackEnv) => ({ textAlpha: 1, now: env.now });

/** Overshooting pop-in 0→~1. */
export function pop(env: PackEnv, delay = 0.1, dur = 0.45): number {
  return easeOutBack(clamp((env.t - delay) / dur), 1.4);
}

export function withScale(ctx: Canvas2DContext, cx: number, cy: number, s: number, draw: () => void) {
  if (s <= 0.01) return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  ctx.translate(-cx, -cy);
  draw();
  ctx.restore();
}

/** Draw with extra opacity (restores afterwards). */
export function faded(ctx: Canvas2DContext, a: number, draw: () => void) {
  if (a <= 0.005) return;
  ctx.save();
  ctx.globalAlpha *= a;
  draw();
  ctx.restore();
}

/** Whether a real picture (photo or live crop) is available, not just initials. */
export function hasRealPicture(env: PackEnv, a: AvatarSource): boolean {
  const k = avatarKind(env.frame, env.snap, a);
  return k === 'photo' || k === 'live';
}

/** The preacher's picture for scripture and quote cards (project photo, else a live crop). */
export function editorialAvatar(env: PackEnv): AvatarSource {
  return { photoRef: env.frame.speakerPhotoBlobRef, name: env.frame.speakerName ?? '', mode: 'auto' };
}

/** Fills `path` with the picture, or `bg` with initials when there is none. */
export function pictureIn(env: PackEnv, a: AvatarSource, r: Rect, bg: string, ink: string, path: (c: Canvas2DContext) => void) {
  fillAvatar(env.ctx, env.frame, env.snap, a, r, { bg, ink }, path);
}

/** Rounded-top portrait window. */
export function archPath(r: Rect) {
  return (cx: Canvas2DContext) => {
    const rad = r.w / 2;
    cx.beginPath();
    cx.moveTo(r.x, r.y + r.h);
    cx.lineTo(r.x, r.y + rad);
    cx.arc(r.x + rad, r.y + rad, rad, Math.PI, 0);
    cx.lineTo(r.x + r.w, r.y + r.h);
    cx.closePath();
  };
}

export function roundPath(r: Rect, radius: number) {
  return (cx: Canvas2DContext) => drawRoundedRectPath(cx, r.x, r.y, r.w, r.h, Math.min(radius, r.w / 2, r.h / 2));
}

/** Blurred copy of the video under the overlay, full frame (returns false without one). */
export function blurredBackdrop(env: PackEnv, dim = 0.2): boolean {
  const { ctx, snap, frame } = env;
  const b = snap ? blurredOf(snap) : null;
  if (!b) return false;
  ctx.drawImage(b as CanvasImageSource, 0, 0, b.width, b.height, 0, 0, frame.width, frame.height);
  if (dim > 0) {
    ctx.fillStyle = `rgba(0,0,0,${dim})`;
    ctx.fillRect(0, 0, frame.width, frame.height);
  }
  return true;
}

/** Soft drop shadow then a solid rounded card. */
export function solidCard(env: PackEnv, r: Rect, radius: number, fill: string, shadow = 0.22) {
  const { ctx, u } = env;
  ctx.save();
  if (shadow > 0) {
    ctx.shadowColor = `rgba(0,0,0,${shadow})`;
    ctx.shadowBlur = 3.4 * u;
    ctx.shadowOffsetY = 0.9 * u;
  }
  drawRoundedRectPath(ctx, r.x, r.y, r.w, r.h, Math.min(radius, r.w / 2, r.h / 2));
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

/**
 * Frosted card (phone notification look): the blurred picture behind, a milky white fill and a fine
 * rim. Flat fills only — no gradients.
 */
export function frostCard(env: PackEnv, r: Rect, radius: number, milk = 0.86) {
  const { ctx, snap, frame, u } = env;
  const rad = Math.min(radius, r.w / 2, r.h / 2);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.18)';
  ctx.shadowBlur = 3 * u;
  ctx.shadowOffsetY = 0.8 * u;
  drawRoundedRectPath(ctx, r.x, r.y, r.w, r.h, rad);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fill();
  ctx.restore();
  ctx.save();
  drawRoundedRectPath(ctx, r.x, r.y, r.w, r.h, rad);
  ctx.clip();
  // Only show the picture through the glass when it is actually visible behind the card
  const seeThrough = env.design.layout !== 'fullscreen' || env.design.background.kind === 'none';
  const b = snap && seeThrough ? blurredOf(snap) : null;
  if (b) ctx.drawImage(b as CanvasImageSource, 0, 0, b.width, b.height, 0, 0, frame.width, frame.height);
  ctx.fillStyle = `rgba(250,250,252,${b ? milk : Math.max(milk, 0.97)})`;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.restore();
  drawRoundedRectPath(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, rad);
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.lineWidth = Math.max(1, 0.12 * u);
  ctx.stroke();
}

/** Row of tag pills: the first filled dark, the rest light. Wraps; returns the height used. */
export function tagRow(
  env: PackEnv,
  x: number,
  y: number,
  items: string[],
  maxW: number,
  o: { px: number; filled: string; filledInk: string; light: string; lightInk: string; delay?: number; outline?: string; maxRows?: number },
): number {
  const { ctx, u } = env;
  // Empty or hidden fields leave no pill behind
  items = items.filter((t) => t && t.trim());
  const h = o.px * 2.3;
  const gap = o.px * 0.5;
  const f = font(600, o.px, 'DM Sans');
  let cx = x;
  let cy = y;
  let row = 1;
  let full = false;
  items.forEach((text, i) => {
    if (full) return;
    ctx.font = f;
    const w = ctx.measureText(text).width + o.px * 2;
    if (cx > x && cx + w > x + maxW) {
      if (row >= (o.maxRows ?? Infinity)) {
        full = true;
        return;
      }
      row++;
      cx = x;
      cy += h + gap;
    }
    const p = pop(env, (o.delay ?? 0.35) + i * 0.1);
    const px0 = cx;
    const py0 = cy;
    withScale(ctx, px0 + w / 2, py0 + h / 2, p, () => {
      drawPill(ctx, px0, py0, text, {
        fill: i === 0 ? o.filled : o.light,
        stroke: i === 0 ? undefined : o.outline,
        color: i === 0 ? o.filledInk : o.lightInk,
        font: f,
        padX: o.px,
        h,
      });
    });
    cx += w + gap;
  });
  void u;
  return items.length ? cy - y + h : 0;
}

/** Light tint and deep shade of the theme colour. */
export function tintOf(color: string, amt = 0.84): string {
  return mixHex(color, '#FFFFFF', amt);
}
export function deepShade(color: string, amt = 0.55): string {
  return shadeHex(color, -amt);
}

/** First name without the honorific ("Pastor Tunde Adebayo" → "Tunde"). */
export function firstNameOf(name: string): string {
  return splitHonorific(name.trim()).rest.split(/\s+/)[0] ?? name;
}

/** The most telling word of a title for giant background type. */
export function bigWordOf(text: string): string {
  const stop = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'your', 'you', 'our', 'that', 'this', 'what', 'when', 'how', 'who']);
  const words = text
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}'’-]/gu, ''))
    .filter((w) => w.length > 2 && !stop.has(w.toLowerCase()));
  const best = words.reduce((a, w) => (w.length > a.length ? w : a), '');
  return (best || text.split(/\s+/)[0] || '').toUpperCase();
}

/** Splits words into two balanced lines (for names and short titles). */
export function twoLines(text: string): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 2) return words;
  let best = 1;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ').length;
    const b = words.slice(i).join(' ').length;
    if (Math.abs(a - b) < bestDiff) {
      bestDiff = Math.abs(a - b);
      best = i;
    }
  }
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')];
}

/** Today's date as "07 DEC". */
export function shortDate(day: string, month: string): string {
  return `${day} ${month}`;
}

/** Entrance for element i (re-exported so packs only import from here). */
export { stagger };
