import { withAlpha } from '../../overlayDesign';
import { drawLines, drawRich, drawSparkle, fillTextAt, fitRich, fitSingleLine, fitWrapped, font, type AvatarSource, type RichSpec } from '../overlayKit';
import { lowerThirdFrame, packFullscreenBackground, richOf, rise, type PackEnv } from '../packCommon';
import type { EditorialAnim, EditorialContent } from '../editorialOverlay';
import type { TitleContent } from '../packTitle';
import type { SpeakerContent } from '../packSpeaker';
import {
  blurredBackdrop,
  deepShade,
  pictureIn,
  revealStart,
  roundPath,
  solidCard,
  stagger,
  tagRow,
  textAnim,
  tintOf,
  withScale,
  type Rect,
  type ThemeKit,
} from './shared';

/**
 * Profile card — the dating-app card reference: a blurred full-bleed picture (or soft colour) with a
 * white rounded card holding a photo, serif words and tag pills (one filled dark, the rest light).
 */

const INK = '#17131F';
const SOFT = '#6C6880';
const SERIF = 'Playfair Display';

function backdrop(env: PackEnv) {
  packFullscreenBackground(env);
  // "None" over video: the dating-card look, a blurred copy of the picture behind the card
  if (env.design.background.kind === 'none') blurredBackdrop(env, 0.12);
}

function tags(env: PackEnv, x: number, y: number, items: Array<string | undefined>, maxW: number, px: number) {
  const { design } = env;
  return tagRow(env, x, y, items.filter((s): s is string => Boolean(s && s.trim())), maxW, {
    px,
    filled: deepShade(design.color, 0.5),
    filledInk: '#FFFFFF',
    light: tintOf(design.color, 0.84),
    lightInk: deepShade(design.color, 0.55),
    maxRows: 1,
  });
}

/** Card entrance: rises and fades in. */
function cardIn(env: PackEnv, draw: () => void) {
  const { ctx } = env;
  ctx.save();
  ctx.globalAlpha *= env.enter;
  ctx.translate(0, rise(env, 5));
  draw();
  ctx.restore();
}

/** The photo block (rounded); a soft tint with a sparkle when there's no picture at all. */
function photo(env: PackEnv, a: AvatarSource, r: Rect, radius: number) {
  const { design } = env;
  const s = 0.94 + 0.06 * stagger(env, 1, 0.1, 0.6);
  withScale(env.ctx, r.x + r.w / 2, r.y + r.h / 2, s, () => {
    pictureIn(env, a, r, tintOf(design.color, 0.7), deepShade(design.color, 0.5), roundPath(r, radius));
  });
}

function serif(c: { emphasisFrom: number }, accent: string): RichSpec {
  return {
    fontFor: (i, px) => (i === -2 ? font(600, px, SERIF) : i >= c.emphasisFrom ? font(500, px, SERIF, true) : font(600, px, SERIF)),
    colorFor: (i) => (i >= c.emphasisFrom ? accent : INK),
    lineHeight: 1.18,
  };
}

/** Small header: coloured dot with a sparkle, bold name, soft "now". */
function header(env: PackEnv, x: number, y: number, w: number, name: string, right: string) {
  const { ctx, design, u } = env;
  const r = 1.9 * u;
  if (name) {
    ctx.beginPath();
    ctx.arc(x + r, y + r, r, 0, Math.PI * 2);
    ctx.fillStyle = design.color;
    ctx.fill();
    drawSparkle(ctx, x + r, y + r, r * 0.55, '#FFFFFF');
  }
  const px = fitSingleLine(ctx, name, 700, 'DM Sans', 2.3 * u, w - r * 2 - 14 * u);
  fillTextAt(ctx, name, x + r * 2 + 1.2 * u, y + r + px * 0.36, font(700, px, 'DM Sans'), INK);
  if (right) fillTextAt(ctx, right, x + w, y + r + 0.8 * u, font(500, 2 * u, 'DM Sans'), SOFT, 'right');
}

// ── Scripture / quote ─────────────────────────────────────────────────────────

function editorialFull(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, W, H, V, u } = env;
  backdrop(env);
  const cw = V ? W * 0.86 : 70 * u;
  const pad = (V ? 5 : 4) * u;
  const layout = fitRich(ctx, c, serif(c, env.design.color), cw - pad * 2, V ? H * 0.42 : H * 0.48, (V ? 8 : 5.2) * u, 2.4 * u);
  const tagH = 2 * u * 2.3;
  const ch = pad * 2 + 3.8 * u + 3 * u + layout.height + 3.4 * u + tagH;
  const cx = (W - cw) / 2;
  const cy = (H - ch) / 2;
  cardIn(env, () => {
    solidCard(env, { x: cx, y: cy, w: cw, h: ch }, 3.6 * u, '#FFFFFF', 0.25);
    header(env, cx + pad, cy + pad, cw - pad * 2, c.reference, c.pageLabel ?? 'now');
    drawRich(ctx, layout, c, cx + pad, cy + pad + 3.8 * u + 3 * u, cw - pad * 2, 'left', anim, env.design.color, withAlpha(INK, 0.5));
    tags(env, cx + pad, cy + ch - pad - tagH, [c.eyebrow, c.tag], cw - pad * 2, 2 * u);
  });
}

