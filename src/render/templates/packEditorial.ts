import type { Canvas2DContext, FrameContext } from '../types';
import { clamp, easeOutBack, easeOutCubic } from '../easing';
import { drawRoundedRectPath } from '../textEffects';
import { isLightColor, shadeHex, withAlpha, type ResolvedOverlayDesign } from '../overlayDesign';
import {
  drawArrowCircle,
  drawCheckBadge,
  drawGlassPanel,
  drawLiveTag,
  drawPill,
  drawRich,
  drawSparkle,
  fillTextAt,
  fitRich,
  fitSingleLine,
  font,
  notchedRectPath,
  type RichLayout,
  type RichSpec,
} from './overlayKit';
import {
  cutoutOf,
  dateParts,
  inkOn,
  lowerThirdFrame,
  makePackEnv,
  packFullscreenBackground,
  rise,
  stagger,
  type PackEnv,
} from './packCommon';
import { drawSpeakerCutout } from '../speakerCutout';
import type { EditorialAnim, EditorialContent } from './editorialOverlay';

/**
 * Scripture and quote cards for the second batch of theme packs:
 * Liquid glass, Cutout, Widget, Word pills and Broadcast.
 */
export function drawPackEditorial(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  c: EditorialContent,
  anim: EditorialAnim,
): void {
  const env = makePackEnv(ctx, frame, design, anim);
  const fs = design.layout === 'fullscreen';
  switch (design.style) {
    case 'glass':
      (fs ? glassFull : glassLower)(env, c, anim);
      break;
    case 'cutout':
      (fs ? cutoutFull : cutoutLower)(env, c, anim);
      break;
    case 'widget':
      (fs ? widgetFull : widgetLower)(env, c, anim);
      break;
    case 'pills':
      (fs ? pillsFull : pillsLower)(env, c, anim);
      break;
    case 'broadcast':
    default:
      (fs ? broadcastFull : broadcastLower)(env, c, anim);
      break;
  }
}

function sansSpec(c: EditorialContent, ink: string, base = 500, emph = 700, family = 'DM Sans'): RichSpec {
  return {
    fontFor: (i, px) => (i === -2 ? font(700, px, family) : font(i >= c.emphasisFrom ? emph : base, px, family)),
    colorFor: () => ink,
    lineHeight: 1.2,
  };
}

// ── Liquid glass ──────────────────────────────────────────────────────────────

function glassChip(env: PackEnv, x: number, y: number, text: string, sparkle = true): number {
  const { ctx, frame, snap, u } = env;
  const f = font(600, 2.3 * u, 'DM Sans');
  ctx.font = f;
  const w = ctx.measureText(text).width + (sparkle ? 7 : 4.4) * u;
  drawGlassPanel(ctx, frame, snap, { x, y, w, h: 5 * u }, 2.5 * u, { frost: 0.22, shadow: false });
  if (sparkle) drawSparkle(ctx, x + 2.6 * u, y + 2.5 * u, 1.2 * u, '#FFFFFF');
  fillTextAt(ctx, text, x + (sparkle ? 4.6 : 2.2) * u, y + 3.3 * u, f, '#FFFFFF');
  return w;
}

