import type { Canvas2DContext, FrameContext } from '../types';
import { clamp, easeOutBack, easeOutCubic } from '../easing';
import { drawRoundedRectPath } from '../textEffects';
import {
  ghostFill,
  isLightColor,
  shadeHex,
  withAlpha,
  type ResolvedOverlayDesign,
} from '../overlayDesign';
import {
  drawArrowCircle,
  drawAsterisk,
  drawAvatarCircle,
  drawCheckBadge,
  drawCross,
  drawGlassPanel,
  drawHalftone,
  drawLines,
  drawLiveTag,
  drawPill,
  drawRich,
  drawSparkle,
  fillAvatar,
  fillTextAt,
  fitRich,
  fitSingleLine,
  fitWrapped,
  font,
  notchedRectPath,
  paintSurface,
  popSquares,
  type AvatarSource,
  withLowerThirdAdjust,
} from './overlayKit';
import {
  cutoutOf,
  dateParts,
  deepOf,
  inkOn,
  lowerThirdFrame,
  makePackEnv,
  packFullscreenBackground,
  revealX,
  richOf,
  rise,
  stagger,
  type PackAnim,
  type PackEnv,
} from './packCommon';
import { drawSpeakerCutout } from '../speakerCutout';
import { themeKitFor } from './themes';

/**
 * Sermon titles in every theme pack, full screen and lower third.
 * References: Workshop poster (Poster), "09:30 Meeting" + onboarding cards (Glass), purple
 * Structured/Seamless cutout (Cutout), dark widget with coloured tab (Widget), word pills (Pills),
 * Maturidade broadcast (Broadcast); Ember / Lecture / Editorial match their scripture cards.
 */

export interface TitleContent {
  title: string;
  subtitle: string;
  churchName: string;
  details: string;
  speakerName: string;
  avatar: AvatarSource;
}

/** Entry point; lower thirds get the user's position / size / width adjustment. */
export function drawTitlePack(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  c: TitleContent,
  anim: PackAnim,
): void {
  withLowerThirdAdjust(ctx, frame, design, (f) => drawTitlePackInner(ctx, f, design, c, anim));
}

function drawTitlePackInner(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  c: TitleContent,
  anim: PackAnim,
): void {
  if (anim.alpha <= 0.005) return;
  const env = makePackEnv(ctx, frame, design, anim);
  ctx.save();
  ctx.globalAlpha *= anim.alpha;
  const fs = design.layout === 'fullscreen';
  const kit = themeKitFor(design.style);
  if (kit) {
    (fs ? kit.titleFull : kit.titleLower)(env, c);
    ctx.restore();
    return;
  }
  switch (design.style) {
    case 'ember':
      (fs ? emberFull : emberLower)(env, c);
      break;
    case 'lecture':
      (fs ? lectureFull : lectureLower)(env, c);
      break;
    case 'poster':
      (fs ? posterFull : posterLower)(env, c);
      break;
    case 'glass':
      (fs ? glassFull : glassLower)(env, c);
      break;
    case 'cutout':
      (fs ? cutoutFull : cutoutLower)(env, c);
      break;
    case 'widget':
      (fs ? widgetFull : widgetLower)(env, c);
      break;
    case 'pills':
      (fs ? pillsFull : pillsLower)(env, c);
      break;
    case 'broadcast':
      (fs ? broadcastFull : broadcastLower)(env, c);
      break;
    case 'editorial':
    default:
      (fs ? editorialFull : editorialLower)(env, c);
      break;
  }
  ctx.restore();
}

const textAnim = (env: PackEnv) => ({ textAlpha: 1, now: env.now });
const revealStart = (env: PackEnv, delay = 0.15) => env.now - env.t + delay + env.textDelay;

// ── Ember ─────────────────────────────────────────────────────────────────────

function emberFull(env: PackEnv, c: TitleContent) {
  const { ctx, design, W, H, V, u } = env;
  const rep = packFullscreenBackground(env);
  const light = isLightColor(rep);
  const ink = light ? shadeHex(design.color, -0.62) : '#FFEBD1';
  const accent = light ? design.color : '#FFD27A';

  const ghost = (c.title.trim()[0] ?? 'S').toUpperCase();
  const ghostPx = (V ? 60 : 64) * u;
  fillTextAt(ctx, ghost, W - 4 * u + (1 - env.enter) * 8 * u, V ? H * 0.42 : H * 0.92, font(500, ghostPx, 'Syne'), ghostFill(rep), 'right');

  const labelPx = 3.2 * u;
  if (c.churchName) drawAsterisk(ctx, 7 * u + labelPx * 0.45, 7 * u + labelPx * 0.45, labelPx * 0.48, ink);
  fillTextAt(ctx, c.churchName, 7 * u + labelPx * 1.4, 7 * u + labelPx * 0.8, font(500, labelPx, 'Syne'), ink);
  if (c.details) fillTextAt(ctx, c.details, W - 7 * u, 7 * u + labelPx * 0.8, font(500, labelPx, 'Syne'), withAlpha(ink, 0.75), 'right');

  const box = V ? { x: W * 0.07, top: H * 0.3, w: W * 0.86, maxH: H * 0.34 } : { x: 7 * u, top: 20 * u, w: 62 * u, maxH: H - 44 * u };
  const rich = richOf(c.title, revealStart(env));
  const layout = fitRich(
    ctx,
    rich,
    { fontFor: (i, px) => font(i >= rich.emphasisFrom ? 700 : 400, px, 'Syne'), colorFor: () => ink, lineHeight: 1.04 },
    box.w,
    box.maxH,
    (V ? 11 : 10) * u,
    3 * u,
  );
  drawRich(ctx, layout, rich, box.x, box.top + rise(env), box.w, 'left', textAnim(env), accent, accent);
  if (c.subtitle) {
    const sp = stagger(env, 4);
    ctx.save();
    ctx.globalAlpha *= sp;
    const sub = fitWrapped(ctx, c.subtitle, 400, 'Syne', 3.6 * u, 2.4 * u, box.w, 2);
    drawLines(ctx, sub.lines, box.x, box.top + layout.height + 2.5 * u, sub.px, sub.font, withAlpha(ink, 0.82), 1.2);
    ctx.restore();
  }

  const label = c.speakerName;
  if (!label) return;
  const pillH = 7.4 * u;
  const pillY = H - 7 * u - pillH + (1 - easeOutCubic(env.inP)) * 3 * u;
  const refFont = font(500, 3.2 * u, 'Syne');
  ctx.font = refFont;
  const pillW = 3 * u + ctx.measureText(label).width + 2 * u + pillH - 1 * u;
  drawRoundedRectPath(ctx, 7 * u, pillY, pillW, pillH, pillH / 2);
  ctx.strokeStyle = withAlpha(ink, 0.6);
  ctx.lineWidth = Math.max(1, 0.15 * u);
  ctx.stroke();
  fillTextAt(ctx, label, 10 * u, pillY + pillH / 2 + 1.1 * u, refFont, ink);
  drawArrowCircle(ctx, 7 * u + pillW - pillH / 2, pillY + pillH / 2, pillH / 2 - 1 * u, accent, light ? '#FFFFFF' : shadeHex(design.color, -0.3));
}

