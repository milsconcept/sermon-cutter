import type { SegmentTransitionType } from '../types/project';
import { clamp, easeOutCubic } from './easing';
import type { Canvas2DContext } from './types';

export interface VideoTransitionDescriptor {
  id: SegmentTransitionType;
  label: string;
  category:
    | 'Dissolve & Fade'
    | 'Slide & Flip'
    | 'Wipe & Blinds'
    | 'Shape & Iris'
    | 'Zoom & Motion'
    | 'Optics & Glitch';
  description: string;
}

export const VIDEO_TRANSITION_CATALOG: VideoTransitionDescriptor[] = [
  // Dissolve & Fade (8)
  { id: 'cut', label: 'Hard Cut', category: 'Dissolve & Fade', description: 'Instantaneous switch with zero overlap.' },
  { id: 'crossfade', label: 'Crossfade Dissolve', category: 'Dissolve & Fade', description: 'Smooth alpha blend between clips.' },
  { id: 'additive-dissolve', label: 'Additive Light Dissolve', category: 'Dissolve & Fade', description: 'Screen/lighter glow peak across cut.' },
  { id: 'luma-dissolve', label: 'Luma Sweep Fade', category: 'Dissolve & Fade', description: 'Highlights emerge ahead of shadows.' },
  { id: 'fade-black', label: 'Dip to Black', category: 'Dissolve & Fade', description: 'Fades through pure obsidian black.' },
  { id: 'fade-white', label: 'Dip to White Flash', category: 'Dissolve & Fade', description: 'Quick luminous white flash dip.' },
  { id: 'fade-orange', label: 'Dip to Brand Orange', category: 'Dissolve & Fade', description: 'Editorial dip through #FF6B2B studio orange.' },
  { id: 'blur-dissolve', label: 'Gaussian Blur Dissolve', category: 'Dissolve & Fade', description: 'Optical rack-focus blur crossfade.' },

  // Slide & Flip (10)
  { id: 'slide-left', label: 'Push Left', category: 'Slide & Flip', description: 'Incoming pushes outgoing off left edge.' },
  { id: 'slide-right', label: 'Push Right', category: 'Slide & Flip', description: 'Incoming pushes outgoing off right edge.' },
  { id: 'slide-up', label: 'Push Up', category: 'Slide & Flip', description: 'Incoming pushes outgoing upward.' },
  { id: 'slide-down', label: 'Push Down', category: 'Slide & Flip', description: 'Incoming pushes outgoing downward.' },
  { id: 'cover-left', label: 'Cover from Right', category: 'Slide & Flip', description: 'New frame glides over fixed outgoing frame.' },
  { id: 'cover-right', label: 'Cover from Left', category: 'Slide & Flip', description: 'New frame glides over from left edge.' },
  { id: 'cover-up', label: 'Cover from Bottom', category: 'Slide & Flip', description: 'Vertical card cover reveal from bottom.' },
  { id: 'reveal-left', label: 'Uncover Slide Left', category: 'Slide & Flip', description: 'Outgoing slides off left revealing incoming underneath.' },
  { id: 'flip-horizontal', label: '3D Card Flip Y', category: 'Slide & Flip', description: 'Horizontal axis card turn between scenes.' },
  { id: 'flip-vertical', label: '3D Card Flip X', category: 'Slide & Flip', description: 'Vertical axis card flip between scenes.' },

  // Wipe & Blinds (12)
  { id: 'wipe', label: 'Linear Wipe Left', category: 'Wipe & Blinds', description: 'Crisp vertical edge wipes right-to-left.' },
  { id: 'wipe-right', label: 'Linear Wipe Right', category: 'Wipe & Blinds', description: 'Crisp vertical edge wipes left-to-right.' },
  { id: 'wipe-up', label: 'Linear Wipe Up', category: 'Wipe & Blinds', description: 'Horizontal line rises from bottom to top.' },
  { id: 'wipe-down', label: 'Linear Wipe Down', category: 'Wipe & Blinds', description: 'Horizontal line drops from top to bottom.' },
  { id: 'wipe-diagonal-tl', label: 'Diagonal Wipe TL', category: 'Wipe & Blinds', description: 'Angled slash wipe from top-left corner.' },
  { id: 'wipe-diagonal-tr', label: 'Diagonal Wipe TR', category: 'Wipe & Blinds', description: 'Angled slash wipe from top-right corner.' },
  { id: 'barn-door-open', label: 'Barn Door Open', category: 'Wipe & Blinds', description: 'Splits outward horizontally from center seam.' },
  { id: 'barn-door-close', label: 'Barn Door Close', category: 'Wipe & Blinds', description: 'Incoming shutters close inward from edges.' },
  { id: 'curtain-open', label: 'Vertical Curtain Open', category: 'Wipe & Blinds', description: 'Top and bottom drapes open from horizontal center.' },
  { id: 'venetian-h', label: 'Horizontal Venetian Blinds', category: 'Wipe & Blinds', description: 'Stacked horizontal louver slats flip reveal.' },
  { id: 'venetian-v', label: 'Vertical Venetian Blinds', category: 'Wipe & Blinds', description: 'Vertical architectural slats sweep open.' },
  { id: 'checkerboard', label: 'Checkerboard Grid', category: 'Wipe & Blinds', description: 'Staggered 8x5 geometric tile reveal.' },

  // Shape & Iris (8)
  { id: 'iris-in', label: 'Circle Iris Expand', category: 'Shape & Iris', description: 'Circular aperture blooms from center outward.' },
  { id: 'iris-out', label: 'Circle Iris Contract', category: 'Shape & Iris', description: 'Outgoing closes to pinpoint before incoming.' },
  { id: 'diamond-iris', label: 'Diamond Mask Expand', category: 'Shape & Iris', description: '4-point rotated diamond spotlight reveal.' },
  { id: 'starburst', label: 'Starburst Multi-Ray', category: 'Shape & Iris', description: '8-point star aperture bloom.' },
  { id: 'clock-wipe', label: 'Clock Radial Wipe', category: 'Shape & Iris', description: '360-degree clockwise sweep around center.' },
  { id: 'clock-double', label: 'Dual Clock Wedge', category: 'Shape & Iris', description: 'Twin opposing 180-degree fan blades.' },
  { id: 'box-grow', label: 'Center Box Expand', category: 'Shape & Iris', description: 'Clean editorial rectangle zooms from center.' },
  { id: 'inset-frame', label: 'Frame Inset Collapse', category: 'Shape & Iris', description: 'Outgoing shrinks into floating card over incoming.' },

  // Zoom & Motion (6)
  { id: 'zoom-in', label: 'Zoom Punch In', category: 'Zoom & Motion', description: 'High-energy scale push across cut seam.' },
  { id: 'zoom-out', label: 'Zoom Pull Out', category: 'Zoom & Motion', description: 'Camera pulls backward into wider incoming shot.' },
  { id: 'whip-pan-left', label: 'Whip Pan Left', category: 'Zoom & Motion', description: 'Fast horizontal camera whip with streak echoes.' },
  { id: 'whip-pan-right', label: 'Whip Pan Right', category: 'Zoom & Motion', description: 'Fast rightward camera whip smear.' },
  { id: 'spin-cw', label: 'Swirl Rotate CW', category: 'Zoom & Motion', description: 'Clockwise zoom twist bridge.' },
  { id: 'spin-ccw', label: 'Swirl Rotate CCW', category: 'Zoom & Motion', description: 'Counter-clockwise zoom twist bridge.' },

  // Optics & Glitch (6)
  { id: 'light-leak', label: 'Orange Cinema Light Leak', category: 'Optics & Glitch', description: 'Sweeping warm lens flare veil across splice.' },
  { id: 'film-burn', label: 'Analog Film Burn', category: 'Optics & Glitch', description: 'Organic bright orange/amber exposure burn.' },
  { id: 'glitch-rgb', label: 'Digital RGB Glitch', category: 'Optics & Glitch', description: 'Chromatic band stutter & slice displacement.' },
  { id: 'scanline-slice', label: 'Scanline Ribbon Slice', category: 'Optics & Glitch', description: 'High-tech staggered horizontal ribbon wipe.' },
  { id: 'pixelate', label: 'Mosaic Pixel Morph', category: 'Optics & Glitch', description: 'Progressive chunky pixelation dissolve.' },
  { id: 'letterbox-snap', label: 'Cinema Shutter Snap', category: 'Optics & Glitch', description: 'Top/bottom anamorphic bars clamp and reopen.' },
];

