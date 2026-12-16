import type { LowerThirdAdjust, OverlayBackground } from '../../types/project';
import type { Canvas2DContext, FrameContext } from '../types';
import { clamp, easeOutBack, easeOutCubic } from '../easing';
import { drawRoundedRectPath, type TimedRenderWord } from '../textEffects';
import {
  drawOverlayBackground,
  fullscreenFallbackColor,
  lowerThirdOf,
  representativeColor,
  type BackgroundDrawOptions,
  type ResolvedOverlayDesign,
} from '../overlayDesign';

/**
 * Shared drawing kit for every theme pack (scripture, quote, title, now ministering, points):
 * type helpers, pills, marks, the rich-text engine, backgrounds and reveals.
 */

/** What the rich-text engine needs from a block of words. */
export interface RichContent {
  words: TimedRenderWord[];
  emphasisFrom: number;
  verseNumberIdx: Set<number>;
  highlight: 'reveal' | 'sync' | 'static';
}
// ── Small drawing helpers ─────────────────────────────────────────────────────

export function font(weight: string | number, px: number, family: string, italic = false): string {
  return `${italic ? 'italic ' : ''}${weight} ${Math.max(1, Math.round(px))}px "${family}", sans-serif`;
}

export function units(frame: FrameContext) {
  const H = frame.height;
  const V = H > frame.width;
  const u = Math.min(frame.width, (H * 16) / 9) / 100;
  // A narrowed lower third lays out in a slimmer frame; type keeps its size (u is unchanged)
  const W = frame.width * (frame.lowerThirdWidth ?? 1);
  return { W, H, V, u };
}

/**
 * Draws a lower third with the user's adjustment: raised from the bottom, resized around its
 * bottom-left anchor, and laid out narrower. Full-screen designs draw untouched.
 */
export function withLowerThirdAdjust(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: { layout: string; lowerThird?: LowerThirdAdjust },
  draw: (frame: FrameContext) => void,
): void {
  if (design.layout !== 'lower-third' || !design.lowerThird) {
    draw(frame);
    return;
  }
  const adj = lowerThirdOf(design.lowerThird);
  if (adj.raise === 0 && adj.size === 1 && adj.width === 1) {
    draw(frame);
    return;
  }
  const { W, H, V, u } = units(frame);
  const ax = V ? W * 0.05 : 5 * u;
  const ay = H - (V ? H * 0.125 : 6 * u);
  ctx.save();
  ctx.translate(0, -adj.raise * H);
  ctx.translate(ax, ay);
  ctx.scale(adj.size, adj.size);
  ctx.translate(-ax, -ay);
  draw(adj.width < 1 ? { ...frame, lowerThirdWidth: adj.width } : frame);
  ctx.restore();
}

export function fitSingleLine(
  ctx: Canvas2DContext,
  text: string,
  weight: string | number,
  family: string,
  maxPx: number,
  maxW: number,
  italic = false,
): number {
  ctx.font = font(weight, maxPx, family, italic);
  const w = ctx.measureText(text).width;
  return w > maxW && w > 0 ? Math.max(1, maxPx * (maxW / w)) : maxPx;
}

export function fillTextAt(
  ctx: Canvas2DContext,
  text: string,
  x: number,
  baselineY: number,
  f: string,
  color: string,
  align: CanvasTextAlign = 'left',
): number {
  ctx.font = f;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, x, baselineY);
  const w = ctx.measureText(text).width;
  ctx.textAlign = 'left';
  return w;
}

export interface PillOpts {
  fill?: string;
  stroke?: string;
  color: string;
  font: string;
  padX: number;
  h: number;
}

/** Draws a pill whose top-left is (x, y). Returns its width. */
export function drawPill(ctx: Canvas2DContext, x: number, y: number, text: string, o: PillOpts): number {
  // Hidden / empty fields leave no empty capsule behind
  if (!text || !text.trim()) return 0;
  ctx.font = o.font;
  const w = ctx.measureText(text).width + o.padX * 2;
  drawRoundedRectPath(ctx, x, y, w, o.h, o.h / 2);
  if (o.fill) {
    ctx.fillStyle = o.fill;
    ctx.fill();
  }
  if (o.stroke) {
    ctx.strokeStyle = o.stroke;
    ctx.lineWidth = Math.max(1, o.h * 0.04);
    ctx.stroke();
  }
  ctx.fillStyle = o.color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + o.padX, y + o.h / 2 + o.h * 0.03);
  ctx.textBaseline = 'alphabetic';
  return w;
}