function emberLower(env: PackEnv, c: TitleContent) {
  const { ctx, frame, design, V, u } = env;
  const { x, w, bottom } = lowerThirdFrame(env, 120 * u);
  const blockW = V ? w * 0.24 : 20 * u;
  const pad = 4 * u;
  const panelInk = deepOf(design.color);
  const tf = fitWrapped(ctx, c.title, 700, 'Syne', 5 * u, 2.6 * u, w - blockW - pad * 2, 2);
  const subPx = 2.8 * u;
  const contentH = 3 * u + tf.px * 1.08 * tf.lines.length + (c.subtitle ? subPx * 1.6 : 0);
  const h = Math.max(18 * u, contentH + 5 * u);
  const y = bottom - h + rise(env, 2);
  const clip = (cx: Canvas2DContext) => drawRoundedRectPath(cx, x, y, w, h, 3 * u);
  revealX(ctx, { x, y, w, h }, env.enter, () => {
    ctx.save();
    clip(ctx);
    ctx.clip();
    ctx.fillStyle = '#FFF8F0';
    ctx.fillRect(x, y, w, h);
    ctx.restore();
    const blockRep = paintSurface(ctx, frame, design, { x, y, w: blockW, h }, (cx) => {
      clip(cx);
      cx.clip();
      cx.beginPath();
      cx.rect(x, y, blockW, h);
    });
    const blockInk = isLightColor(blockRep) ? deepOf(design.color) : '#FFE3C2';
    drawAsterisk(ctx, x + blockW / 2, y + h / 2, Math.min(blockW, h) * 0.22, blockInk);
    const tx = x + blockW + pad;
    let ty = y + (h - contentH) / 2;
    fillTextAt(ctx, c.churchName.toUpperCase(), tx, ty + 2.2 * u, font(700, 2.2 * u, 'Syne'), design.color);
    ty += 3 * u;
    ty += drawLines(ctx, tf.lines, tx, ty, tf.px, tf.font, panelInk, 1.08);
    if (c.subtitle) fillTextAt(ctx, c.subtitle, tx, ty + subPx * 1.2, font(400, subPx, 'Syne'), withAlpha(panelInk, 0.75));
  });
}

// ── Lecture ───────────────────────────────────────────────────────────────────

function lectureRich(env: PackEnv, text: string) {
  const rich = richOf(text, revealStart(env));
  return {
    rich,
    spec: {
      fontFor: (i: number, px: number) =>
        i >= rich.emphasisFrom ? font(500, px * 1.06, 'Playfair Display', true) : font(700, px, 'DM Sans'),
      colorFor: () => '#FFFFFF',
      lineHeight: 1.08,
    },
  };
}

function lectureFull(env: PackEnv, c: TitleContent) {
  const { ctx, frame, design, W, H, V, u } = env;
  packFullscreenBackground(env);
  const m = V ? W * 0.05 : 4 * u;
  const px0 = m;
  const py0 = m + rise(env, 2);
  const pw = W - m * 2;
  const ph = H - m * 2;
  const rep = paintSurface(ctx, frame, design, { x: px0, y: py0, w: pw, h: ph }, (cx) => drawRoundedRectPath(cx, px0, py0, pw, ph, 4 * u));
  const ink = inkOn(rep, deepOf(design.color));
  const pad = V ? W * 0.07 : 7 * u;
  const pillH = 5.6 * u;
  let px = px0 + pad;
  px += drawPill(ctx, px, py0 + pad, c.churchName, { stroke: withAlpha(ink, 0.7), color: ink, font: font(500, 2.4 * u, 'DM Sans'), padX: 2.2 * u, h: pillH }) + 1.2 * u;
  if (c.details) drawPill(ctx, px, py0 + pad, c.details, { fill: ink, color: isLightColor(ink) ? deepOf(design.color) : '#FFFFFF', font: font(500, 2.4 * u, 'DM Sans'), padX: 2.2 * u, h: pillH });

  const { rich, spec } = lectureRich(env, c.title);
  spec.colorFor = () => ink;
  const boxW = pw - pad * 2;
  const layout = fitRich(ctx, rich, spec, boxW, ph * 0.46, (V ? 10 : 9.5) * u, 3 * u);
  const top = py0 + ph * (V ? 0.32 : 0.3);
  drawRich(ctx, layout, rich, px0 + pad, top, boxW, 'left', textAnim(env), ink, ink);
  if (c.subtitle) {
    ctx.save();
    ctx.globalAlpha *= stagger(env, 4);
    const sub = fitWrapped(ctx, c.subtitle, 400, 'DM Sans', 3.4 * u, 2.2 * u, boxW * 0.8, 2);
    drawLines(ctx, sub.lines, px0 + pad, top + layout.height + 2.4 * u, sub.px, sub.font, withAlpha(ink, 0.78), 1.25);
    ctx.restore();
  }
  const r = 4.4 * u;
  drawArrowCircle(ctx, px0 + pw - pad - r, py0 + ph - pad - r, r, ink, isLightColor(ink) ? deepOf(design.color) : '#FFFFFF');
  if (c.speakerName) fillTextAt(ctx, c.speakerName, px0 + pad, py0 + ph - pad - 1 * u, font(500, 2.8 * u, 'DM Sans'), withAlpha(ink, 0.85));
}

function lectureLower(env: PackEnv, c: TitleContent) {
  const { ctx, frame, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 96 * u);
  const pad = 3.6 * u;
  const { rich, spec } = lectureRich(env, c.title);
  const layout = fitRich(ctx, rich, spec, maxW - pad * 2, 13 * u, 5.4 * u, 2.6 * u);
  const pillH = 4.4 * u;
  const subPx = 2.6 * u;
  const contentH = pillH + 1.8 * u + layout.height + (c.subtitle ? subPx * 1.7 : 0);
  const textW = Math.max(...layout.lines.map((l) => l.width), 30 * u);
  const w = Math.min(maxW, textW + pad * 2 + 2 * u);
  const h = contentH + pad * 2;
  const y = bottom - h + rise(env, 2);
  revealX(ctx, { x, y, w, h }, env.enter, () => {
    const rep = paintSurface(ctx, frame, design, { x, y, w, h }, (cx) => drawRoundedRectPath(cx, x, y, w, h, 3.2 * u));
    const ink = inkOn(rep, deepOf(design.color));
    spec.colorFor = () => ink;
    drawPill(ctx, x + pad, y + pad, c.churchName, { stroke: withAlpha(ink, 0.7), color: ink, font: font(500, 2 * u, 'DM Sans'), padX: 1.8 * u, h: pillH });
    const relaid = fitRich(ctx, rich, spec, maxW - pad * 2, 13 * u, layout.px, layout.px);
    drawRich(ctx, relaid, rich, x + pad, y + pad + pillH + 1.8 * u, w - pad * 2, 'left', textAnim(env), ink, ink);
    if (c.subtitle) fillTextAt(ctx, c.subtitle, x + pad, y + h - pad - subPx * 0.2, font(400, subPx, 'DM Sans'), withAlpha(ink, 0.78));
  });
}

