import type { Canvas2DContext } from '../../types';
import type { CustomThemeSpec } from '../../../types/customTheme';
import { drawRoundedRectPath } from '../../textEffects';
import { isLightColor, parseHex, shadeHex, withAlpha } from '../../overlayDesign';
import {
  blurredOf,
  drawLines,
  drawPill,
  drawRich,
  drawSparkle,
  fillTextAt,
  fitRich,
  fitSingleLine,
  fitWrapped,
  font,
  type AvatarSource,
  type RichLayout,
  type RichSpec,
} from '../overlayKit';
import { lowerThirdFrame, packFullscreenBackground, richOf, type PackEnv } from '../packCommon';
import type { EditorialAnim, EditorialContent } from '../editorialOverlay';
import type { TitleContent } from '../packTitle';
import type { SpeakerContent } from '../packSpeaker';
import { archPath, faded, pictureIn, revealStart, roundPath, stagger, textAnim, withScale, type Rect, type ThemeKit } from './shared';
import { clamp, easeOutCubic } from '../../easing';

/**
 * Draws every card type for an imported theme template (types/customTheme.ts) from its tokens:
 * colours, fonts, surface, layout, decoration and motion. Flat fills only — no gradients.
 */

// ── Tokens ────────────────────────────────────────────────────────────────────

interface Ink {
  ink: string;
  soft: string;
  /** Accent if it stands out on this surface, else the ink. */
  accent: string;
}

function distinct(a: string, b: string): boolean {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return true;
  return Math.abs(ca[0] - cb[0]) + Math.abs(ca[1] - cb[1]) + Math.abs(ca[2] - cb[2]) > 150;
}

function inkOn(spec: CustomThemeSpec, env: PackEnv, bg: string): Ink {
  const light = isLightColor(bg);
  const ink = isLightColor(spec.colors.text) !== light ? spec.colors.text : light ? '#141414' : '#FFFFFF';
  const soft = isLightColor(spec.colors.muted) !== light && distinct(spec.colors.muted, bg) ? spec.colors.muted : withAlpha(ink, 0.72);
  const accent = distinct(env.design.color, bg) ? env.design.color : ink;
  return { ink, soft, accent };
}

const caps = (spec: CustomThemeSpec, s: string) => (spec.type.uppercase ? s.toUpperCase() : s);
const headFont = (spec: CustomThemeSpec, px: number, w = spec.type.headingWeight) => font(w, px, spec.type.heading, spec.type.headingItalic);
const bodyFont = (spec: CustomThemeSpec, px: number, w = spec.type.bodyWeight, italic = false) => font(w, px, spec.type.body, italic);
const margin = (env: PackEnv) => (env.V ? env.W * 0.08 : 7 * env.u);
const radiusPx = (spec: CustomThemeSpec, env: PackEnv, h: number) => Math.min(h / 2, spec.surface.radius * env.u * 0.9);

/** Entrance motion around a block. */
function entering(spec: CustomThemeSpec, env: PackEnv, r: Rect, draw: () => void) {
  const { ctx, u } = env;
  const p = env.enter;
  if (p <= 0.005) return;
  ctx.save();
  ctx.globalAlpha *= p;
  switch (spec.motion.entrance) {
    case 'rise':
      ctx.translate(0, (1 - p) * 4 * u);
      draw();
      break;
    case 'slide':
      ctx.translate(-(1 - p) * 8 * u, 0);
      draw();
      break;
    case 'scale':
      withScale(ctx, r.x + r.w / 2, r.y + r.h / 2, 0.92 + 0.08 * p, draw);
      break;
    default:
      draw();
  }
  ctx.restore();
}

// ── Surfaces & decoration ─────────────────────────────────────────────────────

