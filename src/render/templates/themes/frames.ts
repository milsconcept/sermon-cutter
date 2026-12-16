import { drawRoundedRectPath } from '../../textEffects';
import { isLightColor, mixHex, shadeHex, withAlpha } from '../../overlayDesign';
import { avatarKind, drawLines, drawPill, drawRich, fillTextAt, fitRich, fitSingleLine, fitWrapped, font, type AvatarSource, type RichSpec } from '../overlayKit';
import { cutoutOf, lowerThirdFrame, packFullscreenBackground, richOf, rise, type PackEnv } from '../packCommon';
import { drawSpeakerCutout } from '../../speakerCutout';
import type { EditorialAnim, EditorialContent } from '../editorialOverlay';
import type { TitleContent } from '../packTitle';
import type { SpeakerContent } from '../packSpeaker';
import { editorialAvatar, faded, pictureIn, revealStart, roundPath, stagger, textAnim, withScale, type Rect, type ThemeKit } from './shared';
import { clamp, easeOutBack } from '../../easing';

/**
 * Frames — the orange insurance-ad reference: a bold colour field, concentric rounded-square frames
 * around a photo window, the preacher breaking out over the top of the frame, chunky white sans type
 * and a small info block.
 */

interface Ink {
  ink: string;
  soft: string;
  ring: string;
  deep: string;
}

function inks(env: PackEnv, rep: string): Ink {
  const light = isLightColor(rep);
  const ink = light ? shadeHex(env.design.color, -0.7) : '#FFFFFF';
  return {
    ink,
    soft: withAlpha(ink, 0.8),
    ring: light ? withAlpha(shadeHex(env.design.color, -0.4), 0.5) : mixHex(env.design.color, '#FFFFFF', 0.35),
    deep: shadeHex(env.design.color, -0.28),
  };
}

const margin = (env: PackEnv) => (env.V ? env.W * 0.07 : 6 * env.u);

/**
 * The framed window: rings, then the picture (or a big mark), then the preacher stepping out over
 * the top edge when we have their cut-out.
 */
function framedWindow(env: PackEnv, win: Rect, k: Ink, avatar: AvatarSource | null, mark: string, rings = 3) {
  const { ctx, frame, u } = env;
  const radius = win.w * 0.16;
  const gap = Math.max(2.2 * u, win.w * 0.075);
  // Rings grow outwards one after another
  for (let i = rings; i >= 1; i--) {
    const p = easeOutBack(clamp((env.t - 0.05 - (rings - i) * 0.08) / 0.5), 1.3);
    if (p <= 0.01) continue;
    const g = gap * i * p;
    drawRoundedRectPath(ctx, win.x - g, win.y - g, win.w + g * 2, win.h + g * 2, radius + g);
    ctx.strokeStyle = k.ring;
    ctx.lineWidth = Math.max(1.5, (0.55 - i * 0.08) * u);
    ctx.stroke();
  }
  const s = easeOutBack(clamp(env.t / 0.5), 1.2);
  const cut = cutoutOf(env);
  withScale(ctx, win.x + win.w / 2, win.y + win.h / 2, s, () => {
    const path = roundPath(win, radius);
    if (!cut && avatar) {
      pictureIn(env, avatar, win, k.deep, '#FFFFFF', path);
    } else {
      path(ctx);
      ctx.fillStyle = k.deep;
      ctx.fill();
      if (!cut && mark) {
        const px = fitSingleLine(ctx, mark, 400, 'Anton', win.h * 0.5, win.w * 0.78);
        fillTextAt(ctx, mark, win.x + win.w / 2, win.y + win.h / 2 + px * 0.36, font(400, px, 'Anton'), '#FFFFFF', 'center');
      }
    }
  });
  if (cut) {
    // Inside the window, plus everything above it: the head and shoulders break out of the frame
    const t: Rect = { x: win.x - win.w * 0.12, y: win.y - win.h * 0.3, w: win.w * 1.24, h: win.h * 1.3 };
    ctx.save();
    ctx.beginPath();
    ctx.rect(t.x - win.w, 0, t.w + win.w * 2, win.y + radius);
    drawRoundedRectPath(ctx, win.x, win.y, win.w, win.h, radius);
    ctx.clip();
    faded(ctx, stagger(env, 2, 0.1, 0.5), () => drawSpeakerCutout(ctx, frame, cut, t));
    ctx.restore();
  }
}

