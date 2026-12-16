import type { Canvas2DContext, FrameContext } from '../types';
import { clamp, easeOutCubic } from '../easing';
import { drawRoundedRectPath } from '../textEffects';
import { isLightColor, shadeHex, withAlpha, type ResolvedOverlayDesign } from '../overlayDesign';
import {
  drawCheckBadge,
  drawCheckBox,
  drawGlassPanel,
  drawHalftone,
  drawLines,
  drawSparkle,
  fillTextAt,
  fitWrapped,
  font,
  paintSurface,
  wrapText,
  withLowerThirdAdjust,
} from './overlayKit';
import {
  cutoutOf,
  deepOf,
  inkOn,
  lowerThirdFrame,
  makePackEnv,
  packFullscreenBackground,
  rise,
  type PackAnim,
  type PackEnv,
} from './packCommon';
import { drawSpeakerCutout } from '../speakerCutout';
import { frostCard } from './themes/shared';
import { getCustomTheme } from '../customThemeRegistry';

/**
 * Points checklist: the heading ("5 ways to be favoured by God and men") shows first, each point
 * appears when it is spoken, and the earlier ones get ticked as the next one arrives.
 * Reference: Reminders "Tasks for Today" card, styled per theme pack.
 */

export interface PointsContent {
  title: string;
  items: Array<{ text: string; atSec: number }>;
  tickPrevious: boolean;
  churchName: string;
  /** Timeline time the clip ends (the last point is ticked just before). */
  endSec: number;
}

export interface ItemState {
  text: string;
  index: number;
  /** 0→1 appearance */
  show: number;
  /** 0→1 tick */
  tick: number;
}

/** Reveal and tick progress of each point at timeline time `now`. */
export function itemStates(c: PointsContent, now: number): ItemState[] {
  const sorted = c.items
    .map((it, i) => ({ ...it, i }))
    .filter((it) => it.text.trim())
    .toSorted((a, b) => a.atSec - b.atSec);
  return sorted.map((it, k) => {
    const show = easeOutCubic(clamp((now - it.atSec) / 0.45));
    const next = sorted[k + 1];
    const tickAt = next ? next.atSec : c.endSec - 0.9;
    const tick = c.tickPrevious ? clamp((now - tickAt) / 0.45) : 0;
    return { text: it.text.trim(), index: k, show, tick };
  });
}

/** Entry point; lower thirds get the user's position / size / width adjustment. */
export function drawPointsPack(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  c: PointsContent,
  anim: PackAnim,
): void {
  withLowerThirdAdjust(ctx, frame, design, (f) => drawPointsPackInner(ctx, f, design, c, anim));
}

function drawPointsPackInner(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  c: PointsContent,
  anim: PackAnim,
): void {
  if (anim.alpha <= 0.005) return;
  const env = makePackEnv(ctx, frame, design, anim);
  const states = itemStates(c, anim.now);
  ctx.save();
  ctx.globalAlpha *= anim.alpha;
  if (design.layout === 'fullscreen') drawFull(env, c, states);
  else drawLower(env, c, states);
  ctx.restore();
}

// ── Style tokens ──────────────────────────────────────────────────────────────