function editorialLower(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 112 * u);
  const pad = 3 * u;
  const layout = fitRich(ctx, c, serif(c, env.design.color), maxW - pad * 2, 15 * u, 3.8 * u, 2.2 * u);
  const textW = Math.max(...layout.lines.map((l) => l.width), 40 * u);
  const w = Math.min(maxW, textW + pad * 2);
  const h = pad * 2 + 3.8 * u + 2 * u + layout.height;
  const y = bottom - h;
  cardIn(env, () => {
    solidCard(env, { x, y, w, h }, 3 * u, '#FFFFFF');
    header(env, x + pad, y + pad, w - pad * 2, c.reference, c.pageLabel ? `${c.tag} · ${c.pageLabel}` : c.tag);
    drawRich(ctx, layout, c, x + pad, y + pad + 3.8 * u + 2 * u, w - pad * 2, 'left', anim, env.design.color, withAlpha(INK, 0.5));
  });
}

// ── Titles ────────────────────────────────────────────────────────────────────

function titleFull(env: PackEnv, c: TitleContent) {
  const { ctx, W, H, V, u } = env;
  backdrop(env);
  const rich = richOf(c.title, revealStart(env));
  const spec = serif(rich, env.design.color);
  if (V) {
    const cw = W * 0.84;
    const pad = 4.5 * u;
    const ph = cw * 0.78;
    const layout = fitRich(ctx, rich, spec, cw - pad * 2, H * 0.2, 8 * u, 3 * u);
    const ch = pad + ph + 4 * u + layout.height + (c.subtitle ? 5 * u : 0) + 4 * u + 5 * u + pad;
    const cx = (W - cw) / 2;
    const cy = (H - ch) / 2;
    cardIn(env, () => {
      solidCard(env, { x: cx, y: cy, w: cw, h: ch }, 4 * u, '#FFFFFF', 0.25);
      photo(env, c.avatar, { x: cx + pad, y: cy + pad, w: cw - pad * 2, h: ph }, 3 * u);
      let ty = cy + pad + ph + 4 * u;
      drawRich(ctx, layout, rich, cx + pad, ty, cw - pad * 2, 'left', textAnim(env), env.design.color, SOFT);
      ty += layout.height;
      if (c.subtitle) fillTextAt(ctx, c.subtitle, cx + pad, ty + 3.6 * u, font(400, 3 * u, 'DM Sans'), SOFT);
      tags(env, cx + pad, cy + ch - pad - 5 * u, [c.churchName, c.details, c.speakerName], cw - pad * 2, 2.2 * u);
    });
    return;
  }
  // Landscape: photo on the left, words on the right
  const cw = 82 * u;
  const ch = Math.min(H * 0.74, 40 * u);
  const pad = 3 * u;
  const pw = ch - pad * 2;
  const cx = (W - cw) / 2;
  const cy = (H - ch) / 2;
  const tx = cx + pad * 2 + pw * 0.86;
  const tw = cx + cw - pad - tx;
  const layout = fitRich(ctx, rich, spec, tw, ch - pad * 2 - 14 * u, 6.4 * u, 2.8 * u);
  cardIn(env, () => {
    solidCard(env, { x: cx, y: cy, w: cw, h: ch }, 3.6 * u, '#FFFFFF', 0.25);
    photo(env, c.avatar, { x: cx + pad, y: cy + pad, w: pw * 0.86, h: pw }, 2.6 * u);
    header(env, tx, cy + pad, tw, c.churchName, c.details);
    const ty = cy + pad + 6.4 * u;
    drawRich(ctx, layout, rich, tx, ty, tw, 'left', textAnim(env), env.design.color, SOFT);
    if (c.subtitle) {
      const spx = fitSingleLine(ctx, c.subtitle, 400, 'DM Sans', 2.5 * u, tw);
      fillTextAt(ctx, c.subtitle, tx, ty + layout.height + 3.4 * u, font(400, spx, 'DM Sans'), SOFT);
    }
    tags(env, tx, cy + ch - pad - 2 * u * 2.3, [c.speakerName], tw, 2 * u);
  });
}

function titleLower(env: PackEnv, c: TitleContent) {
  lowerProfile(env, c.avatar, c.title, c.churchName, [c.subtitle, c.details]);
}

// ── Now ministering ───────────────────────────────────────────────────────────

