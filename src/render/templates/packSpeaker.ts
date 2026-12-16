import type { Canvas2DContext, FrameContext } from '../types';
import { clamp, easeOutBack } from '../easing';
import { drawRoundedRectPath } from '../textEffects';
import { ghostFill, isLightColor, shadeHex, withAlpha, type ResolvedOverlayDesign } from '../overlayDesign';
import {
  avatarKind,
  drawArrowCircle,
  drawAsterisk,
  drawAvatarCircle,
  drawCheckBadge,
  drawGlassPanel,
  drawHalftone,
  drawLines,
  drawLiveTag,
  drawPill,
  drawSparkle,
  fillAvatar,
  fillTextAt,
  fitSingleLine,
  fitWrapped,
  font,
  notchedRectPath,
  paintSurface,
  popSquares,
  splitHonorific,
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
  personBoxOf,
  revealX,
  rise,
  stagger,
  type PackAnim,
  type PackEnv,
} from './packCommon';
import { drawAvatarArch } from './packTitle';
import { drawSpeakerCutout } from '../speakerCutout';
import { themeKitFor } from './themes';

/**
 * "Now ministering" in every theme pack, built around the preacher's profile picture
 * (a Media Library photo, a live crop of the preacher, or initials).
 * References: framed woman with glass cards (Glass), Hiking Crew / Lauren Smith cutouts (Cutout),
 * Jay Dwivedi widget + Abhi Rana notched card (Widget), verified word pills (Pills),
 * Workshop poster "Speaker:" (Poster), Maturidade (Broadcast).
 */

export interface SpeakerContent {
  name: string;
  label: string;
  role: string;
  churchName: string;
  /** Optional extra line (empty = none). Any field may be empty when the user hides it. */
  details?: string;
  avatar: AvatarSource;
}

/** Entry point; lower thirds get the user's position / size / width adjustment. */
export function drawSpeakerPack(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  c: SpeakerContent,
  anim: PackAnim,
): void {
  withLowerThirdAdjust(ctx, frame, design, (f) => drawSpeakerPackInner(ctx, f, design, c, anim));
}

function drawSpeakerPackInner(
  ctx: Canvas2DContext,
  frame: FrameContext,
  design: ResolvedOverlayDesign,
  c: SpeakerContent,
  anim: PackAnim,
): void {
  if (anim.alpha <= 0.005) return;
  const env = makePackEnv(ctx, frame, design, anim);
  // Aim live crops at the preacher when we know where they are
  const content: SpeakerContent = { ...c, avatar: { ...c.avatar, personBox: c.avatar.personBox ?? personBoxOf(env) } };
  ctx.save();
  ctx.globalAlpha *= anim.alpha;
  const fs = design.layout === 'fullscreen';
  const kit = themeKitFor(design.style);
  if (kit) {
    (fs ? kit.speakerFull : kit.speakerLower)(env, content);
    ctx.restore();
    return;
  }
  switch (design.style) {
    case 'ember':
      (fs ? emberFull : emberLower)(env, content);
      break;
    case 'lecture':
      (fs ? lectureFull : lectureLower)(env, content);
      break;
    case 'poster':
      (fs ? posterFull : posterLower)(env, content);
      break;
    case 'glass':
      (fs ? glassFull : glassLower)(env, content);
      break;
    case 'cutout':
      (fs ? cutoutFull : cutoutLower)(env, content);
      break;
    case 'widget':
      (fs ? widgetFull : widgetLower)(env, content);
      break;
    case 'pills':
      (fs ? pillsFull : pillsLower)(env, content);
      break;
    case 'broadcast':
      (fs ? broadcastFull : broadcastLower)(env, content);
      break;
    case 'editorial':
    default:
      (fs ? editorialFull : editorialLower)(env, content);
      break;
  }
  ctx.restore();
}

/** Pop-in scale for the avatar. */
function avatarPop(env: PackEnv, delay = 0.1): number {
  return easeOutBack(clamp((env.t - delay) / 0.5), 1.35);
}

function withScale(ctx: Canvas2DContext, cx: number, cy: number, s: number, draw: () => void) {
  if (s <= 0.01) return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  ctx.translate(-cx, -cy);
  draw();
  ctx.restore();
}

function squareAvatar(env: PackEnv, a: AvatarSource, x: number, y: number, s: number, r: number, bg: string) {
  fillAvatar(env.ctx, env.frame, env.snap, a, { x, y, w: s, h: s }, { bg, ink: '#FFFFFF' }, (cx) => drawRoundedRectPath(cx, x, y, s, s, r));
}

function hasPicture(env: PackEnv, a: AvatarSource) {
  return avatarKind(env.frame, env.snap, a) !== 'none';
}

// ── Ember ─────────────────────────────────────────────────────────────────────

