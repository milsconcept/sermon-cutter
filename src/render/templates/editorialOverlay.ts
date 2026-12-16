import type { Canvas2DContext, FrameContext } from '../types';
import { easeOutCubic, easeOutQuint } from '../easing';
import { drawRoundedRectPath, type TimedRenderWord } from '../textEffects';
import {
  ghostFill,
  isLightColor,
  mixHex,
  relativeLuminance,
  representativeColor,
  shadeHex,
  withAlpha,
  type ResolvedOverlayDesign,
} from '../overlayDesign';
import {
  drawArrowCircle,
  drawAsterisk,
  drawCross,
  drawHalftone,
  drawPill,
  drawRich,
  fillTextAt,
  fitRich,
  fitSingleLine,
  font,
  paintFullscreenBackground,
  paintSurface,
  popSquares,
  surfaceBackground,
  units,
  withReveal,
  withLowerThirdAdjust,
} from './overlayKit';
import { drawPackEditorial } from './packEditorial';
import { makePackEnv } from './packCommon';
import { themeKitFor } from './themes';
import { getCustomTheme } from '../customThemeRegistry';

/**
 * Modern editorial scripture / quote cards: Ember, Lecture, Poster and Bold editorial,
 * each in a full-screen and a lower-third layout. Shared by preview and export via renderFrame.
 */

export interface EditorialContent {
  family: 'scripture' | 'quote';
  /** Body words with reveal / speech timing. */
  words: TimedRenderWord[];
  /** Index of the first emphasised word (styled differently per look); words.length = none. */
  emphasisFrom: number;
  /** Word indexes that are inline verse numbers (drawn small and raised). */
  verseNumberIdx: Set<number>;
  /** reveal: words appear as spoken; sync: all shown, spoken words lit; static: all shown. */
  highlight: 'reveal' | 'sync' | 'static';
  reference: string;
  tag: string;
  /** Short big faded mark: "3:16" or a quote glyph. */
  ghost: string;
  /** Big faded word for Poster: book name or key word. */
  ghostWord: string;
  eyebrow: string;
  indexLabel: string;
  pageLabel?: string;
}

export interface EditorialAnim {
  /** Seconds since the clip started. */
  t: number;
  /** Overall envelope alpha (fade in/out). */
  alpha: number;
  /** Raw entrance progress 0→1. */
  inP: number;
  /** 1 while holding, falls to 0 across the exit. */
  outP: number;
  /** Text gate 0→1 (respects text delay / text-in duration). */
  textAlpha: number;
  /** Timeline time in seconds, for word timing. */
  now: number;
}



// ── Ember ─────────────────────────────────────────────────────────────────────