interface Look {
  /** Paints the card (or nothing for open layouts) and returns the colour text sits on. */
  card: (env: PackEnv, r: Rect) => string;
  titleFont: (px: number) => string;
  bodyFamily: string;
  bodyWeight: number;
  radius: number;
  box: 'round' | 'square' | 'badge' | 'number';
  rows: 'plain' | 'pill' | 'bar';
  /** Header extras (labels, sparkles…). */
  decorate?: (env: PackEnv, r: Rect, ink: string) => void;
  /** Card padding in u. */
  pad: number;
  titleUpper?: boolean;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function lookFor(env: PackEnv): Look {
  const { design, frame } = env;
  const fs = design.layout === 'fullscreen';
  const custom = getCustomTheme(design.style);
  if (custom) {
    const rad = custom.surface.radius;
    const onCard = !fs || custom.fullscreen.card;
    return {
      card: (e, r) => {
        if (!onCard) return surfaceRep(e);
        if (custom.surface.style === 'glass') {
          frostCard(e, r, rad * e.u, 0.82);
          return '#F4F4F6';
        }
        if (custom.surface.style === 'none' && fs) return surfaceRep(e);
        const fill = custom.surface.style === 'none' ? '#1C1C1F' : custom.colors.surface;
        const c = paintRounded(e, r, fill, rad);
        if (custom.surface.style === 'outline') {
          e.ctx.save();
          drawRoundedRectPath(e.ctx, r.x, r.y, r.w, r.h, rad * e.u);
          e.ctx.strokeStyle = e.design.color;
          e.ctx.lineWidth = Math.max(1.5, 0.3 * e.u);
          e.ctx.stroke();
          e.ctx.restore();
        }
        return c;
      },
      titleFont: (px) => font(custom.type.headingWeight, px, custom.type.heading, custom.type.headingItalic),
      bodyFamily: custom.type.body,
      bodyWeight: custom.type.bodyWeight,
      radius: rad,
      box: rad >= 4 ? 'round' : rad <= 0.5 ? 'square' : 'badge',
      rows: custom.lowerThird.style === 'pill' ? 'pill' : custom.lowerThird.style === 'bar' ? 'bar' : 'plain',
      pad: 5,
      titleUpper: custom.type.uppercase,
    };
  }
  switch (design.style) {
    case 'ember':
      return {
        card: (e, r) => (fs ? surfaceRep(e) : paintRounded(e, r, '#FFF8F0', 3)),
        titleFont: (px) => font(700, px, 'Syne'),
        bodyFamily: 'Syne',
        bodyWeight: 500,
        radius: 3,
        box: 'number',
        rows: 'plain',
        pad: 5,
      };
    case 'lecture':
      return {
        card: (e, r) => paintSurface(e.ctx, frame, design, r, (cx) => drawRoundedRectPath(cx, r.x, r.y, r.w, r.h, 4 * e.u)),
        titleFont: (px) => font(500, px * 1.05, 'Playfair Display', true),
        bodyFamily: 'DM Sans',
        bodyWeight: 500,
        radius: 4,
        box: 'round',
        rows: 'plain',
        pad: 5,
      };
    case 'poster':
      return {
        card: (e, r) => {
          const rep = fs ? surfaceRep(e) : paintSurface(e.ctx, frame, design, r);
          drawHalftone(e.ctx, r.x + r.w * 0.7, r.y, r.w * 0.3, r.h * 0.5, 1.6 * e.u, withAlpha(inkOn(rep), 0.25), 'left');
          return rep;
        },
        titleFont: (px) => font(400, px * 1.15, 'Anton'),
        bodyFamily: 'DM Sans',
        bodyWeight: 700,
        radius: 0,
        box: 'square',
        rows: 'plain',
        pad: 5,
        titleUpper: true,
      };
    case 'glass':
      return {
        card: (e, r) => {
          drawGlassPanel(e.ctx, frame, e.snap, r, 4 * e.u, { frost: 0.2, tint: design.color });
          return '#2A2F3A';
        },
        titleFont: (px) => font(700, px, 'DM Sans'),
        bodyFamily: 'DM Sans',
        bodyWeight: 500,
        radius: 4,
        box: 'round',
        rows: 'plain',
        pad: 4.4,
        decorate: (e, r) => drawSparkle(e.ctx, r.x + r.w - 4 * e.u, r.y + 4.2 * e.u, 1.4 * e.u, '#FFFFFF'),
      };
    case 'cutout':
      return {
        card: (e, r) => (fs ? surfaceRep(e) : paintRounded(e, r, design.color, 3.4)),
        titleFont: (px) => font(400, px * 1.15, 'Anton'),
        bodyFamily: 'DM Sans',
        bodyWeight: 600,
        radius: 3,
        box: 'round',
        rows: 'pill',
        pad: 4,
        titleUpper: true,
      };
    case 'widget':
      // Reminders "Tasks for Today": warm card, round check boxes
      return {
        card: (e, r) => paintRounded(e, r, '#FFF6E5', 4),
        titleFont: (px) => font(700, px, 'DM Sans'),
        bodyFamily: 'DM Sans',
        bodyWeight: 500,
        radius: 4,
        box: 'round',
        rows: 'plain',
        pad: 4.6,
        decorate: (e, r) => {
          const { ctx, u } = e;
          ctx.fillStyle = design.color;
          drawRoundedRectPath(ctx, r.x + 4.6 * u, r.y - 2.2 * u, 12 * u, 4.4 * u, 2.2 * u);
          ctx.fill();
          fillTextAt(ctx, 'TODAY', r.x + 6.6 * u, r.y + 0.75 * u, font(700, 1.9 * u, 'DM Sans'), inkOn(design.color));
        },
      };
    case 'pills':
      return {
        card: (e) => (fs ? surfaceRep(e) : '#F3EFE7'),
        titleFont: (px) => font(700, px, 'DM Sans'),
        bodyFamily: 'DM Sans',
        bodyWeight: 700,
        radius: 3,
        box: 'badge',
        rows: 'pill',
        pad: fs ? 5 : 0,
      };
    case 'broadcast':
      return {
        card: (e, r) => (fs ? surfaceRep(e) : paintRounded(e, r, '#0D0D0F', 0.6)),
        titleFont: (px) => font(400, px * 1.15, 'Anton'),
        bodyFamily: 'DM Sans',
        bodyWeight: 700,
        radius: 0,
        box: 'number',
        rows: 'bar',
        pad: 4,
        titleUpper: true,
      };
    case 'workshop':
      return {
        card: (e, r) => (fs ? surfaceRep(e) : paintRounded(e, r, '#F8FAFE', 1.4)),
        titleFont: (px) => font(600, px * 1.1, 'Playfair Display'),
        bodyFamily: 'DM Sans',
        bodyWeight: 500,
        radius: 1.4,
        box: 'square',
        rows: 'plain',
        pad: 5,
      };
    case 'spotlight':
      return {
        card: (e, r) => (fs ? surfaceRep(e) : paintRounded(e, r, shadeHex(design.color, -0.72), 2.4)),
        titleFont: (px) => font(400, px * 1.15, 'Anton'),
        bodyFamily: 'DM Sans',
        bodyWeight: 700,
        radius: 2.4,
        box: 'number',
        rows: 'plain',
        pad: 4.6,
        titleUpper: true,
      };
    case 'card':
      return {
        card: (e, r) => paintRounded(e, r, '#FFFFFF', 3.6),
        titleFont: (px) => font(600, px * 1.05, 'Playfair Display'),
        bodyFamily: 'DM Sans',
        bodyWeight: 500,
        radius: 3.6,
        box: 'round',
        rows: 'plain',
        pad: 4.6,
      };
    case 'frames':
      return {
        card: (e, r) => (fs ? surfaceRep(e) : paintRounded(e, r, design.color, 2.6)),
        titleFont: (px) => font(700, px * 1.05, 'DM Sans'),
        bodyFamily: 'DM Sans',
        bodyWeight: 700,
        radius: 2.6,
        box: 'square',
        rows: 'plain',
        pad: 5,
      };
    case 'notify':
      return {
        card: (e, r) => {
          frostCard(e, r, 3.4 * e.u);
          return '#F5F5F7';
        },
        titleFont: (px) => font(700, px, 'DM Sans'),
        bodyFamily: 'DM Sans',
        bodyWeight: 500,
        radius: 3.4,
        box: 'round',
        rows: 'plain',
        pad: 4.4,
      };
    case 'rings':
      return {
        card: (e, r) => (fs ? surfaceRep(e) : paintRounded(e, r, design.color, 4)),
        titleFont: (px) => font(700, px, 'DM Sans'),
        bodyFamily: 'DM Sans',
        bodyWeight: 700,
        radius: 4,
        box: 'round',
        rows: 'plain',
        pad: 5,
        decorate: (e, r, ink) => drawSparkle(e.ctx, r.x + r.w - 3 * e.u, r.y + r.h - 3 * e.u, 1.6 * e.u, ink),
      };
    case 'editorial':
    default:
      return {
        card: (e, r) => (fs ? surfaceRep(e) : paintRounded(e, r, '#F2EEE6', 0)),
        titleFont: (px) => font(700, px, 'DM Sans'),
        bodyFamily: 'DM Sans',
        bodyWeight: 500,
        radius: 0,
        box: 'square',
        rows: 'bar',
        pad: 5,
      };
  }
}

/** Open full-screen layouts draw straight on the background, which is already painted. */
let lastFullscreenRep = '#000000';
function surfaceRep(_env: PackEnv): string {
  return lastFullscreenRep;
}

function paintRounded(env: PackEnv, r: Rect, color: string, radiusU: number): string {
  const { ctx, u } = env;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.22)';
  ctx.shadowBlur = 3 * u;
  ctx.shadowOffsetY = 0.8 * u;
  drawRoundedRectPath(ctx, r.x, r.y, r.w, r.h, radiusU * u);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
  return color;
}