// ── Poster (Workshop poster) ──────────────────────────────────────────────────

function posterFull(env: PackEnv, c: TitleContent) {
  const { ctx, design, W, H, V, u } = env;
  const rep = packFullscreenBackground(env);
  const light = isLightColor(rep);
  const ink = light ? '#101010' : '#FFFFFF';
  const words = c.title.split(/\s+/).filter(Boolean);
  const ghostWord = (words.reduce((b, w) => (w.length > b.length ? w : b), words[0] ?? 'WORD') || 'WORD').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
  const gPx = fitSingleLine(ctx, ghostWord, 400, 'Anton', H * (V ? 0.3 : 0.62), W * 1.04);
  ctx.save();
  ctx.globalAlpha *= 0.9;
  fillTextAt(ctx, ghostWord, W / 2 + (1 - env.enter) * 6 * u, H * (V ? 0.42 : 0.62), font(400, gPx, 'Anton'), ghostFill(rep), 'center');
  ctx.restore();

  const hs = 2.1 * u;
  drawHalftone(ctx, 0, H * 0.55, W * 0.32, H * 0.45, hs, withAlpha(ink, 0.32), 'bottom-left', env.enter);
  drawHalftone(ctx, W * 0.7, 0, W * 0.3, H * 0.35, hs, withAlpha(ink, 0.22), 'left', env.enter);

  // Preacher in front of the faded word (true cutout when the mask is ready)
  const cut = cutoutOf(env);
  if (cut) {
    const target = V ? { x: W * 0.1, y: H * 0.16, w: W * 0.8, h: H * 0.48 } : { x: W * 0.48, y: H * 0.1, w: W * 0.46, h: H * 0.9 };
    ctx.save();
    ctx.globalAlpha *= env.enter;
    drawSpeakerCutout(ctx, env.frame, cut, target);
    ctx.restore();
  }

  fillTextAt(ctx, c.churchName.toUpperCase(), 6 * u, 8 * u, font(700, 2.4 * u, 'DM Sans'), ink);
  drawCross(ctx, W - 7 * u, 7 * u, 3.6 * u, design.color === rep ? ink : design.color);

  const boxW = V ? W * 0.88 : (cut ? W * 0.5 : W * 0.8);
  const tf = fitWrapped(ctx, c.title.toUpperCase(), 400, 'Anton', (V ? 13 : 12.5) * u, 4 * u, boxW, 3);
  const blockH = tf.px * 1.0 * tf.lines.length;
  const baseY = V ? H * 0.68 : H - 21 * u - blockH;
  revealX(ctx, { x: 6 * u, y: baseY - 2 * u, w: boxW + 4 * u, h: blockH + 4 * u }, env.enter, () => {
    drawLines(ctx, tf.lines, 6 * u, baseY, tf.px, tf.font, ink, 1.0);
  });
  if (c.subtitle) {
    ctx.save();
    ctx.globalAlpha *= stagger(env, 4);
    const sub = fitWrapped(ctx, c.subtitle, 500, 'Playfair Display', 4 * u, 2.4 * u, boxW, 1, true);
    drawLines(ctx, sub.lines, 6 * u, baseY + blockH + 1.5 * u, sub.px, sub.font, ink, 1.1);
    ctx.restore();
  }
  // Details row: time · date · place
  const det = [c.details, c.speakerName].filter(Boolean).join('   •   ');
  if (det) {
    ctx.save();
    ctx.globalAlpha *= stagger(env, 6);
    const y = H - 6 * u;
    ctx.strokeStyle = withAlpha(ink, 0.5);
    ctx.lineWidth = Math.max(1, 0.12 * u);
    ctx.beginPath();
    ctx.moveTo(6 * u, y - 4.2 * u);
    ctx.lineTo(W - 6 * u, y - 4.2 * u);
    ctx.stroke();
    fillTextAt(ctx, det.toUpperCase(), 6 * u, y, font(500, 2.3 * u, 'DM Sans'), ink);
    ctx.restore();
  }
}

function posterLower(env: PackEnv, c: TitleContent) {
  const { ctx, frame, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 110 * u);
  const pad = 3 * u;
  const tf = fitWrapped(ctx, c.title.toUpperCase(), 400, 'Anton', 7 * u, 3 * u, maxW - pad * 2, 2);
  ctx.font = tf.font;
  const textW = Math.max(...tf.lines.map((l) => ctx.measureText(l).width));
  const w = Math.min(maxW, textW + pad * 2 + 6 * u);
  const bandH = tf.px * tf.lines.length + pad * 2;
  const stripH = c.subtitle || c.churchName ? 6 * u : 0;
  const y = bottom - bandH - stripH + rise(env, 2);
  revealX(ctx, { x, y, w, h: bandH + stripH }, env.enter, () => {
    const rep = paintSurface(ctx, frame, design, { x, y, w, h: bandH });
    const ink = inkOn(rep);
    drawHalftone(ctx, x + w - 14 * u, y, 14 * u, bandH, 1.4 * u, withAlpha(ink, 0.3), 'left');
    drawLines(ctx, tf.lines, x + pad, y + pad, tf.px, tf.font, ink, 1.0);
    if (stripH) {
      ctx.fillStyle = '#F4EFE6';
      ctx.fillRect(x, y + bandH, w, stripH);
      const sub = [c.subtitle, c.churchName].filter(Boolean).join('  —  ');
      const px = fitSingleLine(ctx, sub, 500, 'Playfair Display', 2.8 * u, w - pad * 2, true);
      fillTextAt(ctx, sub, x + pad, y + bandH + stripH / 2 + px * 0.35, font(500, px, 'Playfair Display', true), '#151515');
    }
  });
}

// ── Bold editorial ────────────────────────────────────────────────────────────