function drawEmber(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  c: EditorialContent,
  anim: EditorialAnim,
) {
  const { W, H, V, u } = units(frame);
  const enter = easeOutQuint(anim.inP);

  if (design.layout === 'fullscreen') {
    const rep = paintFullscreenBackground(ctx, frame, design);
    const light = isLightColor(rep);
    const ink = light ? shadeHex(design.color, -0.62) : '#FFEBD1';
    const accent = light ? design.color : '#FFD27A';

    // Giant faded number
    const ghostPx = fitSingleLine(ctx, c.ghost, 500, 'Syne', (V ? 34 : 30) * u, V ? W * 0.92 : W * 0.4);
    ctx.font = font(500, ghostPx, 'Syne');
    const gw = ctx.measureText(c.ghost).width;
    const drift = Math.min(3 * u, anim.t * 0.22 * u);
    fillTextAt(
      ctx,
      c.ghost,
      W - 1.5 * u - gw + (1 - enter) * 8 * u - drift,
      V ? H * 0.08 + ghostPx * 0.8 : 6 * u + ghostPx * 0.8,
      font(500, ghostPx, 'Syne'),
      ghostFill(rep),
    );

    // Church label
    const labelPx = 3.2 * u;
    drawAsterisk(ctx, 7 * u + labelPx * 0.45, 7 * u + labelPx * 0.45, labelPx * 0.48, ink);
    fillTextAt(ctx, frame.brand.churchName, 7 * u + labelPx * 1.4, 7 * u + labelPx * 0.8, font(500, labelPx, 'Syne'), ink);
    if (c.pageLabel) {
      fillTextAt(ctx, c.pageLabel, W - 7 * u, 7 * u + labelPx * 0.8, font(500, labelPx, 'Syne'), withAlpha(ink, 0.7), 'right');
    }

    // Body
    const box = V
      ? { x: W * 0.07, top: H * 0.34, w: W * 0.86, maxH: H * 0.44 }
      : { x: 7 * u, top: 17 * u, w: 52 * u, maxH: H - 34 * u };
    const layout = fitRich(
      ctx,
      c,
      {
        fontFor: (i, px) =>
          i === -2 ? font(700, px, 'Syne') : font(i >= c.emphasisFrom ? 700 : 400, px, 'Syne'),
        colorFor: () => ink,
        lineHeight: 1.12,
      },
      box.w,
      box.maxH,
      (V ? 7 : 6.2) * u,
      2.4 * u,
    );
    ctx.save();
    ctx.translate(0, (1 - enter) * 2 * u);
    drawRich(ctx, layout, c, box.x, box.top, box.w, 'left', anim, accent, accent);
    ctx.restore();

    // Reference pill with arrow
    const pillH = 7.4 * u;
    const pillY = H - 7 * u - pillH + (1 - easeOutCubic(anim.inP)) * 3 * u;
    const refFont = font(500, 3.4 * u, 'Syne');
    ctx.font = refFont;
    const textW = ctx.measureText(c.reference).width;
    const pillW = 3 * u + textW + 2 * u + pillH - 2 * u + 1 * u;
    drawRoundedRectPath(ctx, 7 * u, pillY, pillW, pillH, pillH / 2);
    ctx.strokeStyle = withAlpha(ink, 0.6);
    ctx.lineWidth = Math.max(1, 0.15 * u);
    ctx.stroke();
    fillTextAt(ctx, c.reference, 10 * u, pillY + pillH / 2 + 1.2 * u, refFont, ink);
    drawArrowCircle(ctx, 7 * u + pillW - pillH / 2, pillY + pillH / 2, pillH / 2 - 1 * u, accent, light ? '#FFFFFF' : shadeHex(design.color, -0.3));
    return;
  }

  // Lower third: coloured block with the big number + cream panel with the text
  const barX = V ? W * 0.05 : 5 * u;
  const barW = V ? W * 0.9 : W - 10 * u;
  const blockW = V ? barW * 0.26 : 24 * u;
  const panelPad = 4 * u;
  const refPx = 3.2 * u;
  const panelInk = shadeHex(design.color, -0.62);
  const layout = fitRich(
    ctx,
    c,
    {
      fontFor: (i, px) =>
        i === -2 ? font(700, px, 'Syne') : font(i >= c.emphasisFrom ? 700 : 500, px, 'Syne'),
      colorFor: () => panelInk,
      lineHeight: 1.2,
    },
    barW - blockW - panelPad * 2,
    V ? 30 * u : 20 * u,
    3.8 * u,
    2.2 * u,
  );
  const barH = Math.max(21 * u, 3 * u + refPx * 1.3 + 1 * u + layout.height + 3 * u);
  const barY = H - (V ? H * 0.12 : 6 * u) - barH + (1 - enter) * 2 * u;
  const radius = 3 * u;
  const barClip = (cx: Canvas2DContext) => drawRoundedRectPath(cx, barX, barY, barW, barH, radius);

  withReveal(ctx, { x: barX, y: barY, w: barW, h: barH }, enter, () => {
    ctx.save();
    barClip(ctx);
    ctx.clip();
    ctx.fillStyle = '#FFF8F0';
    ctx.fillRect(barX, barY, barW, barH);
    ctx.restore();
    const blockRep = paintSurface(ctx, frame, design, { x: barX, y: barY, w: blockW, h: barH }, (cx) => {
      barClip(cx);
      cx.clip();
      cx.beginPath();
      cx.rect(barX, barY, blockW, barH);
    });
    const blockInk = isLightColor(blockRep) ? shadeHex(design.color, -0.6) : '#FFE3C2';
    const gPx = fitSingleLine(ctx, c.ghost, 700, 'Syne', 8 * u, blockW * 0.78);
    fillTextAt(ctx, c.ghost, barX + blockW / 2, barY + barH / 2 + gPx * 0.36, font(700, gPx, 'Syne'), blockInk, 'center');

    const tx = barX + blockW + panelPad;
    const refTop = barY + (barH - (refPx * 1.3 + 1 * u + layout.height)) / 2;
    fillTextAt(ctx, c.pageLabel ? `${c.reference}  ·  ${c.pageLabel}` : c.reference, tx, refTop + refPx, font(700, refPx, 'Syne'), design.color);
    drawRich(ctx, layout, c, tx, refTop + refPx * 1.3 + 1 * u, barW - blockW - panelPad * 2, 'left', anim, design.color, design.color);
  });
}