/** Paints a card / bar in the theme's material; returns the colour text sits on. */
function panel(spec: CustomThemeSpec, env: PackEnv, r: Rect, rad: number, under: string, overVideo: boolean): string {
  const { ctx, u, design, snap, frame } = env;
  const surf = spec.colors.surface;
  const path = (c: Canvas2DContext) => drawRoundedRectPath(c, r.x, r.y, r.w, r.h, Math.min(rad, r.w / 2, r.h / 2));
  switch (spec.surface.style) {
    case 'none':
      if (!overVideo) return under;
      // Over video a "no card" look still needs a quiet scrim for legibility
      ctx.save();
      path(ctx);
      ctx.fillStyle = 'rgba(0,0,0,0.38)';
      ctx.fill();
      ctx.restore();
      return '#202020';
    case 'glass': {
      ctx.save();
      if (spec.surface.shadow) {
        ctx.shadowColor = 'rgba(0,0,0,0.2)';
        ctx.shadowBlur = 3 * u;
        ctx.shadowOffsetY = 0.8 * u;
      }
      path(ctx);
      ctx.fillStyle = withAlpha(surf, 0.12);
      ctx.fill();
      ctx.restore();
      ctx.save();
      path(ctx);
      ctx.clip();
      const seeThrough = design.layout !== 'fullscreen' || design.background.kind === 'none';
      const b = snap && seeThrough ? blurredOf(snap) : null;
      if (b) ctx.drawImage(b as CanvasImageSource, 0, 0, b.width, b.height, 0, 0, frame.width, frame.height);
      ctx.fillStyle = withAlpha(surf, b ? 0.62 : 0.9);
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.restore();
      ctx.save();
      path(ctx);
      ctx.strokeStyle = withAlpha('#FFFFFF', 0.4);
      ctx.lineWidth = Math.max(1, 0.14 * u);
      ctx.stroke();
      ctx.restore();
      return surf;
    }
    case 'outline':
      ctx.save();
      path(ctx);
      if (overVideo) {
        ctx.fillStyle = withAlpha(surf, 0.86);
        ctx.fill();
      }
      ctx.strokeStyle = design.color;
      ctx.lineWidth = Math.max(1.5, 0.3 * u);
      ctx.stroke();
      ctx.restore();
      return overVideo ? surf : under;
    case 'solid':
    default:
      ctx.save();
      if (spec.surface.shadow) {
        ctx.shadowColor = 'rgba(0,0,0,0.22)';
        ctx.shadowBlur = 3.4 * u;
        ctx.shadowOffsetY = 0.9 * u;
      }
      path(ctx);
      ctx.fillStyle = surf;
      ctx.fill();
      ctx.restore();
      return surf;
  }
}

/** Full-screen backdrop plus the theme's background shapes; returns the colour it reads as. */
function backdrop(spec: CustomThemeSpec, env: PackEnv): string {
  const rep = packFullscreenBackground(env);
  shapes(spec, env, rep);
  return rep;
}

function shapes(spec: CustomThemeSpec, env: PackEnv, rep: string) {
  const { ctx, W, H, u } = env;
  const k = spec.decor.shapes;
  if (k === 'none') return;
  const col = distinct(env.design.color, rep) ? env.design.color : isLightColor(rep) ? '#000000' : '#FFFFFF';
  const reveal = easeOutCubic(clamp(env.t / 0.9));
  ctx.save();
  ctx.globalAlpha *= reveal;
  switch (k) {
    case 'dots': {
      ctx.fillStyle = withAlpha(col, 0.5);
      const gap = 2.6 * u;
      const x0 = W - 6 * u - gap * 7;
      for (let i = 0; i < 8; i++)
        for (let j = 0; j < 5; j++) {
          ctx.beginPath();
          ctx.arc(x0 + i * gap, 6 * u + j * gap, 0.32 * u, 0, Math.PI * 2);
          ctx.fill();
        }
      break;
    }
    case 'rings': {
      ctx.strokeStyle = withAlpha(col, 0.35);
      ctx.lineWidth = Math.max(1.5, 0.3 * u);
      [0.42, 0.56, 0.7].forEach((f, i) => {
        ctx.beginPath();
        ctx.arc(W * 0.92, H * 0.12, H * f, 0, Math.PI * 2 * clamp((env.t - i * 0.1) / 0.8));
        ctx.stroke();
      });
      break;
    }
    case 'squares': {
      const s = 1.6 * u;
      const spots: Array<[number, number]> = [
        [W - 8 * u, 6 * u],
        [W - 8 * u - s * 1.4, 6 * u + s * 1.4],
        [6 * u, H - 8 * u],
        [6 * u + s * 1.4, H - 8 * u - s * 1.4],
      ];
      ctx.fillStyle = col;
      spots.forEach(([x, y]) => ctx.fillRect(x, y, s, s));
      break;
    }
    case 'sparkles': {
      const sp: Array<[number, number, number]> = [
        [W * 0.9, H * 0.16, 1.6],
        [W * 0.82, H * 0.82, 1],
        [W * 0.06, H * 0.12, 0.8],
      ];
      sp.forEach(([x, y, size], i) => {
        const tw = 0.85 + 0.15 * Math.sin(env.t * 2 + i * 2);
        drawSparkle(ctx, x, y, size * 2 * u * tw, col);
      });
      break;
    }
    case 'grid': {
      ctx.strokeStyle = withAlpha(col, 0.12);
      ctx.lineWidth = 1;
      const g = 8 * u;
      for (let x = g; x < W; x += g) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }
      for (let y = g; y < H; y += g) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
      break;
    }
    case 'corners': {
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(2, 0.35 * u);
      const L = 5 * u;
      const p = 4 * u;
      const corner = (x: number, y: number, dx: number, dy: number) => {
        ctx.beginPath();
        ctx.moveTo(x, y + dy * L);
        ctx.lineTo(x, y);
        ctx.lineTo(x + dx * L, y);
        ctx.stroke();
      };
      corner(p, p, 1, 1);
      corner(W - p, p, -1, 1);
      corner(p, H - p, 1, -1);
      corner(W - p, H - p, -1, -1);
      break;
    }
  }
  ctx.restore();
}

