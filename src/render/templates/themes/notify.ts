import { withAlpha } from '../../overlayDesign';
import { drawLines, drawRich, drawSparkle, fillTextAt, fitRich, fitSingleLine, font, wrapText, type AvatarSource, type RichLayout, type RichSpec } from '../overlayKit';
import { dateParts, lowerThirdFrame, packFullscreenBackground, type PackEnv } from '../packCommon';
import type { EditorialAnim, EditorialContent } from '../editorialOverlay';
import type { TitleContent } from '../packTitle';
import type { SpeakerContent } from '../packSpeaker';
import { blurredBackdrop, faded, frostCard, hasRealPicture, pictureIn, roundPath, stagger, type Rect, type ThemeKit } from './shared';
import { clamp, easeOutBack, easeOutCubic } from '../../easing';

/**
 * Notification — the frosted phone-notification reference: a stack of milky cards over the picture,
 * each with an app icon, a bold title, "now" and the message.
 */

const INK = '#111216';
const SOFT = 'rgba(17,18,22,0.55)';

interface Note {
  icon: AvatarSource | null;
  app: string;
  time: string;
  heading: string;
  /** Plain message lines, or a rich layout for scripture / quotes. */
  body?: string;
  rich?: { layout: RichLayout; c: EditorialContent; anim: EditorialAnim };
}

interface Metrics {
  pad: number;
  iconS: number;
  appPx: number;
  headPx: number;
  bodyPx: number;
  headLines: string[];
  bodyLines: string[];
  h: number;
}

function measure(env: PackEnv, n: Note, w: number, scale: number): Metrics {
  const { ctx, u } = env;
  const pad = 2.6 * u * scale;
  const iconS = 5.6 * u * scale;
  const appPx = 2 * u * scale;
  const textW = w - pad * 3 - iconS;
  const headPx = 2.9 * u * scale;
  const headLines = n.heading ? wrapText(ctx, n.heading, font(700, headPx, 'DM Sans'), textW).slice(0, 2) : [];
  const bodyPx = 2.6 * u * scale;
  const bodyLines = n.body ? wrapText(ctx, n.body, font(400, bodyPx, 'DM Sans'), textW).slice(0, 3) : [];
  const bodyH = n.rich ? n.rich.layout.height : bodyLines.length * bodyPx * 1.3;
  const h = pad * 2 + appPx * 1.9 + headLines.length * headPx * 1.22 + (bodyH ? bodyH + 0.6 * u * scale : 0);
  return { pad, iconS, appPx, headPx, bodyPx, headLines, bodyLines, h: Math.max(h, iconS + pad * 2) };
}

function drawNote(env: PackEnv, n: Note, r: Rect, m: Metrics) {
  const { ctx, design, u } = env;
  frostCard(env, r, 3.2 * u * (m.pad / (2.6 * u)));
  const ix = r.x + m.pad;
  const iy = r.y + m.pad;
  const ir: Rect = { x: ix, y: iy, w: m.iconS, h: m.iconS };
  if (n.icon) {
    pictureIn(env, n.icon, ir, design.color, '#FFFFFF', (cx) => {
      cx.beginPath();
      cx.arc(ix + m.iconS / 2, iy + m.iconS / 2, m.iconS / 2, 0, Math.PI * 2);
    });
  } else {
    roundPath(ir, m.iconS * 0.26)(ctx);
    ctx.fillStyle = design.color;
    ctx.fill();
    drawSparkle(ctx, ix + m.iconS / 2, iy + m.iconS / 2, m.iconS * 0.3, '#FFFFFF');
  }
  const tx = ix + m.iconS + m.pad;
  const tw = r.x + r.w - m.pad - tx;
  let y = iy + m.appPx;
  ctx.font = font(500, m.appPx, 'DM Sans');
  const timeW = ctx.measureText(n.time).width;
  const apx = fitSingleLine(ctx, n.app.toUpperCase(), 600, 'DM Sans', m.appPx, tw - timeW - 2 * u);
  fillTextAt(ctx, n.app.toUpperCase(), tx, y, font(600, apx, 'DM Sans'), SOFT);
  fillTextAt(ctx, n.time, r.x + r.w - m.pad, y, font(500, m.appPx, 'DM Sans'), SOFT, 'right');
  y += m.appPx * 0.9;
  if (m.headLines.length) y += drawLines(ctx, m.headLines, tx, y, m.headPx, font(700, m.headPx, 'DM Sans'), INK, 1.22);
  if (n.rich) {
    drawRich(ctx, n.rich.layout, n.rich.c, tx, y + 0.4 * u, tw, 'left', n.rich.anim, design.color, SOFT);
  } else if (m.bodyLines.length) {
    drawLines(ctx, m.bodyLines, tx, y + 0.2 * u, m.bodyPx, font(400, m.bodyPx, 'DM Sans'), withAlpha(INK, 0.82), 1.3);
  }
}

/** Front card with two cards peeking out underneath; drops in from above. */
function stack(env: PackEnv, n: Note, x: number, y: number, w: number, scale: number, peeks = 2) {
  const { ctx, u } = env;
  const m = measure(env, n, w, scale);
  const drop = easeOutBack(clamp(env.t / 0.55), 1.2);
  ctx.save();
  ctx.translate(0, (1 - drop) * -6 * u);
  ctx.globalAlpha *= easeOutCubic(clamp(env.t / 0.3));
  for (let i = peeks; i >= 1; i--) {
    const p = stagger(env, i + 1, 0.08, 0.5);
    const inset = 2.6 * u * i * scale;
    const off = 1.5 * u * i * scale * p;
    faded(ctx, (i === 1 ? 0.75 : 0.5) * p, () => {
      frostCard(env, { x: x + inset, y: y + m.h - 4 * u * scale + off, w: w - inset * 2, h: 4 * u * scale + 0.01 }, 2.4 * u * scale, 0.6);
    });
  }
  drawNote(env, n, { x, y, w, h: m.h }, m);
  ctx.restore();
  return m.h;
}