// ── Lecture ───────────────────────────────────────────────────────────────────

function drawLecture(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  c: EditorialContent,
  anim: EditorialAnim,
) {
  const { W, H, V, u } = units(frame);
  const enter = easeOutQuint(anim.inP);
  const refText = c.family === 'scripture' && c.tag ? `${c.reference}  ·  ${c.tag}` : c.reference;

  if (design.layout === 'fullscreen') {
    paintFullscreenBackground(ctx, frame, design);
    const isMedia = design.background.kind === 'image' || design.background.kind === 'video' || design.background.kind === 'none';
    const panelColor = design.color;
    const ink = isLightColor(panelColor) ? shadeHex(panelColor, -0.72) : '#FFFFFF';
    const sub = mixHex(ink, panelColor, 0.32);
    const panel = V
      ? { x: W * 0.06, y: H * 0.08, w: W * 0.88, h: H * 0.6 }
      : { x: 4 * u, y: 7 * u, w: 68 * u, h: H - 14 * u };
    const slide = -(1 - enter) * 5 * u;

    ctx.save();
    ctx.translate(slide, 0);
    ctx.globalAlpha *= isMedia ? 0.88 : 1;
    drawRoundedRectPath(ctx, panel.x, panel.y, panel.w, panel.h, 4 * u);
    ctx.fillStyle = panelColor;
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(slide, 0);
    const padX = 5 * u;
    const labelPx = 3.1 * u;
    drawCross(ctx, panel.x + padX + labelPx * 0.4, panel.y + 5 * u + labelPx * 0.45, labelPx * 0.95, sub);
    fillTextAt(ctx, frame.brand.churchName, panel.x + padX + labelPx * 1.25, panel.y + 5 * u + labelPx * 0.8, font(700, labelPx, 'DM Sans'), sub);
    if (c.pageLabel) {
      fillTextAt(ctx, c.pageLabel, panel.x + panel.w - padX, panel.y + 5 * u + labelPx * 0.8, font(500, labelPx, 'DM Sans'), sub, 'right');
    }

    const bodyTop = panel.y + 12 * u;
    const pillH = 5 * u;
    const layout = fitRich(
      ctx,
      c,
      {
        fontFor: (i, px) =>
          i === -2
            ? font(700, px, 'DM Sans')
            : i >= c.emphasisFrom
              ? font(500, px * 1.05, 'Playfair Display', true)
              : font(700, px, 'DM Sans'),
        colorFor: () => ink,
        lineHeight: 1.12,
        breakBeforeEmphasis: true,
      },
      panel.w - padX * 2,
      panel.h - 12 * u - pillH - 9 * u,
      (V ? 7.4 : 6.4) * u,
      2.3 * u,
    );
    drawRich(ctx, layout, c, panel.x + padX, bodyTop, panel.w - padX * 2, 'left', anim, mixHex(ink, '#FFD27A', 0.6), sub);

    const pillY = panel.y + panel.h - 5 * u - pillH;
    const pillFont = font(500, 3.2 * u, 'DM Sans');
    const pw = drawPill(ctx, panel.x + padX, pillY, c.eyebrow, {
      stroke: withAlpha(sub, 0.8),
      color: sub,
      font: pillFont,
      padX: 2 * u,
      h: pillH,
    });
    fillTextAt(ctx, refText, panel.x + padX + pw + 2 * u, pillY + pillH / 2 + 1.1 * u, font(500, 3.2 * u, 'DM Sans'), ink);
    ctx.restore();
    return;
  }

  // Lower third: rounded panel with a pill label and mixed-type text
  const panelX = V ? W * 0.05 : 5 * u;
  const panelW = V ? W * 0.9 : 64 * u;
  const pad = 3.5 * u;
  const pillH = 4.6 * u;
  const tmpRep = representativeColor(surfaceBackground(design.background), {
    fallbackColor: design.color,
    styleColor: design.color,
  });
  const ink = isLightColor(tmpRep) ? shadeHex(design.color, -0.72) : '#FFFFFF';
  const sub = mixHex(ink, design.color, 0.3);
  const layout = fitRich(
    ctx,
    c,
    {
      fontFor: (i, px) =>
        i === -2
          ? font(700, px, 'DM Sans')
          : i >= c.emphasisFrom
            ? font(500, px * 1.05, 'Playfair Display', true)
            : font(700, px, 'DM Sans'),
      colorFor: () => ink,
      lineHeight: 1.16,
    },
    panelW - pad * 2,
    V ? 28 * u : 19 * u,
    4.3 * u,
    2.2 * u,
  );
  const panelH = pad + pillH + 1.6 * u + layout.height + pad;
  const panelY = H - (V ? H * 0.12 : 6 * u) - panelH + (1 - enter) * 4 * u;
  const clip = (cx: Canvas2DContext) => drawRoundedRectPath(cx, panelX, panelY, panelW, panelH, 3.5 * u);
  paintSurface(ctx, frame, design, { x: panelX, y: panelY, w: panelW, h: panelH }, clip);

  drawPill(ctx, panelX + pad, panelY + pad, refText, {
    stroke: withAlpha(sub, 0.8),
    color: sub,
    font: font(500, 3 * u, 'DM Sans'),
    padX: 1.8 * u,
    h: pillH,
  });
  if (c.pageLabel) {
    fillTextAt(ctx, c.pageLabel, panelX + panelW - pad, panelY + pad + pillH * 0.7, font(500, 2.8 * u, 'DM Sans'), sub, 'right');
  }
  drawRich(ctx, layout, c, panelX + pad, panelY + pad + pillH + 1.6 * u, panelW - pad * 2, 'left', anim, mixHex(ink, '#FFD27A', 0.6), sub);
}

