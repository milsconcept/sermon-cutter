import { isLightColor, mixHex, withAlpha } from '../../overlayDesign';
import { drawRich, fillTextAt, fitRich, fitSingleLine, fitWrapped, drawLines, font, type RichSpec } from '../overlayKit';
import { cutoutOf, lowerThirdFrame, packFullscreenBackground, richOf, rise, type PackEnv } from '../packCommon';
import { drawSpeakerCutout } from '../../speakerCutout';
import type { EditorialAnim, EditorialContent } from '../editorialOverlay';
import type { TitleContent } from '../packTitle';
import type { SpeakerContent } from '../packSpeaker';
import {
  archPath,
  bigWordOf,
  faded,
  firstNameOf,
  pictureIn,
  revealStart,
  solidCard,
  stagger,
  textAnim,
  type Rect,
  type ThemeKit,
} from './shared';

/**
 * Workshop — airy light poster (the CAU workshop reference): the preacher cut out in front of a
 * giant faded serif word, serif type, small corner labels and a speaker info row.
 */

const INK = '#0E1A33';
const SERIF = 'Playfair Display';

interface Paper {
  ink: string;
  soft: string;
  accent: string;
  ghost: string;
}

function paper(env: PackEnv): Paper {
  const rep = packFullscreenBackground(env);
  const light = isLightColor(rep);
  const ink = light ? INK : '#FFFFFF';
  return {
    ink,
    soft: withAlpha(ink, 0.62),
    accent: light ? env.design.color : mixHex(env.design.color, '#FFFFFF', 0.5),
    ghost: light ? withAlpha(env.design.color, 0.1) : 'rgba(255,255,255,0.1)',
  };
}

const margin = (env: PackEnv) => (env.V ? env.W * 0.07 : 5 * env.u);

function serifSpec(c: { emphasisFrom: number }, ink: string, accent: string): RichSpec {
  return {
    fontFor: (i, px) => (i === -2 ? font(600, px, SERIF) : i >= c.emphasisFrom ? font(500, px, SERIF, true) : font(600, px, SERIF)),
    colorFor: (i) => (i >= c.emphasisFrom ? accent : ink),
    lineHeight: 1.14,
  };
}

function cornerLabels(env: PackEnv, p: Paper, left: string, right?: string) {
  const { ctx, W, H, V, u } = env;
  const m = margin(env);
  const y = V ? H * 0.055 : 5.6 * u;
  const px = (V ? 2.6 : 2) * u;
  if (!left && !right) return;
  faded(ctx, stagger(env, 0), () => {
    ctx.fillStyle = p.accent;
    if (left) ctx.fillRect(m, y - px * 0.78, px * 0.7, px * 0.7);
    fillTextAt(ctx, left.toUpperCase(), m + px * 1.3, y, font(700, px, 'DM Sans'), p.ink);
    if (right) fillTextAt(ctx, right.toUpperCase(), W - m, y, font(500, px, 'DM Sans'), p.soft, 'right');
    ctx.fillStyle = withAlpha(p.ink, 0.2);
    ctx.fillRect(m, y + px * 1.1, (W - m * 2) * stagger(env, 1, 0.1, 0.9), Math.max(1, 0.12 * u));
  });
}

/** Giant faded serif word centred at `cy`. */
function ghostWord(env: PackEnv, p: Paper, word: string, cy: number) {
  const { ctx, W, H, V, u } = env;
  if (!word) return;
  const px = fitSingleLine(ctx, word, 600, SERIF, V ? H * 0.13 : H * 0.42, W * 0.96);
  faded(ctx, env.enter, () =>
    fillTextAt(ctx, word, W / 2, cy + px * 0.34 + (1 - env.enter) * 3 * u, font(600, px, SERIF), p.ghost, 'center'),
  );
}