// ── Rows ──────────────────────────────────────────────────────────────────────

interface RowMetrics {
  px: number;
  lineH: number;
  heights: number[];
  lines: string[][];
  box: number;
}

function measureRows(env: PackEnv, look: Look, items: ItemState[], textW: number, px: number): RowMetrics {
  const { ctx } = env;
  const f = font(look.bodyWeight, px, look.bodyFamily);
  const box = px * 1.25;
  const rowPadY = look.rows === 'plain' ? px * 0.45 : px * 0.55;
  const lines = items.map((it) => wrapText(ctx, it.text, f, textW - box - px * 0.9 - (look.rows === 'plain' ? 0 : px * 1.2)).slice(0, 3));
  const lineH = px * 1.22;
  const heights = lines.map((ls) => Math.max(box, ls.length * lineH) + rowPadY * 2);
  return { px, lineH, heights, lines, box };
}

/** Dark text colour each look prefers on light surfaces. */
function darkInkOf(design: PackEnv['design']): string {
  const custom = getCustomTheme(design.style);
  if (custom) return isLightColor(custom.colors.text) ? '#111111' : custom.colors.text;
  switch (design.style) {
    case 'widget':
      return '#2A1E0E';
    case 'rings':
      return deepOf(design.color);
    case 'workshop':
      return '#0E1A33';
    case 'card':
      return '#17131F';
    default:
      return '#111111';
  }
}