// ── Poster ────────────────────────────────────────────────────────────────────

function drawPoster(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  c: EditorialContent,
  anim: EditorialAnim,
) {
  const { W, H, V, u } = units(frame);
  const enter = easeOutQuint(anim.inP);

  if (design.layout === 'fullscreen') {
    const rep = paintFullscreenBackground(ctx, frame, design);
    const light = isLightColor(rep);
    const ink = light ? shadeHex(design.color, -0.72) : '#FFFFFF';
    const sub = light ? withAlpha(ink, 0.75) : mixHex('#FFFFFF', design.color, 0.16);
    const dots = light ? 'rgba(0, 0, 0, 0.16)' : 'rgba(255, 255, 255, 0.34)';

    // Giant faded word
    const gPx = fitSingleLine(ctx, c.ghostWord, 400, 'Anton', (V ? 30 : 38) * u, W * 0.98);
    const gScale = 1.08 - 0.08 * enter;
    ctx.save();
    ctx.translate(W / 2, V ? H * 0.12 : 4 * u);
    ctx.scale(gScale, gScale);
    fillTextAt(ctx, c.ghostWord, 0, gPx * 0.92, font(400, gPx, 'Anton'), ghostFill(rep), 'center');
    ctx.restore();

    // Halftone corners
    const htW = V ? W * 0.36 : 22 * u;
    const htH = V ? H * 0.12 : 14 * u;
    drawHalftone(ctx, 0, H - htH, htW, htH, 2.2 * u, dots, 'bottom-left', enter);
    drawHalftone(ctx, W - htW, H - htH, htW, htH, 2.2 * u, dots, 'bottom-right', enter);

    // Corner labels
    const cl = font(500, 3.3 * u, 'Playfair Display', true);
    fillTextAt(ctx, frame.brand.churchName, 6 * u, 5 * u + 2.8 * u, cl, sub);
    if (frame.sermonTitle) fillTextAt(ctx, frame.sermonTitle, W - 6 * u, 5 * u + 2.8 * u, cl, sub, 'right');

    // Body, vertically centred in the free band
    const areaTop = V ? H * 0.28 : 15 * u;
    const areaBottom = V ? H * 0.8 : H - 16 * u;
    const boxX = V ? W * 0.08 : 10 * u;
    const boxW = V ? W * 0.84 : 80 * u;
    const layout = fitRich(
      ctx,
      c,
      {
        fontFor: (_i, px) => font(400, px, 'Anton'),
        colorFor: () => ink,
        lineHeight: 1.04,
      },
      boxW,
      areaBottom - areaTop,
      (V ? 9 : 7.6) * u,
      3 * u,
    );
    const top = areaTop + Math.max(0, (areaBottom - areaTop - layout.height) / 2);
    drawRich(ctx, layout, c, boxX, top, boxW, 'center', anim, light ? design.color : '#FFE08A', sub);

    // Rule + reference
    const refFont = font(500, 3.6 * u, 'Playfair Display', true);
    const refText = c.pageLabel ? `${c.reference}  ·  ${c.pageLabel}` : c.reference;
    ctx.font = refFont;
    const rw = ctx.measureText(refText).width;
    const ruleW = 14 * u * easeOutCubic(anim.inP);
    const total = 14 * u + 2 * u + rw;
    const startX = (W - total) / 2;
    const ry = V ? H * 0.88 : H - 8 * u;
    ctx.fillStyle = sub;
    ctx.fillRect(startX + 14 * u - ruleW, ry - 1.1 * u, ruleW, Math.max(1.5, 0.2 * u));
    fillTextAt(ctx, refText, startX + 16 * u, ry, refFont, ink);
    return;
  }

  // Lower third: full-width bar rising from the bottom
  const textX = V ? 6 * u : 8 * u;
  const refFont = font(500, 3.6 * u, 'Playfair Display', true);
  ctx.font = refFont;
  const refText = c.pageLabel ? `${c.reference}  ·  ${c.pageLabel}` : c.reference;
  const refW = ctx.measureText(refText).width;
  const bodyMaxW = V ? W - textX * 2 : W - textX - refW - 12 * u;
  const tmpRep = representativeColor(surfaceBackground(design.background), {
    fallbackColor: design.color,
    styleColor: design.color,
  });
  const light = isLightColor(tmpRep);
  const ink = light ? shadeHex(design.color, -0.72) : '#FFFFFF';
  const sub = light ? withAlpha(ink, 0.75) : mixHex('#FFFFFF', design.color, 0.16);
  const layout = fitRich(
    ctx,
    c,
    { fontFor: (_i, px) => font(400, px, 'Anton'), colorFor: () => ink, lineHeight: 1.06 },
    bodyMaxW,
    V ? 26 * u : 17 * u,
    4.8 * u,
    2.4 * u,
  );
  const refBand = V ? 6 * u : 0;
  const barH = Math.max(20 * u, layout.height + 6 * u + refBand);
  const barY = H - barH + (1 - enter) * barH;
  paintSurface(ctx, frame, design, { x: 0, y: barY, w: W, h: barH });
  drawHalftone(ctx, 0, barY, 12 * u, barH, 2.2 * u, light ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.34)', 'left', enter);
  const bodyTop = barY + refBand + (barH - refBand - layout.height) / 2;
  drawRich(ctx, layout, c, textX, bodyTop, bodyMaxW, 'left', anim, light ? design.color : '#FFE08A', sub);
  if (V) {
    fillTextAt(ctx, refText, textX, barY + 5 * u, refFont, sub);
  } else {
    fillTextAt(ctx, refText, W - 6 * u, barY + barH / 2 + 1.2 * u, refFont, sub, 'right');
  }
}

