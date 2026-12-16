import type { Canvas2DContext } from '../types';
import type { ParticleShape, VisualEffectSpec, VisualLayer } from '../../types/effect';
import { mixHex, withAlpha } from '../overlayDesign';

/**
 * Draws a visual effect over everything already on the canvas (like an adjustment layer).
 * Every frame is a pure function of time, so preview and export match exactly.
 *
 * `strength` is the clip's intensity × fade (0–1). Overlay layers draw in the canvas's current
 * transform at `width` × `height`; layers that re-process the picture (grade, bloom, blur, glitch)
 * work on the canvas pixels directly and are skipped when there is no real canvas (tests).
 */
export function drawVisualEffect(
  ctx: Canvas2DContext,
  spec: VisualEffectSpec,
  strength: number,
  localSec: number,
  clipDurationSec: number,
  width: number,
  height: number,
): void {
  if (strength <= 0.003) return;
  for (const layer of spec.layers) {
    ctx.save();
    try {
      drawLayer(ctx, layer, strength, localSec, clipDurationSec, width, height);
    } finally {
      ctx.restore();
    }
  }
}

function drawLayer(ctx: Canvas2DContext, layer: VisualLayer, k: number, t: number, dur: number, W: number, H: number) {
  switch (layer.type) {
    case 'grain':
      return drawGrain(ctx, layer.amount * k, layer.size, t, W, H);
    case 'vignette': {
      const cx = W / 2;
      const cy = H / 2;
      const outer = Math.hypot(W, H) / 2;
      const inner = outer * Math.max(0.05, 0.85 - layer.size * 0.7);
      const g = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
      g.addColorStop(0, withAlpha(layer.color, 0));
      g.addColorStop(1, withAlpha(layer.color, Math.min(1, layer.strength * 1.1 * k)));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      return;
    }
    case 'tint':
      ctx.globalCompositeOperation = layer.blend === 'normal' ? 'source-over' : layer.blend;
      ctx.globalAlpha = layer.opacity * k;
      ctx.fillStyle = layer.color;
      ctx.fillRect(0, 0, W, H);
      return;
    case 'grade': {
      const lerp = (v: number) => 1 + (v - 1) * k;
      reprocess(ctx, `brightness(${lerp(layer.brightness)}) contrast(${lerp(layer.contrast)}) saturate(${lerp(layer.saturation)})`, 'copy', 1);
      if (Math.abs(layer.warmth) > 0.01) {
        ctx.globalCompositeOperation = 'soft-light';
        ctx.globalAlpha = Math.abs(layer.warmth) * 0.45 * k;
        ctx.fillStyle = layer.warmth > 0 ? '#FF8A3D' : '#3D8BFF';
        ctx.fillRect(0, 0, W, H);
      }
      return;
    }
    case 'particles':
      return drawParticles(ctx, layer, k, t, W, H);
    case 'lightLeak':
      return drawLightLeak(ctx, layer, k, t, W, H);
    case 'letterbox': {
      const bar = layer.amount * H * k;
      if (bar < 0.5) return;
      ctx.fillStyle = layer.color;
      ctx.fillRect(0, 0, W, bar);
      ctx.fillRect(0, H - bar, W, bar);
      return;
    }
    case 'scanlines': {
      const sp = Math.max(2, (layer.spacing * H) / 1080);
      ctx.fillStyle = withAlpha('#000000', layer.opacity * k);
      for (let y = 0; y < H; y += sp) ctx.fillRect(0, y, W, sp / 2);
      // A soft bright band rolling down the screen
      const bandY = ((t * 0.12) % 1.2) * H - 0.1 * H;
      ctx.fillStyle = withAlpha('#FFFFFF', 0.035 * k);
      ctx.fillRect(0, bandY, W, H * 0.08);
      return;
    }
    case 'flash': {
      const d = Math.max(0.05, layer.duration);
      const atStart = layer.at !== 'end' ? Math.max(0, 1 - t / d) : 0;
      const atEnd = layer.at !== 'start' ? Math.max(0, 1 - (dur - t) / d) : 0;
      const a = Math.max(atStart, atEnd);
      if (a <= 0) return;
      ctx.globalAlpha = a * a * k;
      ctx.fillStyle = layer.color;
      ctx.fillRect(0, 0, W, H);
      return;
    }
    case 'bloom': {
      const c = canvasOf(ctx);
      if (!c) return;
      const r = ((2 + layer.radius * 22) * c.width) / 1920;
      reprocess(ctx, `blur(${r.toFixed(1)}px) brightness(1.2) contrast(1.15)`, 'screen', layer.strength * 0.8 * k);
      return;
    }
    case 'blur': {
      const c = canvasOf(ctx);
      if (!c) return;
      const r = (layer.amount * 9 * c.width) / 1920;
      if (r < 0.2) return;
      reprocess(ctx, `blur(${r.toFixed(1)}px)`, 'source-over', k);
      return;
    }
    case 'glitch':
      return drawGlitch(ctx, layer.amount * k, layer.frequency, t);
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Repeatable pseudo-random 0–1 for (i, salt). */
function rand(i: number, salt: number): number {
  const x = Math.sin(i * 127.1 + salt * 311.7 + i * salt * 0.013) * 43758.5453;
  return x - Math.floor(x);
}

function canvasOf(ctx: Canvas2DContext): (HTMLCanvasElement | OffscreenCanvas) | null {
  const c = (ctx as { canvas?: HTMLCanvasElement | OffscreenCanvas }).canvas;
  if (!c || typeof c.width !== 'number' || !c.width || !('filter' in ctx)) return null;
  return c;
}

// Copy of the frame for layers that redraw the picture. Drawing a canvas straight onto itself
// is unreliable (with 'copy' Chrome clears it before reading it, leaving a black frame).
let snapshot: HTMLCanvasElement | null = null;
function snapshotOf(c: HTMLCanvasElement | OffscreenCanvas): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  snapshot = snapshot ?? document.createElement('canvas');
  if (snapshot.width !== c.width) snapshot.width = c.width;
  if (snapshot.height !== c.height) snapshot.height = c.height;
  const s = snapshot.getContext('2d');
  if (!s) return null;
  s.setTransform(1, 0, 0, 1, 0, 0);
  s.globalAlpha = 1;
  s.globalCompositeOperation = 'copy';
  s.filter = 'none';
  s.drawImage(c as CanvasImageSource, 0, 0);
  return snapshot;
}

/** Redraws the frame through a CSS filter (from a snapshot of itself). */
function reprocess(ctx: Canvas2DContext, filter: string, op: GlobalCompositeOperation, alpha: number) {
  const c = canvasOf(ctx);
  if (!c || alpha <= 0.003) return;
  const src = snapshotOf(c);
  if (!src) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  (ctx as CanvasRenderingContext2D).filter = filter;
  ctx.globalCompositeOperation = op;
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(src, 0, 0);
  ctx.restore();
}

// Grain: one tile of noise, shifted every frame
let grainTile: HTMLCanvasElement | null | undefined;
function getGrainTile(): HTMLCanvasElement | null {
  if (grainTile !== undefined) return grainTile;
  grainTile = null;
  if (typeof document === 'undefined') return null;
  try {
    const n = 192;
    const c = document.createElement('canvas');
    c.width = n;
    c.height = n;
    const g = c.getContext('2d');
    if (!g) return null;
    const img = g.createImageData(n, n);
    let seed = 1234567;
    for (let i = 0; i < n * n; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const v = 128 + ((seed / 0x7fffffff - 0.5) * 255) | 0;
      img.data[i * 4] = v;
      img.data[i * 4 + 1] = v;
      img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    grainTile = c;
  } catch {
    grainTile = null;
  }
  return grainTile;
}

function drawGrain(ctx: Canvas2DContext, amount: number, size: number, t: number, W: number, H: number) {
  const tile = getGrainTile();
  if (!tile || amount <= 0.003) return;
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return;
  const frame = Math.floor(t * 24);
  const sc = Math.max(0.5, (size * Math.min(W, H)) / 1080);
  const ox = rand(frame, 7) * tile.width * sc;
  const oy = rand(frame, 8) * tile.height * sc;
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = Math.min(1, amount * 0.7);
  ctx.translate(-ox, -oy);
  ctx.scale(sc, sc);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, (W + ox) / sc + 2, (H + oy) / sc + 2);
}

const SHAPE_SCALE: Record<ParticleShape, number> = {
  dot: 0.32,
  bokeh: 2.4,
  sparkle: 1.1,
  snow: 0.45,
  ember: 0.3,
  streak: 0.18,
  confetti: 0.75,
  ring: 1.4,
};

const CONFETTI = ['#FF5E7E', '#4FC3F7', '#7CF29A', '#FFFFFF'];

const wrap = (v: number) => {
  const m = v - Math.floor(v);
  return m * 1.1 - 0.05;
};

function drawParticles(
  ctx: Canvas2DContext,
  p: Extract<VisualLayer, { type: 'particles' }>,
  k: number,
  localSec: number,
  W: number,
  H: number,
) {
  const u = Math.min(W, H) / 100;
  const t = localSec + 20; // particles are already spread out when the effect starts
  if (p.shape === 'ember' || p.shape === 'bokeh' || p.shape === 'sparkle') ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < p.count; i++) {
    const x0 = rand(i, 1);
    const y0 = rand(i, 2);
    const s = 0.55 + rand(i, 3) * 0.9;
    const sp = 0.5 + rand(i, 4);
    const ph = rand(i, 5) * Math.PI * 2;
    const v = p.speed * sp * 0.05;
    let x = x0;
    let y = y0;
    switch (p.direction) {
      case 'up':
        y = y0 - v * t;
        x = x0 + 0.012 * Math.sin(t * 0.7 * sp + ph);
        break;
      case 'down':
        y = y0 + v * t;
        x = x0 + (p.shape === 'snow' || p.shape === 'confetti' ? 0.02 : 0.006) * Math.sin(t * 0.9 * sp + ph);
        break;
      case 'left':
        x = x0 - v * t;
        y = y0 + 0.01 * Math.sin(t * 0.6 * sp + ph);
        break;
      case 'right':
        x = x0 + v * t;
        y = y0 + 0.01 * Math.sin(t * 0.6 * sp + ph);
        break;
      case 'float':
        x = x0 + 0.03 * Math.sin(t * 0.21 * sp + ph) + v * 0.25 * t;
        y = y0 + 0.03 * Math.cos(t * 0.17 * sp + ph * 1.3) - v * 0.35 * t;
        break;
      case 'outward': {
        const ang = ph;
        const r = ((rand(i, 6) + v * t) % 1) * 0.75;
        x = 0.5 + Math.cos(ang) * r * (H / W);
        y = 0.5 + Math.sin(ang) * r;
        break;
      }
    }
    const px = (p.direction === 'outward' ? x : wrap(x)) * W;
    const py = (p.direction === 'outward' ? y : wrap(y)) * H;
    let a = p.opacity * k;
    if (p.twinkle) a *= 0.5 + 0.5 * Math.sin(t * 2.3 * sp + ph);
    if (p.shape === 'ember') a *= 0.65 + 0.35 * Math.sin(t * 9 * sp + ph);
    if (p.direction === 'outward') a *= Math.min(1, Math.hypot(x - 0.5, y - 0.5) * 6);
    if (a <= 0.01) continue;
    const r = Math.max(0.6, p.size * s * SHAPE_SCALE[p.shape] * u);
    drawParticle(ctx, p, i, px, py, r, a, t, sp, ph, u);
  }
}