/** Small label above the main words. Returns the height it took (0 when none). */
function kicker(spec: CustomThemeSpec, env: PackEnv, label: string, x: number, y: number, align: 'left' | 'center', boxW: number, ink: Ink, px: number): number {
  const { ctx } = env;
  if (!label || spec.decor.kicker === 'none') return 0;
  if (spec.decor.kicker === 'pill') {
    const f = bodyFont(spec, px, 700);
    ctx.font = f;
    const w = ctx.measureText(label).width + px * 1.6;
    const h = px * 2;
    const px0 = align === 'center' ? x + (boxW - w) / 2 : x;
    const fill = env.design.color;
    drawPill(ctx, px0, y, label, { fill, color: isLightColor(fill) ? '#141414' : '#FFFFFF', font: f, padX: px * 0.8, h });
    return h + px * 0.9;
  }
  const s = label.toUpperCase();
  const size = fitSingleLine(ctx, s, 700, spec.type.body, px, boxW);
  ctx.save();
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${(size * 0.14).toFixed(1)}px`;
  fillTextAt(ctx, s, align === 'center' ? x + boxW / 2 : x, y + size, bodyFont(spec, size, 700), ink.accent, align);
  ctx.restore();
  return size * 2;
}

function rule(spec: CustomThemeSpec, env: PackEnv, x: number, y: number, boxW: number, align: 'left' | 'center', ink: Ink): number {
  const { ctx, u } = env;
  if (spec.decor.rule === 'none') return 0;
  const p = easeOutCubic(clamp((env.t - 0.15) / 0.6));
  const w = (spec.decor.rule === 'full' ? boxW : 10 * u) * p;
  const x0 = align === 'center' ? x + (boxW - w) / 2 : x;
  ctx.fillStyle = spec.decor.rule === 'full' ? withAlpha(ink.ink, 0.3) : ink.accent;
  ctx.fillRect(x0, y, w, Math.max(2, (spec.decor.rule === 'full' ? 0.12 : 0.45) * u));
  return 2.6 * u;
}

// ── Verses & quotes ───────────────────────────────────────────────────────────

function verseSpec(spec: CustomThemeSpec, c: { emphasisFrom: number }, ink: Ink): RichSpec {
  const em = spec.type.emphasis;
  return {
    fontFor: (i, px) => {
      if (i === -2) return bodyFont(spec, px, 700);
      const strong = i >= c.emphasisFrom && i >= 0;
      if (strong && em === 'italic') return font(Math.max(500, spec.type.bodyWeight), px, spec.type.body === 'DM Sans' ? 'Playfair Display' : spec.type.body, true);
      return bodyFont(spec, px, strong && em === 'accent' ? Math.min(900, spec.type.bodyWeight + 200) : spec.type.bodyWeight);
    },
    colorFor: (i) => (i >= c.emphasisFrom && em === 'accent' ? ink.accent : ink.ink),
    lineHeight: 1.18,
  };
}

/** Highlight / underline behind the emphasised words (drawn before the words). */
function emphasisMarks(
  spec: CustomThemeSpec,
  env: PackEnv,
  layout: RichLayout,
  c: EditorialContent,
  x: number,
  top: number,
  boxW: number,
  align: 'left' | 'center',
  anim: { now: number; textAlpha: number },
) {
  const em = spec.type.emphasis;
  if ((em !== 'highlight' && em !== 'underline') || anim.textAlpha <= 0.01) return;
  const { ctx } = env;
  const color = env.design.color;
  layout.lines.forEach((line, li) => {
    const lineX = align === 'center' ? x + (boxW - line.width) / 2 : x;
    const baseline = top + li * layout.lineH + (layout.lineH - layout.px) / 2 + layout.px * 0.8;
    for (const w of line.words) {
      if (w.idx < c.emphasisFrom || c.verseNumberIdx.has(w.idx)) continue;
      const p = c.highlight === 'reveal' ? easeOutCubic(clamp((anim.now - w.timing.startTime - 0.1) / 0.3)) : 1;
      if (p <= 0.01) continue;
      ctx.font = w.font;
      const ww = ctx.measureText(w.text).width + layout.px * 0.28;
      const x0 = lineX + w.x - layout.px * 0.14;
      if (em === 'highlight') {
        ctx.fillStyle = withAlpha(color, 0.42);
        ctx.fillRect(x0, baseline - layout.px * 0.78, ww * p, layout.px * 1.0);
      } else {
        ctx.fillStyle = color;
        ctx.fillRect(x0, baseline + layout.px * 0.14, ww * p, Math.max(2, layout.px * 0.07));
      }
    }
  });
}

function withWords<T extends { highlight: EditorialContent['highlight'] }>(spec: CustomThemeSpec, c: T): T {
  return spec.motion.wordReveal || c.highlight !== 'reveal' ? c : { ...c, highlight: 'static' };
}

function ghost(spec: CustomThemeSpec, env: PackEnv, mark: string, rep: string) {
  if (!spec.decor.ghost || !mark) return;
  const { ctx, W, H, V } = env;
  const px = fitSingleLine(ctx, mark, 800, spec.type.heading, V ? W * 0.5 : H * 0.62, W * 0.6);
  faded(ctx, 0.09 * env.enter, () =>
    fillTextAt(ctx, mark, W - margin(env) * 0.6, V ? H * 0.32 : H * 0.84, headFont(spec, px, 800), isLightColor(rep) ? '#000000' : '#FFFFFF', 'right'),
  );
}

function editorialFull(spec: CustomThemeSpec, env: PackEnv, c0: EditorialContent, anim: EditorialAnim) {
  const { ctx, W, H, V, u } = env;
  const c = withWords(spec, c0);
  const rep = backdrop(spec, env);
  ghost(spec, env, c.ghost, rep);
  const m = margin(env);
  const align = spec.fullscreen.align;
  const card = spec.fullscreen.card;
  const outerW = V ? W - m * 2 : align === 'center' ? W * 0.72 : W * 0.64;
  const pad = card ? (V ? 6 : 5) * u : 0;
  const innerW = outerW - pad * 2;
  const x0 = align === 'center' || V ? (W - outerW) / 2 : m;
  const textOn = card ? (spec.surface.style === 'none' ? rep : spec.colors.surface) : rep;
  const ink = inkOn(spec, env, textOn);
  const kPx = (V ? 2.8 : 2.1) * u;
  const layout = fitRich(ctx, c, verseSpec(spec, c, ink), innerW, V ? H * 0.46 : H * 0.5, (V ? 6.4 : 5.4) * u, 2.4 * u);
  const footer = [c.tag, c.pageLabel].filter(Boolean).join(' · ');
  const kH = spec.decor.kicker === 'none' || !c.reference ? 0 : spec.decor.kicker === 'pill' ? kPx * 2.9 : kPx * 2;
  const rH = spec.decor.rule === 'none' ? 0 : 2.6 * u;
  const fH = footer ? kPx * 2.6 : 0;
  const blockH = kH + rH + layout.height + fH;
  const boxH = blockH + pad * 2;
  const top = (H - boxH) / 2;
  const r = { x: x0, y: top, w: outerW, h: boxH };
  entering(spec, env, r, () => {
    if (card) panel(spec, env, r, radiusPx(spec, env, boxH), rep, false);
    let y = top + pad;
    const tx = x0 + pad;
    y += kicker(spec, env, c.reference, tx, y, align, innerW, ink, kPx);
    y += rule(spec, env, tx, y, innerW, align, ink);
    emphasisMarks(spec, env, layout, c, tx, y, innerW, align, anim);
    drawRich(ctx, layout, c, tx, y, innerW, align, anim, ink.accent, ink.soft);
    y += layout.height;
    if (footer) {
      const fpx = fitSingleLine(ctx, footer, 500, spec.type.body, kPx * 1.1, innerW);
      faded(ctx, stagger(env, 3), () => fillTextAt(ctx, footer, align === 'center' ? tx + innerW / 2 : tx, y + fpx * 2, bodyFont(spec, fpx, 500), ink.soft, align));
    }
  });
}

/** Lower-third shell (bar / card / pill / minimal) with its accent edge. Returns ink for the text. */
function lowerShell(spec: CustomThemeSpec, env: PackEnv, r: Rect): Ink {
  const { ctx, u } = env;
  const style = spec.lowerThird.style;
  let on: string;
  if (style === 'minimal') {
    on = '#202020';
    ctx.save();
    drawRoundedRectPath(ctx, r.x - 1.5 * u, r.y - 1 * u, r.w + 3 * u, r.h + 2 * u, 1.5 * u);
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.fill();
    ctx.restore();
  } else {
    const rad = style === 'bar' ? 0 : style === 'pill' ? r.h / 2 : radiusPx(spec, env, r.h);
    on = panel(spec, env, r, rad, '#202020', true);
  }
  const e = spec.lowerThird.accentEdge;
  if (e !== 'none' && style !== 'pill') {
    const t = Math.max(3, 0.7 * u);
    ctx.fillStyle = env.design.color;
    if (e === 'left') ctx.fillRect(r.x, r.y, t, r.h);
    else if (e === 'top') ctx.fillRect(r.x, r.y, r.w, t * 0.8);
    else ctx.fillRect(r.x, r.y + r.h - t * 0.8, r.w, t * 0.8);
  }
  return inkOn(spec, env, on);
}

function edgeInset(spec: CustomThemeSpec, env: PackEnv) {
  return spec.lowerThird.accentEdge === 'left' && spec.lowerThird.style !== 'pill' ? 1.2 * env.u : 0;
}

function editorialLower(spec: CustomThemeSpec, env: PackEnv, c0: EditorialContent, anim: EditorialAnim) {
  const { ctx, u } = env;
  const c = withWords(spec, c0);
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 118 * u);
  const padX = (spec.lowerThird.style === 'pill' ? 4.5 : 3.2) * u;
  const padY = 2.6 * u;
  const inset = edgeInset(spec, env);
  const probe = inkOn(spec, env, spec.colors.surface);
  const layout = fitRich(ctx, c, verseSpec(spec, c, probe), maxW - padX * 2 - inset, 15 * u, 3.8 * u, 2.2 * u);
  const label = [c.reference, c.pageLabel ? `${c.tag} · ${c.pageLabel}` : c.tag].filter(Boolean).join('  ·  ');
  const kPx = 1.9 * u;
  ctx.font = bodyFont(spec, kPx, 700);
  const labelW = label ? ctx.measureText(label.toUpperCase()).width * 1.15 : 0;
  const kH = label ? kPx * 2.2 : 0;
  const textW = Math.max(...layout.lines.map((l) => l.width), labelW, 30 * u);
  const w = spec.lowerThird.style === 'bar' ? maxW : Math.min(maxW, textW + padX * 2 + inset);
  const h = layout.height + kH + padY * 2;
  const y = bottom - h;
  const r = { x, y, w, h };
  entering(spec, env, r, () => {
    const ink = lowerShell(spec, env, r);
    const spec2 = verseSpec(spec, c, ink);
    const lay = fitRich(ctx, c, spec2, maxW - padX * 2 - inset, 15 * u, layout.px, layout.px);
    const tx = x + padX + inset;
    if (label) {
      ctx.save();
      if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${(kPx * 0.12).toFixed(1)}px`;
      fillTextAt(ctx, label.toUpperCase(), tx, y + padY + kPx, bodyFont(spec, kPx, 700), ink.accent);
      ctx.restore();
    }
    emphasisMarks(spec, env, lay, c, tx, y + padY + kH, w - padX * 2 - inset, 'left', anim);
    drawRich(ctx, lay, c, tx, y + padY + kH, w - padX * 2 - inset, 'left', anim, ink.accent, ink.soft);
  });
}