function editorialFull(env: PackEnv, c: TitleContent) {
  const { ctx, design, W, H, V, u } = env;
  const rep = packFullscreenBackground(env);
  const light = isLightColor(rep);
  const ink = light ? '#0D0D0D' : '#FFFFFF';
  fillTextAt(ctx, '[001]', 6 * u, 8 * u, font(500, 2.6 * u, 'DM Sans'), ink);
  fillTextAt(ctx, c.churchName, W - 6 * u, 8 * u, font(500, 2.6 * u, 'DM Sans'), ink, 'right');
  const boxW = V ? W * 0.88 : W * 0.82;
  const rich = richOf(c.title, revealStart(env), 0.06, 999);
  const layout = fitRich(ctx, rich, { fontFor: (_i, px) => font(700, px, 'DM Sans'), colorFor: () => ink, lineHeight: 0.98 }, boxW, H * 0.5, (V ? 13 : 12) * u, 3.5 * u);
  const top = V ? H * 0.28 : H * 0.2;
  drawRich(ctx, layout, rich, 6 * u, top + rise(env), boxW, 'left', textAnim(env), ink, ink);

  const barH = V ? 16 * u : 14 * u;
  const barY = H - barH - (V ? H * 0.08 : 5 * u);
  const barW = W - 12 * u;
  revealX(ctx, { x: 6 * u, y: barY, w: barW, h: barH }, stagger(env, 3, 0.08, 0.6), () => {
    ctx.fillStyle = '#F2EEE6';
    ctx.fillRect(6 * u, barY, barW, barH);
    const subPx = fitSingleLine(ctx, c.subtitle || c.speakerName, 500, 'DM Sans', 3.4 * u, barW * 0.6);
    fillTextAt(ctx, c.subtitle || c.speakerName, 9 * u, barY + barH / 2 + subPx * 0.35, font(500, subPx, 'DM Sans'), '#111111');
    if (c.details) fillTextAt(ctx, c.details, 6 * u + barW - 3 * u, barY + barH / 2 + 1 * u, font(500, 2.6 * u, 'DM Sans'), withAlpha('#111111', 0.65), 'right');
  });
  const sq = 4 * u;
  popSquares(
    ctx,
    [
      { x: 6 * u + barW - sq, y: barY - sq, size: sq, color: '#111111' },
      { x: 6 * u + barW - sq * 2, y: barY - sq * 2, size: sq, color: light ? design.color : '#FFFFFF' },
    ],
    env.t,
    0.35,
  );
}

function editorialLower(env: PackEnv, c: TitleContent) {
  const { ctx, frame, design, V, u } = env;
  const { x, w, bottom } = lowerThirdFrame(env, 120 * u);
  const blockW = V ? w * 0.28 : 22 * u;
  const pad = 3.4 * u;
  const tf = fitWrapped(ctx, c.title, 700, 'DM Sans', 5.2 * u, 2.6 * u, w - blockW - pad * 2, 2);
  const subPx = 2.6 * u;
  const contentH = tf.px * 1.04 * tf.lines.length + (c.subtitle ? subPx * 1.8 : 0);
  const h = Math.max(16 * u, contentH + pad * 2);
  const y = bottom - h + rise(env, 2);
  revealX(ctx, { x, y, w: w + 6 * u, h }, env.enter, () => {
    ctx.fillStyle = '#F2EEE6';
    ctx.fillRect(x + blockW, y, w - blockW, h);
    const rep = paintSurface(ctx, frame, design, { x, y, w: blockW, h });
    const bInk = inkOn(rep);
    fillTextAt(ctx, '[001]', x + 2.4 * u, y + 5 * u, font(500, 2.6 * u, 'DM Sans'), bInk);
    const cPx = fitSingleLine(ctx, c.churchName, 700, 'DM Sans', 2.8 * u, blockW - 4.8 * u);
    fillTextAt(ctx, c.churchName, x + 2.4 * u, y + h - 2.6 * u, font(700, cPx, 'DM Sans'), bInk);
    const ty = y + (h - contentH) / 2;
    const used = drawLines(ctx, tf.lines, x + blockW + pad, ty, tf.px, tf.font, '#111111', 1.04);
    if (c.subtitle) fillTextAt(ctx, c.subtitle, x + blockW + pad, ty + used + subPx * 1.2, font(500, subPx, 'DM Sans'), withAlpha('#111111', 0.65));
  });
  const sq = 3.6 * u;
  popSquares(ctx, [{ x: x + w, y: y - sq, size: sq, color: '#111111' }, { x: x + w - sq, y: y - sq * 2, size: sq, color: design.color }], env.t, 0.35);
}

// ── Liquid glass ("09:30 Meeting", onboarding cards) ─────────────────────────

function glassFull(env: PackEnv, c: TitleContent) {
  const { ctx, frame, snap, design, W, H, V, u } = env;
  packFullscreenBackground(env);
  const cw = V ? W * 0.84 : 64 * u;
  const tf = fitWrapped(ctx, c.title, 500, 'DM Sans', (V ? 8.4 : 7.4) * u, 3 * u, cw - 10 * u, 3);
  const subPx = 3 * u;
  const ch = 8 * u + 6 * u + tf.px * 1.08 * tf.lines.length + (c.subtitle ? subPx * 2 : 0) + 12 * u;
  const cx = (W - cw) / 2;
  const cy = (H - ch) / 2 + rise(env, 4);
  // Stacked cards behind (onboarding look)
  for (const [i, deg] of [[2, 7], [1, -5]] as const) {
    const p = stagger(env, i, 0.1, 0.6);
    ctx.save();
    ctx.translate(W / 2, H / 2 + i * 2.6 * u);
    ctx.rotate(((deg * Math.PI) / 180) * p);
    ctx.globalAlpha *= 0.75 * p;
    drawGlassPanel(ctx, frame, snap, { x: -cw / 2 + i * 2 * u, y: -ch / 2, w: cw - i * 4 * u, h: ch }, 4.4 * u, { tint: design.color, frost: 0.12 });
    ctx.restore();
  }
  drawGlassPanel(ctx, frame, snap, { x: cx, y: cy, w: cw, h: ch }, 4.4 * u, { frost: 0.2 });
  const pad = 5 * u;
  // Time/details chip
  const chip = c.details || c.churchName;
  ctx.font = font(500, 2.4 * u, 'DM Sans');
  const chipW = ctx.measureText(chip).width + 8 * u;
  if (chip) {
    drawGlassPanel(ctx, frame, null, { x: cx + pad, y: cy + pad, w: chipW, h: 5.4 * u }, 2.7 * u, { frost: 0.22, shadow: false });
    drawSparkle(ctx, cx + pad + 2.8 * u, cy + pad + 2.7 * u, 1.3 * u, '#FFFFFF');
  }
  fillTextAt(ctx, chip, cx + pad + 5 * u, cy + pad + 3.55 * u, font(500, 2.4 * u, 'DM Sans'), '#FFFFFF');
  let ty = cy + pad + 5.4 * u + 4 * u;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.25)';
  ctx.shadowBlur = 1.2 * u;
  revealX(ctx, { x: cx, y: ty - 2 * u, w: cw, h: tf.px * 1.1 * tf.lines.length + 4 * u }, stagger(env, 2, 0.1, 0.7), () => {
    ty += drawLines(ctx, tf.lines, cx + pad, ty, tf.px, tf.font, '#FFFFFF', 1.08);
  });
  ctx.restore();
  if (c.subtitle) fillTextAt(ctx, c.subtitle, cx + pad, ty + subPx * 1.5, font(400, subPx, 'DM Sans'), 'rgba(255,255,255,0.82)');
  // Participants row
  const r = 2.6 * u;
  const by = cy + ch - pad - r + 0.5 * u;
  drawAvatarCircle(ctx, frame, snap, c.avatar, cx + pad + r, by, r, { bg: design.color, ink: '#FFFFFF', ring: 'rgba(255,255,255,0.85)', ringW: 0.3 * u });
  if (c.speakerName) fillTextAt(ctx, c.speakerName, cx + pad + r * 2 + 1.6 * u, by + 0.9 * u, font(500, 2.4 * u, 'DM Sans'), '#FFFFFF');
  drawArrowCircle(ctx, cx + cw - pad - r, by, r + 0.4 * u, '#FFFFFF', '#111111');
}