// ── Bold editorial ────────────────────────────────────────────────────────────

const CREAM = '#FBEBD8';
const INK_BLACK = '#1C1C1C';

function drawEditorial(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  c: EditorialContent,
  anim: EditorialAnim,
) {
  const { W, H, V, u } = units(frame);
  const enter = easeOutQuint(anim.inP);

  if (design.layout === 'fullscreen') {
    const rep = paintFullscreenBackground(ctx, frame, design);
    const light = isLightColor(rep);
    const ink = light ? INK_BLACK : '#FFFFFF';
    const deep = relativeLuminance(rep) > 0.12 ? shadeHex(rep, -0.78) : design.color;
    const emColor = light ? design.color : deep;
    const labelPx = 3.3 * u;
    const labelFont = font(500, labelPx, 'DM Sans');

    // [001] + eyebrow rule
    const idxW = fillTextAt(ctx, c.indexLabel, 7 * u, 7 * u + labelPx * 0.8, labelFont, light ? design.color : deep);
    const ebX = 7 * u + idxW + 3 * u;
    const ebW = fillTextAt(ctx, c.eyebrow, ebX, 7 * u + labelPx * 0.8, labelFont, ink);
    ctx.fillStyle = ink;
    ctx.fillRect(ebX + ebW + 2 * u, 7 * u + labelPx * 0.45, 16 * u * easeOutCubic(anim.inP), Math.max(1, 0.12 * u));

    // Reference pill top-right
    ctx.font = labelFont;
    const refW = ctx.measureText(c.reference).width + 4 * u;
    drawPill(ctx, W - 6 * u - refW, 6 * u, c.reference, {
      fill: light ? INK_BLACK : CREAM,
      color: light ? '#FFFFFF' : shadeHex(design.color, -0.75),
      font: labelFont,
      padX: 2 * u,
      h: 5 * u,
    });

    // Body
    const box = V
      ? { x: W * 0.07, top: H * 0.24, w: W * 0.86, maxH: H * 0.52 }
      : { x: 7 * u, top: 17 * u, w: 68 * u, maxH: H - 34 * u };
    const fitted = fitRich(
      ctx,
      c,
      {
        fontFor: (i, px) => font(i === -2 ? 700 : 500, px, 'DM Sans'),
        colorFor: (i) => (i >= c.emphasisFrom ? emColor : ink),
        lineHeight: 1.06,
      },
      box.w,
      box.maxH,
      (V ? 8 : 6.8) * u,
      2.4 * u,
    );
    ctx.save();
    ctx.translate((1 - enter) * -3 * u, 0);
    drawRich(ctx, fitted, c, box.x, box.top, box.w, 'left', anim, light ? design.color : CREAM, emColor);
    ctx.restore();

    // Tag pill bottom-left
    const tagW = drawPill(ctx, 7 * u, H - 7 * u - 5 * u, c.tag, {
      fill: light ? design.color : INK_BLACK,
      color: '#FFFFFF',
      font: labelFont,
      padX: 2.2 * u,
      h: 5 * u,
    });
    if (c.pageLabel) {
      fillTextAt(ctx, c.pageLabel, 7 * u + tagW + 2 * u, H - 7 * u - 1.4 * u, labelFont, ink);
    }

    // Pixel squares
    const sq = 6 * u;
    popSquares(
      ctx,
      [
        { x: W - sq, y: H - sq * 3, size: sq, color: light ? design.color : INK_BLACK },
        { x: W - sq * 2, y: H - sq * 2, size: sq, color: light ? design.color : INK_BLACK },
        { x: W - sq, y: H - sq, size: sq, color: light ? INK_BLACK : CREAM },
      ],
      anim.t,
      0.12,
    );
    return;
  }

  // Lower third: colour block with labels + cream panel, square corners
  const barX = V ? W * 0.05 : 5 * u;
  const barW = V ? W * 0.9 : 80 * u;
  const blockW = V ? barW * 0.3 : 20 * u;
  const pad = 3.2 * u;
  const panelInk = shadeHex(design.color, -0.75);
  const layout = fitRich(
    ctx,
    c,
    {
      fontFor: (i, px) => font(i === -2 ? 700 : 500, px, 'DM Sans'),
      colorFor: (i) => (i >= c.emphasisFrom ? shadeHex(design.color, -0.15) : panelInk),
      lineHeight: 1.18,
    },
    barW - blockW - pad * 2,
    V ? 28 * u : 18 * u,
    3.9 * u,
    2.2 * u,
  );
  const barH = Math.max(18 * u, layout.height + pad * 2);
  const barY = H - (V ? H * 0.12 : 6 * u) - barH;

  withReveal(ctx, { x: barX, y: barY, w: barW + 6 * u, h: barH }, enter, () => {
    ctx.fillStyle = CREAM;
    ctx.fillRect(barX + blockW, barY, barW - blockW, barH);
    const blockRep = paintSurface(ctx, frame, design, { x: barX, y: barY, w: blockW, h: barH });
    const blockLight = isLightColor(blockRep);
    const blockDeep = relativeLuminance(blockRep) > 0.12 ? shadeHex(blockRep, -0.78) : CREAM;
    fillTextAt(ctx, c.indexLabel, barX + 2.5 * u, barY + 2.5 * u + 2.6 * u, font(500, 3.2 * u, 'DM Sans'), blockLight ? INK_BLACK : blockDeep);
    const refPx = fitSingleLine(ctx, c.reference, 700, 'DM Sans', 3.6 * u, blockW - 5 * u);
    fillTextAt(ctx, c.reference, barX + 2.5 * u, barY + barH - 2.6 * u, font(700, refPx, 'DM Sans'), blockLight ? INK_BLACK : '#FFFFFF');
    if (c.pageLabel) {
      fillTextAt(ctx, c.pageLabel, barX + barW - pad, barY + barH - 1.6 * u, font(500, 2.6 * u, 'DM Sans'), withAlpha(panelInk, 0.6), 'right');
    }
    drawRich(ctx, layout, c, barX + blockW + pad, barY + (barH - layout.height) / 2, barW - blockW - pad * 2, 'left', anim, design.color, design.color);
  });

  const sq = 4 * u;
  popSquares(
    ctx,
    [
      { x: barX + barW, y: barY - sq, size: sq, color: INK_BLACK },
      { x: barX + barW - sq, y: barY - sq * 2, size: sq, color: design.color },
    ],
    anim.t,
    0.35,
  );
}