// ── Pictures ──────────────────────────────────────────────────────────────────

function picturePath(spec: CustomThemeSpec, r: Rect, u: number) {
  switch (spec.fullscreen.picture) {
    case 'circle':
      return (cx: Canvas2DContext) => {
        cx.beginPath();
        cx.arc(r.x + r.w / 2, r.y + r.h / 2, Math.min(r.w, r.h) / 2, 0, Math.PI * 2);
      };
    case 'arch':
      return archPath(r);
    default:
      return roundPath(r, Math.max(1.5 * u, spec.surface.radius * u * 1.4));
  }
}

/** The preacher's picture on full-screen title / speaker cards. Returns the box, or null if none. */
function fullPicture(spec: CustomThemeSpec, env: PackEnv, avatar: AvatarSource): Rect | null {
  if (spec.fullscreen.picture === 'none') return null;
  const { ctx, W, H, V, u } = env;
  const m = margin(env);
  const pw = V ? W * 0.56 : H * (spec.fullscreen.picture === 'circle' ? 0.5 : 0.46);
  const ph = spec.fullscreen.picture === 'circle' ? pw : pw * 1.22;
  const left = spec.fullscreen.picturePosition === 'left';
  const r: Rect = V
    ? { x: (W - pw) / 2, y: H * 0.1, w: pw, h: ph }
    : { x: left ? m : W - m - pw, y: (H - ph) / 2, w: pw, h: ph };
  const s = easeOutCubic(clamp((env.t - 0.05) / 0.55));
  withScale(ctx, r.x + r.w / 2, r.y + r.h / 2, 0.94 + 0.06 * s, () =>
    faded(ctx, s, () => {
      if (spec.surface.shadow) {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.25)';
        ctx.shadowBlur = 4 * u;
        ctx.shadowOffsetY = 1 * u;
        picturePath(spec, r, u)(ctx);
        ctx.fillStyle = spec.colors.surface;
        ctx.fill();
        ctx.restore();
      }
      pictureIn(env, avatar, r, shadeHex(env.design.color, -0.35), '#FFFFFF', picturePath(spec, r, u));
    }),
  );
  return r;
}