function emberFull(env: PackEnv, c: SpeakerContent) {
  const { ctx, frame, snap, design, W, H, V, u } = env;
  const rep = packFullscreenBackground(env);
  const light = isLightColor(rep);
  const ink = light ? deepOf(design.color) : '#FFEBD1';
  const accent = light ? design.color : '#FFD27A';
  const labelPx = 3.2 * u;
  if (c.label) {
    drawAsterisk(ctx, 7 * u + labelPx * 0.45, 7 * u + labelPx * 0.45, labelPx * 0.48, ink);
    fillTextAt(ctx, c.label, 7 * u + labelPx * 1.4, 7 * u + labelPx * 0.8, font(500, labelPx, 'Syne'), ink);
  }
  if (c.details) fillTextAt(ctx, c.details, W - 7 * u, 7 * u + labelPx * 0.8, font(500, labelPx * 0.85, 'Syne'), withAlpha(ink, 0.75), 'right');

  const r = V ? W * 0.28 : 17 * u;
  const acx = V ? W / 2 : W - 9 * u - r;
  const acy = V ? H * 0.3 : H / 2;
  if (hasPicture(env, c.avatar)) {
    withScale(ctx, acx, acy, avatarPop(env), () => {
      ctx.save();
      ctx.strokeStyle = withAlpha(ink, 0.35);
      ctx.lineWidth = Math.max(1, 0.15 * u);
      ctx.setLineDash([0.8 * u, 1.2 * u]);
      ctx.lineDashOffset = -env.t * 2 * u;
      ctx.beginPath();
      ctx.arc(acx, acy, r + 2.4 * u, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      drawAvatarCircle(ctx, frame, snap, c.avatar, acx, acy, r, { bg: shadeHex(design.color, -0.25), ink: '#FFEBD1' });
    });
  }
  const { honorific, rest } = splitHonorific(c.name);
  const boxW = V ? W * 0.86 : W - 7 * u - (2 * r + 18 * u);
  const x = V ? W * 0.07 : 7 * u;
  const pillH = 7 * u;
  const pillY = H - 7 * u - pillH;
  // Text block sits between the label (or the avatar, when stacked) and the church pill
  const regionTop = V ? acy + r + 6 * u : 7 * u + labelPx * 2.4;
  const regionBottom = pillY - 4 * u;
  const extra = (honorific ? 6 * u : 0) + (c.role ? 6.5 * u : 0);
  const maxNamePx = Math.max(3 * u, Math.min((V ? 10 : 9) * u, (regionBottom - regionTop - extra) / 2.1));
  const nf = fitWrapped(ctx, rest, 700, 'Syne', maxNamePx, 3 * u, boxW, 2);
  const blockH = extra + nf.px * 1.02 * nf.lines.length;
  const top = Math.max(regionTop, regionTop + (regionBottom - regionTop - blockH) / 2);
  let y = top + rise(env);
  if (honorific) {
    fillTextAt(ctx, honorific, x, y + 4 * u, font(400, 4 * u, 'Syne'), withAlpha(ink, 0.85));
    y += 6 * u;
  }
  revealX(ctx, { x, y: y - 2 * u, w: boxW, h: nf.px * 1.1 * nf.lines.length + 4 * u }, stagger(env, 1, 0.1, 0.6), () => {
    y += drawLines(ctx, nf.lines, x, y, nf.px, nf.font, ink, 1.02);
  });
  if (c.role) fillTextAt(ctx, c.role, x, y + 4.5 * u, font(400, 3.4 * u, 'Syne'), accent);

  if (!c.churchName) return;
  const f = font(500, 3 * u, 'Syne');
  ctx.font = f;
  const pillW = 3 * u + ctx.measureText(c.churchName).width + 2 * u + pillH - 1 * u;
  ctx.save();
  ctx.globalAlpha *= stagger(env, 4);
  drawRoundedRectPath(ctx, x, pillY, pillW, pillH, pillH / 2);
  ctx.strokeStyle = withAlpha(ink, 0.6);
  ctx.lineWidth = Math.max(1, 0.15 * u);
  ctx.stroke();
  fillTextAt(ctx, c.churchName, x + 3 * u, pillY + pillH / 2 + 1 * u, f, ink);
  drawArrowCircle(ctx, x + pillW - pillH / 2, pillY + pillH / 2, pillH / 2 - 1 * u, accent, light ? '#FFFFFF' : shadeHex(design.color, -0.3));
  ctx.restore();
}

function emberLower(env: PackEnv, c: SpeakerContent) {
  const { ctx, frame, snap, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 100 * u);
  const h = 17 * u;
  const blockW = h;
  const pad = 3.6 * u;
  const nf = fitWrapped(ctx, c.name, 700, 'Syne', 5 * u, 2.6 * u, maxW - blockW - pad * 2, 1);
  ctx.font = nf.font;
  const w = Math.min(maxW, blockW + pad * 2 + Math.max(ctx.measureText(nf.lines[0] ?? '').width, 30 * u));
  const y = bottom - h + rise(env, 2);
  const clip = (cx: Canvas2DContext) => drawRoundedRectPath(cx, x, y, w, h, 3 * u);
  revealX(ctx, { x, y, w, h }, env.enter, () => {
    ctx.save();
    clip(ctx);
    ctx.clip();
    ctx.fillStyle = '#FFF8F0';
    ctx.fillRect(x, y, w, h);
    ctx.restore();
    paintSurface(ctx, frame, design, { x, y, w: blockW, h }, (cx) => {
      clip(cx);
      cx.clip();
      cx.beginPath();
      cx.rect(x, y, blockW, h);
    });
    drawAvatarCircle(ctx, frame, snap, c.avatar, x + blockW / 2, y + h / 2, h * 0.36, { bg: shadeHex(design.color, -0.25), ink: '#FFE3C2', ring: '#FFF8F0', ringW: 0.4 * u });
    const tx = x + blockW + pad;
    const ink = deepOf(design.color);
    fillTextAt(ctx, c.label.toUpperCase(), tx, y + 5.2 * u, font(700, 2.1 * u, 'Syne'), design.color);
    fillTextAt(ctx, nf.lines[0] ?? '', tx, y + 5.2 * u + nf.px * 1.15, nf.font, ink);
    if (c.role) fillTextAt(ctx, c.role, tx, y + h - 3 * u, font(400, 2.5 * u, 'Syne'), withAlpha(ink, 0.75));
  });
}

// ── Lecture ───────────────────────────────────────────────────────────────────

function mixedName(env: PackEnv, name: string, x: number, y: number, maxW: number, maxPx: number, ink: string): number {
  const { ctx } = env;
  const parts = name.split(/\s+/).filter(Boolean);
  const head = parts.length > 1 ? parts.slice(0, -1).join(' ') : name;
  const tail = parts.length > 1 ? parts[parts.length - 1] : '';
  const hPx = fitSingleLine(ctx, head, 700, 'DM Sans', maxPx, maxW);
  fillTextAt(ctx, head, x, y + hPx * 0.82, font(700, hPx, 'DM Sans'), ink);
  if (!tail) return hPx * 1.05;
  const tPx = fitSingleLine(ctx, tail, 500, 'Playfair Display', maxPx * 1.08, maxW, true);
  fillTextAt(ctx, tail, x, y + hPx * 1.02 + tPx * 0.82, font(500, tPx, 'Playfair Display', true), ink);
  return hPx * 1.02 + tPx * 1.05;
}

function lectureFull(env: PackEnv, c: SpeakerContent) {
  const { ctx, frame, design, W, H, V, u } = env;
  packFullscreenBackground(env);
  const m = V ? W * 0.05 : 4 * u;
  const pw = W - m * 2;
  const ph = H - m * 2;
  const py0 = m + rise(env, 2);
  const rep = paintSurface(ctx, frame, design, { x: m, y: py0, w: pw, h: ph }, (cx) => drawRoundedRectPath(cx, m, py0, pw, ph, 4 * u));
  const ink = inkOn(rep, deepOf(design.color));
  const pad = V ? W * 0.07 : 6 * u;
  // Portrait in a tall pill
  const portW = V ? pw * 0.5 : ph * 0.5;
  const portH = V ? portW * 1.35 : ph - pad * 2;
  const portX = V ? m + (pw - portW) / 2 : m + pw - pad - portW;
  const portY = py0 + pad;
  if (hasPicture(env, c.avatar)) {
    ctx.save();
    ctx.globalAlpha *= stagger(env, 1, 0.1, 0.6);
    fillAvatar(ctx, frame, env.snap, c.avatar, { x: portX, y: portY, w: portW, h: portH }, { bg: shadeHex(design.color, -0.25), ink: '#FFFFFF' }, (cx) => drawRoundedRectPath(cx, portX, portY, portW, portH, portW / 2));
    ctx.restore();
  }
  const tx = m + pad;
  const textTop = V ? portY + portH + 4 * u : py0 + ph * 0.3;
  const maxW = V ? pw - pad * 2 : pw - pad * 3 - portW;
  const labelY = V ? textTop : py0 + pad;
  drawPill(ctx, tx, labelY, c.label, { stroke: withAlpha(ink, 0.7), color: ink, font: font(500, 2.4 * u, 'DM Sans'), padX: 2.2 * u, h: 5.6 * u });
  // Name, then one row with the role pill and church name, all kept above the bottom padding
  const rowH = 6 * u;
  const bottomLimit = py0 + ph - pad;
  const nameTopMin = labelY + 5.6 * u + 3 * u;
  const maxPx = Math.max(3 * u, Math.min((V ? 9 : 9.5) * u, (bottomLimit - rowH - 3 * u - nameTopMin) / 2.15));
  const nameTop = V ? nameTopMin : Math.max(nameTopMin, Math.min(textTop, bottomLimit - rowH - 3 * u - maxPx * 2.1));
  const used = mixedName(env, c.name, tx, nameTop + rise(env), maxW, maxPx, ink);
  const rowY = nameTop + used + 2.4 * u;
  ctx.save();
  ctx.globalAlpha *= stagger(env, 3);
  let churchX = tx;
  if (c.role) {
    churchX += drawPill(ctx, tx, rowY, c.role, { fill: ink, color: isLightColor(ink) ? deepOf(design.color) : '#FFFFFF', font: font(500, 2.6 * u, 'DM Sans'), padX: 2.4 * u, h: rowH }) + 2.4 * u;
  }
  if (c.churchName) {
    const cpx = fitSingleLine(ctx, c.churchName, 500, 'DM Sans', 2.6 * u, Math.max(10 * u, tx + maxW - churchX));
    fillTextAt(ctx, c.churchName, churchX, rowY + rowH / 2 + cpx * 0.36, font(500, cpx, 'DM Sans'), withAlpha(ink, 0.8));
  }
  ctx.restore();
}

function lectureLower(env: PackEnv, c: SpeakerContent) {
  const { ctx, frame, snap, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 90 * u);
  const h = 18 * u;
  const r = h / 2 - 2.4 * u;
  const pad = 2.4 * u;
  const nameW = (() => {
    ctx.font = font(700, 4.4 * u, 'DM Sans');
    return ctx.measureText(c.name).width;
  })();
  const w = Math.min(maxW, r * 2 + pad * 3 + Math.max(nameW, 26 * u) + 4 * u);
  const y = bottom - h + rise(env, 2);
  revealX(ctx, { x, y, w, h }, env.enter, () => {
    const rep = paintSurface(ctx, frame, design, { x, y, w, h }, (cx) => drawRoundedRectPath(cx, x, y, w, h, h / 2));
    const ink = inkOn(rep, deepOf(design.color));
    drawAvatarCircle(ctx, frame, snap, c.avatar, x + pad + r, y + h / 2, r, { bg: shadeHex(design.color, -0.25), ink: '#FFFFFF', ring: withAlpha(ink, 0.5), ringW: 0.25 * u });
    const tx = x + pad * 2 + r * 2;
    drawPill(ctx, tx, y + 2.6 * u, c.label, { stroke: withAlpha(ink, 0.7), color: ink, font: font(500, 1.8 * u, 'DM Sans'), padX: 1.4 * u, h: 3.6 * u });
    const parts = c.name.split(/\s+/);
    const head = parts.length > 1 ? parts.slice(0, -1).join(' ') + ' ' : c.name;
    const tail = parts.length > 1 ? parts[parts.length - 1] : '';
    const px = fitSingleLine(ctx, c.name, 700, 'DM Sans', 4.4 * u, w - (tx - x) - pad * 2);
    const by = y + 2.6 * u + 3.6 * u + px * 1.05;
    const hw = fillTextAt(ctx, head, tx, by, font(700, px, 'DM Sans'), ink);
    if (tail) fillTextAt(ctx, tail, tx + hw, by, font(500, px * 1.06, 'Playfair Display', true), ink);
    if (c.role) fillTextAt(ctx, c.role, tx, y + h - 2.8 * u, font(400, 2.2 * u, 'DM Sans'), withAlpha(ink, 0.78));
  });
}

// ── Poster (Workshop "Speaker:") ──────────────────────────────────────────────

function posterFull(env: PackEnv, c: SpeakerContent) {
  const { ctx, frame, design, W, H, V, u } = env;
  const rep = packFullscreenBackground(env);
  const ink = isLightColor(rep) ? '#101010' : '#FFFFFF';
  const { rest } = splitHonorific(c.name);
  const surname = (rest.split(/\s+/).pop() ?? rest).toUpperCase();
  const gPx = fitSingleLine(ctx, surname, 400, 'Anton', H * (V ? 0.3 : 0.6), W * 1.02);
  fillTextAt(ctx, surname, W / 2 + (1 - env.enter) * 6 * u, H * (V ? 0.4 : 0.6), font(400, gPx, 'Anton'), ghostFill(rep), 'center');
  drawHalftone(ctx, 0, H * 0.55, W * 0.3, H * 0.45, 2.1 * u, withAlpha(ink, 0.3), 'bottom-left', env.enter);
  drawHalftone(ctx, W * 0.72, 0, W * 0.28, H * 0.32, 2.1 * u, withAlpha(ink, 0.2), 'left', env.enter);

  const cut = cutoutOf(env);
  const target = V ? { x: W * 0.12, y: H * 0.1, w: W * 0.76, h: H * 0.5 } : { x: W * 0.46, y: H * 0.08, w: W * 0.48, h: H * 0.92 };
  if (cut) {
    ctx.save();
    ctx.globalAlpha *= env.enter;
    drawSpeakerCutout(ctx, frame, cut, target);
    ctx.restore();
  } else if (hasPicture(env, c.avatar)) {
    const aw = V ? W * 0.56 : 30 * u;
    const ah = aw * 1.28;
    ctx.save();
    ctx.globalAlpha *= stagger(env, 1, 0.1, 0.6);
    drawAvatarArch(env, c.avatar, V ? (W - aw) / 2 : W - 10 * u - aw, V ? H * 0.12 : H - ah - 7 * u, aw, ah);
    ctx.restore();
  }
  fillTextAt(ctx, c.churchName.toUpperCase(), 6 * u, 8 * u, font(700, 2.4 * u, 'DM Sans'), ink);
  if (c.details) fillTextAt(ctx, c.details.toUpperCase(), W - 6 * u, 8 * u, font(500, 2.2 * u, 'DM Sans'), withAlpha(ink, 0.75), 'right');
  const x = 6 * u;
  const top = V ? H * 0.66 : H * 0.42;
  const maxW = V ? W * 0.88 : W * 0.44;
  if (c.label) fillTextAt(ctx, `${c.label.replace(/now ministering/i, 'Speaker')}:`, x, top + rise(env), font(500, 4.4 * u, 'Playfair Display', true), ink);
  const nf = fitWrapped(ctx, c.name, 600, 'Playfair Display', (V ? 9 : 8.4) * u, 3 * u, maxW, 2);
  let y = top + 3 * u;
  revealX(ctx, { x, y, w: maxW, h: nf.px * 1.1 * nf.lines.length + 3 * u }, stagger(env, 1, 0.1, 0.6), () => {
    y += drawLines(ctx, nf.lines, x, y, nf.px, nf.font, ink, 1.04);
  });
  if (c.role) {
    ctx.save();
    ctx.globalAlpha *= stagger(env, 3);
    ctx.strokeStyle = withAlpha(ink, 0.5);
    ctx.lineWidth = Math.max(1, 0.12 * u);
    ctx.beginPath();
    ctx.moveTo(x, y + 2.4 * u);
    ctx.lineTo(x + Math.min(maxW, 40 * u), y + 2.4 * u);
    ctx.stroke();
    fillTextAt(ctx, c.role.toUpperCase(), x, y + 6.6 * u, font(500, 2.4 * u, 'DM Sans'), ink);
    ctx.restore();
  }
  void design;
}

function posterLower(env: PackEnv, c: SpeakerContent) {
  const { ctx, frame, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 100 * u);
  const s = 15 * u;
  const pad = 3 * u;
  const name = c.name.toUpperCase();
  const px = fitSingleLine(ctx, name, 400, 'Anton', 6.6 * u, maxW - s - pad * 2);
  ctx.font = font(400, px, 'Anton');
  const w = Math.min(maxW, s + pad * 2 + ctx.measureText(name).width + 4 * u);
  const bandH = s * 0.66;
  const y = bottom - s + rise(env, 2);
  revealX(ctx, { x, y, w, h: s }, env.enter, () => {
    squareAvatar(env, c.avatar, x, y, s, 0, shadeHex(design.color, -0.2));
    const rep = paintSurface(ctx, frame, design, { x: x + s, y, w: w - s, h: bandH });
    const ink = inkOn(rep);
    drawHalftone(ctx, x + w - 10 * u, y, 10 * u, bandH, 1.3 * u, withAlpha(ink, 0.3), 'left');
    fillTextAt(ctx, name, x + s + pad, y + bandH / 2 + px * 0.36, font(400, px, 'Anton'), ink);
    ctx.fillStyle = '#F4EFE6';
    ctx.fillRect(x + s, y + bandH, w - s, s - bandH);
    const sub = [c.label, c.role].filter(Boolean).join('  —  ');
    fillTextAt(ctx, sub, x + s + pad, y + bandH + (s - bandH) * 0.68, font(500, 2.5 * u, 'Playfair Display', true), '#151515');
  });
}

// ── Bold editorial ────────────────────────────────────────────────────────────

function editorialFull(env: PackEnv, c: SpeakerContent) {
  const { ctx, design, W, H, V, u } = env;
  const rep = packFullscreenBackground(env);
  const light = isLightColor(rep);
  const ink = light ? '#0D0D0D' : '#FFFFFF';
  if (c.details) fillTextAt(ctx, `[${c.details.toUpperCase()}]`, 6 * u, 8 * u, font(500, 2.6 * u, 'DM Sans'), ink);
  fillTextAt(ctx, c.label, W - 6 * u, 8 * u, font(500, 2.6 * u, 'DM Sans'), ink, 'right');
  const s = V ? W * 0.5 : 34 * u;
  const ax = V ? 6 * u : W - 6 * u - s;
  const ay = V ? H * 0.14 : 14 * u;
  if (hasPicture(env, c.avatar)) {
    withScale(ctx, ax + s / 2, ay + s / 2, avatarPop(env), () => squareAvatar(env, c.avatar, ax, ay, s, 0, '#111111'));
    const sq = 4 * u;
    popSquares(ctx, [{ x: ax - sq, y: ay + s - sq, size: sq, color: '#111111' }, { x: ax - sq * 2, y: ay + s, size: sq, color: light ? '#FFFFFF' : design.color }], env.t, 0.4);
  }
  const maxW = V ? W * 0.88 : W - 18 * u - s;
  const barH = 12 * u;
  const barY = H - barH - (V ? H * 0.08 : 5 * u);
  const top = V ? ay + s + 6 * u : 14 * u;
  // The name must finish above the bar: shrink it to fit the space between
  const room = barY - 4 * u - top;
  const nf = fitWrapped(ctx, c.name, 700, 'DM Sans', Math.max(3.5 * u, Math.min((V ? 11 : 10.5) * u, room / 2.05)), 3.5 * u, maxW, 2);
  const nameH = nf.px * 0.98 * nf.lines.length;
  const nameTop = V ? top : Math.max(top, Math.min(H * 0.3, barY - 4 * u - nameH));
  revealX(ctx, { x: 6 * u, y: nameTop, w: maxW, h: nameH + 2 * u }, stagger(env, 1, 0.1, 0.6), () => {
    drawLines(ctx, nf.lines, 6 * u, nameTop + rise(env), nf.px, nf.font, ink, 0.98);
  });
  const barW = W - 12 * u;
  if (!c.role && !c.churchName) return;
  revealX(ctx, { x: 6 * u, y: barY, w: barW, h: barH }, stagger(env, 3, 0.08, 0.6), () => {
    ctx.fillStyle = '#F2EEE6';
    ctx.fillRect(6 * u, barY, barW, barH);
    fillTextAt(ctx, c.role, 9 * u, barY + barH / 2 + 1.1 * u, font(500, 3.2 * u, 'DM Sans'), '#111111');
    fillTextAt(ctx, c.churchName, 6 * u + barW - 3 * u, barY + barH / 2 + 0.9 * u, font(500, 2.6 * u, 'DM Sans'), withAlpha('#111111', 0.65), 'right');
  });
}

function editorialLower(env: PackEnv, c: SpeakerContent) {
  const { ctx, frame, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 100 * u);
  const h = 16 * u;
  const pad = 3.2 * u;
  const blockW = h;
  const px = fitSingleLine(ctx, c.name, 700, 'DM Sans', 4.8 * u, maxW - blockW - pad * 2);
  ctx.font = font(700, px, 'DM Sans');
  const w = Math.min(maxW, blockW + pad * 2 + Math.max(ctx.measureText(c.name).width, 28 * u));
  const y = bottom - h + rise(env, 2);
  revealX(ctx, { x, y, w: w + 6 * u, h }, env.enter, () => {
    ctx.fillStyle = '#F2EEE6';
    ctx.fillRect(x + blockW, y, w - blockW, h);
    paintSurface(ctx, frame, design, { x, y, w: blockW, h });
    squareAvatar(env, c.avatar, x + 1.6 * u, y + 1.6 * u, blockW - 3.2 * u, 0, '#111111');
    if (c.label) fillTextAt(ctx, `[${c.label.toUpperCase()}]`, x + blockW + pad, y + 4.6 * u, font(500, 2 * u, 'DM Sans'), withAlpha('#111111', 0.6));
    fillTextAt(ctx, c.name, x + blockW + pad, y + h / 2 + px * 0.42, font(700, px, 'DM Sans'), '#111111');
    if (c.role) fillTextAt(ctx, c.role, x + blockW + pad, y + h - 2.6 * u, font(500, 2.3 * u, 'DM Sans'), withAlpha('#111111', 0.65));
  });
  const sq = 3.6 * u;
  popSquares(ctx, [{ x: x + w, y: y - sq, size: sq, color: '#111111' }, { x: x + w - sq, y: y - sq * 2, size: sq, color: design.color }], env.t, 0.35);
}

// ── Liquid glass (framed portrait with glass cards; meeting-app tag) ─────────

function glassFull(env: PackEnv, c: SpeakerContent) {
  const { ctx, frame, snap, design, W, H, V, u } = env;
  packFullscreenBackground(env);
  // White viewfinder frame holding the portrait
  const fw = V ? W * 0.78 : 46 * u;
  const fh = V ? fw * 1.25 : H * 0.78;
  const fx = V ? (W - fw) / 2 : W * 0.5 - fw * 0.15;
  const fy = V ? H * 0.12 : (H - fh) / 2;
  const border = 1.6 * u;
  const p = stagger(env, 0, 0.1, 0.7);
  ctx.save();
  ctx.globalAlpha *= p;
  ctx.translate(0, (1 - p) * 4 * u);
  ctx.shadowColor = 'rgba(0,0,0,0.3)';
  ctx.shadowBlur = 5 * u;
  drawRoundedRectPath(ctx, fx, fy, fw, fh, 5 * u);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.globalAlpha *= p;
  ctx.translate(0, (1 - p) * 4 * u);
  fillAvatar(ctx, frame, snap, c.avatar, { x: fx + border, y: fy + border, w: fw - border * 2, h: fh - border * 2 }, { bg: shadeHex(design.color, -0.35), ink: '#FFFFFF' }, (cx) =>
    drawRoundedRectPath(cx, fx + border, fy + border, fw - border * 2, fh - border * 2, 4 * u),
  );
  // Viewfinder corners
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = Math.max(1.5, 0.3 * u);
  const k = 4 * u;
  const ins = 4 * u;
  for (const [cx, cy, dx, dy] of [
    [fx + ins, fy + ins, 1, 1],
    [fx + fw - ins, fy + ins, -1, 1],
    [fx + ins, fy + fh - ins, 1, -1],
    [fx + fw - ins, fy + fh - ins, -1, -1],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + dy * k);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + dx * k, cy);
    ctx.stroke();
  }
  ctx.restore();
  // Floating glass cards
  const cardW = V ? W * 0.74 : 40 * u;
  const nf = fitWrapped(ctx, c.name, 700, 'DM Sans', 5 * u, 2.6 * u, cardW - 8 * u, 2);
  const cardH = 6 * u + nf.px * 1.1 * nf.lines.length + (c.role ? 4 * u : 0) + 3 * u;
  const cx0 = V ? (W - cardW) / 2 : fx - cardW * 0.62;
  const cy0 = V ? fy + fh - cardH * 0.4 : fy + fh - cardH - 6 * u;
  const p2 = stagger(env, 2, 0.1, 0.6);
  ctx.save();
  ctx.globalAlpha *= p2;
  ctx.translate((1 - p2) * -4 * u, 0);
  drawGlassPanel(ctx, frame, snap, { x: cx0, y: cy0, w: cardW, h: cardH }, 3.6 * u, { frost: 0.24 });
  fillTextAt(ctx, c.label.toUpperCase(), cx0 + 4 * u, cy0 + 5 * u, font(700, 1.9 * u, 'DM Sans'), 'rgba(255,255,255,0.85)');
  const used = drawLines(ctx, nf.lines, cx0 + 4 * u, cy0 + 6.4 * u, nf.px, nf.font, '#FFFFFF', 1.08);
  if (c.role) fillTextAt(ctx, c.role, cx0 + 4 * u, cy0 + 6.4 * u + used + 3 * u, font(400, 2.4 * u, 'DM Sans'), 'rgba(255,255,255,0.85)');
  ctx.restore();
  if (!c.churchName) return;
  const p3 = stagger(env, 3, 0.1, 0.6);
  ctx.save();
  ctx.globalAlpha *= p3;
  ctx.font = font(500, 2.2 * u, 'DM Sans');
  const chipW = ctx.measureText(c.churchName).width + 7 * u;
  const chx = Math.min(V ? fx + fw - chipW - 2 * u : fx + fw - chipW * 0.4, W - chipW - 3 * u);
  const chy = fy + 5 * u;
  drawGlassPanel(ctx, frame, snap, { x: chx, y: chy, w: chipW, h: 5 * u }, 2.5 * u, { frost: 0.22 });
  ctx.fillStyle = '#4BE38A';
  ctx.beginPath();
  ctx.arc(chx + 2.6 * u, chy + 2.5 * u, 0.8 * u, 0, Math.PI * 2);
  ctx.fill();
  fillTextAt(ctx, c.churchName, chx + 4.4 * u, chy + 3.3 * u, font(500, 2.2 * u, 'DM Sans'), '#FFFFFF');
  ctx.restore();
}