function glassLower(env: PackEnv, c: TitleContent) {
  const { ctx, frame, snap, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 100 * u);
  const iconR = 3.6 * u;
  const pad = 2.6 * u;
  const tf = fitWrapped(ctx, c.title, 700, 'DM Sans', 4.4 * u, 2.4 * u, maxW - iconR * 2 - pad * 4, 2);
  ctx.font = tf.font;
  const textW = Math.max(...tf.lines.map((l) => ctx.measureText(l).width), c.subtitle ? (ctx.font = font(400, 2.4 * u, 'DM Sans'), ctx.measureText(c.subtitle).width) : 0);
  const w = Math.min(maxW, textW + iconR * 2 + pad * 4);
  const h = Math.max(iconR * 2 + pad * 2, tf.px * 1.1 * tf.lines.length + (c.subtitle ? 3.4 * u : 0) + pad * 2);
  const y = bottom - h + rise(env, 3);
  ctx.save();
  ctx.globalAlpha *= env.enter;
  drawGlassPanel(ctx, frame, snap, { x, y, w, h }, Math.min(h / 2, 4 * u), { frost: 0.16, tint: design.color });
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath();
  ctx.arc(x + pad + iconR, y + h / 2, iconR, 0, Math.PI * 2);
  ctx.fill();
  drawSparkle(ctx, x + pad + iconR, y + h / 2, iconR * 0.55, design.color);
  const tx = x + pad * 2 + iconR * 2;
  const blockH = tf.px * 1.1 * tf.lines.length + (c.subtitle ? 3.4 * u : 0);
  const ty = y + (h - blockH) / 2;
  const used = drawLines(ctx, tf.lines, tx, ty, tf.px, tf.font, '#FFFFFF', 1.1);
  if (c.subtitle) fillTextAt(ctx, c.subtitle, tx, ty + used + 2.6 * u, font(400, 2.4 * u, 'DM Sans'), 'rgba(255,255,255,0.82)');
  ctx.restore();
  if (c.details) {
    ctx.save();
    ctx.globalAlpha *= stagger(env, 3);
    ctx.font = font(500, 2.2 * u, 'DM Sans');
    const cw = ctx.measureText(c.details).width + 4 * u;
    drawGlassPanel(ctx, frame, snap, { x, y: y - 6.2 * u, w: cw, h: 4.6 * u }, 2.3 * u, { frost: 0.2, shadow: false });
    fillTextAt(ctx, c.details, x + 2 * u, y - 6.2 * u + 3.1 * u, font(500, 2.2 * u, 'DM Sans'), '#FFFFFF');
    ctx.restore();
  }
}

// ── Cutout (purple Structured / Seamless, "LET'S DIVE IN") ───────────────────

function floatingPill(env: PackEnv, x: number, y: number, text: string, filled: boolean, i: number, avatarDot = false) {
  if (!text || !text.trim()) return 0;
  const { ctx, design, u } = env;
  const p = easeOutBack(clamp((env.t - 0.3 - i * 0.12) / 0.45), 1.4);
  if (p <= 0.01) return 0;
  const bob = Math.sin(env.t * 1.4 + i * 1.7) * 0.5 * u;
  ctx.save();
  ctx.translate(x, y + bob);
  ctx.scale(p, p);
  const h = 5.6 * u;
  const f = font(600, 2.4 * u, 'DM Sans');
  ctx.font = f;
  const dot = avatarDot ? h * 0.8 : 0;
  const w = ctx.measureText(text).width + 4.4 * u + dot;
  ctx.shadowColor = 'rgba(0,0,0,0.18)';
  ctx.shadowBlur = 2 * u;
  ctx.shadowOffsetY = 0.6 * u;
  drawRoundedRectPath(ctx, 0, 0, w, h, h / 2);
  ctx.fillStyle = filled ? '#FFFFFF' : design.color;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  if (!filled) {
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = Math.max(1, 0.18 * u);
    ctx.stroke();
  }
  if (avatarDot) {
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(h * 0.5 + k * h * 0.22, h / 2, h * 0.24, 0, Math.PI * 2);
      ctx.fillStyle = ['#FFB36B', '#7CD4FF', '#FF7EB6'][k];
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(1, 0.15 * u);
      ctx.stroke();
    }
  }
  fillTextAt(ctx, text, 2.2 * u + dot, h * 0.66, f, filled ? '#16112E' : '#FFFFFF');
  ctx.restore();
  return w;
}

function cutoutFull(env: PackEnv, c: TitleContent) {
  const { ctx, frame, snap, design, W, H, V, u } = env;
  const rep = packFullscreenBackground(env);
  const ink = inkOn(rep, '#16112E');
  // Huge title behind the preacher
  const tf = fitWrapped(ctx, c.title.toUpperCase(), 400, 'Anton', H * (V ? 0.12 : 0.24), 5 * u, W * 0.9, 3);
  const blockH = tf.px * 0.95 * tf.lines.length;
  const top = V ? H * 0.2 : (H - blockH) / 2 - 2 * u;
  ctx.save();
  ctx.globalAlpha *= env.enter;
  drawLines(ctx, tf.lines, W / 2, top + rise(env, 4), tf.px, tf.font, ink, 0.95, 'center');
  ctx.restore();
  const cut = cutoutOf(env);
  if (cut) {
    const target = V ? { x: W * 0.05, y: H * 0.3, w: W * 0.9, h: H * 0.7 } : { x: W * 0.25, y: H * 0.14, w: W * 0.5, h: H * 0.86 };
    drawSpeakerCutout(ctx, frame, cut, target);
  } else if (frame.hasVideo && snap) {
    // Framed portrait while the cutout is being computed
    const pw = V ? W * 0.5 : 26 * u;
    const ph = pw * 1.25;
    drawAvatarArch(env, c.avatar, W / 2 - pw / 2, H - ph - 4 * u, pw, ph);
  }
  floatingPill(env, V ? W * 0.06 : 8 * u, V ? H * 0.12 : 9 * u, c.churchName, true, 0, true);
  if (c.details) floatingPill(env, V ? W * 0.5 : W - 34 * u, V ? H * 0.62 : H * 0.62, c.details, false, 1);
  if (c.subtitle) floatingPill(env, V ? W * 0.08 : 12 * u, V ? H * 0.7 : H * 0.72, c.subtitle, true, 2);
  if (!c.subtitle && c.speakerName) floatingPill(env, V ? W * 0.08 : 12 * u, V ? H * 0.7 : H * 0.72, c.speakerName, true, 2);
  void design;
}