function speakerFull(env: PackEnv, c: SpeakerContent) {
  const { ctx, W, H, V, u } = env;
  backdrop(env);
  if (!V) {
    // Landscape: photo on the left, name on the right
    const cw = 76 * u;
    const ch = Math.min(H * 0.72, 38 * u);
    const pad = 3 * u;
    const pw = ch - pad * 2;
    const cx = (W - cw) / 2;
    const cy = (H - ch) / 2;
    const tx = cx + pad * 2 + pw * 0.86;
    const tw = cx + cw - pad - tx;
    const nf = fitWrapped(ctx, c.name, 600, SERIF, 6.4 * u, 2.8 * u, tw, 2);
    cardIn(env, () => {
      solidCard(env, { x: cx, y: cy, w: cw, h: ch }, 3.6 * u, '#FFFFFF', 0.25);
      photo(env, c.avatar, { x: cx + pad, y: cy + pad, w: pw * 0.86, h: pw }, 2.6 * u);
      header(env, tx, cy + pad, tw, c.label, '');
      let ty = cy + pad + 7 * u;
      ty += drawLines(ctx, nf.lines, tx, ty, nf.px, nf.font, INK, 1.1);
      if (c.role) fillTextAt(ctx, c.role, tx, ty + 3 * u, font(400, 2.5 * u, 'DM Sans'), SOFT);
      tags(env, tx, cy + ch - pad - 2 * u * 2.3, [c.churchName, c.details], tw, 2 * u);
    });
    return;
  }
  const cw = V ? W * 0.84 : 46 * u;
  const pad = (V ? 4.5 : 3) * u;
  const ph = V ? cw * 0.9 : Math.min(H * 0.5, cw * 0.66);
  const nf = fitWrapped(ctx, c.name, 600, SERIF, (V ? 7.6 : 5) * u, 2.6 * u, cw - pad * 2, 2);
  const tagH = (V ? 2.4 : 2) * u * 2.3;
  const ch = pad + ph + 3 * u + nf.px * 1.1 * nf.lines.length + (c.role ? 4 * u : 0) + 3 * u + tagH + pad;
  const cx = (W - cw) / 2;
  const cy = Math.max(2 * u, (H - ch) / 2);
  cardIn(env, () => {
    solidCard(env, { x: cx, y: cy, w: cw, h: ch }, 3.6 * u, '#FFFFFF', 0.25);
    photo(env, c.avatar, { x: cx + pad, y: cy + pad, w: cw - pad * 2, h: ph }, 2.6 * u);
    // "Now ministering" chip over the photo
    tagRow(env, cx + pad + 1.6 * u, cy + pad + 1.6 * u, [c.label], cw, { px: (V ? 2.4 : 1.9) * u, filled: '#FFFFFF', filledInk: INK, light: '#FFFFFF', lightInk: INK, delay: 0.3 });
    let ty = cy + pad + ph + 3 * u;
    ty += drawLines(ctx, nf.lines, cx + pad, ty, nf.px, nf.font, INK, 1.1);
    if (c.role) fillTextAt(ctx, c.role, cx + pad, ty + 3 * u, font(400, (V ? 3 : 2.4) * u, 'DM Sans'), SOFT);
    tags(env, cx + pad, cy + ch - pad - tagH, [c.churchName, c.details], cw - pad * 2, (V ? 2.4 : 2) * u);
  });
}

function speakerLower(env: PackEnv, c: SpeakerContent) {
  lowerProfile(env, c.avatar, c.name, c.label, [c.role, c.churchName, c.details]);
}

/** White card: rounded photo on the left, small label, serif main line, tag pills. */
function lowerProfile(env: PackEnv, avatar: AvatarSource, main: string, label: string, tagItems: Array<string | undefined>) {
  const { ctx, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 100 * u);
  const pad = 2.4 * u;
  const h = 17 * u;
  const ps = h - pad * 2;
  const textMax = maxW - ps - pad * 3;
  const px = fitSingleLine(ctx, main, 600, SERIF, 4.6 * u, textMax);
  ctx.font = font(600, px, SERIF);
  const w = Math.min(maxW, ps + pad * 3 + Math.max(ctx.measureText(main).width, 36 * u));
  const y = bottom - h;
  cardIn(env, () => {
    solidCard(env, { x, y, w, h }, 3 * u, '#FFFFFF');
    photo(env, avatar, { x: x + pad, y: y + pad, w: ps, h: ps }, 2 * u);
    const tx = x + pad * 2 + ps;
    fillTextAt(ctx, label.toUpperCase(), tx, y + pad + 1.8 * u, font(700, 1.8 * u, 'DM Sans'), design.color);
    fillTextAt(ctx, main, tx, y + pad + 3.2 * u + px * 0.85, font(600, px, SERIF), INK);
    tags(env, tx, y + h - pad - 1.8 * u * 2.3, tagItems, w - (tx - x) - pad, 1.8 * u);
  });
}

export const card: ThemeKit = { editorialFull, editorialLower, titleFull, titleLower, speakerFull, speakerLower };