function glassFull(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, frame, snap, design, W, H, V, u } = env;
  packFullscreenBackground(env);
  const cw = V ? W * 0.88 : 72 * u;
  const pad = 5 * u;
  const spec = sansSpec(c, '#FFFFFF');
  const layout = fitRich(ctx, c, spec, cw - pad * 2, H * (V ? 0.5 : 0.5), (V ? 6.4 : 5.4) * u, 2.4 * u);
  const ch = pad * 2 + 5 * u + 3.6 * u + layout.height + 8 * u;
  const cx = (W - cw) / 2;
  const cy = (H - ch) / 2 + rise(env, 4);
  ctx.save();
  ctx.globalAlpha *= env.enter;
  drawGlassPanel(ctx, frame, snap, { x: cx, y: cy, w: cw, h: ch }, 4.6 * u, { frost: 0.2 });
  glassChip(env, cx + pad, cy + pad, c.reference);
  if (c.pageLabel) fillTextAt(ctx, c.pageLabel, cx + cw - pad, cy + pad + 3.3 * u, font(500, 2.3 * u, 'DM Sans'), 'rgba(255,255,255,0.8)', 'right');
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.25)';
  ctx.shadowBlur = 1 * u;
  drawRich(ctx, layout, c, cx + pad, cy + pad + 5 * u + 3.6 * u, cw - pad * 2, 'left', anim, '#FFFFFF', 'rgba(255,255,255,0.7)');
  ctx.restore();
  fillTextAt(ctx, c.tag, cx + pad, cy + ch - pad + 0.4 * u, font(600, 2.2 * u, 'DM Sans'), 'rgba(255,255,255,0.8)');
  ctx.restore();
  void design;
}

function glassLower(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, frame, snap, design, u } = env;
  const { x, w, bottom } = lowerThirdFrame(env, 120 * u);
  const pad = 3.4 * u;
  const spec = sansSpec(c, '#FFFFFF');
  const layout = fitRich(ctx, c, spec, w - pad * 2, 18 * u, 3.8 * u, 2.2 * u);
  const h = layout.height + pad * 2;
  const y = bottom - h + rise(env, 3);
  ctx.save();
  ctx.globalAlpha *= env.enter;
  drawGlassPanel(ctx, frame, snap, { x, y, w, h }, 3.6 * u, { frost: 0.18, tint: design.color });
  drawRich(ctx, layout, c, x + pad, y + pad, w - pad * 2, 'left', anim, '#FFFFFF', 'rgba(255,255,255,0.7)');
  const chipW = glassChip(env, x, y - 6.4 * u, c.reference);
  glassChip(env, x + chipW + 1 * u, y - 6.4 * u, c.pageLabel ? `${c.tag} · ${c.pageLabel}` : c.tag, false);
  ctx.restore();
}

// ── Cutout ────────────────────────────────────────────────────────────────────

function floatTag(env: PackEnv, x: number, y: number, text: string, style: 'white' | 'dark' | 'color', i: number, dots = false): number {
  const { ctx, design, u } = env;
  const h = 5.6 * u;
  const f = font(600, 2.4 * u, 'DM Sans');
  ctx.font = f;
  const dotW = dots ? h * 0.9 : 0;
  const w = ctx.measureText(text).width + 4.4 * u + dotW;
  const p = easeOutBack(clamp((env.t - 0.3 - i * 0.12) / 0.45), 1.4);
  if (p <= 0.01) return w;
  const bob = Math.sin(env.t * 1.3 + i * 1.9) * 0.45 * u;
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2 + bob);
  ctx.scale(p, p);
  ctx.translate(-w / 2, -h / 2);
  ctx.shadowColor = 'rgba(0,0,0,0.2)';
  ctx.shadowBlur = 2 * u;
  ctx.shadowOffsetY = 0.6 * u;
  drawRoundedRectPath(ctx, 0, 0, w, h, h / 2);
  ctx.fillStyle = style === 'white' ? '#FFFFFF' : style === 'dark' ? '#14102A' : design.color;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  if (dots) {
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(h * 0.5 + k * h * 0.2, h / 2, h * 0.22, 0, Math.PI * 2);
      ctx.fillStyle = ['#FFB36B', '#7CD4FF', '#FF7EB6'][k];
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(1, 0.15 * u);
      ctx.stroke();
    }
  }
  fillTextAt(ctx, text, 2.2 * u + dotW, h * 0.66, f, style === 'white' ? '#14102A' : '#FFFFFF');
  ctx.restore();
  return w;
}