/** Time / Date / Place style info row along the bottom. */
function infoRow(env: PackEnv, p: Paper, items: Array<[string, string]>) {
  const { ctx, W, H, V, u } = env;
  const list = items.filter(([, v]) => v && v.trim());
  if (!list.length) return;
  const m = margin(env);
  const y = V ? H - H * 0.075 : H - 7.4 * u;
  const colW = (W - m * 2) / list.length;
  const kpx = (V ? 2.2 : 1.7) * u;
  list.forEach(([k, v], i) => {
    const x = m + i * colW + (i ? 2 * u : 0);
    faded(ctx, stagger(env, 3 + i), () => {
      if (i) {
        ctx.fillStyle = withAlpha(p.ink, 0.2);
        ctx.fillRect(x - 2 * u, y - kpx * 1.6, Math.max(1, 0.12 * u), kpx * 4.6);
      }
      fillTextAt(ctx, k.toUpperCase(), x, y - kpx * 0.4, font(700, kpx, 'DM Sans'), p.accent);
      const vpx = fitSingleLine(ctx, v, 500, 'DM Sans', (V ? 3 : 2.4) * u, colW - 3 * u);
      fillTextAt(ctx, v, x, y + vpx * 1.25, font(500, vpx, 'DM Sans'), p.ink);
    });
  });
}

/** The preacher (cut out) or their picture in an arch, standing in `r`. Returns true if drawn. */
function standIn(env: PackEnv, r: Rect, avatar: Parameters<typeof pictureIn>[1] | null, accent: string): boolean {
  const cut = cutoutOf(env);
  if (cut) {
    drawSpeakerCutout(env.ctx, env.frame, cut, r);
    return true;
  }
  if (!avatar) return false;
  // A picture (unlike the cut-out preacher) stops above the info row
  const bottom = Math.min(r.y + r.h, env.H - (env.V ? env.H * 0.075 : 7.4 * env.u) - 5 * env.u);
  const aw = Math.min(r.w * 0.7, (bottom - r.y) * 0.62);
  const ah = aw * 1.3;
  const a: Rect = { x: r.x + (r.w - aw) / 2, y: bottom - ah, w: aw, h: ah };
  faded(env.ctx, stagger(env, 1, 0.1, 0.6), () => pictureIn(env, avatar, a, mixHex(accent, '#FFFFFF', 0.7), accent, archPath(a)));
  return true;
}

// ── Scripture / quote ─────────────────────────────────────────────────────────

function editorialFull(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, W, H, V, u } = env;
  const p = paper(env);
  cornerLabels(env, p, c.eyebrow, c.pageLabel ?? c.tag);
  ghostWord(env, p, c.ghostWord, V ? H * 0.2 : H * 0.36);
  const cut = cutoutOf(env);
  if (cut) drawSpeakerCutout(ctx, env.frame, cut, V ? { x: W * 0.3, y: H * 0.5, w: W * 0.7, h: H * 0.42 } : { x: W * 0.58, y: H * 0.14, w: W * 0.4, h: H * 0.78 });
  const m = margin(env);
  const boxW = V ? W - m * 2 : cut ? W * 0.52 : W * 0.78;
  const bottom = V ? H * (cut ? 0.5 : 0.8) : H - 15 * u;
  const layout = fitRich(ctx, c, serifSpec(c, p.ink, p.accent), boxW, V ? H * 0.3 : H * 0.5, (V ? 8 : 5.6) * u, 2.4 * u);
  const top = (V && !cut ? Math.min(bottom - layout.height, H * 0.32) : bottom - layout.height) + rise(env, 2);
  faded(ctx, stagger(env, 1), () => {
    fillTextAt(ctx, c.reference, m, top - 2.6 * u, font(700, (V ? 3 : 2.6) * u, 'DM Sans'), p.accent);
  });
  drawRich(ctx, layout, c, m, top, boxW, 'left', anim, p.accent, p.soft);
}