export function drawAsterisk(ctx: Canvas2DContext, cx: number, cy: number, r: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = r * 0.38;
  ctx.lineCap = 'round';
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 4;
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(a) * r, cy - Math.sin(a) * r);
    ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawArrowCircle(ctx: Canvas2DContext, cx: number, cy: number, r: number, fill: string, ink: string) {
  ctx.save();
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = r * 0.16;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.42, cy);
  ctx.lineTo(cx + r * 0.42, cy);
  ctx.moveTo(cx + r * 0.08, cy - r * 0.34);
  ctx.lineTo(cx + r * 0.42, cy);
  ctx.lineTo(cx + r * 0.08, cy + r * 0.34);
  ctx.stroke();
  ctx.restore();
}

export function drawCross(ctx: Canvas2DContext, cx: number, cy: number, size: number, color: string) {
  ctx.save();
  ctx.fillStyle = color;
  const t = size * 0.26;
  ctx.fillRect(cx - t / 2, cy - size / 2, t, size);
  ctx.fillRect(cx - size * 0.36, cy - size * 0.2, size * 0.72, t);
  ctx.restore();
}

/** Dot screen whose dots grow toward `corner` (the halftone look). */
export function drawHalftone(
  ctx: Canvas2DContext,
  x: number,
  y: number,
  w: number,
  h: number,
  spacing: number,
  color: string,
  corner: 'bottom-left' | 'bottom-right' | 'left',
  reveal = 1,
) {
  ctx.save();
  ctx.fillStyle = color;
  const maxR = spacing * 0.46;
  for (let py = y + spacing / 2; py < y + h; py += spacing) {
    for (let px = x + spacing / 2; px < x + w; px += spacing) {
      const fx = (px - x) / w;
      const fy = (py - y) / h;
      const f =
        corner === 'bottom-left'
          ? (1 - fx) * fy
          : corner === 'bottom-right'
            ? fx * fy
            : 1 - fx;
      const r = maxR * Math.min(1, f * 1.35) * reveal;
      if (r < spacing * 0.06) continue;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export function popSquares(
  ctx: Canvas2DContext,
  squares: Array<{ x: number; y: number; size: number; color: string }>,
  t: number,
  startSec: number,
) {
  squares.forEach((sq, i) => {
    const p = easeOutBack(clamp((t - startSec - i * 0.08) / 0.32), 1.3);
    if (p <= 0.01) return;
    const s = sq.size * Math.min(1.15, p);
    ctx.fillStyle = sq.color;
    ctx.fillRect(sq.x + (sq.size - s) / 2, sq.y + (sq.size - s) / 2, s, s);
  });
}

// ── Rich text (mixed fonts, word timing) ─────────────────────────────────────

export interface RichSpec {
  /** Font for word `idx` at size px. */
  fontFor: (idx: number, px: number) => string;
  colorFor: (idx: number) => string;
  lineHeight: number;
  breakBeforeEmphasis?: boolean;
}

export interface RichWord {
  idx: number;
  text: string;
  font: string;
  color: string;
  rise: number;
  x: number;
  timing: TimedRenderWord;
}

export interface RichLayout {
  px: number;
  lineH: number;
  lines: Array<{ words: RichWord[]; width: number }>;
  height: number;
}

export function layoutRich(
  ctx: Canvas2DContext,
  content: RichContent,
  spec: RichSpec,
  px: number,
  maxW: number,
): RichLayout {
  const lineH = px * spec.lineHeight;
  ctx.font = spec.fontFor(-1, px);
  const spaceW = ctx.measureText(' ').width;
  const lines: RichLayout['lines'] = [];
  let cur: RichLayout['lines'][number] = { words: [], width: 0 };

  content.words.forEach((tw, i) => {
    const isVerse = content.verseNumberIdx.has(i);
    const f = isVerse ? spec.fontFor(-2, px * 0.5) : spec.fontFor(i, px);
    ctx.font = f;
    const w = ctx.measureText(tw.text).width;
    const forceBreak =
      spec.breakBeforeEmphasis && i === content.emphasisFrom && cur.words.length > 0;
    const gap = isVerse ? spaceW * 0.9 : spaceW;
    const next = cur.words.length ? cur.width + gap + w : w;
    if ((next > maxW && cur.words.length > 0) || forceBreak) {
      lines.push(cur);
      cur = { words: [], width: 0 };
    }
    const x = cur.words.length ? cur.width + gap : 0;
    cur.words.push({
      idx: i,
      text: tw.text,
      font: f,
      color: spec.colorFor(i),
      rise: isVerse ? px * 0.36 : 0,
      x,
      timing: tw,
    });
    cur.width = x + w;
  });
  if (cur.words.length) lines.push(cur);
  return { px, lineH, lines, height: lines.length * lineH };
}

export function fitRich(
  ctx: Canvas2DContext,
  content: RichContent,
  spec: RichSpec,
  maxW: number,
  maxH: number,
  maxPx: number,
  minPx: number,
): RichLayout {
  let px = maxPx;
  let layout = layoutRich(ctx, content, spec, px, maxW);
  while (layout.height > maxH && px > minPx) {
    px = Math.max(minPx, px * 0.94);
    layout = layoutRich(ctx, content, spec, px, maxW);
  }
  return layout;
}

export function drawRich(
  ctx: Canvas2DContext,
  layout: RichLayout,
  content: RichContent,
  x: number,
  top: number,
  boxW: number,
  align: 'left' | 'center',
  anim: { textAlpha: number; now: number },
  accent: string,
  verseColor: string,
) {
  if (anim.textAlpha <= 0.01) return;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const baseAlpha = ctx.globalAlpha * anim.textAlpha;
  const now = anim.now;

  layout.lines.forEach((line, li) => {
    const lineX = align === 'center' ? x + (boxW - line.width) / 2 : x;
    const baseline = top + li * layout.lineH + (layout.lineH - layout.px) / 2 + layout.px * 0.8;
    for (const w of line.words) {
      let a = 1;
      let lift = 0;
      let color = content.verseNumberIdx.has(w.idx) ? verseColor : w.color;
      if (content.highlight === 'reveal') {
        const p = easeOutCubic(clamp((now - w.timing.startTime) / 0.24));
        if (p <= 0.01) continue;
        a = p;
        lift = (1 - p) * layout.px * 0.22;
      } else if (content.highlight === 'sync') {
        const spoken = now >= w.timing.startTime;
        const active = spoken && now <= w.timing.endTime + 0.12;
        a = spoken ? 1 : 0.45;
        if (active && !content.verseNumberIdx.has(w.idx)) color = accent;
      }
      ctx.globalAlpha = baseAlpha * a;
      ctx.font = w.font;
      ctx.fillStyle = color;
      ctx.fillText(w.text, lineX + w.x, baseline + lift - w.rise);
    }
  });
  ctx.restore();
}

// ── Shared layout helpers ─────────────────────────────────────────────────────

/** Lower thirds always paint a surface: 'none' falls back to the style colour. */
export function surfaceBackground(bg: OverlayBackground): OverlayBackground {
  return bg.kind === 'none' ? { kind: 'color' } : bg;
}

export function fullscreenFallback(design: ResolvedOverlayDesign): string {
  return fullscreenFallbackColor(design.style, design.color);
}

export function paintFullscreenBackground(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
): string {
  const opts: BackgroundDrawOptions = {
    fallbackColor: fullscreenFallback(design),
    styleColor: design.color,
  };
  const bg =
    design.background.kind === 'none'
      ? { ...design.background, dim: design.background.dim ?? 0.45 }
      : design.background;
  drawOverlayBackground(ctx, bg, { x: 0, y: 0, w: frame.width, h: frame.height }, frame, opts);
  return representativeColor(bg, opts);
}

export function paintSurface(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  rect: { x: number; y: number; w: number; h: number },
  clipPath?: (c: Canvas2DContext) => void,
): string {
  const bg = surfaceBackground(design.background);
  const opts: BackgroundDrawOptions = {
    fallbackColor: design.color,
    styleColor: design.color,
    clipPath,
  };
  drawOverlayBackground(ctx, bg, rect, frame, opts);
  return representativeColor(bg, opts);
}

export function withReveal(
  ctx: Canvas2DContext,
  rect: { x: number; y: number; w: number; h: number },
  progress: number,
  draw: () => void,
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x - 2, rect.y - rect.h, rect.w * clamp(progress) + 4, rect.h * 3);
  ctx.clip();
  draw();
  ctx.restore();
}

// ── Text wrapping ─────────────────────────────────────────────────────────────

export function wrapText(ctx: Canvas2DContext, text: string, f: string, maxW: number): string[] {
  ctx.font = f;
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (cur && ctx.measureText(cand).width > maxW) {
      lines.push(cur);
      cur = w;
    } else {
      cur = cand;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Largest size (≤ maxPx) at which `text` wraps into ≤ maxLines lines of width maxW. */
export function fitWrapped(
  ctx: Canvas2DContext,
  text: string,
  weight: string | number,
  family: string,
  maxPx: number,
  minPx: number,
  maxW: number,
  maxLines: number,
  italic = false,
): { px: number; lines: string[]; font: string } {
  let px = maxPx;
  for (;;) {
    const f = font(weight, px, family, italic);
    const lines = wrapText(ctx, text, f, maxW);
    const widest = Math.max(0, ...lines.map((l) => (ctx.font = f, ctx.measureText(l).width)));
    if ((lines.length <= maxLines && widest <= maxW) || px <= minPx) {
      return { px, lines, font: f };
    }
    px = Math.max(minPx, px * 0.93);
  }
}

/** Draws pre-wrapped lines from a top edge. Returns the block height. */
export function drawLines(
  ctx: Canvas2DContext,
  lines: string[],
  x: number,
  top: number,
  px: number,
  f: string,
  color: string,
  lineHeight = 1.08,
  align: CanvasTextAlign = 'left',
): number {
  ctx.font = f;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  lines.forEach((l, i) => ctx.fillText(l, x, top + px * 0.82 + i * px * lineHeight));
  ctx.textAlign = 'left';
  return lines.length ? px * 0.82 + (lines.length - 1) * px * lineHeight + px * 0.22 : 0;
}

export function initialsOf(name: string): string {
  const parts = name
    .replace(/^(pastor|rev\.?|reverend|bishop|apostle|prophet|dr\.?|evangelist|minister|elder|deacon)\s+/i, '')
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '•';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? '' : '';
  return (first + last).toUpperCase();
}

/** Splits a display name into an optional honorific ("Pastor") and the rest. */
export function splitHonorific(name: string): { honorific: string; rest: string } {
  const m = name.match(/^(pastor|rev\.?|reverend|bishop|apostle|prophet|dr\.?|evangelist|minister|elder|deacon)\s+(.+)$/i);
  return m ? { honorific: m[1], rest: m[2] } : { honorific: '', rest: name };
}

// ── Shapes ────────────────────────────────────────────────────────────────────

/** Four-point sparkle. */
export function drawSparkle(ctx: Canvas2DContext, cx: number, cy: number, r: number, color: string) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx + r * 0.14, cy - r * 0.14, cx + r, cy);
  ctx.quadraticCurveTo(cx + r * 0.14, cy + r * 0.14, cx, cy + r);
  ctx.quadraticCurveTo(cx - r * 0.14, cy + r * 0.14, cx - r, cy);
  ctx.quadraticCurveTo(cx - r * 0.14, cy - r * 0.14, cx, cy - r);
  ctx.fill();
  ctx.restore();
}

/**
 * Rounded rectangle with a rectangular bite out of one corner (the notched card look).
 * The bite's own corners are rounded too.
 */
export function notchedRectPath(
  ctx: Canvas2DContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  notchW: number,
  notchH: number,
  corner: 'tr' | 'tl' | 'br' | 'bl' = 'tr',
) {
  const rr = Math.min(r, notchW / 2, notchH / 2, w / 4, h / 4);
  ctx.save();
  // Draw in a normalised orientation (notch top-right) then mirror for the other corners.
  ctx.translate(x + (corner === 'tl' || corner === 'bl' ? w : 0), y + (corner === 'br' || corner === 'bl' ? h : 0));
  ctx.scale(corner === 'tl' || corner === 'bl' ? -1 : 1, corner === 'br' || corner === 'bl' ? -1 : 1);
  ctx.beginPath();
  ctx.moveTo(rr, 0);
  ctx.lineTo(w - notchW - rr, 0);
  ctx.arcTo(w - notchW, 0, w - notchW, rr, rr);
  ctx.lineTo(w - notchW, notchH - rr);
  ctx.arcTo(w - notchW, notchH, w - notchW + rr, notchH, rr);
  ctx.lineTo(w - rr, notchH);
  ctx.arcTo(w, notchH, w, notchH + rr, rr);
  ctx.lineTo(w, h - rr);
  ctx.arcTo(w, h, w - rr, h, rr);
  ctx.lineTo(rr, h);
  ctx.arcTo(0, h, 0, h - rr, rr);
  ctx.lineTo(0, rr);
  ctx.arcTo(0, 0, rr, 0, rr);
  ctx.closePath();
  ctx.restore();
}

/** Rounded square / circle check box; `tick` 0→1 draws the check mark. */
export function drawCheckBox(
  ctx: Canvas2DContext,
  x: number,
  y: number,
  size: number,
  tick: number,
  o: { fill: string; stroke: string; tickColor: string; round?: boolean; emptyFill?: string },
) {
  ctx.save();
  const r = o.round ? size / 2 : size * 0.28;
  drawRoundedRectPath(ctx, x, y, size, size, r);
  const filled = tick > 0.01;
  if (filled) {
    ctx.globalAlpha *= Math.min(1, tick * 2.5);
    ctx.fillStyle = o.fill;
    ctx.fill();
    ctx.globalAlpha /= Math.min(1, tick * 2.5) || 1;
  } else {
    if (o.emptyFill) {
      ctx.fillStyle = o.emptyFill;
      ctx.fill();
    }
    ctx.strokeStyle = o.stroke;
    ctx.lineWidth = Math.max(1, size * 0.09);
    ctx.stroke();
  }
  if (filled) {
    const p = clamp((tick - 0.15) / 0.85);
    const a = { x: x + size * 0.27, y: y + size * 0.53 };
    const b = { x: x + size * 0.44, y: y + size * 0.7 };
    const c = { x: x + size * 0.75, y: y + size * 0.33 };
    const l1 = Math.hypot(b.x - a.x, b.y - a.y);
    const l2 = Math.hypot(c.x - b.x, c.y - b.y);
    const d = (l1 + l2) * p;
    ctx.strokeStyle = o.tickColor;
    ctx.lineWidth = Math.max(1.5, size * 0.13);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    if (d <= l1) {
      ctx.lineTo(a.x + ((b.x - a.x) * d) / l1, a.y + ((b.y - a.y) * d) / l1);
    } else {
      ctx.lineTo(b.x, b.y);
      const e = (d - l1) / l2;
      ctx.lineTo(b.x + (c.x - b.x) * e, b.y + (c.y - b.y) * e);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Verified-style badge: a scalloped circle with a check. */
export function drawCheckBadge(ctx: Canvas2DContext, cx: number, cy: number, r: number, fill: string, ink: string) {
  ctx.save();
  ctx.fillStyle = fill;
  ctx.beginPath();
  const n = 10;
  for (let i = 0; i <= n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
    const rad = i % 2 === 0 ? r : r * 0.86;
    const px = cx + Math.cos(a) * rad;
    const py = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = r * 0.18;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.36, cy + r * 0.02);
  ctx.lineTo(cx - r * 0.08, cy + r * 0.3);
  ctx.lineTo(cx + r * 0.4, cy - r * 0.26);
  ctx.stroke();
  ctx.restore();
}

/** Small red dot + "LIVE" tag; returns its width. */
export function drawLiveTag(ctx: Canvas2DContext, x: number, y: number, h: number, t: number, fill = '#E8322B') {
  const f = font(700, h * 0.48, 'DM Sans');
  ctx.font = f;
  const label = 'LIVE';
  const w = h * 0.9 + ctx.measureText(label).width + h * 0.45;
  drawRoundedRectPath(ctx, x, y, w, h, h * 0.18);
  ctx.fillStyle = fill;
  ctx.fill();
  const pulse = 0.55 + 0.45 * Math.abs(Math.sin(t * 2.4));
  ctx.save();
  ctx.globalAlpha *= pulse;
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(x + h * 0.48, y + h / 2, h * 0.14, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  fillTextAt(ctx, label, x + h * 0.8, y + h * 0.66, f, '#FFFFFF');
  return w;
}

// ── Backdrop snapshot (glass blur, live avatar crops) ────────────────────────

export interface BackdropSnapshot {
  /** Downscaled copy of everything drawn below this overlay. */
  canvas: HTMLCanvasElement | OffscreenCanvas;
  /** snapshot px per frame px */
  scale: number;
  /** Heavily blurred copy for glass, built on first use. */
  blurred?: HTMLCanvasElement | OffscreenCanvas;
}

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
const SNAP_POOL: AnyCanvas[] = [];
let snapPoolIdx = 0;

export function makeCanvas(w: number, h: number): AnyCanvas | null {
  try {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      return c;
    }
  } catch {
    // no canvas available (tests)
  }
  return null;
}

function ctx2d(c: AnyCanvas): Canvas2DContext | null {
  try {
    return (c.getContext('2d') as Canvas2DContext | null) ?? null;
  } catch {
    return null;
  }
}

/**
 * Copies what is under the overlay right now. Call at the very start of an overlay's draw,
 * before it paints its own background.
 */
export function takeBackdropSnapshot(frame: FrameContext, maxW = 640): BackdropSnapshot | null {
  const src = frame.backdrop;
  if (!src || !src.width || !src.height) return null;
  if (typeof (src as { getContext?: unknown }).getContext !== 'function') return null;
  const scale = Math.min(1, maxW / frame.width);
  const w = Math.max(2, Math.round(frame.width * scale));
  const h = Math.max(2, Math.round(frame.height * scale));
  snapPoolIdx = (snapPoolIdx + 1) % 4;
  let c = SNAP_POOL[snapPoolIdx];
  if (!c || c.width !== w || c.height !== h) {
    const made = makeCanvas(w, h);
    if (!made) return null;
    c = made;
    SNAP_POOL[snapPoolIdx] = c;
  }
  const cx = ctx2d(c);
  if (!cx) return null;
  try {
    cx.clearRect(0, 0, w, h);
    cx.drawImage(src as CanvasImageSource, 0, 0, src.width, src.height, 0, 0, w, h);
  } catch {
    return null;
  }
  return { canvas: c, scale };
}

const BLUR_POOL: AnyCanvas[] = [];

/** Heavily blurred copy of the backdrop snapshot (null without a canvas). */
export function blurredOf(snap: BackdropSnapshot): AnyCanvas | null {
  if (snap.blurred) return snap.blurred;
  const w = Math.max(2, Math.round(snap.canvas.width / 6));
  const h = Math.max(2, Math.round(snap.canvas.height / 6));
  const idx = SNAP_POOL.indexOf(snap.canvas);
  let c = BLUR_POOL[idx];
  if (!c || c.width !== w || c.height !== h) {
    const made = makeCanvas(w, h);
    if (!made) return null;
    c = made;
    BLUR_POOL[idx] = c;
  }
  const cx = ctx2d(c);
  if (!cx) return null;
  cx.clearRect(0, 0, w, h);
  if ('filter' in cx) (cx as CanvasRenderingContext2D).filter = 'blur(1.5px)';
  cx.drawImage(snap.canvas as CanvasImageSource, -2, -2, w + 4, h + 4);
  if ('filter' in cx) (cx as CanvasRenderingContext2D).filter = 'none';
  snap.blurred = c;
  return c;
}

export interface GlassOpts {
  /** 'light' = white frosted glass, 'dark' = smoked glass. */
  tone?: 'light' | 'dark';
  tint?: string;
  /** 0–1 how milky the glass is. */
  frost?: number;
  shadow?: boolean;
}

/**
 * Liquid-glass panel: blurred copy of what's behind, a milky fill, a specular top sheen and a bright rim.
 * Without a snapshot (audio-only exports, tests) it still reads as frosted glass.
 */
export function drawGlassPanel(
  ctx: Canvas2DContext,
  frame: FrameContext,
  snap: BackdropSnapshot | null,
  rect: { x: number; y: number; w: number; h: number },
  radius: number,
  o: GlassOpts = {},
) {
  const { x, y, w, h } = rect;
  if (w <= 1 || h <= 1) return;
  const tone = o.tone ?? 'light';
  const frost = o.frost ?? 0.18;
  const u = Math.min(frame.width, (frame.height * 16) / 9) / 100;
  ctx.save();
  if (o.shadow !== false) {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 4 * u;
    ctx.shadowOffsetY = 1.2 * u;
    drawRoundedRectPath(ctx, x, y, w, h, radius);
    ctx.fillStyle = tone === 'dark' ? 'rgba(10, 12, 18, 0.35)' : 'rgba(255, 255, 255, 0.10)';
    ctx.fill();
    ctx.restore();
  }
  ctx.save();
  drawRoundedRectPath(ctx, x, y, w, h, radius);
  ctx.clip();
  const blurred = snap ? blurredOf(snap) : null;
  if (blurred) {
    ctx.drawImage(blurred as CanvasImageSource, 0, 0, blurred.width, blurred.height, 0, 0, frame.width, frame.height);
  }
  ctx.fillStyle =
    tone === 'dark' ? `rgba(14, 16, 24, ${0.32 + frost})` : `rgba(255, 255, 255, ${frost})`;
  ctx.fillRect(x, y, w, h);
  if (o.tint) {
    ctx.fillStyle = withAlphaHex(o.tint, 0.14);
    ctx.fillRect(x, y, w, h);
  }
  // Specular sheen along the top
  const sheen = ctx.createLinearGradient(0, y, 0, y + Math.min(h, radius * 3 + h * 0.25));
  sheen.addColorStop(0, tone === 'dark' ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.38)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  // Rim: bright top-left, fading bottom-right
  const rim = ctx.createLinearGradient(x, y, x + w, y + h);
  rim.addColorStop(0, 'rgba(255,255,255,0.75)');
  rim.addColorStop(0.45, 'rgba(255,255,255,0.18)');
  rim.addColorStop(1, 'rgba(255,255,255,0.45)');
  drawRoundedRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, radius);
  ctx.strokeStyle = rim;
  ctx.lineWidth = Math.max(1, 0.16 * u);
  ctx.stroke();
  ctx.restore();
}

function withAlphaHex(hex: string, a: number): string {
  const m = hex.replace('#', '');
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m.slice(0, 6);
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return `rgba(255,255,255,${a})`;
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** Soft colour blobs behind glass when there is no video to refract. */
export function drawGlassBlobs(ctx: Canvas2DContext, frame: FrameContext, color: string, t: number) {
  const { width: W, height: H } = frame;
  const blobs = [
    { x: 0.22, y: 0.3, r: 0.32, c: color, a: 0.55 },
    { x: 0.8, y: 0.72, r: 0.36, c: '#FF8FB1', a: 0.38 },
    { x: 0.62, y: 0.18, r: 0.22, c: '#7CF5D2', a: 0.3 },
  ];
  ctx.save();
  for (const [i, b] of blobs.entries()) {
    const cx = (b.x + Math.sin(t * 0.25 + i * 2) * 0.03) * W;
    const cy = (b.y + Math.cos(t * 0.2 + i) * 0.03) * H;
    const r = b.r * Math.max(W, H);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, withAlphaHex(b.c, b.a));
    g.addColorStop(1, withAlphaHex(b.c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

// ── Avatars ───────────────────────────────────────────────────────────────────

export interface AvatarSource {
  /** Media Library image to use as the profile picture. */
  photoRef?: string;
  mode?: 'auto' | 'photo' | 'live' | 'initials' | 'none';
  name: string;
  /** Normalised box of the preacher in the frame (from the cutout mask) for live crops. */
  personBox?: { cx: number; cy: number; w: number; h: number } | null;
}

export type AvatarKind = 'photo' | 'live' | 'initials' | 'none';

export function avatarKind(frame: FrameContext, snap: BackdropSnapshot | null, src: AvatarSource): AvatarKind {
  const mode = src.mode ?? 'auto';
  if (mode === 'none') return 'none';
  const photo = src.photoRef ? frame.mediaAssets[src.photoRef] : undefined;
  if ((mode === 'auto' || mode === 'photo') && photo) return 'photo';
  if ((mode === 'auto' || mode === 'live') && snap && frame.hasVideo) return 'live';
  return 'initials';
}

/**
 * Fills the current path with the profile picture (photo, live crop of the preacher or initials).
 * `box` is the area the picture should cover.
 */
export function fillAvatar(
  ctx: Canvas2DContext,
  frame: FrameContext,
  snap: BackdropSnapshot | null,
  src: AvatarSource,
  box: { x: number; y: number; w: number; h: number },
  colors: { bg: string; ink: string },
  pathFn: (c: Canvas2DContext) => void,
) {
  const kind = avatarKind(frame, snap, src);
  ctx.save();
  pathFn(ctx);
  ctx.clip();
  if (kind === 'photo') {
    const a = frame.mediaAssets[src.photoRef!];
    ctx.fillStyle = colors.bg;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    drawCoverMediaFocus(ctx, a.source, a.width, a.height, box, 0.5, 0.35);
  } else if (kind === 'live' && snap) {
    const pb = src.personBox;
    // Head-and-shoulders crop around the preacher (or the frame centre when we don't know where they are)
    const fw = frame.width;
    const fh = frame.height;
    const faceCx = (pb ? pb.cx : 0.5) * fw;
    const top = pb ? (pb.cy - pb.h / 2) * fh : fh * 0.1;
    const cropH = pb ? Math.max(fh * 0.22, pb.h * fh * 0.62) : fh * 0.6;
    const aspect = box.w / box.h;
    const cropW = cropH * aspect;
    const sx = Math.max(0, Math.min(fw - cropW, faceCx - cropW / 2));
    const sy = Math.max(0, Math.min(fh - cropH, top - cropH * 0.06));
    const s = snap.scale;
    ctx.fillStyle = colors.bg;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.drawImage(snap.canvas as CanvasImageSource, sx * s, sy * s, cropW * s, cropH * s, box.x, box.y, box.w, box.h);
  } else if (kind === 'initials') {
    ctx.fillStyle = colors.bg;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    const ini = initialsOf(src.name);
    const px = Math.min(box.w, box.h) * (ini.length > 1 ? 0.38 : 0.46);
    ctx.font = font(700, px, 'DM Sans');
    ctx.fillStyle = colors.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ini, box.x + box.w / 2, box.y + box.h / 2 + px * 0.04);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();
}

/** Circle avatar with an optional ring. */
export function drawAvatarCircle(
  ctx: Canvas2DContext,
  frame: FrameContext,
  snap: BackdropSnapshot | null,
  src: AvatarSource,
  cx: number,
  cy: number,
  r: number,
  colors: { bg: string; ink: string; ring?: string; ringW?: number },
) {
  if (avatarKind(frame, snap, src) === 'none') return;
  fillAvatar(ctx, frame, snap, src, { x: cx - r, y: cy - r, w: r * 2, h: r * 2 }, colors, (c) => {
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
  });
  if (colors.ring) {
    ctx.save();
    ctx.strokeStyle = colors.ring;
    ctx.lineWidth = colors.ringW ?? Math.max(1, r * 0.08);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

/** Cover-draw with a focal point (fx, fy in 0–1 of the source). */
export function drawCoverMediaFocus(
  ctx: Canvas2DContext,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  box: { x: number; y: number; w: number; h: number },
  fx = 0.5,
  fy = 0.5,
) {
  if (!srcW || !srcH) return;
  const scale = Math.max(box.w / srcW, box.h / srcH);
  const cw = box.w / scale;
  const ch = box.h / scale;
  const sx = Math.max(0, Math.min(srcW - cw, fx * srcW - cw / 2));
  const sy = Math.max(0, Math.min(srcH - ch, fy * srcH - ch / 2));
  ctx.drawImage(source, sx, sy, cw, ch, box.x, box.y, box.w, box.h);
}