/** Lock-screen date and one short line (church / details) above the stack. */
function lockHeader(env: PackEnv, church: string, bottomY: number) {
  const { ctx, W, V, u } = env;
  const { day, month } = dateParts();
  const big = (V ? 13 : 9) * u;
  faded(ctx, stagger(env, 0, 0.1, 0.6), () => {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.25)';
    ctx.shadowBlur = 1.5 * u;
    fillTextAt(ctx, `${day} ${month}`, W / 2, bottomY, font(500, big, 'DM Sans'), 'rgba(255,255,255,0.94)', 'center');
    if (church) {
      const px = fitSingleLine(ctx, church, 600, 'DM Sans', (V ? 3 : 2.3) * u, W * 0.8);
      fillTextAt(ctx, church, W / 2, bottomY - big * 0.9, font(600, px, 'DM Sans'), 'rgba(255,255,255,0.9)', 'center');
    }
    ctx.restore();
  });
}

function backdrop(env: PackEnv) {
  packFullscreenBackground(env);
  if (env.design.background.kind === 'none') blurredBackdrop(env, 0.15);
}

function fullStack(env: PackEnv, n: Note, church: string) {
  const { W, H, V, u } = env;
  backdrop(env);
  const scale = V ? 2 : 1.6;
  const w = V ? W * 0.9 : 80 * u;
  const m = measure(env, n, w, scale);
  // Below the lock-screen date when there's room; never off the bottom
  const y = Math.min(Math.max(V ? H * 0.3 : H * 0.34, (H - m.h) / 2 + (V ? 0 : 4 * u)), H - m.h - 5 * u * scale);
  const headerY = y - (V ? 7 : 5) * u;
  if (headerY > (V ? 16 : 12) * u) lockHeader(env, church, headerY);
  stack(env, n, (W - w) / 2, y, w, scale);
}

function lowerStack(env: PackEnv, n: Note, maxW: number) {
  const { u } = env;
  const { x, w, bottom } = lowerThirdFrame(env, maxW);
  const m = measure(env, n, w, 1);
  stack(env, n, x, bottom - m.h - 3 * u, w, 1, 1);
}

// ── Scripture / quote ─────────────────────────────────────────────────────────

function bodySpec(c: EditorialContent): RichSpec {
  return {
    fontFor: (i, px) => (i === -2 ? font(700, px, 'DM Sans') : font(i >= c.emphasisFrom ? 600 : 400, px, 'DM Sans')),
    colorFor: (i) => (i >= c.emphasisFrom ? INK : withAlpha(INK, 0.82)),
    lineHeight: 1.28,
  };
}

function editorialNote(env: PackEnv, c: EditorialContent, anim: EditorialAnim, w: number, scale: number, maxH: number): Note {
  const { ctx, u } = env;
  const textW = w - 2.6 * u * scale * 3 - 5.6 * u * scale;
  const layout = fitRich(ctx, c, bodySpec(c), textW, maxH, 3.2 * u * scale, 2 * u * scale);
  const icon = { photoRef: env.frame.speakerPhotoBlobRef, name: env.frame.speakerName ?? c.reference, mode: 'photo' as const };
  return {
    icon: c.family === 'quote' && hasRealPicture(env, icon) ? icon : null,
    app: c.pageLabel ? `${c.eyebrow} · ${c.pageLabel}` : c.eyebrow,
    time: 'now',
    heading: c.family === 'scripture' ? `${c.reference} · ${c.tag}` : c.reference,
    rich: { layout, c, anim },
  };
}

function editorialFull(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { W, H, V, u } = env;
  const scale = V ? 2 : 1.6;
  const w = V ? W * 0.9 : 80 * u;
  fullStack(env, editorialNote(env, c, anim, w, scale, V ? H * 0.34 : H * 0.3), '');
}

function editorialLower(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { W, V, u } = env;
  const w = Math.min(V ? W * 0.9 : W - 10 * u, 96 * u);
  lowerStack(env, editorialNote(env, c, anim, w, 1, 15 * u), 96 * u);
}

// ── Titles ────────────────────────────────────────────────────────────────────

function titleNote(c: TitleContent): Note {
  return { icon: c.avatar, app: c.churchName, time: 'now', heading: c.title, body: [c.subtitle, c.details].filter(Boolean).join(' · ') };
}

function titleFull(env: PackEnv, c: TitleContent) {
  fullStack(env, titleNote(c), c.speakerName);
}

function titleLower(env: PackEnv, c: TitleContent) {
  lowerStack(env, titleNote(c), 84 * env.u);
}

// ── Now ministering ───────────────────────────────────────────────────────────

function speakerNote(c: SpeakerContent, withDetails: boolean): Note {
  return { icon: c.avatar, app: c.label, time: 'now', heading: c.name, body: [c.role, c.churchName, withDetails ? c.details : ''].filter(Boolean).join(' · ') };
}

function speakerFull(env: PackEnv, c: SpeakerContent) {
  // Details go in the lock-screen header so the church isn't shown twice
  fullStack(env, speakerNote(c, false), c.details ?? '');
}

function speakerLower(env: PackEnv, c: SpeakerContent) {
  lowerStack(env, speakerNote(c, true), 76 * env.u);
}

export const notify: ThemeKit = { editorialFull, editorialLower, titleFull, titleLower, speakerFull, speakerLower };