function editorialLower(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 112 * u);
  const pad = 3 * u;
  const layout = fitRich(ctx, c, serifSpec(c, INK, env.design.color), maxW - pad * 2, 16 * u, 3.8 * u, 2.2 * u);
  const textW = Math.max(...layout.lines.map((l) => l.width), 34 * u);
  const w = Math.min(maxW, textW + pad * 2);
  const h = layout.height + pad * 2 + 4.4 * u;
  const y = bottom - h + rise(env, 3);
  faded(ctx, env.enter, () => {
    solidCard(env, { x, y, w, h }, 1.4 * u, '#F8FAFE');
    labelRow(env, x + pad, y + pad + 1.6 * u, w - pad * 2, c.reference, c.pageLabel ? `${c.tag} · ${c.pageLabel}` : c.tag);
    drawRich(ctx, layout, c, x + pad, y + pad + 4.4 * u, w - pad * 2, 'left', anim, env.design.color, withAlpha(INK, 0.6));
  });
}

/** Small accent square + caps label on the left, soft label on the right, hairline below. */
function labelRow(env: PackEnv, x: number, baseline: number, w: number, left: string, right?: string) {
  const { ctx, design, u } = env;
  const px = 1.8 * u;
  ctx.fillStyle = design.color;
  if (left) ctx.fillRect(x, baseline - px * 0.78, px * 0.7, px * 0.7);
  const lpx = fitSingleLine(ctx, left.toUpperCase(), 700, 'DM Sans', px, w * 0.62);
  fillTextAt(ctx, left.toUpperCase(), x + px * 1.3, baseline, font(700, lpx, 'DM Sans'), design.color);
  if (right) fillTextAt(ctx, right.toUpperCase(), x + w, baseline, font(500, px, 'DM Sans'), withAlpha(INK, 0.55), 'right');
  ctx.fillStyle = withAlpha(INK, 0.14);
  ctx.fillRect(x, baseline + px * 0.9, w * stagger(env, 1, 0.1, 0.8), Math.max(1, 0.1 * u));
}

// ── Titles ────────────────────────────────────────────────────────────────────

function titleFull(env: PackEnv, c: TitleContent) {
  const { ctx, W, H, V, u } = env;
  const p = paper(env);
  cornerLabels(env, p, c.churchName, c.details);
  ghostWord(env, p, bigWordOf(c.title), V ? H * 0.22 : H * 0.4);
  const person = V ? { x: W * 0.12, y: H * 0.16, w: W * 0.76, h: H * 0.48 } : { x: W * 0.52, y: H * 0.12, w: W * 0.44, h: H * 0.8 };
  const stood = standIn(env, person, cutoutOf(env) ? null : c.avatar, p.accent);
  const m = margin(env);
  const boxW = V ? W - m * 2 : stood ? W * 0.5 : W * 0.8;
  const bottom = V ? H * 0.84 : H - 15 * u;
  const rich = richOf(c.title, revealStart(env));
  const layout = fitRich(ctx, rich, serifSpec(rich, p.ink, p.accent), boxW, V ? H * 0.17 : H * 0.42, (V ? 8 : 7.6) * u, 3 * u);
  const top = bottom - layout.height + rise(env, 3);
  if (c.subtitle) {
    faded(ctx, stagger(env, 1), () => fillTextAt(ctx, c.subtitle, m, top - 2.4 * u, font(500, (V ? 3 : 2.6) * u, SERIF, true), p.soft));
  }
  drawRich(ctx, layout, rich, m, top, boxW, 'left', textAnim(env), p.accent, p.soft);
  // Church and details already sit in the corner labels, so the row only adds the speaker
  infoRow(env, p, [['Speaker', c.speakerName]]);
}

function titleLower(env: PackEnv, c: TitleContent) {
  const { ctx, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 100 * u);
  const pad = 3 * u;
  const tf = fitWrapped(ctx, c.title, 600, SERIF, 5 * u, 2.6 * u, maxW - pad * 2, 2);
  ctx.font = tf.font;
  const textW = Math.max(...tf.lines.map((l) => ctx.measureText(l).width), 34 * u);
  const w = Math.min(maxW, textW + pad * 2);
  const subPx = 2.3 * u;
  const h = pad * 2 + 4.4 * u + tf.px * 1.12 * tf.lines.length + (c.subtitle ? subPx * 1.8 : 0);
  const y = bottom - h + rise(env, 3);
  faded(ctx, env.enter, () => {
    solidCard(env, { x, y, w, h }, 1.4 * u, '#F8FAFE');
    labelRow(env, x + pad, y + pad + 1.6 * u, w - pad * 2, c.churchName, c.details);
    const used = drawLines(ctx, tf.lines, x + pad, y + pad + 4.4 * u, tf.px, tf.font, INK, 1.12);
    if (c.subtitle) fillTextAt(ctx, c.subtitle, x + pad, y + pad + 4.4 * u + used + subPx * 1.2, font(500, subPx, SERIF, true), withAlpha(INK, 0.6));
  });
}