function cutoutFull(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, frame, W, H, V, u } = env;
  const rep = packFullscreenBackground(env);
  const ink = inkOn(rep, '#14102A');
  const cut = cutoutOf(env);
  const boxW = V ? W * 0.86 : cut ? W * 0.5 : W * 0.78;
  const x = V ? W * 0.07 : 7 * u;
  const layout = fitRich(ctx, c, sansSpec(c, ink, 500, 700), boxW, H * (V ? 0.42 : 0.56), (V ? 6.8 : 6) * u, 2.4 * u);
  const top = V ? H * 0.2 : (H - layout.height) / 2 + 2 * u;
  if (cut) drawSpeakerCutout(ctx, frame, cut, V ? { x: W * 0.2, y: H * 0.56, w: W * 0.8, h: H * 0.44 } : { x: W * 0.56, y: H * 0.1, w: W * 0.42, h: H * 0.9 });
  ctx.save();
  ctx.translate(0, rise(env, 2));
  drawRich(ctx, layout, c, x, top, boxW, 'left', anim, isLightColor(rep) ? '#14102A' : '#FFFFFF', withAlpha(ink, 0.6));
  ctx.restore();
  const tagY = top - 9 * u;
  let tx = x;
  tx += floatTag(env, tx, tagY, c.reference, 'white', 0, true) + 1.2 * u;
  floatTag(env, tx, tagY, c.tag, 'dark', 1);
  if (c.pageLabel) floatTag(env, x, top + layout.height + 3 * u, c.pageLabel, 'dark', 2);
}

function cutoutLower(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, frame, design, u } = env;
  const { x, w, bottom } = lowerThirdFrame(env, 110 * u);
  const pad = 3.4 * u;
  const ink = inkOn(design.color, '#14102A');
  const layout = fitRich(ctx, c, sansSpec(c, ink, 500, 700), w - pad * 2, 18 * u, 3.9 * u, 2.2 * u);
  const textW = Math.max(...layout.lines.map((l) => l.width), 30 * u);
  const cw = Math.min(w, textW + pad * 2);
  const h = layout.height + pad * 2;
  const y = bottom - h + rise(env, 3);
  ctx.save();
  ctx.globalAlpha *= env.enter;
  drawRoundedRectPath(ctx, x, y, cw, h, 3.4 * u);
  ctx.fillStyle = design.color;
  ctx.fill();
  drawRich(ctx, layout, c, x + pad, y + pad, cw - pad * 2, 'left', anim, ink, withAlpha(ink, 0.6));
  ctx.restore();
  // The preacher stays in front of the card
  const cut = cutoutOf(env);
  if (cut) drawSpeakerCutout(ctx, frame, cut, undefined, false);
  let tx = x;
  tx += floatTag(env, tx, y - 7.6 * u, c.reference, 'white', 0, true) + 1.2 * u;
  floatTag(env, tx, y - 7.6 * u, c.pageLabel ? `${c.tag} · ${c.pageLabel}` : c.tag, 'dark', 1);
}

// ── Widget ────────────────────────────────────────────────────────────────────

function widgetFull(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, design, W, H, V, u } = env;
  packFullscreenBackground(env);
  const cw = V ? W * 0.88 : 76 * u;
  const pad = 5 * u;
  const notch = 11 * u;
  const layout = fitRich(ctx, c, sansSpec(c, '#FFFFFF', 400, 700), cw - pad * 2 - 2 * u, H * 0.52, (V ? 6.2 : 5.2) * u, 2.4 * u);
  const ch = pad * 2 + layout.height + 9 * u;
  const cx = (W - cw) / 2;
  const cy = (H - ch) / 2 + 2 * u + rise(env, 4);
  ctx.save();
  ctx.globalAlpha *= env.enter;
  const tab = c.reference;
  ctx.font = font(700, 2.4 * u, 'DM Sans');
  const tabW = ctx.measureText(tab).width + 5 * u;
  drawRoundedRectPath(ctx, cx, cy - 5.4 * u, tabW, 8.4 * u, 2.4 * u);
  ctx.fillStyle = design.color;
  ctx.fill();
  fillTextAt(ctx, tab, cx + 2.5 * u, cy - 1.8 * u, font(700, 2.4 * u, 'DM Sans'), inkOn(design.color));
  notchedRectPath(ctx, cx, cy, cw, ch, 3.6 * u, notch, notch, 'tr');
  ctx.fillStyle = '#1C1D22';
  ctx.fill();
  drawArrowCircle(ctx, cx + cw - notch / 2 + 0.6 * u, cy + notch / 2 - 0.6 * u, notch * 0.38, design.color, inkOn(design.color));
  drawRich(ctx, layout, c, cx + pad, cy + pad + 1.5 * u, cw - pad * 2, 'left', anim, design.color, design.color);
  let chipX = cx + pad;
  const chipY = cy + ch - pad - 3.4 * u;
  for (const chip of [c.tag, c.pageLabel].filter(Boolean) as string[]) {
    chipX += drawPill(ctx, chipX, chipY, chip, { fill: '#2A2B31', color: '#E7E8EC', font: font(500, 2 * u, 'DM Sans'), padX: 1.8 * u, h: 4.4 * u }) + 1 * u;
  }
  ctx.restore();
}

