import { drawRoundedRectPath } from '../../textEffects';
import { isLightColor, shadeHex, withAlpha } from '../../overlayDesign';
import { drawPill, drawRich, fillTextAt, fitRich, fitSingleLine, fitWrapped, font, type AvatarSource, type RichLayout, type RichSpec } from '../overlayKit';
import { lowerThirdFrame, packFullscreenBackground, rise, type PackEnv } from '../packCommon';
import type { EditorialAnim, EditorialContent } from '../editorialOverlay';
import type { TitleContent } from '../packTitle';
import type { SpeakerContent } from '../packSpeaker';
import { editorialAvatar, faded, hasRealPicture, pictureIn, roundPath, stagger, twoLines, type Rect, type ThemeKit } from './shared';
import { clamp, easeOutCubic } from '../../easing';

/**
 * Spotlight — the "WHAT DID WE JUST WATCH??" poster: huge condensed caps in a hot colour on a deep
 * field of the same hue, a rounded horizontal slot showing the preacher between the lines, a pill
 * handle bottom-left and an attribution bottom-right.
 */

interface Field {
  hot: string;
  ink: string;
  deep: string;
}

function field(env: PackEnv): Field {
  const rep = packFullscreenBackground(env);
  const light = isLightColor(rep);
  return {
    hot: light ? shadeHex(env.design.color, -0.3) : env.design.color,
    ink: light ? '#1A0710' : '#FFFFFF',
    deep: rep,
  };
}

const margin = (env: PackEnv) => (env.V ? env.W * 0.07 : 5.5 * env.u);

/**
 * The rounded picture slot; grows open from the middle. Without a picture it becomes a solid band
 * carrying `caption`; with one, the caption rides on a small pill over its bottom edge.
 */
function slot(env: PackEnv, r: Rect, avatar: AvatarSource | null, caption: string, f: Field, delay = 0.25) {
  const { ctx, u } = env;
  const p = easeOutCubic(clamp((env.t - delay) / 0.55));
  if (p <= 0.01) return;
  const w = r.w * (0.15 + 0.85 * p);
  const rr = { x: r.x + (r.w - w) / 2, y: r.y, w, h: r.h };
  const path = roundPath(rr, rr.h / 2);
  const text = caption.toUpperCase();
  const picture = Boolean(avatar && hasRealPicture(env, avatar));
  if (!picture && !text) {
    // Nothing to put in the slot: a short accent rule instead of an empty pill
    const lw = w * 0.36;
    const lh = Math.max(2, r.h * 0.12);
    ctx.fillStyle = f.hot;
    roundPath({ x: r.x + (r.w - lw) / 2, y: r.y + (r.h - lh) / 2, w: lw, h: lh }, lh / 2)(ctx);
    ctx.fill();
    return;
  }
  if (picture) {
    pictureIn(env, avatar!, rr, shadeHex(f.hot, -0.5), '#FFFFFF', path);
    path(ctx);
    ctx.strokeStyle = f.hot;
    ctx.lineWidth = Math.max(1.5, 0.32 * u);
    ctx.stroke();
  } else {
    path(ctx);
    ctx.fillStyle = f.hot;
    ctx.fill();
  }
  if (!text) return;
  faded(ctx, clamp((p - 0.6) / 0.4), () => {
    if (picture) {
      const px = Math.max(1.6 * u, rr.h * 0.16);
      const fpx = fitSingleLine(ctx, text, 700, 'DM Sans', px, rr.w * 0.8 - px * 2);
      ctx.font = font(700, fpx, 'DM Sans');
      const pw = ctx.measureText(text).width + px * 2;
      const ph = px * 2.2;
      drawPill(ctx, rr.x + (rr.w - pw) / 2, rr.y + rr.h - ph / 2, text, { fill: f.hot, color: f.deep, font: font(700, fpx, 'DM Sans'), padX: px, h: ph });
    } else {
      const px = fitSingleLine(ctx, text, 700, 'DM Sans', rr.h * 0.42, rr.w * 0.84);
      fillTextAt(ctx, text, rr.x + rr.w / 2, rr.y + rr.h / 2 + px * 0.36, font(700, px, 'DM Sans'), f.deep, 'center');
    }
  });
}

/** Outlined pill handle bottom-left and attribution bottom-right. */
function footer(env: PackEnv, f: Field, handle: string, attribution: string) {
  const { ctx, W, H, V, u } = env;
  const m = margin(env);
  const px = (V ? 2.8 : 2.3) * u;
  const h = px * 2.4;
  const y = H - (V ? H * 0.07 : 5 * u) - h;
  faded(ctx, stagger(env, 5), () => {
    if (handle) drawPill(ctx, m, y, handle, { stroke: f.hot, color: f.ink, font: font(600, px, 'DM Sans'), padX: px * 1.1, h });
    if (attribution) {
      const apx = fitSingleLine(ctx, attribution, 500, 'DM Sans', px, W * 0.45);
      fillTextAt(ctx, attribution, W - m, y + h * 0.66, font(500, apx, 'DM Sans'), withAlpha(f.ink, 0.85), 'right');
    }
  });
}

