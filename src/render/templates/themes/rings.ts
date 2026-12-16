import { drawRoundedRectPath } from '../../textEffects';
import { isLightColor, shadeHex, withAlpha } from '../../overlayDesign';
import { drawLines, drawRich, drawSparkle, fillTextAt, fitRich, fitSingleLine, fitWrapped, font, type AvatarSource, type RichSpec } from '../overlayKit';
import { cutoutOf, lowerThirdFrame, packFullscreenBackground, richOf, rise, type PackEnv } from '../packCommon';
import { drawSpeakerCutout } from '../../speakerCutout';
import type { EditorialAnim, EditorialContent } from '../editorialOverlay';
import type { TitleContent } from '../packTitle';
import type { SpeakerContent } from '../packSpeaker';
import { faded, pictureIn, pop, revealStart, stagger, tagRow, textAnim, withScale, type ThemeKit } from './shared';
import { clamp, easeOutCubic } from '../../easing';

/**
 * Rings — the vivid green brand-kit reference: a bright colour field, big circle rings sweeping
 * round a round picture (the preacher stepping out of it), sparkles and bold rounded type in a
 * deep shade of the same colour.
 */

interface Kit {
  ink: string;
  soft: string;
  deep: string;
  bright: string;
}

function kitOn(env: PackEnv, rep: string): Kit {
  const deep = shadeHex(env.design.color, -0.62);
  const light = isLightColor(rep);
  const ink = light ? deep : '#FFFFFF';
  return { ink, soft: withAlpha(ink, 0.75), deep, bright: env.design.color };
}

const margin = (env: PackEnv) => (env.V ? env.W * 0.07 : 6 * env.u);

/** Sweeping rings around (cx, cy), the round picture (or a mark), sparkles; the cut-out steps out of the top. */
function ringPicture(env: PackEnv, k: Kit, cx: number, cy: number, R: number, avatar: AvatarSource | null, mark: string) {
  const { ctx, frame, u } = env;
  const radii = [1.2, 1.44, 1.72];
  radii.forEach((f, i) => {
    const p = easeOutCubic(clamp((env.t - 0.05 - i * 0.1) / 0.8));
    if (p <= 0.01) return;
    const a0 = -Math.PI / 2 + i * 0.9 + env.t * 0.08 * (i % 2 ? -1 : 1);
    ctx.beginPath();
    ctx.arc(cx, cy, R * f, a0, a0 + Math.PI * 2 * p);
    ctx.strokeStyle = withAlpha(k.ink, 0.5 - i * 0.12);
    ctx.lineWidth = Math.max(1.5, (0.5 - i * 0.1) * u);
    ctx.stroke();
  });
  const cut = cutoutOf(env);
  const s = pop(env, 0.05, 0.5);
  withScale(ctx, cx, cy, s, () => {
    const circle = (c: typeof ctx) => {
      c.beginPath();
      c.arc(cx, cy, R, 0, Math.PI * 2);
    };
    if (!cut && avatar) {
      pictureIn(env, avatar, { x: cx - R, y: cy - R, w: R * 2, h: R * 2 }, k.deep, k.bright, circle);
    } else {
      circle(ctx);
      ctx.fillStyle = k.deep;
      ctx.fill();
      if (!cut && mark) {
        const px = fitSingleLine(ctx, mark, 700, 'DM Sans', R * 0.8, R * 1.5);
        fillTextAt(ctx, mark, cx, cy + px * 0.36, font(700, px, 'DM Sans'), k.bright, 'center');
      }
    }
  });
  if (cut) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - R * 1.6, 0, R * 3.2, cy);
    ctx.moveTo(cx + R, cy);
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    faded(ctx, stagger(env, 2, 0.1, 0.5), () => drawSpeakerCutout(ctx, frame, cut, { x: cx - R * 1.25, y: cy - R * 1.55, w: R * 2.5, h: R * 2.55 }));
    ctx.restore();
  }
  // Sparkles that twinkle
  const sp: Array<[number, number, number]> = [
    [cx + R * 1.3, cy - R * 1.05, 1.1],
    [cx - R * 1.38, cy + R * 0.7, 0.8],
    [cx + R * 1.52, cy + R * 0.55, 0.6],
  ];
  sp.forEach(([x, y, size], i) => {
    const p = pop(env, 0.4 + i * 0.12);
    const tw = 0.85 + 0.15 * Math.sin(env.t * 2.2 + i * 2);
    withScale(ctx, x, y, p * tw, () => drawSparkle(ctx, x, y, size * 2.2 * u, k.ink));
  });
}