export const VIDEO_TRANSITION_KEYS: SegmentTransitionType[] = VIDEO_TRANSITION_CATALOG.map((t) => t.id);

export const TRANSITION_LABELS: Record<SegmentTransitionType, string> = Object.fromEntries(
  VIDEO_TRANSITION_CATALOG.map((item) => [item.id, item.label]),
) as Record<SegmentTransitionType, string>;

function easeInOutCubic(t: number): number {
  const x = clamp(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

let offscreenOut: HTMLCanvasElement | null = null;
let offscreenIn: HTMLCanvasElement | null = null;
let offscreenPix: HTMLCanvasElement | null = null;

function ensureBufferCanvas(
  slot: 'out' | 'in' | 'pix',
  width: number,
  height: number,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  let canvas = slot === 'out' ? offscreenOut : slot === 'in' ? offscreenIn : offscreenPix;
  if (!canvas) {
    canvas = document.createElement('canvas');
    if (slot === 'out') offscreenOut = canvas;
    else if (slot === 'in') offscreenIn = canvas;
    else offscreenPix = canvas;
  }
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  return canvas;
}

function drawPolygonClip(
  ctx: Canvas2DContext,
  pts: Array<[number, number]>,
  fn: () => void,
): void {
  ctx.save();
  ctx.beginPath();
  pts.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.clip();
  fn();
  ctx.restore();
}

function drawDipColor(
  ctx: Canvas2DContext,
  width: number,
  height: number,
  cOut: HTMLCanvasElement,
  cIn: HTMLCanvasElement,
  p: number,
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);
  if (p < 0.5) {
    ctx.globalAlpha = 1 - p * 2;
    ctx.drawImage(cOut, 0, 0, width, height);
  } else {
    ctx.globalAlpha = (p - 0.5) * 2;
    ctx.drawImage(cIn, 0, 0, width, height);
  }
}

function drawDirectionalPush(
  ctx: Canvas2DContext,
  width: number,
  height: number,
  cOut: HTMLCanvasElement,
  cIn: HTMLCanvasElement,
  p: number,
  dxSign: number,
  dySign: number,
): void {
  const sx = Math.round(width * p * dxSign);
  const sy = Math.round(height * p * dySign);
  ctx.drawImage(cOut, sx, sy, width, height);
  ctx.drawImage(cIn, sx - dxSign * width, sy - dySign * height, width, height);
}

/**
 * Composites outgoing and incoming frames onto `ctx` using any of the 50 deterministic video transitions.
 */
export function renderSegmentTransition(
  ctx: Canvas2DContext,
  width: number,
  height: number,
  type: SegmentTransitionType,
  rawProgress: number,
  drawOutgoing: (bufCtx: CanvasRenderingContext2D) => void,
  drawIncoming: (bufCtx: CanvasRenderingContext2D) => void,
): boolean {
  const safeProgress = clamp(rawProgress);
  if (type === 'cut' || safeProgress >= 1) return false;
  const p = easeInOutCubic(safeProgress);

  const cOut = ensureBufferCanvas('out', width, height);
  const cIn = ensureBufferCanvas('in', width, height);
  if (!cOut || !cIn) return false;

  const ctxOut = cOut.getContext('2d');
  const ctxIn = cIn.getContext('2d');
  if (!ctxOut || !ctxIn) return false;

  ctxOut.clearRect(0, 0, width, height);
  ctxIn.clearRect(0, 0, width, height);
  drawOutgoing(ctxOut);
  drawIncoming(ctxIn);

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  switch (type) {
    case 'crossfade': {
      ctx.globalAlpha = 1 - p;
      ctx.drawImage(cOut, 0, 0, width, height);
      ctx.globalAlpha = p;
      ctx.drawImage(cIn, 0, 0, width, height);
      break;
    }
    case 'additive-dissolve': {
      ctx.drawImage(cOut, 0, 0, width, height);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.sin(p * Math.PI) * 0.85;
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = p;
      ctx.drawImage(cIn, 0, 0, width, height);
      break;
    }
    case 'luma-dissolve': {
      ctx.drawImage(cOut, 0, 0, width, height);
      ctx.globalAlpha = Math.pow(p, 0.75);
      ctx.globalCompositeOperation = 'screen';
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = p * p;
      ctx.drawImage(cIn, 0, 0, width, height);
      break;
    }
    case 'fade-black':
      drawDipColor(ctx, width, height, cOut, cIn, p, '#000000');
      break;
    case 'fade-white':
      drawDipColor(ctx, width, height, cOut, cIn, p, '#FFFFFF');
      break;
    case 'fade-orange':
      drawDipColor(ctx, width, height, cOut, cIn, p, '#FF6B2B');
      break;
    case 'blur-dissolve': {
      const blurPx = Math.round(Math.sin(p * Math.PI) * Math.max(8, width * 0.015));
      ctx.save();
      ctx.filter = `blur(${blurPx}px)`;
      ctx.globalAlpha = 1 - p;
      ctx.drawImage(cOut, 0, 0, width, height);
      ctx.globalAlpha = p;
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'slide-left':
      drawDirectionalPush(ctx, width, height, cOut, cIn, p, -1, 0);
      break;
    case 'slide-right':
      drawDirectionalPush(ctx, width, height, cOut, cIn, p, 1, 0);
      break;
    case 'slide-up':
      drawDirectionalPush(ctx, width, height, cOut, cIn, p, 0, -1);
      break;
    case 'slide-down':
      drawDirectionalPush(ctx, width, height, cOut, cIn, p, 0, 1);
      break;
    case 'cover-left': {
      ctx.drawImage(cOut, 0, 0, width, height);
      ctx.drawImage(cIn, Math.round(width * (1 - p)), 0, width, height);
      break;
    }
    case 'cover-right': {
      ctx.drawImage(cOut, 0, 0, width, height);
      ctx.drawImage(cIn, Math.round(-width * (1 - p)), 0, width, height);
      break;
    }
    case 'cover-up': {
      ctx.drawImage(cOut, 0, 0, width, height);
      ctx.drawImage(cIn, 0, Math.round(height * (1 - p)), width, height);
      break;
    }
    case 'reveal-left': {
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.drawImage(cOut, Math.round(-width * p), 0, width, height);
      break;
    }
    case 'flip-horizontal': {
      const sx = Math.abs(Math.cos(p * Math.PI));
      ctx.fillStyle = '#09090B';
      ctx.fillRect(0, 0, width, height);
      const img = p < 0.5 ? cOut : cIn;
      const w = Math.max(2, width * sx);
      ctx.drawImage(img, (width - w) / 2, 0, w, height);
      break;
    }
    case 'flip-vertical': {
      const sy = Math.abs(Math.cos(p * Math.PI));
      ctx.fillStyle = '#09090B';
      ctx.fillRect(0, 0, width, height);
      const img = p < 0.5 ? cOut : cIn;
      const h = Math.max(2, height * sy);
      ctx.drawImage(img, 0, (height - h) / 2, width, h);
      break;
    }
    case 'wipe':
    case 'wipe-right':
    case 'wipe-up':
    case 'wipe-down': {
      ctx.drawImage(cOut, 0, 0, width, height);
      ctx.save();
      ctx.beginPath();
      if (type === 'wipe') ctx.rect(Math.round(width * (1 - p)), 0, Math.round(width * p), height);
      else if (type === 'wipe-right') ctx.rect(0, 0, Math.round(width * p), height);
      else if (type === 'wipe-up') ctx.rect(0, Math.round(height * (1 - p)), width, Math.round(height * p));
      else ctx.rect(0, 0, width, Math.round(height * p));
      ctx.clip();
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'wipe-diagonal-tl': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const reach = (width + height) * p;
      drawPolygonClip(ctx, [[0, 0], [reach, 0], [0, reach]], () => {
        ctx.drawImage(cIn, 0, 0, width, height);
      });
      break;
    }
    case 'wipe-diagonal-tr': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const reach = (width + height) * p;
      drawPolygonClip(ctx, [[width, 0], [width - reach, 0], [width, reach]], () => {
        ctx.drawImage(cIn, 0, 0, width, height);
      });
      break;
    }
    case 'barn-door-open': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const rw = (width * p) / 2;
      ctx.save();
      ctx.beginPath();
      ctx.rect(width / 2 - rw, 0, rw * 2, height);
      ctx.clip();
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'barn-door-close': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const rw = (width * p) / 2;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, rw, height);
      ctx.rect(width - rw, 0, rw, height);
      ctx.clip();
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'curtain-open': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const rh = (height * p) / 2;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, height / 2 - rh, width, rh * 2);
      ctx.clip();
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'venetian-h': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const bands = 10;
      const bandH = height / bands;
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < bands; i++) {
        ctx.rect(0, i * bandH, width, bandH * p);
      }
      ctx.clip();
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'venetian-v': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const bands = 12;
      const bandW = width / bands;
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < bands; i++) {
        ctx.rect(i * bandW, 0, bandW * p, height);
      }
      ctx.clip();
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'checkerboard': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const cols = 8;
      const rows = 5;
      const cw = width / cols;
      const ch = height / rows;
      ctx.save();
      ctx.beginPath();
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const threshold = ((r + c) / (rows + cols)) * 0.55;
          const local = clamp((p - threshold) / 0.45);
          if (local > 0) {
            const w = cw * local;
            const h = ch * local;
            ctx.rect(c * cw + (cw - w) / 2, r * ch + (ch - h) / 2, w, h);
          }
        }
      }
      ctx.clip();
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'iris-in': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const maxR = Math.hypot(width, height) * 0.55;
      ctx.save();
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, maxR * p, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'iris-out': {
      ctx.fillStyle = '#09090B';
      ctx.fillRect(0, 0, width, height);
      const maxR = Math.hypot(width, height) * 0.55;
      const rad = p < 0.5 ? maxR * (1 - p * 2) : maxR * ((p - 0.5) * 2);
      ctx.save();
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, Math.max(1, rad), 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(p < 0.5 ? cOut : cIn, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'diamond-iris': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const rx = width * p * 1.1;
      const ry = height * p * 1.1;
      drawPolygonClip(
        ctx,
        [
          [width / 2, height / 2 - ry],
          [width / 2 + rx, height / 2],
          [width / 2, height / 2 + ry],
          [width / 2 - rx, height / 2],
        ],
        () => ctx.drawImage(cIn, 0, 0, width, height),
      );
      break;
    }
    case 'starburst': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const maxR = Math.hypot(width, height) * 0.72 * p;
      const pts: Array<[number, number]> = [];
      const spikes = 16;
      for (let i = 0; i < spikes; i++) {
        const ang = (i / spikes) * Math.PI * 2;
        const rad = i % 2 === 0 ? maxR : maxR * 0.45;
        pts.push([width / 2 + Math.cos(ang) * rad, height / 2 + Math.sin(ang) * rad]);
      }
      drawPolygonClip(ctx, pts, () => ctx.drawImage(cIn, 0, 0, width, height));
      break;
    }
    case 'clock-wipe': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const r = Math.hypot(width, height);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(width / 2, height / 2);
      ctx.arc(width / 2, height / 2, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'clock-double': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const r = Math.hypot(width, height);
      for (const baseAng of [-Math.PI / 2, Math.PI / 2]) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(width / 2, height / 2);
        ctx.arc(width / 2, height / 2, r, baseAng, baseAng + Math.PI * p);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(cIn, 0, 0, width, height);
        ctx.restore();
      }
      break;
    }
    case 'box-grow': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const w = width * p;
      const h = height * p;
      ctx.save();
      ctx.beginPath();
      ctx.rect((width - w) / 2, (height - h) / 2, w, h);
      ctx.clip();
      ctx.drawImage(cIn, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'inset-frame': {
      ctx.drawImage(cIn, 0, 0, width, height);
      const s = 1 - p;
      if (s > 0.02) {
        const w = width * s;
        const h = height * s;
        ctx.globalAlpha = clamp(s * 1.4);
        ctx.drawImage(cOut, (width - w) / 2, (height - h) / 2, w, h);
      }
      break;
    }
    case 'zoom-in': {
      const zp = easeOutCubic(safeProgress);
      const img = zp < 0.55 ? cOut : cIn;
      const s = zp < 0.55 ? 1 + (zp / 0.55) * 0.18 : 1.16 - ((zp - 0.55) / 0.45) * 0.16;
      ctx.drawImage(img, (width * (1 - s)) / 2, (height * (1 - s)) / 2, width * s, height * s);
      break;
    }
    case 'zoom-out': {
      const zp = easeOutCubic(safeProgress);
      const img = zp < 0.5 ? cOut : cIn;
      const s = zp < 0.5 ? 1 - (zp / 0.5) * 0.16 : 0.84 + ((zp - 0.5) / 0.5) * 0.16;
      ctx.drawImage(img, (width * (1 - s)) / 2, (height * (1 - s)) / 2, width * s, height * s);
      break;
    }
    case 'whip-pan-left':
    case 'whip-pan-right': {
      const dir = type === 'whip-pan-left' ? -1 : 1;
      const shift = width * p * dir;
      ctx.save();
      ctx.filter = `blur(${Math.round(Math.sin(p * Math.PI) * 14)}px)`;
      ctx.drawImage(cOut, shift, 0, width, height);
      ctx.drawImage(cIn, shift - dir * width, 0, width, height);
      ctx.restore();
      break;
    }
    case 'spin-cw':
    case 'spin-ccw': {
      const dir = type === 'spin-cw' ? 1 : -1;
      const first = p < 0.5;
      const k = first ? p * 2 : (1 - p) * 2;
      const angle = (first ? k : -k) * (Math.PI / 5) * dir;
      const scale = 1 + k * 0.32;
      ctx.translate(width / 2, height / 2);
      ctx.rotate(angle);
      ctx.scale(scale, scale);
      ctx.drawImage(first ? cOut : cIn, -width / 2, -height / 2, width, height);
      break;
    }
    case 'light-leak':
    case 'film-burn': {
      ctx.globalAlpha = 1 - p;
      ctx.drawImage(cOut, 0, 0, width, height);
      ctx.globalAlpha = p;
      ctx.drawImage(cIn, 0, 0, width, height);
      const peak = Math.sin(p * Math.PI);
      const gx = width * (0.1 + 0.8 * p);
      const grad = ctx.createRadialGradient(gx, height * 0.4, 10, gx, height * 0.4, Math.max(width, height) * 0.72);
      grad.addColorStop(0, type === 'film-burn' ? `rgba(255, 240, 210, ${(0.95 * peak).toFixed(3)})` : `rgba(255, 130, 50, ${(0.85 * peak).toFixed(3)})`);
      grad.addColorStop(0.4, `rgba(255, 107, 43, ${(0.65 * peak).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(255, 107, 43, 0)');
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      break;
    }
    case 'glitch-rgb': {
      ctx.drawImage(p < 0.5 ? cOut : cIn, 0, 0, width, height);
      const bands = 14;
      const bh = height / bands;
      const intensity = Math.sin(p * Math.PI);
      for (let i = 0; i < bands; i++) {
        const jitter = Math.sin(i * 19.7 + p * 37) * width * 0.08 * intensity;
        const src = ((i + Math.floor(p * 10)) % 2 === 0 ? cIn : cOut);
        ctx.drawImage(src, 0, i * bh, width, bh, jitter, i * bh, width, bh);
      }
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = `rgba(255, 107, 43, ${(0.28 * intensity).toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
      break;
    }
    case 'scanline-slice': {
      ctx.drawImage(cOut, 0, 0, width, height);
      const rows = 24;
      const rh = height / rows;
      for (let r = 0; r < rows; r++) {
        const delay = ((r % 5) / 5) * 0.35;
        const lp = clamp((p - delay) / 0.65);
        if (lp > 0) {
          const offset = (r % 2 === 0 ? 1 : -1) * width * (1 - lp);
          ctx.drawImage(cIn, 0, r * rh, width, rh, offset, r * rh, width, rh);
        }
      }
      break;
    }
    case 'pixelate': {
      const peak = Math.sin(p * Math.PI);
      const block = Math.max(1, Math.round(1 + peak * 36));
      const pw = Math.max(8, Math.round(width / block));
      const ph = Math.max(8, Math.round(height / block));
      const pixCanvas = ensureBufferCanvas('pix', pw, ph);
      const pixCtx = pixCanvas?.getContext('2d');
      if (pixCanvas && pixCtx && block > 2) {
        pixCtx.clearRect(0, 0, pw, ph);
        pixCtx.drawImage(p < 0.5 ? cOut : cIn, 0, 0, pw, ph);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(pixCanvas, 0, 0, pw, ph, 0, 0, width, height);
      } else {
        ctx.drawImage(p < 0.5 ? cOut : cIn, 0, 0, width, height);
      }
      break;
    }
    case 'letterbox-snap': {
      ctx.drawImage(p < 0.5 ? cOut : cIn, 0, 0, width, height);
      const barH = (height / 2) * Math.sin(p * Math.PI);
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, barH);
      ctx.fillRect(0, height - barH, width, barH);
      break;
    }
  }

  ctx.restore();
  return true;
}