function drawParticle(
  ctx: Canvas2DContext,
  p: Extract<VisualLayer, { type: 'particles' }>,
  i: number,
  x: number,
  y: number,
  r: number,
  a: number,
  t: number,
  sp: number,
  ph: number,
  u: number,
) {
  const color = p.color;
  switch (p.shape) {
    case 'dot':
    case 'snow':
      ctx.fillStyle = withAlpha(color, a);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      return;
    case 'ember':
      ctx.fillStyle = withAlpha(color, a * 0.25);
      ctx.beginPath();
      ctx.arc(x, y, r * 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = withAlpha(mixHex(color, '#FFFFFF', 0.55), a);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      return;
    case 'bokeh':
      ctx.fillStyle = withAlpha(color, a * 0.32);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = withAlpha(mixHex(color, '#FFFFFF', 0.3), a * 0.45);
      ctx.lineWidth = Math.max(1, r * 0.08);
      ctx.stroke();
      return;
    case 'ring':
      ctx.strokeStyle = withAlpha(color, a);
      ctx.lineWidth = Math.max(1, r * 0.14);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
      return;
    case 'sparkle': {
      const s = r * (0.7 + 0.3 * Math.sin(t * 3 * sp + ph));
      ctx.fillStyle = withAlpha(color, a);
      ctx.beginPath();
      ctx.moveTo(x, y - s * 2);
      ctx.quadraticCurveTo(x, y, x + s * 2, y);
      ctx.quadraticCurveTo(x, y, x, y + s * 2);
      ctx.quadraticCurveTo(x, y, x - s * 2, y);
      ctx.quadraticCurveTo(x, y, x, y - s * 2);
      ctx.fill();
      return;
    }
    case 'streak': {
      const len = u * 3.5 * (0.6 + sp * 0.5);
      const [dx, dy] =
        p.direction === 'up' ? [0, -1] : p.direction === 'left' ? [-1, 0] : p.direction === 'right' ? [1, 0] : [0.12, 1];
      ctx.strokeStyle = withAlpha(color, a);
      ctx.lineWidth = Math.max(1, r);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - dx * len, y - dy * len);
      ctx.stroke();
      return;
    }
    case 'confetti': {
      const c = i % 5 === 0 ? color : CONFETTI[i % CONFETTI.length];
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ph + t * 2 * sp);
      ctx.scale(1, Math.cos(t * 3.1 * sp + ph));
      ctx.fillStyle = withAlpha(c, a);
      ctx.fillRect(-r, -r * 0.6, r * 2, r * 1.2);
      ctx.restore();
      return;
    }
  }
}