/** Tick / dot colour: the theme colour, unless the card itself is that colour. */
function accentOf(design: PackEnv['design']): string {
  if (design.style === 'frames' || design.style === 'rings') return isLightColor(design.color) ? deepOf(design.color) : '#FFFFFF';
  return design.color;
}

function drawRows(env: PackEnv, look: Look, items: ItemState[], m: RowMetrics, x: number, top: number, w: number, ink: string) {
  const { ctx, design, u } = env;
  const accent = accentOf(design);
  const f = font(look.bodyWeight, m.px, look.bodyFamily);
  let y = top;
  const gap = look.rows === 'plain' ? 0 : m.px * 0.35;
  items.forEach((it, k) => {
    const h = m.heights[k];
    if (it.show <= 0.01) {
      y += h + gap;
      return;
    }
    ctx.save();
    ctx.globalAlpha *= it.show;
    ctx.translate((1 - it.show) * 3 * u, 0);
    const done = it.tick > 0.5;
    let rowInk = ink;
    let pad = 0;
    if (look.rows === 'pill' || look.rows === 'bar') {
      pad = m.px * 0.6;
      drawRoundedRectPath(ctx, x, y, w, h, look.rows === 'pill' ? Math.min(h / 2, m.px * 1.2) : 0);
      if (look.rows === 'pill') {
        const filled = design.style === 'pills' ? done : true;
        ctx.fillStyle = filled ? (design.style === 'pills' ? '#111111' : '#FFFFFF') : 'transparent';
        if (filled) ctx.fill();
        if (!filled || design.style === 'pills') {
          ctx.strokeStyle = design.style === 'pills' ? '#111111' : withAlpha('#FFFFFF', 0.8);
          ctx.lineWidth = Math.max(1.5, m.px * 0.07);
          ctx.stroke();
        }
        rowInk = design.style === 'pills' ? (done ? '#FFFFFF' : '#111111') : '#14102A';
      } else {
        ctx.fillStyle = design.style === 'broadcast' ? '#FFFFFF' : withAlpha('#111111', 0.05);
        ctx.fill();
        rowInk = design.style === 'broadcast' ? '#0D0D0F' : ink;
      }
    } else if (k > 0) {
      ctx.strokeStyle = withAlpha(ink, 0.14);
      ctx.lineWidth = Math.max(1, 0.1 * u);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y);
      ctx.stroke();
    }
    const bx = x + pad;
    const by = y + (h - m.box) / 2;
    if (look.box === 'number') {
      const label = String(k + 1).padStart(2, '0');
      if (design.style === 'broadcast') {
        ctx.fillStyle = accent;
        ctx.fillRect(x, y, m.box + pad * 2, h);
        fillTextAt(ctx, label, x + pad + m.box / 2, y + h / 2 + m.px * 0.42, font(400, m.px * 1.15, 'Anton'), inkOn(accent), 'center');
        if (it.tick > 0.01) drawCheckBox(ctx, x + w - m.box - pad, by, m.box, it.tick, { fill: accent, stroke: accent, tickColor: inkOn(accent) });
      } else {
        fillTextAt(ctx, label, bx, by + m.box * 0.78, font(700, m.px, look.bodyFamily), withAlpha(ink, done ? 0.45 : 0.9));
        if (it.tick > 0.01) drawCheckBox(ctx, x + w - m.box, by, m.box, it.tick, { fill: accent, stroke: accent, tickColor: inkOn(accent), round: true });
      }
    } else if (look.box === 'badge') {
      if (it.tick > 0.01) {
        ctx.save();
        ctx.globalAlpha *= Math.min(1, it.tick * 2);
        drawCheckBadge(ctx, bx + m.box / 2, by + m.box / 2, m.box * 0.55, '#2F7BFF', '#FFFFFF');
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(bx + m.box / 2, by + m.box / 2, m.box * 0.42, 0, Math.PI * 2);
        ctx.strokeStyle = rowInk;
        ctx.lineWidth = Math.max(1.5, m.px * 0.07);
        ctx.stroke();
      }
    } else {
      const glass = design.style === 'glass';
      drawCheckBox(ctx, bx, by, m.box, it.tick, {
        fill: accent,
        stroke: withAlpha(rowInk, 0.55),
        tickColor: inkOn(accent),
        round: look.box === 'round',
        emptyFill: glass ? 'rgba(255,255,255,0.12)' : undefined,
      });
    }
    const textX = look.box === 'number' && design.style === 'broadcast' ? x + m.box + pad * 2 + m.px * 0.6 : bx + m.box + m.px * 0.7;
    const lines = m.lines[k];
    const blockH = lines.length * m.lineH;
    const ty = y + (h - blockH) / 2;
    ctx.font = f;
    ctx.fillStyle = withAlpha(rowInk, done ? 0.55 : 1);
    lines.forEach((ln, li) => {
      const baseline = ty + li * m.lineH + m.lineH * 0.76;
      ctx.fillText(ln, textX, baseline);
      if (done && look.rows === 'plain') {
        const lw = ctx.measureText(ln).width * clamp((it.tick - 0.5) * 2);
        ctx.strokeStyle = withAlpha(rowInk, 0.55);
        ctx.lineWidth = Math.max(1, m.px * 0.06);
        ctx.beginPath();
        ctx.moveTo(textX, baseline - m.px * 0.3);
        ctx.lineTo(textX + lw, baseline - m.px * 0.3);
        ctx.stroke();
      }
    });
    ctx.restore();
    y += h + gap;
  });
}