/** Small info block: a short rule, bold first line, soft second line. */
function infoBlock(env: PackEnv, k: Ink, x: number, y: number, lines: string[], align: 'left' | 'right' = 'left', maxW = 40 * env.u) {
  const { ctx, V, u } = env;
  const list = lines.filter((l) => l && l.trim());
  if (!list.length) return;
  const px = (V ? 2.8 : 2.2) * u;
  faded(ctx, stagger(env, 5), () => {
    ctx.fillStyle = k.ink;
    ctx.fillRect(align === 'left' ? x : x - 6 * u, y, 6 * u, Math.max(2, 0.35 * u));
    list.forEach((l, i) => {
      const lpx = fitSingleLine(ctx, l, i ? 500 : 700, 'DM Sans', px, maxW);
      fillTextAt(ctx, l, x, y + 3.4 * u + i * px * 1.4, font(i ? 500 : 700, lpx, 'DM Sans'), i ? k.soft : k.ink, align);
    });
  });
}

/** White pill with the theme colour text (the "protegido" chip). */
function chip(env: PackEnv, x: number, y: number, text: string, px: number) {
  const { ctx, design } = env;
  if (!text) return 0;
  const h = px * 2.2;
  let w = 0;
  faded(ctx, stagger(env, 3), () => {
    w = drawPill(ctx, x, y, text, { fill: '#FFFFFF', color: shadeHex(design.color, -0.1), font: font(700, px, 'DM Sans'), padX: px, h });
  });
  return w;
}

function boldSpec(ink: string): RichSpec {
  return { fontFor: (_i, px) => font(700, px, 'DM Sans'), colorFor: () => ink, lineHeight: 1.08 };
}

// ── Scripture / quote ─────────────────────────────────────────────────────────

function editorialFull(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, W, H, V, u } = env;
  const k = inks(env, packFullscreenBackground(env));
  const m = margin(env);
  const S = V ? W * 0.5 : H * 0.46;
  const win: Rect = V ? { x: (W - S) / 2, y: H * 0.13, w: S, h: S } : { x: W - m - S - 4 * u, y: (H - S) / 2 + 3 * u, w: S, h: S };
  // The preacher's photo when the project has one (else the verse number / quote mark)
  const pic = editorialAvatar(env);
  framedWindow(env, win, k, avatarKind(env.frame, env.snap, { ...pic, mode: 'photo' }) === 'photo' ? pic : null, c.ghost, V ? 2 : 3);
  const boxW = V ? W - m * 2 : win.x - m - 12 * u;
  const top0 = V ? win.y + S + 12 * u : H * 0.2;
  const layout = fitRich(ctx, c, boldSpec(k.ink), boxW, V ? H * 0.38 : H * 0.5, (V ? 6.4 : 5.6) * u, 2.4 * u);
  const top = (V ? top0 : (H - layout.height) / 2 - 2 * u) + rise(env, 3);
  chip(env, m, top - 6.6 * u, c.reference, (V ? 2.8 : 2.2) * u);
  drawRich(ctx, layout, c, m, top, boxW, 'left', anim, '#FFFFFF', k.soft);
  infoBlock(env, k, m, V ? H - H * 0.1 : H - 10 * u, [c.eyebrow, c.pageLabel ? `${c.tag} · ${c.pageLabel}` : c.tag]);
}