// ── Now ministering ───────────────────────────────────────────────────────────

function speakerFull(env: PackEnv, c: SpeakerContent) {
  const { ctx, W, H, V, u } = env;
  const p = paper(env);
  cornerLabels(env, p, c.churchName, c.details);
  ghostWord(env, p, firstNameOf(c.name).toUpperCase(), V ? H * 0.24 : H * 0.42);
  const person = V ? { x: W * 0.08, y: H * 0.14, w: W * 0.84, h: H * 0.56 } : { x: W * 0.3, y: H * 0.1, w: W * 0.4, h: H * 0.9 };
  standIn(env, person, cutoutOf(env) ? null : c.avatar, p.accent);
  const m = margin(env);
  const maxW = V ? W - m * 2 : W * 0.36;
  const namePx = fitWrapped(ctx, c.name, 600, SERIF, (V ? 8 : 6.4) * u, 3 * u, maxW, 2);
  const blockBottom = V ? H * 0.86 : H - 15 * u;
  const roleH = c.role ? 4.4 * u : 0;
  const top = blockBottom - namePx.px * 1.08 * namePx.lines.length - roleH + rise(env, 3);
  if (c.label) faded(ctx, stagger(env, 1), () => {
    fillTextAt(ctx, `${c.label}:`, m, top - 2.2 * u, font(500, (V ? 3 : 2.4) * u, 'DM Sans'), p.accent);
  });
  // Name sits on a white card when the preacher stands behind it (keeps it readable over their clothes)
  faded(ctx, stagger(env, 2, 0.1, 0.6), () => {
    const used = drawLines(ctx, namePx.lines, m, top, namePx.px, namePx.font, p.ink, 1.08);
    if (c.role) fillTextAt(ctx, c.role, m, top + used + 3.2 * u, font(500, (V ? 3.4 : 2.8) * u, SERIF, true), p.soft);
  });
}

function speakerLower(env: PackEnv, c: SpeakerContent) {
  const { ctx, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 92 * u);
  const pad = 2.6 * u;
  const h = 17 * u;
  const aw = h - pad * 2;
  const textMax = maxW - aw * 0.78 - pad * 3;
  const px = fitSingleLine(ctx, c.name, 600, SERIF, 4.8 * u, textMax);
  ctx.font = font(600, px, SERIF);
  const w = Math.min(maxW, aw * 0.78 + pad * 3 + Math.max(ctx.measureText(c.name).width, 30 * u));
  const y = bottom - h + rise(env, 3);
  faded(ctx, env.enter, () => {
    solidCard(env, { x, y, w, h }, 1.4 * u, '#F8FAFE');
    const a = { x: x + pad, y: y + pad, w: aw * 0.78, h: aw };
    pictureIn(env, c.avatar, a, mixHex(design.color, '#FFFFFF', 0.7), design.color, archPath(a));
    const tx = a.x + a.w + pad;
    labelRow(env, tx, y + pad + 1.6 * u, w - (tx - x) - pad, c.label, c.churchName);
    fillTextAt(ctx, c.name, tx, y + pad + 5 * u + px * 0.8, font(600, px, SERIF), INK);
    if (c.role) fillTextAt(ctx, c.role, tx, y + h - pad - 0.4 * u, font(500, 2.4 * u, SERIF, true), withAlpha(INK, 0.6));
  });
}

export const workshop: ThemeKit = { editorialFull, editorialLower, titleFull, titleLower, speakerFull, speakerLower };