// ── Full screen ───────────────────────────────────────────────────────────────

function drawFull(env: PackEnv, c: PointsContent, items: ItemState[]) {
  const { ctx, frame, design, W, H, V, u } = env;
  lastFullscreenRep = packFullscreenBackground(env);
  const look = lookFor(env);
  const open = ['ember', 'poster', 'cutout', 'pills', 'broadcast', 'editorial', 'workshop', 'spotlight', 'frames', 'rings'].includes(design.style);
  const cut = design.style === 'cutout' ? cutoutOf(env) : null;
  const cardW = V ? W * 0.88 : cut ? W * 0.52 : open ? W * 0.76 : 74 * u;
  const pad = look.pad * u;
  const textW = cardW - pad * 2;
  const titleText = look.titleUpper ? c.title.toUpperCase() : c.title;
  const titleMax = (V ? 7 : 6.4) * u;
  let tf = fitWrapped(ctx, titleText, 700, look.bodyFamily, titleMax, 3 * u, textW, 2);
  // Fit rows + title into the available height
  const availH = H * (V ? 0.74 : 0.8) - pad * 2;
  let px = (V ? 4.2 : 3.6) * u;
  let m = measureRows(env, look, items, textW, px);
  const totalH = () => tf.px * 1.1 * tf.lines.length + 3.5 * u + m.heights.reduce((a, b) => a + b, 0) + (look.rows === 'plain' ? 0 : (items.length - 1) * m.px * 0.35);
  for (let k = 0; k < 14 && totalH() > availH; k++) {
    px *= 0.92;
    m = measureRows(env, look, items, textW, px);
    if (k % 3 === 2) tf = fitWrapped(ctx, titleText, 700, look.bodyFamily, tf.px * 0.92, 2.6 * u, textW, 2);
  }
  const cardH = totalH() + pad * 2 + 4 * u;
  const cardX = cut ? 6 * u : (W - cardW) / 2;
  const cardY = (H - cardH) / 2 + rise(env, 3);
  if (cut) drawSpeakerCutout(ctx, frame, cut, { x: W * 0.56, y: H * 0.12, w: W * 0.42, h: H * 0.88 });
  const rect = { x: cardX, y: cardY, w: cardW, h: cardH };
  const rep = open ? lastFullscreenRep : look.card(env, rect);
  if (open && design.style === 'poster') look.card(env, { x: 0, y: 0, w: W, h: H });
  const ink = design.style === 'glass' ? '#FFFFFF' : inkOn(rep, darkInkOf(design));
  look.decorate?.(env, rect, ink);
  // Header: title + progress
  const shown = items.filter((i) => i.show > 0.5).length;
  const count = `${shown}/${items.length}`;
  fillTextAt(ctx, count, cardX + cardW - pad, cardY + pad + 2.4 * u, font(500, 2.4 * u, 'DM Sans'), withAlpha(ink, 0.7), 'right');
  if (design.style !== 'widget' && design.style !== 'glass') {
    fillTextAt(ctx, c.churchName.toUpperCase(), cardX + pad, cardY + pad + 2.4 * u, font(700, 2 * u, 'DM Sans'), withAlpha(ink, 0.7));
  }
  const titleTop = cardY + pad + 4.5 * u;
  const titleInk =
    design.style === 'ember'
      ? isLightColor(rep)
        ? deepOf(design.color)
        : '#FFEBD1'
      : design.style === 'spotlight' && !isLightColor(rep)
        ? design.color
        : ink;
  ctx.save();
  ctx.globalAlpha *= easeOutCubic(clamp(env.t / 0.5));
  tf = { ...tf, font: look.titleFont(tf.px) };
  const usedTitle = drawLines(ctx, tf.lines, cardX + pad, titleTop, tf.px * (look.titleUpper ? 1.15 : 1), tf.font, titleInk, look.titleUpper ? 0.98 : 1.1);
  ctx.restore();
  drawRows(env, look, items, m, cardX + pad, titleTop + usedTitle + 3 * u, textW, ink);
}