// ── Entry point ───────────────────────────────────────────────────────────────

/** Entry point; lower thirds get the user's position / size / width adjustment. */
export function drawEditorialOverlay(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  c: EditorialContent,
  anim: EditorialAnim,
): void {
  withLowerThirdAdjust(ctx, frame, design, (f) => drawEditorialOverlayInner(ctx, f, design, c, anim));
}

function drawEditorialOverlayInner(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  content: EditorialContent,
  anim: EditorialAnim,
): void {
  if (anim.alpha <= 0.005) return;
  ctx.save();
  ctx.globalAlpha *= anim.alpha;
  const customKit = getCustomTheme(design.style) ? themeKitFor(design.style) : undefined;
  if (customKit) {
    const env = makePackEnv(ctx, frame, design, anim);
    (design.layout === 'fullscreen' ? customKit.editorialFull : customKit.editorialLower)(env, content, anim);
    ctx.restore();
    return;
  }
  switch (design.style) {
    case 'ember':
      drawEmber(ctx, frame, design, content, anim);
      break;
    case 'lecture':
      drawLecture(ctx, frame, design, content, anim);
      break;
    case 'poster':
      drawPoster(ctx, frame, design, content, anim);
      break;
    case 'glass':
    case 'cutout':
    case 'widget':
    case 'pills':
    case 'broadcast':
      drawPackEditorial(ctx, frame, design, content, anim);
      break;
    case 'workshop':
    case 'spotlight':
    case 'card':
    case 'frames':
    case 'notify':
    case 'rings': {
      const kit = themeKitFor(design.style)!;
      const env = makePackEnv(ctx, frame, design, anim);
      (design.layout === 'fullscreen' ? kit.editorialFull : kit.editorialLower)(env, content, anim);
      break;
    }
    case 'editorial':
    default:
      drawEditorial(ctx, frame, design, content, anim);
      break;
  }
  ctx.restore();
}

// ── Content helpers used by the scripture and quote templates ─────────────────

/** Where emphasis starts: at a natural break near the middle, else halfway. */
export function emphasisSplitIndex(tokens: string[]): number {
  const n = tokens.length;
  if (n < 4) return n;
  const lo = Math.floor(n * 0.25);
  const hi = Math.ceil(n * 0.75);
  for (let i = lo; i < hi; i++) {
    if (/[,;:—–]$/.test(tokens[i]) || tokens[i] === '-') return i + 1;
  }
  return Math.ceil(n / 2);
}

/** Longest meaningful word, uppercased, for the Poster's giant background word. */
export function keyWordOf(text: string): string {
  const words = text
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}'-]/gu, ''))
    .filter((w) => w.length > 0);
  if (words.length === 0) return 'WORD';
  return words.reduce((best, w) => (w.length > best.length ? w : best), words[0]).toUpperCase();
}