function glassLower(env: PackEnv, c: SpeakerContent) {
  const { ctx, frame, snap, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 80 * u);
  const h = 12 * u;
  const r = h / 2 - 1.4 * u;
  const px = fitSingleLine(ctx, c.name, 700, 'DM Sans', 3.8 * u, maxW - h - 6 * u);
  ctx.font = font(700, px, 'DM Sans');
  const nameW = ctx.measureText(c.name).width;
  ctx.font = font(400, 2.3 * u, 'DM Sans');
  const roleW = c.role ? ctx.measureText(c.role).width : 0;
  const w = Math.min(maxW, h + Math.max(nameW, roleW) + 6 * u);
  const y = bottom - h + rise(env, 3);
  ctx.save();
  ctx.globalAlpha *= env.enter;
  drawGlassPanel(ctx, frame, snap, { x, y, w, h }, h / 2, { frost: 0.18, tint: design.color });
  drawAvatarCircle(ctx, frame, snap, c.avatar, x + h / 2, y + h / 2, r, { bg: design.color, ink: '#FFFFFF', ring: 'rgba(255,255,255,0.9)', ringW: 0.3 * u });
  const tx = x + h + 0.6 * u;
  fillTextAt(ctx, c.name, tx, y + (c.role ? h * 0.48 : h / 2 + px * 0.36), font(700, px, 'DM Sans'), '#FFFFFF');
  if (c.role) fillTextAt(ctx, c.role, tx, y + h * 0.78, font(400, 2.3 * u, 'DM Sans'), 'rgba(255,255,255,0.82)');
  ctx.restore();
  if (!c.label) return;
  ctx.save();
  ctx.globalAlpha *= stagger(env, 2);
  ctx.font = font(600, 2 * u, 'DM Sans');
  const lw = ctx.measureText(c.label).width + 6.4 * u;
  drawGlassPanel(ctx, frame, snap, { x, y: y - 5.8 * u, w: lw, h: 4.4 * u }, 2.2 * u, { frost: 0.22, shadow: false });
  drawSparkle(ctx, x + 2.4 * u, y - 5.8 * u + 2.2 * u, 1.1 * u, '#FFFFFF');
  fillTextAt(ctx, c.label, x + 4.4 * u, y - 5.8 * u + 2.95 * u, font(600, 2 * u, 'DM Sans'), '#FFFFFF');
  ctx.restore();
}