// ── Lower third ───────────────────────────────────────────────────────────────

function drawLower(env: PackEnv, c: PointsContent, items: ItemState[]) {
  const { ctx, design, u } = env;
  const look = lookFor(env);
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 92 * u);
  // Keep it compact: the latest two points that have appeared (or the first upcoming one)
  const visible = items.filter((i) => i.show > 0.01);
  const recent = visible.slice(-2);
  const pad = Math.max(2.8, look.pad * 0.7) * u;
  const w = maxW;
  const textW = w - pad * 2;
  const titleText = look.titleUpper ? c.title.toUpperCase() : c.title;
  const tf = fitWrapped(ctx, titleText, 700, look.bodyFamily, 3.6 * u, 2.2 * u, textW - 8 * u, 1);
  const m = measureRows(env, look, recent, textW, 2.9 * u);
  const rowsH = m.heights.reduce((a, b) => a + b, 0) + (look.rows === 'plain' ? 0 : Math.max(0, recent.length - 1) * m.px * 0.35);
  const h = pad * 2 + tf.px * 1.25 + (recent.length ? 1.6 * u + rowsH : 0) + 2 * u;
  const y = bottom - h + rise(env, 3);
  const rect = { x, y, w, h };
  ctx.save();
  ctx.globalAlpha *= env.enter;
  let rep: string;
  if (design.style === 'pills') rep = paintRounded(env, rect, '#F3EFE7', 3);
  else if (design.style === 'ember' || design.style === 'poster' || design.style === 'cutout' || design.style === 'broadcast' || design.style === 'editorial') rep = look.card(env, rect);
  else rep = look.card(env, rect);
  const ink = design.style === 'glass' ? '#FFFFFF' : inkOn(rep, design.style === 'ember' ? deepOf(design.color) : darkInkOf(design));
  look.decorate?.(env, rect, ink);
  const tFont = look.titleFont(tf.px);
  fillTextAt(ctx, tf.lines[0] ?? '', x + pad, y + pad + tf.px * 0.95, tFont, design.style === 'ember' || design.style === 'spotlight' ? design.color : ink);
  // Progress dots
  const dotR = 0.7 * u;
  const n = items.length;
  for (let i = 0; i < n; i++) {
    const cx = x + w - pad - (n - 1 - i) * dotR * 3 - dotR;
    ctx.beginPath();
    ctx.arc(cx, y + pad + tf.px * 0.6, dotR, 0, Math.PI * 2);
    ctx.fillStyle = items[i].show > 0.5 ? accentOf(design) : withAlpha(ink, 0.25);
    ctx.fill();
  }
  if (recent.length) drawRows(env, look, recent, m, x + pad, y + pad + tf.px * 1.25 + 1.6 * u, textW, ink);
  ctx.restore();
  void shadeHex;
}