/** Rounded-top portrait window cropping the preacher (or their photo / initials). */
export function drawAvatarArch(env: PackEnv, avatar: AvatarSource, x: number, y: number, w: number, h: number) {
  const { ctx, frame, snap, design } = env;
  const path = (cx: Canvas2DContext) => {
    cx.beginPath();
    cx.moveTo(x, y + h);
    cx.lineTo(x, y + w / 2);
    cx.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0);
    cx.lineTo(x + w, y + h);
    cx.closePath();
  };
  fillAvatar(ctx, frame, snap, avatar, { x, y, w, h }, { bg: shadeHex(design.color, 0.25), ink: '#FFFFFF' }, path);
}

function cutoutLower(env: PackEnv, c: TitleContent) {
  const { ctx, frame, design, W, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 120 * u);
  const cut = cutoutOf(env);
  const tf = fitWrapped(ctx, c.title.toUpperCase(), 400, 'Anton', 10 * u, 4 * u, maxW, 2);
  const blockH = tf.px * 0.98 * tf.lines.length;
  const top = bottom - blockH + rise(env, 3);
  if (!cut) {
    // No mask yet / no video: a solid card keeps the type readable
    ctx.font = tf.font;
    const tw = Math.max(...tf.lines.map((l) => ctx.measureText(l).width));
    const pad = 2.6 * u;
    ctx.save();
    ctx.globalAlpha *= env.enter;
    drawRoundedRectPath(ctx, x - pad, top - pad, tw + pad * 2, blockH + pad * 2, 2.6 * u);
    ctx.fillStyle = design.color;
    ctx.fill();
    ctx.restore();
  }
  ctx.save();
  ctx.globalAlpha *= env.enter;
  if (cut) {
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 2 * u;
  }
  drawLines(ctx, tf.lines, x, top, tf.px, tf.font, '#FFFFFF', 0.98);
  ctx.restore();
  // The preacher steps in front of the type
  if (cut) drawSpeakerCutout(ctx, frame, cut, undefined, false);
  let px = x;
  px += floatingPill(env, px, top - 8.4 * u, c.churchName, true, 0, true) + 1.2 * u;
  if (c.subtitle || c.details) floatingPill(env, Math.min(px, W - 30 * u), top - 8.4 * u, c.subtitle || c.details, false, 1);
}

// ── Widget (dark card with coloured tab, notched card) ───────────────────────

function widgetFull(env: PackEnv, c: TitleContent) {
  const { ctx, design, W, H, V, u } = env;
  packFullscreenBackground(env);
  const cw = V ? W * 0.86 : 70 * u;
  const pad = 5 * u;
  const tf = fitWrapped(ctx, c.title, 700, 'DM Sans', (V ? 8 : 7) * u, 3 * u, cw - pad * 2 - 6 * u, 3);
  const subPx = 3 * u;
  const ch = pad * 2 + tf.px * 1.08 * tf.lines.length + (c.subtitle ? subPx * 2.2 : 0) + 9 * u;
  const cx = (W - cw) / 2;
  const cy = (H - ch) / 2 + 2 * u + rise(env, 4);
  const notch = 11 * u;
  // Coloured tab peeking above the card
  const tabText = c.churchName.toUpperCase();
  ctx.font = font(700, 2.2 * u, 'DM Sans');
  const tabW = ctx.measureText(tabText).width + 5 * u;
  const tabH = 8 * u;
  if (tabText) {
    drawRoundedRectPath(ctx, cx, cy - 5 * u, tabW, tabH, 2.4 * u);
    ctx.fillStyle = design.color;
    ctx.fill();
  }
  fillTextAt(ctx, tabText, cx + 2.5 * u, cy - 1.6 * u, font(700, 2.2 * u, 'DM Sans'), inkOn(design.color));
  notchedRectPath(ctx, cx, cy, cw, ch, 3.6 * u, notch, notch, 'tr');
  ctx.fillStyle = '#1C1D22';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = Math.max(1, 0.12 * u);
  ctx.stroke();
  // Arrow button sits in the notch
  drawArrowCircle(ctx, cx + cw - notch / 2 + 0.6 * u, cy + notch / 2 - 0.6 * u, notch * 0.38, design.color, inkOn(design.color));
  let ty = cy + pad + 1 * u;
  revealX(ctx, { x: cx, y: ty - 2 * u, w: cw - notch, h: tf.px * 1.1 * tf.lines.length + 4 * u }, stagger(env, 2, 0.1, 0.7), () => {
    ty += drawLines(ctx, tf.lines, cx + pad, ty, tf.px, tf.font, '#FFFFFF', 1.08);
  });
  if (c.subtitle) fillTextAt(ctx, c.subtitle, cx + pad, ty + subPx * 1.6, font(400, subPx, 'DM Sans'), '#9A9CA6');
  // Chips row
  let chipX = cx + pad;
  const chipY = cy + ch - pad - 4.8 * u;
  for (const [i, chip] of [c.details, c.speakerName].filter(Boolean).entries()) {
    ctx.save();
    ctx.globalAlpha *= stagger(env, 4 + i);
    chipX += drawPill(ctx, chipX, chipY, chip, { fill: '#2A2B31', color: '#E7E8EC', font: font(500, 2.2 * u, 'DM Sans'), padX: 2 * u, h: 4.8 * u }) + 1.2 * u;
    ctx.restore();
  }
  void V;
}

function widgetLower(env: PackEnv, c: TitleContent) {
  const { ctx, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 96 * u);
  const pad = 3 * u;
  const tf = fitWrapped(ctx, c.title, 700, 'DM Sans', 4.6 * u, 2.4 * u, maxW - pad * 2 - 4 * u, 2);
  ctx.font = tf.font;
  const textW = Math.max(...tf.lines.map((l) => ctx.measureText(l).width), 26 * u);
  const w = Math.min(maxW, textW + pad * 2 + 6 * u);
  const subPx = 2.4 * u;
  const h = pad * 2 + tf.px * 1.08 * tf.lines.length + (c.subtitle ? subPx * 1.9 : 0);
  const y = bottom - h + rise(env, 3);
  ctx.save();
  ctx.globalAlpha *= env.enter;
  const tabText = c.churchName.toUpperCase();
  ctx.font = font(700, 1.9 * u, 'DM Sans');
  const tabW = ctx.measureText(tabText).width + 4 * u;
  if (tabText) {
    drawRoundedRectPath(ctx, x, y - 4.2 * u, tabW, 7 * u, 2 * u);
    ctx.fillStyle = design.color;
    ctx.fill();
  }
  fillTextAt(ctx, tabText, x + 2 * u, y - 1.4 * u, font(700, 1.9 * u, 'DM Sans'), inkOn(design.color));
  drawRoundedRectPath(ctx, x, y, w, h, 3 * u);
  ctx.fillStyle = '#1C1D22';
  ctx.fill();
  const used = drawLines(ctx, tf.lines, x + pad, y + pad, tf.px, tf.font, '#FFFFFF', 1.08);
  if (c.subtitle) fillTextAt(ctx, c.subtitle, x + pad, y + pad + used + subPx * 1.2, font(400, subPx, 'DM Sans'), '#9A9CA6');
  ctx.beginPath();
  ctx.arc(x + w - pad - 0.6 * u, y + pad + 0.6 * u, 0.9 * u, 0, Math.PI * 2);
  ctx.fillStyle = design.color;
  ctx.fill();
  ctx.restore();
}