function widgetLower(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, design, u } = env;
  const { x, w, bottom } = lowerThirdFrame(env, 120 * u);
  const pad = 3.2 * u;
  const layout = fitRich(ctx, c, sansSpec(c, '#FFFFFF', 400, 700), w - pad * 2, 18 * u, 3.8 * u, 2.2 * u);
  const h = layout.height + pad * 2;
  const y = bottom - h + rise(env, 3);
  ctx.save();
  ctx.globalAlpha *= env.enter;
  const tab = c.pageLabel ? `${c.reference} · ${c.pageLabel}` : c.reference;
  ctx.font = font(700, 2.1 * u, 'DM Sans');
  const tabW = ctx.measureText(tab).width + 4.4 * u;
  drawRoundedRectPath(ctx, x, y - 4.6 * u, tabW, 7.4 * u, 2 * u);
  ctx.fillStyle = design.color;
  ctx.fill();
  fillTextAt(ctx, tab, x + 2.2 * u, y - 1.5 * u, font(700, 2.1 * u, 'DM Sans'), inkOn(design.color));
  drawRoundedRectPath(ctx, x, y, w, h, 3 * u);
  ctx.fillStyle = '#1C1D22';
  ctx.fill();
  drawRich(ctx, layout, c, x + pad, y + pad, w - pad * 2, 'left', anim, design.color, design.color);
  ctx.restore();
}

// ── Word pills ────────────────────────────────────────────────────────────────