function boldSpec(c: { emphasisFrom: number }, k: Kit): RichSpec {
  return {
    fontFor: (i, px) => font(i === -2 || i >= c.emphasisFrom ? 700 : 500, px, 'DM Sans'),
    colorFor: (i) => (i >= c.emphasisFrom ? k.ink : k.soft),
    lineHeight: 1.12,
  };
}

/** Tag pills; over video (lower thirds) they're filled with the bright colour so they stand out. */
function pills(env: PackEnv, k: Kit, x: number, y: number, items: Array<string | undefined>, maxW: number, px: number, onVideo = false) {
  return tagRow(env, x, y, items.filter((s): s is string => Boolean(s && s.trim())), maxW, {
    px,
    filled: onVideo ? k.bright : k.ink,
    filledInk: onVideo ? k.deep : isLightColor(k.ink) ? k.deep : k.bright,
    light: onVideo ? k.deep : '',
    lightInk: onVideo ? k.bright : k.ink,
    outline: onVideo ? undefined : k.ink,
    maxRows: 1,
  });
}

// ── Scripture / quote ─────────────────────────────────────────────────────────

function editorialFull(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, W, H, V, u } = env;
  const k = kitOn(env, packFullscreenBackground(env));
  const m = margin(env);
  const R = V ? W * 0.16 : H * 0.17;
  const ccx = V ? W / 2 : W - m - R * 1.8;
  const ccy = V ? H * 0.2 : H * 0.34;
  ringPicture(env, k, ccx, ccy, R, null, c.ghost);
  const boxW = V ? W - m * 2 : ccx - R * 1.9 - m;
  const layout = fitRich(ctx, c, boldSpec(c, k), boxW, V ? H * 0.42 : H * 0.56, (V ? 6.6 : 5.6) * u, 2.4 * u);
  const top = (V ? H * 0.38 : (H - layout.height) / 2 + 3 * u) + rise(env, 3);
  const pillPx = (V ? 2.8 : 2.2) * u;
  pills(env, k, m, top - pillPx * 2.3 - 3 * u, [c.reference, c.tag, c.pageLabel], boxW, pillPx);
  drawRich(ctx, layout, c, m, top, boxW, 'left', anim, k.ink, k.soft);
}

function editorialLower(env: PackEnv, c: EditorialContent, anim: EditorialAnim) {
  const { ctx, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 118 * u);
  const k = kitOn(env, design.color);
  const pad = 3 * u;
  const R = 5 * u;
  const layout = fitRich(ctx, c, boldSpec(c, k), maxW - R * 2 - pad * 3, 15 * u, 3.8 * u, 2.2 * u);
  const textW = Math.max(...layout.lines.map((l) => l.width), 30 * u);
  const w = Math.min(maxW, R * 2 + pad * 3 + textW);
  const h = Math.max(R * 2 + pad * 2, layout.height + pad * 2);
  const y = bottom - h + rise(env, 3);
  shell(env, k, x, y, w, h, R, null, c.ghost);
  faded(ctx, env.enter, () => drawRich(ctx, layout, c, x + R * 2 + pad * 2, y + (h - layout.height) / 2, w - R * 2 - pad * 3, 'left', anim, k.ink, k.soft));
  pills(env, k, x, y - 2 * u * 2.3 - 1.4 * u, [c.reference, c.pageLabel ? `${c.tag} · ${c.pageLabel}` : c.tag], maxW, 2 * u, true);
}