// ── Word pills ────────────────────────────────────────────────────────────────

interface PillWord {
  text: string;
  kind: 'fill' | 'outline' | 'accent' | 'avatar';
}

function pillWords(text: string, withAvatar: boolean): PillWord[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: PillWord[] = [];
  const kinds: PillWord['kind'][] = ['fill', 'outline', 'accent', 'outline'];
  words.forEach((w, i) => {
    out.push({ text: w, kind: kinds[i % kinds.length] });
    if (withAvatar && i === 0 && words.length > 1) out.push({ text: '', kind: 'avatar' });
  });
  return out;
}

/** Lays word pills into centred/left lines and draws them with a pop-in. Returns the block height. */
function drawPillFlow(
  env: PackEnv,
  words: PillWord[],
  avatar: AvatarSource,
  x: number,
  top: number,
  maxW: number,
  px: number,
  align: 'left' | 'center',
  badge: boolean,
): number {
  const { ctx, frame, snap, design, u } = env;
  const h = px * 1.45;
  const gap = px * 0.22;
  const f = font(700, px, 'DM Sans');
  ctx.font = f;
  const sized = words.map((w) => ({ ...w, w: w.kind === 'avatar' ? h * 1.5 : ctx.measureText(w.text).width + px * 0.9 }));
  const lines: Array<typeof sized> = [];
  let cur: typeof sized = [];
  let curW = 0;
  for (const s of sized) {
    const next = cur.length ? curW + gap + s.w : s.w;
    if (cur.length && next > maxW) {
      lines.push(cur);
      cur = [];
      curW = 0;
    }
    curW = cur.length ? curW + gap + s.w : s.w;
    cur.push(s);
  }
  if (cur.length) lines.push(cur);
  let idx = 0;
  lines.forEach((line, li) => {
    const lw = line.reduce((a, s, i) => a + s.w + (i ? gap : 0), 0) + (badge && li === lines.length - 1 ? h + gap : 0);
    let px0 = align === 'center' ? x + (maxW - lw) / 2 : x;
    const y = top + li * (h + gap);
    for (const s of line) {
      const p = easeOutBack(clamp((env.t - 0.15 - idx * 0.07) / 0.4), 1.5);
      idx++;
      if (p > 0.01) {
        ctx.save();
        ctx.translate(px0 + s.w / 2, y + h / 2);
        ctx.scale(p, p);
        ctx.translate(-s.w / 2, -h / 2);
        if (s.kind === 'avatar') {
          drawRoundedRectPath(ctx, 0, 0, s.w, h, h / 2);
          ctx.fillStyle = design.color;
          ctx.fill();
          drawAvatarCircle(ctx, frame, snap, avatar, h / 2, h / 2, h / 2 - 0.4 * u, { bg: shadeHex(design.color, -0.2), ink: '#FFFFFF' });
          drawAvatarCircle(ctx, frame, null, { ...avatar, mode: 'initials', name: '✦' }, s.w - h / 2, h / 2, h / 2 - 0.4 * u, { bg: '#FFD24A', ink: '#111111' });
        } else {
          drawRoundedRectPath(ctx, 0, 0, s.w, h, h / 2);
          if (s.kind === 'outline') {
            // White fill so the word reads over dark video too
            ctx.fillStyle = '#FFFFFF';
            ctx.fill();
            ctx.strokeStyle = '#111111';
            ctx.lineWidth = Math.max(1.5, px * 0.06);
            ctx.stroke();
          } else {
            ctx.fillStyle = s.kind === 'accent' ? design.color : '#111111';
            ctx.fill();
          }
          const ink = s.kind === 'outline' ? '#111111' : s.kind === 'accent' ? inkOn(design.color) : '#FFFFFF';
          fillTextAt(ctx, s.text, px * 0.45, h / 2 + px * 0.36, f, ink);
        }
        ctx.restore();
      }
      px0 += s.w + gap;
    }
    if (badge && li === lines.length - 1) {
      const p = easeOutBack(clamp((env.t - 0.2 - idx * 0.07) / 0.4), 1.6);
      if (p > 0.01) {
        ctx.save();
        ctx.translate(px0 + h / 2, y + h / 2);
        ctx.scale(p, p);
        drawCheckBadge(ctx, 0, 0, h * 0.48, '#2F7BFF', '#FFFFFF');
        ctx.restore();
      }
    }
  });
  return lines.length * (h + gap) - gap;
}

function pillsFull(env: PackEnv, c: TitleContent) {
  const { ctx, W, H, V, u } = env;
  packFullscreenBackground(env);
  const ink = '#111111';
  fillTextAt(ctx, c.churchName, W / 2, V ? H * 0.16 : 10 * u, font(500, 2.6 * u, 'DM Sans'), withAlpha(ink, 0.7), 'center');
  const maxW = V ? W * 0.88 : W * 0.78;
  const words = pillWords(c.title, true);
  let px = (V ? 7 : 7.4) * u;
  // Shrink until it fits in ~3 lines
  for (let k = 0; k < 12; k++) {
    ctx.font = font(700, px, 'DM Sans');
    const total = words.reduce((a, w) => a + (w.kind === 'avatar' ? px * 2.2 : ctx.measureText(w.text).width + px * 1.1), 0);
    if (total / maxW <= 2.6) break;
    px *= 0.92;
  }
  const estLines = Math.ceil(words.reduce((a, w) => a + (w.kind === 'avatar' ? px * 2.2 : (ctx.measureText(w.text).width + px * 1.1)), 0) / maxW);
  const blockH = estLines * px * 1.67;
  const top = (H - blockH) / 2 - (c.subtitle ? 3 * u : 0);
  const used = drawPillFlow(env, words, c.avatar, (W - maxW) / 2, top, maxW, px, 'center', true);
  if (c.subtitle) {
    ctx.save();
    ctx.globalAlpha *= stagger(env, 6);
    fillTextAt(ctx, c.subtitle, W / 2, top + used + 6 * u, font(400, 3 * u, 'DM Sans'), withAlpha(ink, 0.75), 'center');
    ctx.restore();
  }
  if (c.details) fillTextAt(ctx, c.details, W / 2, H - (V ? H * 0.1 : 7 * u), font(500, 2.4 * u, 'DM Sans'), withAlpha(ink, 0.6), 'center');
}