// ── Cutout (Hiking Crew, Lauren Smith) ───────────────────────────────────────

function tagPill(env: PackEnv, x: number, y: number, text: string, style: 'white' | 'color' | 'dark', i: number, avatar?: AvatarSource): number {
  if (!text || !text.trim()) return 0;
  const { ctx, frame, snap, design, u } = env;
  const p = easeOutBack(clamp((env.t - 0.3 - i * 0.12) / 0.45), 1.4);
  const h = 6 * u;
  const f = font(600, 2.5 * u, 'DM Sans');
  ctx.font = f;
  const av = avatar ? h - 1.2 * u : 0;
  const w = ctx.measureText(text).width + 4.6 * u + (av ? av + 0.6 * u : 0);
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
  if (avatar) drawAvatarCircle(ctx, frame, snap, avatar, 0.6 * u + av / 2, h / 2, av / 2, { bg: shadeHex(design.color, -0.2), ink: '#FFFFFF' });
  fillTextAt(ctx, text, 2.3 * u + (av ? av + 0.6 * u : 0), h * 0.66, f, style === 'white' ? '#14102A' : '#FFFFFF');
  ctx.restore();
  return w;
}

function cutoutFull(env: PackEnv, c: SpeakerContent) {
  const { ctx, frame, design, W, H, V, u } = env;
  const rep = packFullscreenBackground(env);
  const ink = inkOn(rep, '#14102A');
  const head = c.label.toUpperCase();
  const tf = fitWrapped(ctx, head, 400, 'Anton', H * (V ? 0.13 : 0.26), 5 * u, W * 0.92, 2);
  const top = V ? H * 0.12 : H * 0.1;
  ctx.save();
  ctx.globalAlpha *= env.enter;
  drawLines(ctx, tf.lines, W / 2, top + rise(env, 4), tf.px, tf.font, ink, 0.94, 'center');
  ctx.restore();
  const cut = cutoutOf(env);
  if (cut) {
    drawSpeakerCutout(ctx, frame, cut, V ? { x: W * 0.05, y: H * 0.26, w: W * 0.9, h: H * 0.74 } : { x: W * 0.26, y: H * 0.18, w: W * 0.48, h: H * 0.82 });
  } else if (hasPicture(env, c.avatar)) {
    const aw = V ? W * 0.6 : 30 * u;
    const ah = aw * 1.25;
    ctx.save();
    ctx.globalAlpha *= stagger(env, 1, 0.1, 0.6);
    drawAvatarArch(env, c.avatar, (W - aw) / 2, H - ah, aw, ah);
    ctx.restore();
  }
  // Name card + tags floating around the preacher
  const nameY = V ? H * 0.78 : H * 0.64;
  tagPill(env, V ? W * 0.06 : 8 * u, nameY, c.name, 'white', 0, c.avatar);
  if (c.role) tagPill(env, V ? W * 0.5 : W - 30 * u, V ? H * 0.86 : H * 0.42, c.role, 'dark', 1);
  tagPill(env, V ? W * 0.12 : 12 * u, V ? H * 0.88 : H * 0.8, c.churchName, 'color', 2);
  void design;
}