/**
 * Caps lines centred, with the slot after the first line. Shrinks until it fits the height.
 */
function capsWithSlot(env: PackEnv, f: Field, lines0: string[] | null, text: string, avatar: AvatarSource | null, ghost: string, top0: number, availH: number) {
  const { ctx, W, H, V, u } = env;
  const m = margin(env);
  const maxW = W - m * 2;
  let px = V ? H * 0.085 : H * 0.2;
  let lines: string[] = [];
  let lh = 0;
  let slotH = 0;
  let total = 0;
  for (let k = 0; k < 14; k++) {
    if (lines0) {
      lines = lines0;
      for (const l of lines) px = Math.min(px, fitSingleLine(ctx, l, 400, 'Anton', px, maxW));
    } else {
      const tf = fitWrapped(ctx, text, 400, 'Anton', px, 3 * u, maxW, 3);
      lines = tf.lines;
      px = tf.px;
    }
    lh = px * 0.94;
    slotH = px * 0.62;
    total = lines.length * lh + slotH + px * 0.24;
    if (total <= availH) break;
    px *= Math.max(0.6, (availH / total) * 0.98);
  }
  ctx.font = font(400, px, 'Anton');
  const widest = Math.max(...lines.map((l) => ctx.measureText(l).width), 10 * u);
  let y = top0 + (availH - total) / 2;
  const drawLine = (l: string, i: number) => {
    const p = stagger(env, i, 0.09, 0.45);
    faded(ctx, p, () => fillTextAt(ctx, l, W / 2, y + px * 0.86 + (1 - p) * 2 * u, font(400, px, 'Anton'), f.hot, 'center'));
    y += lh;
  };
  drawLine(lines[0] ?? '', 0);
  y += px * 0.12;
  slot(env, { x: W / 2 - widest * 0.46, y, w: widest * 0.92, h: slotH }, avatar, ghost, f);
  y += slotH + px * 0.12;
  lines.slice(1).forEach((l, i) => drawLine(l, i + 1));
}

// ── Scripture / quote ─────────────────────────────────────────────────────────

function editorialFull(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, W, H, V, u } = env;
  const f = field(env);
  const m = margin(env);
  const maxW = W - m * 2;
  const spec: RichSpec = {
    fontFor: (_i, px) => font(400, px, 'Anton'),
    colorFor: (i) => (i >= c.emphasisFrom ? f.ink : f.hot),
    lineHeight: 1.04,
  };
  const availH = V ? H * 0.6 : H - 26 * u;
  let layout = fitRich(ctx, c, spec, maxW, availH * 0.76, (V ? 10 : 9) * u, 3 * u);
  const slotH = Math.max(6 * u, layout.px * 0.62);
  const gap = layout.px * 0.14;
  if (layout.height + slotH + gap * 2 > availH) layout = fitRich(ctx, c, spec, maxW, availH - slotH - gap * 2, layout.px, 2.6 * u);
  const total = layout.height + slotH + gap * 2;
  const top = (V ? H * 0.16 : 8 * u) + (availH - total) / 2 + rise(env, 2);
  const widest = Math.max(...layout.lines.map((l) => l.width), 20 * u);
  // First line, the slot, then the rest
  const first: RichLayout = { ...layout, lines: layout.lines.slice(0, 1), height: layout.lineH };
  const rest: RichLayout = { ...layout, lines: layout.lines.slice(1), height: layout.height - layout.lineH };
  drawRich(ctx, first, c, m, top, maxW, 'center', anim, f.ink, withAlpha(f.hot, 0.7));
  slot(env, { x: W / 2 - widest * 0.45, y: top + layout.lineH + gap, w: widest * 0.9, h: slotH }, editorialAvatar(env), c.reference, f);
  if (rest.lines.length) drawRich(ctx, rest, c, m, top + layout.lineH + slotH + gap * 2, maxW, 'center', anim, f.ink, withAlpha(f.hot, 0.7));
  // Reference over the top
  faded(ctx, stagger(env, 0), () => {
    const px = (V ? 3 : 2.4) * u;
    fillTextAt(ctx, c.eyebrow.toUpperCase(), W / 2, V ? H * 0.1 : 6 * u, font(700, px, 'DM Sans'), f.hot, 'center');
  });
  footer(env, f, c.tag, c.pageLabel ?? '');
}

function editorialLower(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 118 * u);
  const deep = shadeHex(design.color, -0.72);
  const pad = 3 * u;
  const spec: RichSpec = {
    fontFor: (_i, px) => font(400, px, 'Anton'),
    colorFor: (i) => (i >= c.emphasisFrom ? '#FFFFFF' : design.color),
    lineHeight: 1.06,
  };
  const layout = fitRich(ctx, c, spec, maxW - pad * 2, 15 * u, 4.4 * u, 2.4 * u);
  const textW = Math.max(...layout.lines.map((l) => l.width), 30 * u);
  const w = Math.min(maxW, textW + pad * 2);
  const h = layout.height + pad * 2;
  const y = bottom - h + rise(env, 3);
  faded(ctx, env.enter, () => {
    drawRoundedRectPath(ctx, x, y, w, h, 2.4 * u);
    ctx.fillStyle = deep;
    ctx.fill();
    drawRich(ctx, layout, c, x + pad, y + pad, w - pad * 2, 'left', anim, '#FFFFFF', withAlpha(design.color, 0.7));
    const px = 2.1 * u;
    const ph = px * 2.4;
    const pw = drawPill(ctx, x, y - ph - 1.2 * u, c.reference, { fill: deep, stroke: design.color, color: '#FFFFFF', font: font(600, px, 'DM Sans'), padX: px, h: ph });
    fillTextAt(ctx, c.pageLabel ? `${c.tag} · ${c.pageLabel}` : c.tag, x + pw + 1.4 * u, y - 1.2 * u - ph * 0.34, font(500, px, 'DM Sans'), '#FFFFFF');
  });
}