/** Text column beside (or under) the picture. */
function textColumn(env: PackEnv, pic: Rect | null, align: 'left' | 'center') {
  const { W, H, V, u } = env;
  const m = margin(env);
  if (V) return { x: m, w: W - m * 2, top: pic ? pic.y + pic.h + 6 * u : H * 0.3, align: 'center' as const };
  if (!pic) {
    const w = align === 'center' ? W * 0.76 : W * 0.7;
    return { x: align === 'center' ? (W - w) / 2 : m, w, top: 0, align };
  }
  const leftPic = pic.x < W / 2;
  const x = leftPic ? pic.x + pic.w + 6 * u : m;
  const w = leftPic ? W - x - m : pic.x - 6 * u - m;
  return { x, w, top: 0, align: 'left' as const };
}

// ── Titles ────────────────────────────────────────────────────────────────────

function titleFull(spec: CustomThemeSpec, env: PackEnv, c: TitleContent) {
  const { ctx, H, V, u } = env;
  const rep = backdrop(spec, env);
  const pic = fullPicture(spec, env, c.avatar);
  const col = textColumn(env, pic, spec.fullscreen.align);
  const card = spec.fullscreen.card;
  const pad = card ? 4.5 * u : 0;
  const on = card ? (spec.surface.style === 'none' ? rep : spec.colors.surface) : rep;
  const ink = inkOn(spec, env, on);
  const title = caps(spec, c.title);
  const rich = richOf(title, spec.motion.wordReveal ? revealStart(env) : -1e6);
  const hspec: RichSpec = {
    fontFor: (_i, px) => headFont(spec, px),
    colorFor: (i) => (spec.type.emphasis === 'accent' && i >= rich.emphasisFrom ? ink.accent : ink.ink),
    lineHeight: 1.04,
  };
  const innerW = col.w - pad * 2;
  const layout = fitRich(ctx, rich, hspec, innerW, V ? H * 0.26 : H * 0.42, (V ? 9 : 8) * u, 3 * u);
  const kPx = (V ? 2.8 : 2.1) * u;
  const label = c.churchName;
  const kH = spec.decor.kicker === 'none' || !label ? 0 : spec.decor.kicker === 'pill' ? kPx * 2.9 : kPx * 2;
  const rH = spec.decor.rule === 'none' ? 0 : 2.6 * u;
  const sPx = (V ? 3.4 : 2.8) * u;
  const meta = [c.speakerName, c.details].filter(Boolean).join('  ·  ');
  const subH = (c.subtitle ? sPx * 1.9 : 0) + (meta ? sPx * 1.7 : 0);
  const blockH = kH + layout.height + rH + subH + pad * 2;
  const top = V ? col.top : (H - blockH) / 2;
  const r = { x: col.x, y: top, w: col.w, h: blockH };
  entering(spec, env, r, () => {
    if (card) panel(spec, env, r, radiusPx(spec, env, blockH), rep, false);
    const tx = col.x + pad;
    let y = top + pad;
    y += kicker(spec, env, label, tx, y, col.align, innerW, ink, kPx);
    drawRich(ctx, layout, rich, tx, y, innerW, col.align, textAnim(env), ink.accent, ink.soft);
    y += layout.height + 1.2 * u;
    y += rule(spec, env, tx, y, innerW, col.align, ink);
    const ax = col.align === 'center' ? tx + innerW / 2 : tx;
    if (c.subtitle) {
      const px = fitSingleLine(ctx, c.subtitle, spec.type.bodyWeight, spec.type.body, sPx, innerW);
      faded(ctx, stagger(env, 3), () => fillTextAt(ctx, c.subtitle, ax, y + px, bodyFont(spec, px), ink.ink, col.align));
      y += sPx * 1.9;
    }
    if (meta) {
      const px = fitSingleLine(ctx, meta, 500, spec.type.body, sPx * 0.8, innerW);
      faded(ctx, stagger(env, 4), () => fillTextAt(ctx, meta, ax, y + px, bodyFont(spec, px, 500), ink.soft, col.align));
    }
  });
}