function cutoutLower(env: PackEnv, c: SpeakerContent) {
  const { ctx, frame, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 110 * u);
  const cut = cutoutOf(env);
  const name = c.name.toUpperCase();
  const tf = fitWrapped(ctx, name, 400, 'Anton', 9.5 * u, 4 * u, maxW, 1);
  const top = bottom - tf.px + rise(env, 3);
  if (!cut) {
    ctx.font = tf.font;
    const tw = ctx.measureText(tf.lines[0] ?? '').width;
    ctx.save();
    ctx.globalAlpha *= env.enter;
    drawRoundedRectPath(ctx, x - 2.4 * u, top - 2 * u, tw + 4.8 * u, tf.px + 4 * u, 2.4 * u);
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
  drawLines(ctx, tf.lines, x, top, tf.px, tf.font, '#FFFFFF', 1);
  ctx.restore();
  if (cut) drawSpeakerCutout(ctx, frame, cut, undefined, false);
  let px = x;
  px += tagPill(env, px, top - 8.6 * u, c.label, 'white', 0, c.avatar) + 1.2 * u;
  if (c.role) tagPill(env, px, top - 8.6 * u, c.role, 'color', 1);
}

// ── Widget (Abhi notched card; Jay dark widget with coloured tab) ────────────

function widgetFull(env: PackEnv, c: SpeakerContent) {
  const { ctx, frame, snap, design, W, H, V, u } = env;
  packFullscreenBackground(env);
  const cw = V ? W * 0.86 : 62 * u;
  const ch = V ? cw * 1.05 : H * 0.76;
  const cx = (W - cw) / 2;
  const cy = (H - ch) / 2 + rise(env, 4);
  const notch = V ? cw * 0.36 : 22 * u;
  const ink = inkOn(design.color, '#0E1A12');
  notchedRectPath(ctx, cx, cy, cw, ch, 4 * u, notch, notch, 'tr');
  ctx.fillStyle = design.color;
  ctx.fill();
  // Avatar sits in the notch
  const r = notch / 2 - 1.2 * u;
  withScale(ctx, cx + cw - notch / 2, cy + notch / 2, avatarPop(env, 0.2), () =>
    drawAvatarCircle(ctx, frame, snap, c.avatar, cx + cw - notch / 2 + 1 * u, cy + notch / 2 - 1 * u, r, { bg: '#1C1D22', ink: design.color }),
  );
  const pad = 5 * u;
  // Small top line (the label, else the honorific) + the big name
  const split = splitHonorific(c.name);
  const lead = c.label || split.honorific;
  const nameRest = c.label ? c.name : split.rest;
  if (lead) fillTextAt(ctx, lead, cx + pad, cy + pad + 3 * u, font(500, 3.2 * u, 'DM Sans'), withAlpha(ink, 0.8));
  // Name clears the notch and leaves the bottom row for the church name and signature
  const sigRow = 9 * u;
  const room = ch - pad * 2 - 5.5 * u - (c.role ? 6 * u : 0) - sigRow;
  const nameW = cw - pad - notch - 2 * u;
  const nf = fitWrapped(ctx, nameRest || c.name, 700, 'DM Sans', Math.max(3 * u, Math.min((V ? 9 : 8) * u, room / 2.1)), 3 * u, nameW, 2);
  let y = cy + pad + 5.5 * u;
  revealX(ctx, { x: cx, y, w: cw, h: nf.px * 1.1 * nf.lines.length + 2 * u }, stagger(env, 1, 0.1, 0.6), () => {
    y += drawLines(ctx, nf.lines, cx + pad, y, nf.px, nf.font, ink, 1.0);
  });
  if (c.role) fillTextAt(ctx, c.role, cx + pad, y + 4.4 * u, font(500, 3 * u, 'DM Sans'), withAlpha(ink, 0.8));
  // Signature-style script of the first name
  const first = splitHonorific(c.name).rest.split(/\s+/)[0] ?? c.name;
  const sp = stagger(env, 4, 0.1, 0.9);
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx, cy, cw * sp, ch);
  ctx.clip();
  ctx.font = font(700, 2.2 * u, 'DM Sans');
  const churchW = ctx.measureText(c.churchName.toUpperCase()).width;
  const sigPx = fitSingleLine(ctx, first, 500, 'Playfair Display', Math.min(9 * u, sigRow * 1.1), Math.max(10 * u, cw - pad * 2 - churchW - 4 * u), true);
  ctx.translate(cx + cw - pad, cy + ch - pad);
  ctx.rotate(-0.08);
  fillTextAt(ctx, first, 0, 0, font(500, sigPx, 'Playfair Display', true), withAlpha(ink, 0.9), 'right');
  ctx.restore();
  fillTextAt(ctx, c.churchName.toUpperCase(), cx + pad, cy + ch - pad, font(700, 2.2 * u, 'DM Sans'), withAlpha(ink, 0.7));
}