function drawLightLeak(
  ctx: Canvas2DContext,
  l: Extract<VisualLayer, { type: 'lightLeak' }>,
  k: number,
  t: number,
  W: number,
  H: number,
) {
  const drift = Math.sin(t * l.speed * 0.35) * 0.22;
  const pulse = 0.85 + 0.15 * Math.sin(t * l.speed * 0.6 + 1.3);
  const anchors: Array<[number, number]> =
    l.position === 'left'
      ? [[0, 0.5 + drift]]
      : l.position === 'right'
        ? [[1, 0.5 + drift]]
        : l.position === 'top'
          ? [[0.5 + drift, 0]]
          : l.position === 'bottom'
            ? [[0.5 + drift, 1]]
            : [
                [0, drift * 0.5],
                [1, 1 - drift * 0.5],
              ];
  ctx.globalCompositeOperation = 'screen';
  const R = Math.max(W, H) * 0.62 * pulse;
  for (const [ax, ay] of anchors) {
    const x = ax * W;
    const y = ay * H;
    const g = ctx.createRadialGradient(x, y, 0, x, y, R);
    g.addColorStop(0, withAlpha(mixHex(l.color, '#FFFFFF', 0.25), l.opacity * k));
    g.addColorStop(0.45, withAlpha(l.color, l.opacity * 0.5 * k));
    g.addColorStop(1, withAlpha(l.color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
}

function drawGlitch(ctx: Canvas2DContext, amount: number, frequency: number, t: number) {
  const c = canvasOf(ctx);
  if (!c || amount <= 0.01) return;
  const bucket = Math.floor(t / 0.09);
  if (rand(bucket, 9) > frequency * 0.55) return;
  const src = snapshotOf(c);
  if (!src) return;
  const cw = c.width;
  const ch = c.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const slices = 2 + Math.floor(rand(bucket, 10) * 5);
  for (let s = 0; s < slices; s++) {
    const sy = rand(bucket, 11 + s) * ch;
    const sh = (0.01 + rand(bucket, 30 + s) * 0.07) * ch;
    const dx = (rand(bucket, 50 + s) - 0.5) * amount * 0.14 * cw;
    ctx.drawImage(src, 0, sy, cw, sh, dx, sy, cw, sh);
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = withAlpha(s % 2 ? '#FF2E88' : '#2EE6FF', 0.18 * amount);
    ctx.fillRect(0, sy, cw, sh);
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.restore();
}