/** One-name lower third used by titles and now ministering. */
function lowerName(spec: CustomThemeSpec, env: PackEnv, avatar: AvatarSource | null, main: string, sub: string, label: string) {
  const { ctx, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 100 * u);
  const padX = (spec.lowerThird.style === 'pill' ? 4.5 : 3.2) * u;
  const padY = 2.4 * u;
  const inset = edgeInset(spec, env);
  const showPic = Boolean(avatar) && spec.fullscreen.picture !== 'none';
  const picS = showPic ? 9 * u : 0;
  const mainS = caps(spec, main);
  const kPx = 1.8 * u;
  const room = maxW - padX * 2 - inset - (showPic ? picS + 2.4 * u : 0);
  const mpx = fitSingleLine(ctx, mainS, spec.type.headingWeight, spec.type.heading, 4.6 * u, room);
  const spx = sub ? fitSingleLine(ctx, sub, spec.type.bodyWeight, spec.type.body, 2.4 * u, room) : 0;
  ctx.font = headFont(spec, mpx);
  const mw = ctx.measureText(mainS).width;
  ctx.font = bodyFont(spec, spx || 1);
  const sw = sub ? ctx.measureText(sub).width : 0;
  ctx.font = bodyFont(spec, kPx, 700);
  const lw = label ? ctx.measureText(label.toUpperCase()).width * 1.15 : 0;
  const kH = label ? kPx * 2.3 : 0;
  const textH = kH + mpx * 1.1 + (sub ? spx * 1.6 : 0);
  const h = Math.max(textH, picS) + padY * 2;
  const textW = Math.max(mw, sw, lw, 20 * u);
  const w = spec.lowerThird.style === 'bar' ? maxW : Math.min(maxW, textW + padX * 2 + inset + (showPic ? picS + 2.4 * u : 0));
  const y = bottom - h;
  const r = { x, y, w, h };
  entering(spec, env, r, () => {
    const ink = lowerShell(spec, env, r);
    let tx = x + padX + inset;
    if (showPic && avatar) {
      const pr = { x: tx, y: y + (h - picS) / 2, w: picS, h: picS };
      const circle = spec.fullscreen.picture === 'circle' || spec.lowerThird.style === 'pill';
      pictureIn(env, avatar, pr, shadeHex(env.design.color, -0.35), '#FFFFFF', circle
        ? (c2: Canvas2DContext) => {
            c2.beginPath();
            c2.arc(pr.x + picS / 2, pr.y + picS / 2, picS / 2, 0, Math.PI * 2);
          }
        : roundPath(pr, Math.max(0.8 * u, spec.surface.radius * u * 0.7)));
      tx += picS + 2.4 * u;
    }
    let ty = y + (h - textH) / 2;
    if (label) {
      ctx.save();
      if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${(kPx * 0.12).toFixed(1)}px`;
      fillTextAt(ctx, label.toUpperCase(), tx, ty + kPx, bodyFont(spec, kPx, 700), ink.accent);
      ctx.restore();
      ty += kH;
    }
    fillTextAt(ctx, mainS, tx, ty + mpx * 0.88, headFont(spec, mpx), ink.ink);
    if (sub) faded(ctx, stagger(env, 2), () => fillTextAt(ctx, sub, tx, ty + mpx * 1.1 + spx * 1.2, bodyFont(spec, spx), ink.soft));
  });
}

function titleLower(spec: CustomThemeSpec, env: PackEnv, c: TitleContent) {
  lowerName(spec, env, null, c.title, c.subtitle || c.speakerName, c.churchName);
}

// ── Now ministering ───────────────────────────────────────────────────────────

function speakerFull(spec: CustomThemeSpec, env: PackEnv, c: SpeakerContent) {
  const { ctx, H, V, u } = env;
  const rep = backdrop(spec, env);
  const pic = fullPicture(spec, env, c.avatar);
  const col = textColumn(env, pic, spec.fullscreen.align);
  const card = spec.fullscreen.card;
  const pad = card ? 4.5 * u : 0;
  const ink = inkOn(spec, env, card ? (spec.surface.style === 'none' ? rep : spec.colors.surface) : rep);
  const innerW = col.w - pad * 2;
  const name = caps(spec, c.name);
  const nf = fitWrapped(ctx, name, spec.type.headingWeight, spec.type.heading, (V ? 9 : 7.4) * u, 3 * u, innerW, 3, spec.type.headingItalic);
  const kPx = (V ? 2.8 : 2.1) * u;
  const kH = spec.decor.kicker === 'none' || !c.label ? 0 : spec.decor.kicker === 'pill' ? kPx * 2.9 : kPx * 2;
  const rH = spec.decor.rule === 'none' ? 0 : 2.6 * u;
  const meta = [c.role, c.churchName].filter(Boolean).join(' · ');
  const sPx = (V ? 3.2 : 2.6) * u;
  const nameH = nf.px * 1.06 * nf.lines.length;
  const blockH = kH + nameH + 1.4 * u + rH + (meta ? sPx * 1.8 : 0) + (c.details ? sPx * 1.7 : 0) + pad * 2;
  const top = V ? col.top : (H - blockH) / 2;
  const r = { x: col.x, y: top, w: col.w, h: blockH };
  entering(spec, env, r, () => {
    if (card) panel(spec, env, r, radiusPx(spec, env, blockH), rep, false);
    const tx = col.x + pad;
    const ax = col.align === 'center' ? tx + innerW / 2 : tx;
    let y = top + pad;
    y += kicker(spec, env, c.label, tx, y, col.align, innerW, ink, kPx);
    faded(ctx, stagger(env, 1, 0.1, 0.6), () => drawLines(ctx, nf.lines, ax, y, nf.px, nf.font, ink.ink, 1.06, col.align));
    y += nameH + 1.4 * u;
    y += rule(spec, env, tx, y, innerW, col.align, ink);
    if (meta) {
      const px = fitSingleLine(ctx, meta, spec.type.bodyWeight, spec.type.body, sPx, innerW);
      faded(ctx, stagger(env, 3), () => fillTextAt(ctx, meta, ax, y + px, bodyFont(spec, px), ink.soft, col.align));
      y += sPx * 1.8;
    }
    if (c.details) {
      const px = fitSingleLine(ctx, c.details, 500, spec.type.body, sPx * 0.82, innerW);
      faded(ctx, stagger(env, 4), () => fillTextAt(ctx, c.details ?? '', ax, y + px, bodyFont(spec, px, 500), ink.accent, col.align));
    }
  });
}

function speakerLower(spec: CustomThemeSpec, env: PackEnv, c: SpeakerContent) {
  lowerName(spec, env, c.avatar, c.name, [c.role, c.churchName].filter(Boolean).join(' · ') || (c.details ?? ''), c.label);
}

// ── Kit ───────────────────────────────────────────────────────────────────────

const cache = new WeakMap<CustomThemeSpec, ThemeKit>();

/** The drawing kit for an imported theme (cached per spec object). */
export function customThemeKit(spec: CustomThemeSpec): ThemeKit {
  let kit = cache.get(spec);
  if (!kit) {
    kit = {
      editorialFull: (env, c, anim) => editorialFull(spec, env, c, anim),
      editorialLower: (env, c, anim) => editorialLower(spec, env, c, anim),
      titleFull: (env, c) => titleFull(spec, env, c),
      titleLower: (env, c) => titleLower(spec, env, c),
      speakerFull: (env, c) => speakerFull(spec, env, c),
      speakerLower: (env, c) => speakerLower(spec, env, c),
    };
    cache.set(spec, kit);
  }
  return kit;
}