function widgetLower(env: PackEnv, c: SpeakerContent) {
  const { ctx, frame, snap, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 84 * u);
  const h = 15 * u;
  const pad = 2.6 * u;
  const r = (h - pad * 2) / 2;
  const px = fitSingleLine(ctx, c.name, 700, 'DM Sans', 4 * u, maxW - r * 2 - pad * 4);
  ctx.font = font(700, px, 'DM Sans');
  const w = Math.min(maxW, r * 2 + pad * 4 + Math.max(ctx.measureText(c.name).width, 24 * u));
  const y = bottom - h + rise(env, 3);
  ctx.save();
  ctx.globalAlpha *= env.enter;
  const tab = c.label.toUpperCase();
  if (tab) {
    ctx.font = font(700, 1.9 * u, 'DM Sans');
    const tabW = ctx.measureText(tab).width + 4 * u;
    drawRoundedRectPath(ctx, x + w - tabW - 2 * u, y - 4.2 * u, tabW, 7 * u, 2 * u);
    ctx.fillStyle = design.color;
    ctx.fill();
    fillTextAt(ctx, tab, x + w - tabW, y - 1.4 * u, font(700, 1.9 * u, 'DM Sans'), inkOn(design.color));
  }
  drawRoundedRectPath(ctx, x, y, w, h, 3.4 * u);
  ctx.fillStyle = '#1C1D22';
  ctx.fill();
  drawAvatarCircle(ctx, frame, snap, c.avatar, x + pad + r, y + h / 2, r, { bg: '#2A2B31', ink: design.color, ring: design.color, ringW: 0.3 * u });
  const tx = x + pad * 2 + r * 2;
  fillTextAt(ctx, c.name, tx, y + h * 0.47, font(700, px, 'DM Sans'), '#FFFFFF');
  if (c.role) fillTextAt(ctx, c.role, tx, y + h * 0.76, font(400, 2.3 * u, 'DM Sans'), '#9A9CA6');
  ctx.beginPath();
  ctx.arc(x + pad + r * 1.75, y + h / 2 + r * 0.7, r * 0.2, 0, Math.PI * 2);
  ctx.fillStyle = design.color;
  ctx.fill();
  ctx.strokeStyle = '#1C1D22';
  ctx.lineWidth = Math.max(1, 0.3 * u);
  ctx.stroke();
  ctx.restore();
}