// ── Titles ────────────────────────────────────────────────────────────────────

function titleFull(env: PackEnv, c: TitleContent) {
  const { ctx, W, H, V, u } = env;
  const f = field(env);
  faded(ctx, stagger(env, 0), () =>
    fillTextAt(ctx, c.churchName.toUpperCase(), W / 2, V ? H * 0.1 : 6 * u, font(700, (V ? 3 : 2.4) * u, 'DM Sans'), f.hot, 'center'),
  );
  const title = c.title.toUpperCase();
  const words = title.split(/\s+/).filter(Boolean);
  const top = V ? H * 0.14 : 9 * u;
  const availH = V ? H * 0.68 : H - 22 * u;
  capsWithSlot(env, f, words.length <= 4 ? twoLines(title) : null, title, c.avatar, c.subtitle || c.details, top, availH);
  footer(env, f, c.speakerName, c.subtitle ? c.details : '');
}

function titleLower(env: PackEnv, c: TitleContent) {
  lowerCard(env, c.title.toUpperCase(), c.subtitle || c.churchName, c.details, c.avatar);
}

// ── Now ministering ───────────────────────────────────────────────────────────

function speakerFull(env: PackEnv, c: SpeakerContent) {
  const { ctx, W, H, V, u } = env;
  const f = field(env);
  faded(ctx, stagger(env, 0), () =>
    fillTextAt(ctx, c.label.toUpperCase(), W / 2, V ? H * 0.1 : 6 * u, font(700, (V ? 3 : 2.4) * u, 'DM Sans'), f.hot, 'center'),
  );
  const name = c.name.toUpperCase();
  const top = V ? H * 0.14 : 9 * u;
  const availH = V ? H * 0.68 : H - 22 * u;
  capsWithSlot(env, f, twoLines(name), name, c.avatar, c.role || c.churchName, top, availH);
  footer(env, f, c.churchName, c.details ?? '');
}

function speakerLower(env: PackEnv, c: SpeakerContent) {
  lowerCard(env, c.name.toUpperCase(), c.role || c.churchName, c.label, c.avatar);
}

/** Deep card: slot picture on the left, caps line, small line under; pill handle above. */
function lowerCard(env: PackEnv, main: string, sub: string, handle: string, avatar: AvatarSource) {
  const { ctx, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 104 * u);
  const deep = shadeHex(design.color, -0.72);
  const f: Field = { hot: design.color, ink: '#FFFFFF', deep };
  const pad = 2.8 * u;
  const h = 15 * u;
  // The picture slot only when there is a picture to show
  const sw = hasRealPicture(env, avatar) ? 15 * u : 0;
  const sh = 6.4 * u;
  const gapX = sw ? pad : 0;
  const textMax = maxW - sw - gapX - pad * 2;
  const px = fitSingleLine(ctx, main, 400, 'Anton', 6.4 * u, textMax);
  ctx.font = font(400, px, 'Anton');
  const w = Math.min(maxW, sw + gapX + pad * 2 + Math.max(ctx.measureText(main).width, 24 * u));
  const y = bottom - h + rise(env, 3);
  faded(ctx, env.enter, () => {
    drawRoundedRectPath(ctx, x, y, w, h, 2.4 * u);
    ctx.fillStyle = deep;
    ctx.fill();
    if (sw) slot(env, { x: x + pad, y: y + (h - sh) / 2, w: sw, h: sh }, avatar, '', f, 0.2);
    const tx = x + pad + gapX + sw;
    fillTextAt(ctx, main, tx, y + h * 0.56, font(400, px, 'Anton'), design.color);
    if (sub) {
      const spx = fitSingleLine(ctx, sub, 500, 'DM Sans', 2.3 * u, w - (tx - x) - pad);
      fillTextAt(ctx, sub, tx, y + h * 0.8, font(500, spx, 'DM Sans'), 'rgba(255,255,255,0.85)');
    }
  });
  if (handle) {
    faded(ctx, stagger(env, 3), () => {
      const hp = 2 * u;
      drawPill(ctx, x, y - hp * 2.4 - 1.2 * u, handle, { fill: deep, stroke: design.color, color: '#FFFFFF', font: font(600, hp, 'DM Sans'), padX: hp, h: hp * 2.4 });
    });
  }
}

export const spotlight: ThemeKit = { editorialFull, editorialLower, titleFull, titleLower, speakerFull, speakerLower };