function editorialLower(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 118 * u);
  const ink = isLightColor(design.color) ? shadeHex(design.color, -0.7) : '#FFFFFF';
  const pad = 3 * u;
  const winS = 11 * u;
  const layout = fitRich(ctx, c, boldSpec(ink), maxW - winS - pad * 3, 15 * u, 3.8 * u, 2.2 * u);
  const textW = Math.max(...layout.lines.map((l) => l.width), 30 * u);
  const w = Math.min(maxW, winS + pad * 3 + textW);
  const h = Math.max(winS + pad * 2, layout.height + pad * 2);
  const y = bottom - h + rise(env, 3);
  lowerShell(env, { x, y, w, h }, winS, null, c.ghost);
  faded(ctx, env.enter, () => drawRich(ctx, layout, c, x + winS + pad * 2, y + (h - layout.height) / 2, w - winS - pad * 3, 'left', anim, ink, withAlpha(ink, 0.7)));
  chip(env, x, y - 6 * u, c.pageLabel ? `${c.reference} · ${c.pageLabel}` : c.reference, 2 * u);
}

/** Colour card with a small framed window on its left. */
function lowerShell(env: PackEnv, r: Rect, winS: number, avatar: AvatarSource | null, mark: string) {
  const { ctx, design, u } = env;
  const pad = 3 * u;
  faded(ctx, env.enter, () => {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.25)';
    ctx.shadowBlur = 3 * u;
    drawRoundedRectPath(ctx, r.x, r.y, r.w, r.h, 2.6 * u);
    ctx.fillStyle = design.color;
    ctx.fill();
    ctx.restore();
    const win: Rect = { x: r.x + pad, y: r.y + (r.h - winS) / 2, w: winS, h: winS };
    const k = inks(env, design.color);
    drawRoundedRectPath(ctx, win.x - 1 * u, win.y - 1 * u, win.w + 2 * u, win.h + 2 * u, winS * 0.2 + 1 * u);
    ctx.strokeStyle = k.ring;
    ctx.lineWidth = Math.max(1.5, 0.3 * u);
    ctx.stroke();
    const path = roundPath(win, winS * 0.2);
    if (avatar) pictureIn(env, avatar, win, k.deep, '#FFFFFF', path);
    else {
      path(ctx);
      ctx.fillStyle = k.deep;
      ctx.fill();
      const px = fitSingleLine(ctx, mark, 400, 'Anton', winS * 0.5, winS * 0.8);
      fillTextAt(ctx, mark, win.x + winS / 2, win.y + winS / 2 + px * 0.36, font(400, px, 'Anton'), '#FFFFFF', 'center');
    }
  });
}

// ── Titles ────────────────────────────────────────────────────────────────────

function titleFull(env: PackEnv, c: TitleContent) {
  const { ctx, W, H, V, u } = env;
  const k = inks(env, packFullscreenBackground(env));
  const m = margin(env);
  const S = V ? W * 0.56 : H * 0.5;
  const win: Rect = V ? { x: (W - S) / 2, y: H * 0.14, w: S, h: S } : { x: W - m - S - 5 * u, y: (H - S) / 2 + 4 * u, w: S, h: S };
  framedWindow(env, win, k, c.avatar, c.title.trim()[0]?.toUpperCase() ?? '', V ? 2 : 3);
  const boxW = V ? W - m * 2 : win.x - m - 12 * u;
  const rich = richOf(c.title, revealStart(env));
  const layout = fitRich(ctx, rich, boldSpec(k.ink), boxW, V ? H * 0.22 : H * 0.46, (V ? 9 : 7.8) * u, 3 * u);
  const top = (V ? win.y + S + 12 * u : (H - layout.height) / 2 - 2 * u) + rise(env, 3);
  faded(ctx, stagger(env, 0), () => fillTextAt(ctx, c.churchName.toUpperCase(), m, V ? H * 0.07 : 7 * u, font(700, (V ? 2.8 : 2.2) * u, 'DM Sans'), k.ink));
  drawRich(ctx, layout, rich, m, top, boxW, 'left', textAnim(env), k.ink, k.soft);
  if (c.subtitle) chip(env, m, top + layout.height + 2.4 * u, c.subtitle, (V ? 3 : 2.4) * u);
  infoBlock(env, k, m, V ? H - H * 0.1 : H - 10 * u, [c.speakerName, c.details]);
}