// ── Word pills (verified) ─────────────────────────────────────────────────────

function namePills(env: PackEnv, c: SpeakerContent, x: number, top: number, maxW: number, px: number, align: 'left' | 'center') {
  const { ctx, frame, snap, design, u } = env;
  const h = px * 1.5;
  const gap = px * 0.24;
  const f = font(700, px, 'DM Sans');
  ctx.font = f;
  const words = c.name.split(/\s+/).filter(Boolean);
  const items = [{ kind: 'avatar' as const, text: '', w: h * 1.6 }, ...words.map((w, i) => ({ kind: (i % 2 ? 'outline' : i === words.length - 1 ? 'accent' : 'fill') as 'outline' | 'accent' | 'fill', text: w, w: ctx.measureText(w).width + px * 0.95 }))];
  const lines: Array<typeof items> = [];
  let cur: typeof items = [];
  let cw = 0;
  for (const it of items) {
    if (cur.length && cw + gap + it.w > maxW) {
      lines.push(cur);
      cur = [];
      cw = 0;
    }
    cw = cur.length ? cw + gap + it.w : it.w;
    cur.push(it);
  }
  if (cur.length) lines.push(cur);
  let n = 0;
  lines.forEach((line, li) => {
    const lw = line.reduce((a, it, i) => a + it.w + (i ? gap : 0), 0) + (li === lines.length - 1 ? h + gap : 0);
    let lx = align === 'center' ? x + (maxW - lw) / 2 : x;
    const y = top + li * (h + gap);
    for (const it of line) {
      const p = easeOutBack(clamp((env.t - 0.15 - n * 0.08) / 0.4), 1.5);
      n++;
      withScale(ctx, lx + it.w / 2, y + h / 2, p, () => {
        drawRoundedRectPath(ctx, lx, y, it.w, h, h / 2);
        if (it.kind === 'avatar') {
          ctx.fillStyle = design.color;
          ctx.fill();
          drawAvatarCircle(ctx, frame, snap, c.avatar, lx + h / 2, y + h / 2, h / 2 - 0.4 * u, { bg: shadeHex(design.color, -0.25), ink: '#FFFFFF' });
          drawSparkle(ctx, lx + it.w - h * 0.42, y + h / 2, h * 0.22, inkOn(design.color));
        } else if (it.kind === 'outline') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.strokeStyle = '#111111';
          ctx.lineWidth = Math.max(1.5, px * 0.06);
          ctx.stroke();
          fillTextAt(ctx, it.text, lx + px * 0.47, y + h / 2 + px * 0.36, f, '#111111');
        } else {
          ctx.fillStyle = it.kind === 'accent' ? design.color : '#111111';
          ctx.fill();
          fillTextAt(ctx, it.text, lx + px * 0.47, y + h / 2 + px * 0.36, f, it.kind === 'accent' ? inkOn(design.color) : '#FFFFFF');
        }
      });
      lx += it.w + gap;
    }
    if (li === lines.length - 1) {
      const p = easeOutBack(clamp((env.t - 0.2 - n * 0.08) / 0.4), 1.6);
      withScale(ctx, lx + h / 2, y + h / 2, p, () => drawCheckBadge(ctx, lx + h / 2, y + h / 2, h * 0.46, '#2F7BFF', '#FFFFFF'));
    }
  });
  return lines.length * (h + gap) - gap;
}

function pillsFull(env: PackEnv, c: SpeakerContent) {
  const { ctx, W, H, V, u } = env;
  packFullscreenBackground(env);
  const maxW = V ? W * 0.9 : W * 0.8;
  const pillTop = V ? H * 0.34 : H * 0.36;
  ctx.save();
  ctx.globalAlpha *= stagger(env, 0);
  ctx.font = font(500, 2.6 * u, 'DM Sans');
  const lw = ctx.measureText(c.label).width + 4.4 * u;
  drawPill(ctx, (W - lw) / 2, pillTop - 10 * u, c.label, { stroke: '#111111', color: '#111111', font: font(500, 2.6 * u, 'DM Sans'), padX: 2.2 * u, h: 5.4 * u });
  ctx.restore();
  const px = (V ? 7 : 7.6) * u;
  const used = namePills(env, c, (W - maxW) / 2, pillTop, maxW, px, 'center');
  // Role and church share one line under the pills
  const meta = [c.role, c.churchName].filter(Boolean).join('  ·  ');
  if (meta) {
    ctx.save();
    ctx.globalAlpha *= stagger(env, 5);
    const mpx = fitSingleLine(ctx, meta, 400, 'DM Sans', 3 * u, maxW);
    fillTextAt(ctx, meta, W / 2, Math.min(H - 5 * u, pillTop + used + 6 * u), font(400, mpx, 'DM Sans'), 'rgba(17,17,17,0.72)', 'center');
    ctx.restore();
  }
}