/** Rounded highlight pills behind the emphasised words (as they appear). */
function pillHighlights(ctx: Canvas2DContext, layout: RichLayout, c: EditorialContent, x: number, top: number, color: string, now: number) {
  layout.lines.forEach((line, li) => {
    const baseline = top + li * layout.lineH + (layout.lineH - layout.px) / 2 + layout.px * 0.8;
    for (const w of line.words) {
      if (w.idx < c.emphasisFrom || c.verseNumberIdx.has(w.idx)) continue;
      let p = 1;
      if (c.highlight === 'reveal') p = easeOutCubic(clamp((now - w.timing.startTime) / 0.3));
      else if (c.highlight === 'sync') p = now >= w.timing.startTime ? 1 : 0.35;
      if (p <= 0.01) continue;
      ctx.font = w.font;
      const tw = ctx.measureText(w.text).width;
      const padX = layout.px * 0.22;
      const y0 = baseline - layout.px * 0.86;
      const h = layout.px * 1.12;
      ctx.save();
      ctx.globalAlpha *= p;
      drawRoundedRectPath(ctx, x + w.x - padX, y0, (tw + padX * 2) * Math.min(1, 0.4 + p * 0.6), h, h / 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }
  });
}

function pillsFull(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, design, W, H, V, u } = env;
  const rep = packFullscreenBackground(env);
  const ink = inkOn(rep);
  const boxW = V ? W * 0.86 : W * 0.76;
  const hiInk = inkOn(design.color);
  const spec: RichSpec = {
    fontFor: (i, px) => font(700, i === -2 ? px : px, 'DM Sans'),
    colorFor: (i) => (i >= c.emphasisFrom ? hiInk : ink),
    lineHeight: 1.32,
  };
  const layout = fitRich(ctx, c, spec, boxW, H * 0.5, (V ? 6.6 : 5.8) * u, 2.4 * u);
  const x = (W - boxW) / 2;
  const top = (H - layout.height) / 2 + 2 * u;
  // Reference + tag pills with a verified badge
  const pillY = top - 10 * u;
  ctx.save();
  ctx.globalAlpha *= stagger(env, 0);
  let px = x;
  px += drawPill(ctx, px, pillY, c.reference, { fill: '#111111', color: '#FFFFFF', font: font(700, 2.6 * u, 'DM Sans'), padX: 2.4 * u, h: 6 * u }) + 1.2 * u;
  px += drawPill(ctx, px, pillY, c.tag, { stroke: '#111111', color: '#111111', font: font(600, 2.6 * u, 'DM Sans'), padX: 2.4 * u, h: 6 * u }) + 1.2 * u;
  drawCheckBadge(ctx, px + 3 * u, pillY + 3 * u, 2.8 * u, '#2F7BFF', '#FFFFFF');
  ctx.restore();
  pillHighlights(ctx, layout, c, x, top, design.color, anim.now);
  drawRich(ctx, layout, c, x, top, boxW, 'left', anim, ink, withAlpha(ink, 0.5));
  if (c.pageLabel) fillTextAt(ctx, c.pageLabel, x, top + layout.height + 5 * u, font(500, 2.4 * u, 'DM Sans'), withAlpha(ink, 0.6));
}

function pillsLower(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, design, u } = env;
  const { x, w, bottom } = lowerThirdFrame(env, 120 * u);
  const pad = 3.2 * u;
  const hiInk = inkOn(design.color);
  const spec: RichSpec = {
    fontFor: (_i, px) => font(700, px, 'DM Sans'),
    colorFor: (i) => (i >= c.emphasisFrom ? hiInk : '#111111'),
    lineHeight: 1.32,
  };
  const layout = fitRich(ctx, c, spec, w - pad * 2, 18 * u, 3.6 * u, 2.2 * u);
  const h = layout.height + pad * 2;
  const y = bottom - h + rise(env, 3);
  ctx.save();
  ctx.globalAlpha *= env.enter;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.22)';
  ctx.shadowBlur = 3 * u;
  drawRoundedRectPath(ctx, x, y, w, h, Math.min(4 * u, h / 2));
  ctx.fillStyle = '#F3EFE7';
  ctx.fill();
  ctx.restore();
  pillHighlights(ctx, layout, c, x + pad, y + pad, design.color, anim.now);
  drawRich(ctx, layout, c, x + pad, y + pad, w - pad * 2, 'left', anim, '#111111', 'rgba(17,17,17,0.5)');
  let px = x;
  px += drawPill(ctx, px, y - 6.2 * u, c.reference, { fill: '#111111', color: '#FFFFFF', font: font(700, 2.2 * u, 'DM Sans'), padX: 2 * u, h: 5 * u }) + 1 * u;
  drawPill(ctx, px, y - 6.2 * u, c.pageLabel ? `${c.tag} · ${c.pageLabel}` : c.tag, { fill: '#FFFFFF', color: '#111111', font: font(600, 2.2 * u, 'DM Sans'), padX: 2 * u, h: 5 * u });
  ctx.restore();
}

// ── Broadcast ─────────────────────────────────────────────────────────────────