/** Bright rounded card with a ringed circle on the left and a sparkle on the right. */
function shell(env: PackEnv, k: Kit, x: number, y: number, w: number, h: number, R: number, avatar: AvatarSource | null, mark: string) {
  const { ctx, u } = env;
  const pad = 3 * u;
  faded(ctx, env.enter, () => {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.22)';
    ctx.shadowBlur = 3 * u;
    drawRoundedRectPath(ctx, x, y, w, h, Math.min(h / 2, 4 * u));
    ctx.fillStyle = k.bright;
    ctx.fill();
    ctx.restore();
    const cx = x + pad + R;
    const cy = y + h / 2;
    const circle = (c: typeof ctx) => {
      c.beginPath();
      c.arc(cx, cy, R, 0, Math.PI * 2);
    };
    if (avatar) pictureIn(env, avatar, { x: cx - R, y: cy - R, w: R * 2, h: R * 2 }, k.deep, k.bright, circle);
    else {
      circle(ctx);
      ctx.fillStyle = k.deep;
      ctx.fill();
      const px = fitSingleLine(ctx, mark, 700, 'DM Sans', R * 0.8, R * 1.5);
      fillTextAt(ctx, mark, cx, cy + px * 0.36, font(700, px, 'DM Sans'), k.bright, 'center');
    }
    const sweep = easeOutCubic(clamp((env.t - 0.1) / 0.7));
    ctx.beginPath();
    ctx.arc(cx, cy, R + 1 * u, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * sweep);
    ctx.strokeStyle = k.ink;
    ctx.lineWidth = Math.max(1.5, 0.3 * u);
    ctx.stroke();
    const sx = x + w - 2.6 * u;
    withScale(ctx, sx, y + 2.6 * u, pop(env, 0.4), () => drawSparkle(ctx, sx, y + 2.6 * u, 1.3 * u, k.ink));
  });
}

// ── Titles ────────────────────────────────────────────────────────────────────

function titleFull(env: PackEnv, c: TitleContent) {
  const { ctx, W, H, V, u } = env;
  const k = kitOn(env, packFullscreenBackground(env));
  const m = margin(env);
  const R = V ? W * 0.27 : H * 0.25;
  const ccx = V ? W / 2 : W - m - R * 1.85;
  const ccy = V ? H * 0.27 : H * 0.52;
  ringPicture(env, k, ccx, ccy, R, c.avatar, c.title.trim()[0]?.toUpperCase() ?? '');
  const boxW = V ? W - m * 2 : ccx - R * 1.9 - m;
  const rich = richOf(c.title, revealStart(env));
  const layout = fitRich(ctx, rich, boldSpec(rich, k), boxW, V ? H * 0.22 : H * 0.46, (V ? 9 : 7.6) * u, 3 * u);
  // Centre the whole block (title, subtitle, pills) in landscape
  const extra = (c.subtitle ? 6 * u : 0) + 7 * u;
  const top = (V ? ccy + R * 1.9 + 6 * u : (H - layout.height - extra) / 2 + 2 * u) + rise(env, 3);
  faded(ctx, stagger(env, 0), () => fillTextAt(ctx, c.churchName, m, V ? H * 0.06 : 7 * u, font(700, (V ? 3 : 2.4) * u, 'DM Sans'), k.ink));
  drawRich(ctx, layout, rich, m, top, boxW, 'left', textAnim(env), k.ink, k.soft);
  let y = top + layout.height + 2.6 * u;
  if (c.subtitle) {
    const spx = fitSingleLine(ctx, c.subtitle, 500, 'DM Sans', (V ? 3.4 : 2.8) * u, boxW);
    faded(ctx, stagger(env, 3), () => fillTextAt(ctx, c.subtitle, m, y + spx, font(500, spx, 'DM Sans'), k.soft));
    y += spx * 2;
  }
  pills(env, k, m, y + 1.6 * u, [c.speakerName, c.details], boxW, (V ? 2.6 : 2.1) * u);
}