function titleLower(env: PackEnv, c: TitleContent) {
  lowerText(env, c.avatar, c.title, c.subtitle || c.details, c.churchName);
}

// ── Now ministering ───────────────────────────────────────────────────────────

function speakerFull(env: PackEnv, c: SpeakerContent) {
  const { ctx, W, H, V, u } = env;
  const k = inks(env, packFullscreenBackground(env));
  const m = margin(env);
  const S = V ? W * 0.62 : H * 0.56;
  const win: Rect = V ? { x: (W - S) / 2, y: H * 0.15, w: S, h: S } : { x: W - m - S - 5 * u, y: (H - S) / 2 + 5 * u, w: S, h: S };
  framedWindow(env, win, k, c.avatar, '', V ? 2 : 3);
  const boxW = V ? W - m * 2 : win.x - m - 12 * u;
  const nf = fitWrapped(ctx, c.name, 700, 'DM Sans', (V ? 9 : 6.6) * u, 3 * u, boxW, 2);
  const blockH = nf.px * 1.06 * nf.lines.length;
  const top = (V ? win.y + S + 13 * u : (H - blockH) / 2) + rise(env, 3);
  faded(ctx, stagger(env, 0), () => fillTextAt(ctx, c.label, m, top - 3 * u, font(500, (V ? 3.2 : 2.6) * u, 'DM Sans'), k.soft));
  faded(ctx, stagger(env, 1, 0.1, 0.6), () => drawLines(ctx, nf.lines, m, top, nf.px, nf.font, k.ink, 1.06));
  if (c.role) chip(env, m, top + blockH + 2.6 * u, c.role, (V ? 3 : 2.4) * u);
  infoBlock(env, k, m, V ? H - H * 0.1 : H - 10 * u, [c.churchName, c.details ?? '']);
}

function speakerLower(env: PackEnv, c: SpeakerContent) {
  lowerText(env, c.avatar, c.name, c.role || c.churchName, c.label);
}

function lowerText(env: PackEnv, avatar: AvatarSource, main: string, sub: string, chipText: string) {
  const { ctx, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 100 * u);
  const ink = isLightColor(design.color) ? shadeHex(design.color, -0.7) : '#FFFFFF';
  const pad = 3 * u;
  const winS = 11 * u;
  const h = winS + pad * 2;
  const px = fitSingleLine(ctx, main, 700, 'DM Sans', 4.8 * u, maxW - winS - pad * 3);
  ctx.font = font(700, px, 'DM Sans');
  const w = Math.min(maxW, winS + pad * 3 + Math.max(ctx.measureText(main).width, 26 * u));
  const y = bottom - h + rise(env, 3);
  lowerShell(env, { x, y, w, h }, winS, avatar, main[0] ?? '');
  faded(ctx, env.enter, () => {
    const tx = x + winS + pad * 2;
    fillTextAt(ctx, main, tx, y + h * 0.52, font(700, px, 'DM Sans'), ink);
    if (sub) {
      const spx = fitSingleLine(ctx, sub, 500, 'DM Sans', 2.4 * u, w - winS - pad * 3);
      fillTextAt(ctx, sub, tx, y + h * 0.78, font(500, spx, 'DM Sans'), withAlpha(ink, 0.85));
    }
  });
  if (chipText) chip(env, x, y - 6 * u, chipText, 2 * u);
}

export const frames: ThemeKit = { editorialFull, editorialLower, titleFull, titleLower, speakerFull, speakerLower };