function pillsLower(env: PackEnv, c: SpeakerContent) {
  const { ctx, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 100 * u);
  const px = 3.8 * u;
  const top = bottom - px * 1.5 - (c.role ? 5 * u : 0);
  namePills(env, c, x, top, maxW, px, 'left');
  const label = [c.label, c.role].filter(Boolean).join(' · ');
  ctx.save();
  ctx.globalAlpha *= stagger(env, 4);
  drawPill(ctx, x, bottom - 3.8 * u, label, { fill: 'rgba(255,255,255,0.94)', color: '#111111', font: font(500, 2 * u, 'DM Sans'), padX: 1.6 * u, h: 3.8 * u });
  ctx.restore();
}

// ── Broadcast ─────────────────────────────────────────────────────────────────

function broadcastFull(env: PackEnv, c: SpeakerContent) {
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
  const as = V ? W * 0.5 : 36 * u;
  const ax = V ? W - m - as : W - m - as;
  drawLiveTag(ctx, m + s + 2 * u, m, 4.6 * u, env.t, design.color);
  const church = c.churchName.toUpperCase();
  const churchMaxW = (V ? W - m : ax - 3 * u) - (m + s + 2 * u);
  const cpx = fitSingleLine(ctx, church, 700, 'DM Sans', 2.4 * u, Math.max(10 * u, churchMaxW));
  fillTextAt(ctx, church, m + s + 2 * u, m + s - 0.6 * u, font(700, cpx, 'DM Sans'), '#FFFFFF');
  ctx.restore();
  const ay = V ? H * 0.16 : H * 0.2;
  if (hasPicture(env, c.avatar)) {
    revealX(ctx, { x: ax, y: ay, w: as, h: as * 1.2 }, stagger(env, 1, 0.1, 0.6), () => {
      fillAvatar(ctx, env.frame, env.snap, c.avatar, { x: ax, y: ay, w: as, h: as * 1.2 }, { bg: '#1E1E22', ink: '#FFFFFF' }, (cx) => {
        cx.beginPath();
        cx.rect(ax, ay, as, as * 1.2);
      });
      ctx.fillStyle = design.color;
      ctx.fillRect(ax, ay + as * 1.2 - 1 * u, as, 1 * u);
    });
  }
  const maxW = V ? W - m * 2 : W - m * 3 - as;
  // Below the date block / church line, and sized so the role bar still fits above the bottom margin
  const top = V ? ay + as * 1.2 + 5 * u : Math.max(H * 0.32, m + s + 7 * u);
  fillTextAt(ctx, c.label.toUpperCase(), m, top, font(700, 2.6 * u, 'DM Sans'), design.color);
  const avail = H - m - top - 2 * u - (c.role ? 10.6 * u : 0);
  const namePx = Math.max(4 * u, Math.min(H * (V ? 0.09 : 0.17), avail / 1.96));
  const nf = fitWrapped(ctx, c.name.toUpperCase(), 400, 'Anton', namePx, 4 * u, maxW, 2);
  nf.lines.forEach((line, i) => {
    revealX(ctx, { x: m, y: top + 1 * u + i * nf.px * 0.96, w: maxW, h: nf.px }, stagger(env, 2 + i, 0.1, 0.5), () =>
      fillTextAt(ctx, line, m, top + 1 * u + i * nf.px * 0.96 + nf.px * 0.86, nf.font, '#FFFFFF'),
    );
  });
  if (c.role) {
    const by = top + 2 * u + nf.lines.length * nf.px * 0.96 + 2 * u;
    ctx.font = font(700, 3 * u, 'DM Sans');
    const bw = Math.min(maxW, ctx.measureText(c.role.toUpperCase()).width + 5 * u);
    revealX(ctx, { x: m, y: by, w: bw, h: 6.6 * u }, stagger(env, 4, 0.1, 0.5), () => {
      ctx.fillStyle = design.color;
      ctx.fillRect(m, by, bw, 6.6 * u);
      fillTextAt(ctx, c.role.toUpperCase(), m + 2.5 * u, by + 4.4 * u, font(700, 3 * u, 'DM Sans'), inkOn(design.color));
    });
  }
}

function broadcastLower(env: PackEnv, c: SpeakerContent) {
  const { ctx, design, u } = env;
  const { x, w: maxW, bottom } = lowerThirdFrame(env, 110 * u);
  const s = 13 * u;
  const name = c.name.toUpperCase();
  const px = fitSingleLine(ctx, name, 400, 'Anton', 6 * u, maxW - s - 6 * u);
  ctx.font = font(400, px, 'Anton');
  const barW = Math.min(maxW - s, ctx.measureText(name).width + 6 * u);
  const barH = s * 0.6;
  const y = bottom - s;
  revealX(ctx, { x, y, w: s, h: s }, stagger(env, 0, 0.1, 0.4), () =>
    fillAvatar(ctx, env.frame, env.snap, c.avatar, { x, y, w: s, h: s }, { bg: design.color, ink: inkOn(design.color) }, (cx) => {
      cx.beginPath();
      cx.rect(x, y, s, s);
    }),
  );
  revealX(ctx, { x: x + s, y: y - 5 * u, w: barW, h: s + 5 * u }, stagger(env, 1, 0.1, 0.55), () => {
    const lab = c.label.toUpperCase();
    ctx.font = font(700, 2 * u, 'DM Sans');
    const lw = ctx.measureText(lab).width + 4 * u;
    if (lab) {
      ctx.fillStyle = design.color;
      ctx.fillRect(x + s, y - 4.6 * u, lw, 4.6 * u);
    }
    fillTextAt(ctx, lab, x + s + 2 * u, y - 1.4 * u, font(700, 2 * u, 'DM Sans'), inkOn(design.color));
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(x + s, y, barW, barH);
    fillTextAt(ctx, name, x + s + 3 * u, y + barH / 2 + px * 0.36, font(400, px, 'Anton'), '#0D0D0F');
    const sub = (c.role || c.churchName).toUpperCase();
    ctx.font = font(700, 2.1 * u, 'DM Sans');
    const sw = Math.min(barW, ctx.measureText(sub).width + 6 * u);
    ctx.fillStyle = '#0D0D0F';
    if (sub) ctx.fillRect(x + s, y + barH, sw, s - barH);
    fillTextAt(ctx, sub, x + s + 3 * u, y + barH + (s - barH) * 0.66, font(700, 2.1 * u, 'DM Sans'), '#FFFFFF');
  });
}