function titleLower(env: PackEnv, c: TitleContent) {
  lowerName(env, c.avatar, c.title, c.subtitle || c.churchName, c.details);
}

// ── Now ministering ───────────────────────────────────────────────────────────

function speakerFull(env: PackEnv, c: SpeakerContent) {
  const { ctx, W, H, V, u } = env;
  const k = kitOn(env, packFullscreenBackground(env));
  const m = margin(env);
  const R = V ? W * 0.3 : H * 0.27;
  const ccx = V ? W / 2 : W - m - R * 1.85;
  const ccy = V ? H * 0.28 : H * 0.52;
  ringPicture(env, k, ccx, ccy, R, c.avatar, '');
  const boxW = V ? W - m * 2 : ccx - R * 1.9 - m;
  const nf = fitWrapped(ctx, c.name, 700, 'DM Sans', (V ? 9 : 7) * u, 3 * u, boxW, 3);
  const blockH = nf.px * 1.06 * nf.lines.length;
  const top = (V ? ccy + R * 1.9 + 10 * u : (H - blockH) / 2 + 2 * u) + rise(env, 3);
  pills(env, k, m, top - 2.2 * u * 2.3 - 3 * u, [c.label, c.details], boxW, (V ? 2.6 : 2.2) * u);
  faded(ctx, stagger(env, 1, 0.1, 0.6), () => drawLines(ctx, nf.lines, m, top, nf.px, nf.font, k.ink, 1.06));
  const meta = [c.role, c.churchName].filter(Boolean).join(' · ');
  if (meta) {
    const mpx = fitSingleLine(ctx, meta, 500, 'DM Sans', (V ? 3.4 : 2.8) * u, boxW);
    faded(ctx, stagger(env, 3), () => fillTextAt(ctx, meta, m, top + blockH + 2.4 * u + mpx, font(500, mpx, 'DM Sans'), k.soft));
  }
}

function speakerLower(env: PackEnv, c: SpeakerContent) {
  lowerName(env, c.avatar, c.name, c.role || c.churchName, c.label);
}

function lowerName(env: PackEnv, avatar: AvatarSource, main: string, sub: string, pill: string) {
  const { ctx, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 96 * u);
  const k = kitOn(env, design.color);
  const pad = 3 * u;
  const R = 5.4 * u;
  const h = R * 2 + pad * 2;
  const px = fitSingleLine(ctx, main, 700, 'DM Sans', 4.8 * u, maxW - R * 2 - pad * 3 - 4 * u);
  ctx.font = font(700, px, 'DM Sans');
  const w = Math.min(maxW, R * 2 + pad * 3 + 4 * u + Math.max(ctx.measureText(main).width, 24 * u));
  const y = bottom - h + rise(env, 3);
  shell(env, k, x, y, w, h, R, avatar, main[0] ?? '');
  faded(ctx, env.enter, () => {
    const tx = x + R * 2 + pad * 2;
    fillTextAt(ctx, main, tx, y + h * 0.52, font(700, px, 'DM Sans'), k.ink);
    if (sub) {
      const spx = fitSingleLine(ctx, sub, 500, 'DM Sans', 2.4 * u, w - R * 2 - pad * 3 - 4 * u);
      fillTextAt(ctx, sub, tx, y + h * 0.78, font(500, spx, 'DM Sans'), k.soft);
    }
  });
  if (pill) pills(env, k, x, y - 2 * u * 2.3 - 1.4 * u, [pill], maxW, 2 * u, true);
}

export const rings: ThemeKit = { editorialFull, editorialLower, titleFull, titleLower, speakerFull, speakerLower };