function pillsLower(env: PackEnv, c: TitleContent) {
  const { ctx, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 100 * u);
  const px = 3.8 * u;
  const words = pillWords(c.title, true);
  ctx.font = font(700, px, 'DM Sans');
  const total = words.reduce((a, w) => a + (w.kind === 'avatar' ? px * 2.2 : ctx.measureText(w.text).width + px * 1.1), 0);
  const lines = Math.max(1, Math.ceil(total / maxW));
  const blockH = lines * px * 1.67;
  const top = bottom - blockH - (c.subtitle ? 4.4 * u : 0);
  drawPillFlow(env, words, c.avatar, x, top, maxW, px, 'left', true);
  if (c.subtitle) {
    const sw = drawPill(ctx, x, bottom - 3.6 * u, c.subtitle, { fill: 'rgba(255,255,255,0.92)', color: '#111111', font: font(500, 2 * u, 'DM Sans'), padX: 1.6 * u, h: 3.6 * u });
    void sw;
  }
}

// ── Broadcast (Maturidade) ───────────────────────────────────────────────────

function dateBlock(env: PackEnv, x: number, y: number, s: number) {
  const { ctx, design } = env;
  const { day, month } = dateParts();
  ctx.fillStyle = design.color;
  ctx.fillRect(x, y, s, s);
  const ink = inkOn(design.color);
  fillTextAt(ctx, day, x + s / 2, y + s * 0.62, font(400, s * 0.5, 'Anton'), ink, 'center');
  fillTextAt(ctx, month, x + s / 2, y + s * 0.86, font(700, s * 0.16, 'DM Sans'), ink, 'center');
}

function broadcastFull(env: PackEnv, c: TitleContent) {
  const { ctx, design, W, H, V, u } = env;
  packFullscreenBackground(env);
  const m = V ? W * 0.06 : 6 * u;
  const s = 11 * u;
  ctx.save();
  ctx.globalAlpha *= stagger(env, 0);
  dateBlock(env, m, m, s);
  drawLiveTag(ctx, m + s + 2 * u, m, 4.6 * u, env.t, design.color);
  fillTextAt(ctx, c.churchName.toUpperCase(), m + s + 2 * u, m + s - 0.6 * u, font(700, 2.4 * u, 'DM Sans'), '#FFFFFF');
  ctx.restore();
  const maxW = W - m * 2;
  const tickH = 5.4 * u;
  const ty = H - tickH - (V ? H * 0.05 : 3 * u);
  // Headline sits below the date block and, with the subtitle bar, above the ticker
  const top = V ? H * 0.3 : Math.max(H * 0.28, m + s + 5 * u);
  const avail = ty - 3 * u - top - (c.subtitle ? 10 * u : 0);
  let tf = fitWrapped(ctx, c.title.toUpperCase(), 400, 'Anton', Math.max(5 * u, Math.min(H * (V ? 0.11 : 0.22), avail / 0.96)), 5 * u, maxW, 3);
  if (tf.px * 0.96 * tf.lines.length > avail) {
    tf = fitWrapped(ctx, c.title.toUpperCase(), 400, 'Anton', Math.max(4 * u, avail / (0.96 * tf.lines.length)), 4 * u, maxW, 3);
  }
  const blockH = tf.px * 0.96 * tf.lines.length;
  tf.lines.forEach((line, i) => {
    const p = stagger(env, 1 + i, 0.1, 0.5);
    revealX(ctx, { x: m, y: top + i * tf.px * 0.96, w: maxW, h: tf.px }, p, () => {
      fillTextAt(ctx, line, m, top + i * tf.px * 0.96 + tf.px * 0.86, tf.font, '#FFFFFF');
    });
  });
  if (c.subtitle) {
    const sp = stagger(env, 5, 0.08, 0.5);
    const barY = top + blockH + 3 * u;
    ctx.font = font(700, 3.2 * u, 'DM Sans');
    const bw = Math.min(maxW, ctx.measureText(c.subtitle.toUpperCase()).width + 5 * u);
    revealX(ctx, { x: m, y: barY, w: bw, h: 7 * u }, sp, () => {
      ctx.fillStyle = design.color;
      ctx.fillRect(m, barY, bw, 7 * u);
      fillTextAt(ctx, c.subtitle.toUpperCase(), m + 2.5 * u, barY + 4.7 * u, font(700, 3.2 * u, 'DM Sans'), inkOn(design.color));
    });
  }
  // Ticker (left out when every slot is empty or hidden)
  const tickItems = [c.details, c.speakerName, c.churchName].filter(Boolean);
  if (!tickItems.length) return;
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(0, ty, W, tickH);
  const tick = tickItems.join('   ●   ').toUpperCase() + '   ●   ';
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, ty, W, tickH);
  ctx.clip();
  const f = font(500, 2.3 * u, 'DM Sans');
  ctx.font = f;
  const tw = Math.max(10, ctx.measureText(tick).width);
  const off = (env.t * 8 * u) % tw;
  for (let xx = -off; xx < W; xx += tw) fillTextAt(ctx, tick, xx, ty + tickH * 0.64, f, 'rgba(255,255,255,0.85)');
  ctx.restore();
}

function broadcastLower(env: PackEnv, c: TitleContent) {
  const { ctx, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 120 * u);
  const s = 12 * u;
  const tf = fitWrapped(ctx, c.title.toUpperCase(), 400, 'Anton', 6.4 * u, 3 * u, maxW - s - 6 * u, 1);
  ctx.font = tf.font;
  const tw = ctx.measureText(tf.lines[0] ?? '').width;
  const barW = Math.min(maxW - s, tw + 6 * u);
  const barH = s * 0.62;
  const y = bottom - s;
  ctx.save();
  ctx.globalAlpha *= stagger(env, 0);
  dateBlock(env, x, y, s);
  ctx.restore();
  revealX(ctx, { x: x + s, y, w: barW, h: s }, stagger(env, 1, 0.1, 0.55), () => {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(x + s, y, barW, barH);
    fillTextAt(ctx, tf.lines[0] ?? '', x + s + 3 * u, y + barH * 0.5 + tf.px * 0.36, tf.font, '#0D0D0F');
    const sub = (c.subtitle || c.churchName).toUpperCase();
    ctx.font = font(700, 2.2 * u, 'DM Sans');
    const sw = Math.min(barW, ctx.measureText(sub).width + 6 * u);
    ctx.fillStyle = '#0D0D0F';
    if (sub) ctx.fillRect(x + s, y + barH, sw, s - barH);
    fillTextAt(ctx, sub, x + s + 3 * u, y + barH + (s - barH) * 0.66, font(700, 2.2 * u, 'DM Sans'), '#FFFFFF');
  });
  drawLiveTag(ctx, x, y - 6 * u, 4.4 * u, env.t, design.color);
}