function broadcastFull(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, design, W, H, V, u } = env;
  packFullscreenBackground(env);
  const m = V ? W * 0.06 : 6 * u;
  const { day, month } = dateParts();
  const s = 11 * u;
  ctx.save();
  ctx.globalAlpha *= stagger(env, 0);
  ctx.fillStyle = design.color;
  ctx.fillRect(m, m, s, s);
  fillTextAt(ctx, day, m + s / 2, m + s * 0.62, font(400, s * 0.5, 'Anton'), inkOn(design.color), 'center');
  fillTextAt(ctx, month, m + s / 2, m + s * 0.86, font(700, s * 0.16, 'DM Sans'), inkOn(design.color), 'center');
  drawLiveTag(ctx, m + s + 2 * u, m, 4.6 * u, env.t, design.color);
  fillTextAt(ctx, `${c.eyebrow.toUpperCase()} · ${c.tag}`, m + s + 2 * u, m + s - 0.6 * u, font(700, 2.4 * u, 'DM Sans'), '#FFFFFF');
  ctx.restore();
  const maxW = W - m * 2;
  const refPx = fitSingleLine(ctx, c.reference.toUpperCase(), 400, 'Anton', H * (V ? 0.08 : 0.13), maxW);
  const refY = V ? H * 0.24 : H * 0.3;
  ctx.save();
  ctx.beginPath();
  ctx.rect(m, refY - refPx, maxW * stagger(env, 1, 0.1, 0.5), refPx * 1.2);
  ctx.clip();
  fillTextAt(ctx, c.reference.toUpperCase(), m, refY, font(400, refPx, 'Anton'), design.color);
  ctx.restore();
  const layout = fitRich(ctx, c, sansSpec(c, '#FFFFFF', 500, 700), maxW * (V ? 1 : 0.86), H - refY - 16 * u, (V ? 5.4 : 4.6) * u, 2.2 * u);
  drawRich(ctx, layout, c, m, refY + 3.4 * u, maxW, 'left', anim, design.color, design.color);
  if (c.pageLabel) fillTextAt(ctx, c.pageLabel, W - m, H - m, font(500, 2.4 * u, 'DM Sans'), 'rgba(255,255,255,0.7)', 'right');
}

function broadcastLower(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, design, u, V, W } = env;
  const { x, w, bottom } = lowerThirdFrame(env, 130 * u);
  const blockW = V ? W * 0.26 : 20 * u;
  const pad = 3 * u;
  const layout = fitRich(ctx, c, sansSpec(c, '#0D0D0F', 500, 700), w - blockW - pad * 2, 18 * u, 3.6 * u, 2.2 * u);
  const h = Math.max(15 * u, layout.height + pad * 2);
  const y = bottom - h;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y - 7 * u, (w + 2 * u) * stagger(env, 0, 0.1, 0.55), h + 8 * u);
  ctx.clip();
  ctx.fillStyle = design.color;
  ctx.fillRect(x, y, blockW, h);
  const ink = inkOn(design.color);
  const parts = c.reference.toUpperCase().split(/\s+(?=\d)/);
  const bookPx = fitSingleLine(ctx, parts[0] ?? '', 400, 'Anton', 4.6 * u, blockW - 3 * u);
  fillTextAt(ctx, parts[0] ?? '', x + blockW / 2, y + h / 2 - 0.2 * u, font(400, bookPx, 'Anton'), ink, 'center');
  if (parts[1]) fillTextAt(ctx, parts[1], x + blockW / 2, y + h / 2 + bookPx * 0.95, font(400, bookPx * 0.9, 'Anton'), ink, 'center');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(x + blockW, y, w - blockW, h);
  drawRich(ctx, layout, c, x + blockW + pad, y + (h - layout.height) / 2, w - blockW - pad * 2, 'left', anim, design.color, design.color);
  ctx.restore();
  drawLiveTag(ctx, x, y - 6 * u, 4.4 * u, env.t, design.color);
  fillTextAt(ctx, c.pageLabel ? `${c.tag} · ${c.pageLabel}` : c.tag, x + 12 * u, y - 2.6 * u, font(700, 2.2 * u, 'DM Sans'), '#FFFFFF');
  void shadeHex;
}
