import type {
  CaptionAnimationStyle,
  CaptionBgPattern,
  CaptionBlendMode,
  CaptionPayload,
  CaptionWordItem,
} from '../../types/project';
import type { Canvas2DContext, FrameContext, OverlayTemplate } from '../types';
import {
  CAPTION_ANIMATION_CATALOG,
  LEGACY_ANIM_ALIASES,
  normalizeCaptionAnimId,
} from '../../lib/captionAnimations';
import {
  createStackLayoutFromPreset,
  evaluatePathLayout,
  projectPoint3D,
} from '../../lib/captionLayouts';
import { DEFAULT_CAPTION_PAYLOAD, getEffectiveCaptionWords } from '../../lib/captionGenerator';
import { drawRoundedRectPath, getSafeMetrics } from '../textEffects';

export const CAPTION_ANIMATION_LABELS: Record<string, string> = Object.fromEntries([
  ...CAPTION_ANIMATION_CATALOG.map((item) => [item.id, item.label]),
  ...Object.entries(LEGACY_ANIM_ALIASES).map(([alias, canon]) => [
    alias,
    CAPTION_ANIMATION_CATALOG.find((x) => x.id === canon)?.label ?? canon,
  ]),
]);

// Cache decoded custom pattern images across animation frames
const customPatternImageCache = new Map<string, HTMLImageElement>();

function getCachedPatternImage(dataUrl?: string | null): HTMLImageElement | null {
  if (!dataUrl || typeof Image === 'undefined') return null;
  let img = customPatternImageCache.get(dataUrl);
  if (!img) {
    img = new Image();
    img.src = dataUrl;
    customPatternImageCache.set(dataUrl, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

function hexToRgba(hex: string, alpha = 1): string {
  if (!hex || typeof hex !== 'string') return `rgba(0, 0, 0, ${alpha})`;
  let clean = hex.trim().replace('#', '');
  if (clean.length === 3) {
    clean = clean
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(0, 0, 0, ${alpha})`;
  const num = parseInt(clean, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function pseudoRand(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function applyTextTransform(
  word: string,
  transform: CaptionPayload['textTransform'],
  uppercaseFallback: boolean,
): string {
  const mode = transform ?? (uppercaseFallback ? 'uppercase' : 'none');
  if (mode === 'uppercase') return word.toUpperCase();
  if (mode === 'lowercase') return word.toLowerCase();
  if (mode === 'capitalize') return word.replace(/\b\w/g, (l) => l.toUpperCase());
  return word;
}

export function drawPatternBackground(
  ctx: Canvas2DContext,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  patternType: CaptionBgPattern = 'stripes',
  patternImgUrl?: string | null,
  fallbackBgColor = '#000000',
): void {
  ctx.save();
  drawRoundedRectPath(ctx, x, y, w, h, Math.max(0, radius));
  ctx.clip();

  if (patternType === 'hazard') {
    ctx.fillStyle = '#eab308';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#000000';
    for (let i = -h; i < w + h; i += 24) {
      ctx.beginPath();
      ctx.moveTo(x + i, y);
      ctx.lineTo(x + i + 12, y);
      ctx.lineTo(x + i + 12 - h, y + h);
      ctx.lineTo(x + i - h, y + h);
      ctx.closePath();
      ctx.fill();
    }
  } else if (patternType === 'stripes') {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#0f172a';
    for (let i = -h; i < w + h; i += 20) ctx.fillRect(x + i, y, 10, h);
  } else if (patternType === 'dots') {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#64748b';
    for (let px = x + 6; px < x + w; px += 12) {
      for (let py = y + 6; py < y + h; py += 12) {
        ctx.beginPath();
        ctx.arc(px, py, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (patternType === 'grid') {
    ctx.fillStyle = '#090d16';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.3)';
    ctx.lineWidth = 1;
    for (let px = x; px <= x + w; px += 14) {
      ctx.beginPath();
      ctx.moveTo(px, y);
      ctx.lineTo(px, y + h);
      ctx.stroke();
    }
    for (let py = y; py <= y + h; py += 14) {
      ctx.beginPath();
      ctx.moveTo(x, py);
      ctx.lineTo(x + w, py);
      ctx.stroke();
    }
  } else if (patternType === 'carbon') {
    ctx.fillStyle = '#111827';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#1f2937';
    for (let px = x; px < x + w; px += 8) {
      for (let py = y; py < y + h; py += 8) {
        if ((Math.floor((px - x) / 8) + Math.floor((py - y) / 8)) % 2 === 0) {
          ctx.fillRect(px, py, 4, 4);
        }
      }
    }
  } else if (patternType === 'custom') {
    const img = getCachedPatternImage(patternImgUrl);
    if (img && typeof ctx.createPattern === 'function') {
      try {
        const pattern = ctx.createPattern(img, 'repeat');
        ctx.fillStyle = pattern || fallbackBgColor;
        ctx.fillRect(x, y, w, h);
      } catch {
        ctx.fillStyle = fallbackBgColor;
        ctx.fillRect(x, y, w, h);
      }
    } else {
      ctx.fillStyle = fallbackBgColor;
      ctx.fillRect(x, y, w, h);
    }
  } else {
    ctx.fillStyle = fallbackBgColor;
    ctx.fillRect(x, y, w, h);
  }

  ctx.restore();
}

interface MeasuredWord extends CaptionWordItem {
  displayWord: string;
  width: number;
  isCurrentActive: boolean;
  globalIndex: number;
}

interface WordDrawStyleParams {
  fontSize: number;
  strokeWidth: number;
  strokeColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
  shadowColor: string;
  shadowOpacity: number;
  defaultTextColor: string;
  highlightColor: string;
  defaultAnim: CaptionAnimationStyle;
  animScope: 'word' | 'group';
  animScale: number;
  inactiveDim: number;
  globalBlendMode: CaptionBlendMode;
  stackBlendMode?: CaptionBlendMode | 'inherit' | null;
  transparentOnly?: boolean;
}

function renderWordWithEffects(
  targetCtx: Canvas2DContext,
  m: MeasuredWord,
  wordCenterX: number,
  posY: number,
  clipStart: number,
  clipEnd: number,
  currentTime: number,
  params: WordDrawStyleParams,
  pathAngle = 0,
  perspScale = 1,
): void {
  targetCtx.save();

  const rawBlend =
    m.customBlendMode && m.customBlendMode !== ('inherit' as unknown)
      ? m.customBlendMode
      : params.stackBlendMode && params.stackBlendMode !== 'inherit'
        ? params.stackBlendMode
        : params.globalBlendMode;

  if (!params.transparentOnly && rawBlend && rawBlend !== 'source-over') {
    targetCtx.globalCompositeOperation = rawBlend as GlobalCompositeOperation;
  }

  const animType = normalizeCaptionAnimId(m.customAnim || params.defaultAnim);
  const isGroupScope = params.animScope === 'group';
  const wordStart = Number.isFinite(m.start) ? m.start : clipStart;
  const wordEnd = Number.isFinite(m.end) ? m.end : clipEnd;
  const timeSinceStart = isGroupScope
    ? Math.max(0, currentTime - clipStart)
    : Math.max(0, currentTime - wordStart);
  const isCapActive = currentTime >= clipStart && currentTime <= clipEnd;
  const shouldAnimate = isGroupScope ? isCapActive : m.isCurrentActive;

  // In Sequential Per-Word mode, keep upcoming words hidden until spoken start
  if (!isGroupScope && Number.isFinite(m.start) && currentTime < wordStart) {
    targetCtx.restore();
    return;
  }

  let scaleX = 1;
  let scaleY = 1;
  let color = m.customColor || params.defaultTextColor;
  const highlightClr = m.customColor || params.highlightColor;
  let animOffsetX = 0;
  let animOffsetY = 0;
  let rotation = 0;
  let glitchOffset = 0;
  let wordToDraw = m.displayWord;
  let isGhostEcho = false;
  let lineStrokeW = params.strokeWidth;
  let lineStrokeClr = params.strokeColor;
  let handledCustomShadow = false;
  let inlineBoxFill: {
    color: string;
    radius: number;
    markerMode?: boolean;
    ribbonMode?: boolean;
  } | null = null;

  const applyDim = (baseAlpha = 1) => {
    if (m.isCurrentActive) {
      color = highlightClr;
      return baseAlpha;
    }
    if (params.inactiveDim > 0) {
      return baseAlpha * Math.max(0.1, 1 - params.inactiveDim);
    }
    return baseAlpha;
  };

  // 1. Directional & Smooth Fades
  if (animType === 'fade_bottom_right' || animType === 'fade_bottom_left' || animType === 'fade_top_right' || animType === 'fade_top_left') {
    if (shouldAnimate) {
      const prog = Math.min(1, Math.max(0, timeSinceStart / 0.32));
      const ease = 1 - Math.pow(1 - prog, 3);
      animOffsetX = (animType.includes('right') ? 40 : -40) * (1 - ease);
      animOffsetY = (animType.includes('bottom') ? 35 : -35) * (1 - ease);
      scaleX = scaleY = 0.94 + 0.06 * ease;
      targetCtx.globalAlpha = Math.max(0.05, isGroupScope ? applyDim(ease) : ease);
      if (m.isCurrentActive) color = highlightClr;
    }
  } else if (animType === 'fade_zoom') {
    if (shouldAnimate) {
      const prog = Math.min(1, Math.max(0, timeSinceStart / 0.28));
      const ease = 1 - Math.pow(1 - prog, 3);
      scaleX = scaleY = 0.85 + 0.15 * ease;
      targetCtx.globalAlpha = Math.max(0.05, isGroupScope ? applyDim(ease) : ease);
      if (m.isCurrentActive) color = highlightClr;
    }
  } else if (animType === 'fade_in') {
    if (shouldAnimate) {
      const prog = Math.min(1, Math.max(0, timeSinceStart / 0.25));
      const ease = 1 - Math.pow(1 - prog, 3);
      scaleX = scaleY = 0.94 + 0.06 * ease;
      targetCtx.globalAlpha = Math.max(0.05, isGroupScope ? applyDim(ease) : ease);
      if (m.isCurrentActive) color = highlightClr;
    }
  } else if (animType === 'fade_left' || animType === 'fade_right') {
    if (shouldAnimate) {
      const prog = Math.min(1, Math.max(0, timeSinceStart / 0.28));
      const ease = 1 - Math.pow(1 - prog, 3);
      animOffsetX = (animType === 'fade_left' ? -35 : 35) * (1 - ease);
      targetCtx.globalAlpha = Math.max(0.05, isGroupScope ? applyDim(ease) : ease);
      if (m.isCurrentActive) color = highlightClr;
    }
  } else if (animType === 'fade_top' || animType === 'fade_bottom') {
    if (shouldAnimate) {
      const prog = Math.min(1, Math.max(0, timeSinceStart / 0.28));
      const ease = 1 - Math.pow(1 - prog, 3);
      animOffsetY = (animType === 'fade_top' ? -30 : 30) * (1 - ease);
      scaleX = scaleY = 0.93 + 0.07 * ease;
      targetCtx.globalAlpha = Math.max(0.05, isGroupScope ? applyDim(ease) : ease);
      if (m.isCurrentActive) color = highlightClr;
    }
  } else if (animType === 'slide') {
    if (shouldAnimate) {
      const prog = Math.min(1, Math.max(0, timeSinceStart / 0.3));
      animOffsetY = (1 - prog) * 20;
      targetCtx.globalAlpha = Math.max(0.05, isGroupScope ? applyDim(prog) : prog);
      if (m.isCurrentActive) color = highlightClr;
    }
  }
  // 2. Creator Impact & Viral Hooks
  else if (animType === 'bounce' && shouldAnimate) {
    scaleX = scaleY = params.animScale || 1.25;
    color = highlightClr;
    animOffsetY = -4;
  } else if (animType === 'hormozi' && shouldAnimate) {
    scaleX = scaleY = 1.45;
    color = highlightClr;
    animOffsetY = -6;
  } else if (animType === 'shockwave_pop' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.28));
    scaleX = scaleY = prog < 0.4 ? 1 + (prog / 0.4) * 0.6 : 1.6 - ((prog - 0.4) / 0.6) * 0.35;
    color = highlightClr || '#facc15';
    targetCtx.shadowColor = hexToRgba(color, 0.85);
    targetCtx.shadowBlur = 22;
    handledCustomShadow = true;
  } else if (animType === 'giant_pop' && shouldAnimate) {
    scaleX = scaleY = 1.6;
    color = highlightClr || '#facc15';
    animOffsetY = -8;
  } else if (animType === 'elastic_snap' && shouldAnimate) {
    const t = Math.min(1, Math.max(0, timeSinceStart / 0.35));
    const decay = Math.sin(t * Math.PI * 3.5) * Math.exp(-4 * t);
    scaleX = 1 + decay * 0.45;
    scaleY = 1 - decay * 0.35;
    color = highlightClr || '#a855f7';
  } else if (animType === 'magnify_lens' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.3));
    scaleX = scaleY = 1 + Math.sin(prog * Math.PI) * 0.45;
    color = highlightClr || '#38bdf8';
    targetCtx.shadowColor = 'rgba(56, 189, 248, 0.7)';
    targetCtx.shadowBlur = 14;
    handledCustomShadow = true;
  } else if (animType === 'double_take' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.35));
    animOffsetY = Math.abs(Math.sin(prog * Math.PI * 2)) * -12;
    scaleX = scaleY = 1.2;
    color = highlightClr || '#ec4899';
  } else if (animType === 'laser_underline' && shouldAnimate) {
    scaleX = scaleY = 1.2;
    color = highlightClr || '#f43f5e';
    targetCtx.shadowColor = '#f43f5e';
    targetCtx.shadowBlur = 18;
    handledCustomShadow = true;
  } else if (animType === 'speed_warp' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.25));
    const squash = 1 - Math.pow(1 - prog, 3);
    scaleX = 2 - 0.9 * squash;
    scaleY = 0.8 + 0.3 * squash;
    color = highlightClr || '#06b6d4';
  } else if (animType === 'target_lock' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.26));
    scaleX = scaleY = 1.4 - 0.2 * prog;
    color = highlightClr || '#22c55e';
    targetCtx.shadowColor = '#22c55e';
    targetCtx.shadowBlur = 16;
    handledCustomShadow = true;
  } else if (animType === 'stock_spike' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.25));
    const ease = 1 - Math.pow(1 - prog, 3);
    animOffsetY = -12 * ease;
    scaleX = scaleY = 1 + 0.35 * ease;
    color = highlightClr || '#10b981';
    targetCtx.shadowColor = '#10b981';
    targetCtx.shadowBlur = 18;
    handledCustomShadow = true;
  } else if (animType === 'stencil_stamp' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.22));
    scaleX = scaleY = 1 + Math.pow(1 - prog, 3) * 0.9;
    rotation = -0.07;
    color = highlightClr || '#eab308';
  } else if (animType === 'pop_out_3d' && shouldAnimate) {
    scaleX = scaleY = 1.25;
    color = highlightClr || '#facc15';
    targetCtx.shadowColor = '#be123c';
    targetCtx.shadowBlur = 4;
    targetCtx.shadowOffsetY = 4;
    handledCustomShadow = true;
  } else if (animType === 'electric_sparks' && shouldAnimate) {
    glitchOffset = (pseudoRand(currentTime * 31 + m.globalIndex) - 0.5) * 4;
    scaleX = scaleY = 1.2;
    color = pseudoRand(currentTime * 19 + m.globalIndex) > 0.4 ? '#ffffff' : highlightClr || '#22d3ee';
    targetCtx.shadowColor = '#06b6d4';
    targetCtx.shadowBlur = 20;
    handledCustomShadow = true;
  } else if (animType === 'zoom_punch' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.22));
    scaleX = scaleY = 1 + 1.2 * Math.pow(1 - prog, 4);
    targetCtx.globalAlpha = Math.min(1, 0.3 + prog * 0.7);
    color = highlightClr || '#ef4444';
  } else if (animType === 'stomp_impact' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.24));
    if (prog < 0.6) {
      const p = prog / 0.6;
      scaleX = scaleY = 2 - p * p;
      animOffsetY = -16 * (1 - p);
    } else {
      const p = (prog - 0.6) / 0.4;
      scaleX = scaleY = 1 + Math.sin(p * Math.PI) * 0.16;
    }
    color = highlightClr || '#eab308';
    targetCtx.shadowColor = 'rgba(0,0,0,0.95)';
    targetCtx.shadowBlur = (params.shadowBlur || 14) * 2;
    targetCtx.shadowOffsetY = 8;
    handledCustomShadow = true;
  } else if (animType === 'tilt' && shouldAnimate) {
    rotation = (m.globalIndex % 2 === 0 ? -7 : 7) * (Math.PI / 180);
    scaleX = scaleY = 1.25;
    color = highlightClr || '#facc15';
  } else if (animType === 'flash' && shouldAnimate) {
    const flashProg = Math.max(0, 1 - timeSinceStart / 0.25);
    color = flashProg > 0.45 ? '#ffffff' : highlightClr;
    scaleX = scaleY = 1.25;
  }
  // 3. Cinematic & Film FX
  else if (animType === 'shimmer_sweep' && shouldAnimate) {
    scaleX = scaleY = 1.15;
    color = highlightClr || '#fef08a';
    targetCtx.shadowColor = 'rgba(255,255,255,0.85)';
    targetCtx.shadowBlur = 16;
    handledCustomShadow = true;
  } else if (animType === 'smoke_disperse' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.35));
    scaleX = scaleY = 1.1 - 0.1 * prog;
    animOffsetY = 6 * (1 - prog);
    targetCtx.globalAlpha = Math.min(1, 0.2 + prog * 0.8);
    targetCtx.shadowColor = 'rgba(203, 213, 225, 0.8)';
    targetCtx.shadowBlur = (1 - prog) * 20;
    color = highlightClr || '#cbd5e1';
    handledCustomShadow = true;
  } else if (animType === 'film_burn' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.25));
    const fl = Math.sin(prog * Math.PI);
    color = fl > 0.4 ? '#fed7aa' : highlightClr || '#ea580c';
    scaleX = scaleY = 1 + fl * 0.25;
    targetCtx.shadowColor = '#ea580c';
    targetCtx.shadowBlur = 10 + fl * 25;
    handledCustomShadow = true;
  } else if (animType === 'rack_focus' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.3));
    scaleX = scaleY = 1.25 - 0.25 * prog;
    targetCtx.globalAlpha = Math.min(1, 0.2 + prog * 0.8);
    targetCtx.shadowColor = hexToRgba(highlightClr || '#38bdf8', (1 - prog) * 0.9);
    targetCtx.shadowBlur = (1 - prog) * 28;
    color = highlightClr || '#38bdf8';
    handledCustomShadow = true;
  } else if (animType === 'spotlight_beam') {
    if (shouldAnimate) {
      scaleX = scaleY = 1.2;
      color = highlightClr || '#fef08a';
      targetCtx.shadowColor = 'rgba(254, 240, 138, 0.9)';
      targetCtx.shadowBlur = 22;
      handledCustomShadow = true;
    } else {
      targetCtx.globalAlpha = 0.45;
    }
  } else if (animType === 'anamorphic_flare' && shouldAnimate) {
    scaleX = scaleY = 1.18;
    color = highlightClr || '#38bdf8';
    targetCtx.shadowColor = '#0284c7';
    targetCtx.shadowBlur = 20;
    handledCustomShadow = true;
  } else if (animType === 'letterbox_unfold' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.24));
    scaleY = Math.max(0.05, prog);
    scaleX = 1.1;
    color = highlightClr || '#facc15';
  } else if (animType === 'shutter_strobe' && shouldAnimate) {
    const strobe = Math.floor(currentTime * 18) % 2 === 0;
    color = strobe ? '#ffffff' : highlightClr || '#facc15';
    targetCtx.shadowColor = '#ffffff';
    targetCtx.shadowBlur = strobe ? 16 : 4;
    handledCustomShadow = true;
  } else if (animType === 'ink_bleed' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.32));
    scaleX = scaleY = 0.7 + 0.3 * prog;
    targetCtx.globalAlpha = Math.min(1, 0.2 + prog * 0.8);
    targetCtx.shadowColor = hexToRgba(highlightClr || '#f43f5e', 0.7);
    targetCtx.shadowBlur = (1 - prog) * 15 + 4;
    color = highlightClr || '#f43f5e';
    handledCustomShadow = true;
  } else if (animType === 'projector_8mm') {
    animOffsetY = Math.sin(currentTime * 35) * 1.5;
    if (shouldAnimate) {
      color = highlightClr || '#fef08a';
      scaleX = scaleY = 1.1;
    }
  } else if (animType === 'blur_in' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.28));
    scaleX = scaleY = 1.3 - 0.3 * prog;
    targetCtx.globalAlpha = Math.min(1, 0.25 + 0.75 * prog);
    if (prog < 0.9) {
      targetCtx.shadowColor = hexToRgba(highlightClr || '#facc15', 0.85 * (1 - prog));
      targetCtx.shadowBlur = 24 * (1 - prog);
      handledCustomShadow = true;
    }
    color = highlightClr || '#facc15';
  }
  // 4. Cyberpunk, Retro & Gaming
  else if (animType === 'matrix_cascade' && shouldAnimate) {
    const dur = Math.max(0.12, wordEnd - wordStart);
    const prog = Math.min(1, Math.max(0, timeSinceStart / dur));
    if (prog < 0.7) {
      wordToDraw = m.displayWord
        .split('')
        .map((c, ci) =>
          ci < prog * m.displayWord.length
            ? c
            : String.fromCharCode(48 + Math.floor(pseudoRand(currentTime * 40 + ci) * 10)),
        )
        .join('');
    }
    color = highlightClr || '#22c55e';
    scaleX = scaleY = 1.15;
    targetCtx.shadowColor = '#22c55e';
    targetCtx.shadowBlur = 14;
    handledCustomShadow = true;
  } else if (animType === 'pixel_decrypt' && shouldAnimate) {
    const dur = Math.max(0.12, wordEnd - wordStart);
    const prog = Math.min(1, Math.max(0, timeSinceStart / dur));
    if (prog < 0.65) {
      const glyphs = '#$%&?@01';
      wordToDraw = m.displayWord
        .split('')
        .map((c, ci) =>
          ci < prog * m.displayWord.length
            ? c
            : glyphs[Math.floor(pseudoRand(currentTime * 45 + ci) * glyphs.length)],
        )
        .join('');
    }
    color = highlightClr || '#a855f7';
    scaleX = scaleY = 1.2;
  } else if (animType === 'crt_scanline' && shouldAnimate) {
    scaleX = scaleY = 1.15;
    color = highlightClr || '#f59e0b';
    targetCtx.shadowColor = '#f59e0b';
    targetCtx.shadowBlur = 16;
    handledCustomShadow = true;
  } else if (animType === 'neon_ignition' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.3));
    if (prog < 0.4 && Math.floor(timeSinceStart * 30) % 2 === 0) {
      targetCtx.globalAlpha = 0.2;
    }
    color = highlightClr || '#ec4899';
    scaleX = scaleY = 1.2;
    targetCtx.shadowColor = '#ec4899';
    targetCtx.shadowBlur = 24;
    handledCustomShadow = true;
  } else if (animType === 'vhs_tracking' && shouldAnimate) {
    glitchOffset = (pseudoRand(currentTime * 53 + m.globalIndex) - 0.5) * 5;
    scaleX = scaleY = 1.15;
    color = highlightClr || '#38bdf8';
    isGhostEcho = true;
  } else if (animType === 'holo_projector' && shouldAnimate) {
    targetCtx.globalAlpha = 0.75 + Math.sin(currentTime * 20) * 0.25;
    scaleY = 1.15;
    scaleX = 1.1;
    color = highlightClr || '#06b6d4';
    targetCtx.shadowColor = '#06b6d4';
    targetCtx.shadowBlur = 18;
    handledCustomShadow = true;
  } else if (animType === 'coin_blink' && shouldAnimate) {
    color = Math.floor(currentTime * 10) % 2 === 0 ? highlightClr || '#eab308' : '#ffffff';
    scaleX = scaleY = 1.25;
  } else if (animType === 'terminal_ascii') {
    if (shouldAnimate) {
      const wordDur = Math.max(0.12, wordEnd - wordStart);
      const prog = Math.min(1, Math.max(0, timeSinceStart / wordDur));
      const numChars = Math.max(1, Math.ceil(prog * m.displayWord.length));
      wordToDraw = `> ${m.displayWord.substring(0, numChars)}`;
      color = highlightClr || '#4ade80';
      scaleX = scaleY = 1.1;
    } else if (currentTime < wordStart) {
      wordToDraw = '';
    }
  } else if (animType === 'synthwave_warp' && shouldAnimate) {
    scaleX = scaleY = 1.25;
    color = highlightClr || '#ec4899';
    targetCtx.shadowColor = '#f97316';
    targetCtx.shadowBlur = 20;
    handledCustomShadow = true;
  } else if (animType === 'packet_burst' && shouldAnimate) {
    glitchOffset = (pseudoRand(currentTime * 47 + m.globalIndex) - 0.5) * 8;
    rotation = (pseudoRand(currentTime * 29 + m.globalIndex) - 0.5) * 0.08;
    scaleX = scaleY = 1.2;
    color = highlightClr || '#06b6d4';
  } else if (animType === 'glitch' && shouldAnimate) {
    glitchOffset = (pseudoRand(currentTime * 61 + m.globalIndex) - 0.5) * 6;
    color = m.customColor || highlightClr || '#22c55e';
    isGhostEcho = true;
  } else if (animType === 'glow' && shouldAnimate) {
    const pulse = Math.sin(currentTime * 8) * 0.3 + 1;
    color = m.customColor || highlightClr || '#ec4899';
    targetCtx.shadowColor = hexToRgba(m.customColor || params.shadowColor || color, params.shadowOpacity);
    targetCtx.shadowBlur = (params.shadowBlur || 14) * 2.5 * pulse;
    scaleX = scaleY = 1.15;
    handledCustomShadow = true;
  }
  // 5. Fluid Physics & Kinetic Motion
  else if (animType === 'jelly_jiggle' && shouldAnimate) {
    const t = Math.min(1, Math.max(0, timeSinceStart / 0.4));
    const osc = Math.sin(t * Math.PI * 4) * Math.exp(-3.5 * t);
    scaleX = 1 + osc * 0.45;
    scaleY = 1 - osc * 0.35;
    color = highlightClr || '#f43f5e';
  } else if (animType === 'liquid_drop' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.3));
    if (prog < 0.6) {
      const p = prog / 0.6;
      animOffsetY = -20 * (1 - p);
      scaleX = 0.7;
      scaleY = 1.4;
    } else {
      const p = (prog - 0.6) / 0.4;
      scaleX = 1 + (1 - p) * 0.3;
      scaleY = 1 - (1 - p) * 0.2;
    }
    color = highlightClr || '#38bdf8';
  } else if (animType === 'pendulum_swing' && shouldAnimate) {
    const t = Math.min(1, Math.max(0, timeSinceStart / 0.45));
    rotation = Math.sin(t * Math.PI * 3.5) * Math.exp(-3 * t) * 0.25;
    scaleX = scaleY = 1.2;
    color = highlightClr || '#facc15';
  } else if (animType === 'magnet_snap' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.22));
    scaleX = scaleY = 1 + Math.pow(1 - prog, 4) * 0.8;
    color = highlightClr || '#a855f7';
  } else if (animType === 'helium_float') {
    animOffsetY = Math.sin(currentTime * 3 + m.globalIndex) * 6;
    rotation = Math.sin(currentTime * 2 + m.globalIndex) * 0.05;
    if (shouldAnimate) {
      color = highlightClr || '#f472b6';
      scaleX = scaleY = 1.2;
    }
  } else if (animType === 'slingshot_pull' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.3));
    if (prog < 0.3) {
      animOffsetX = -15 * (prog / 0.3);
      scaleX = 0.8;
    } else {
      const p = (prog - 0.3) / 0.7;
      animOffsetX = 5 * Math.sin((1 - p) * Math.PI);
      scaleX = 1.2 - 0.2 * p;
    }
    color = highlightClr || '#eab308';
  } else if (animType === 'vortex_swirl' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.32));
    const ease = 1 - Math.pow(1 - prog, 3);
    rotation = (1 - ease) * Math.PI * 2;
    scaleX = scaleY = 0.3 + 0.9 * ease;
    color = highlightClr || '#06b6d4';
  } else if (animType === 'wind_gust') {
    animOffsetX = Math.sin(currentTime * 4 + m.globalIndex) * 8;
    if (shouldAnimate) {
      color = highlightClr || '#38bdf8';
      scaleX = scaleY = 1.15;
    }
  } else if (animType === 'boomerang_toss' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.35));
    const ease = 1 - Math.pow(1 - prog, 2);
    animOffsetX = -25 * (1 - ease);
    animOffsetY = -15 * Math.sin((1 - ease) * Math.PI);
    rotation = (1 - ease) * -0.5;
    scaleX = scaleY = 0.6 + 0.6 * ease;
    color = highlightClr || '#f59e0b';
  } else if (animType === 'spring_recoil' && shouldAnimate) {
    const t = Math.min(1, Math.max(0, timeSinceStart / 0.32));
    const sp = Math.sin(t * Math.PI * 3) * Math.exp(-4 * t);
    scaleY = 1 + sp * 0.45;
    scaleX = 1 - sp * 0.25;
    color = highlightClr || '#22c55e';
  } else if (animType === 'wave') {
    animOffsetY = Math.sin(currentTime * 5 + m.globalIndex * 0.9) * 7;
    if (shouldAnimate) {
      color = highlightClr;
      scaleX = scaleY = 1.15;
    }
  } else if (animType === 'shake' && shouldAnimate) {
    color = m.customColor || highlightClr || '#f97316';
    animOffsetX = (pseudoRand(currentTime * 67 + m.globalIndex) - 0.5) * 6;
    animOffsetY = (pseudoRand(currentTime * 89 + m.globalIndex) - 0.5) * 6;
    scaleX = scaleY = 1.2;
  }
  // 6. Editorial, Fashion & Graphic Design
  else if (animType === 'marker_sweep' && shouldAnimate) {
    inlineBoxFill = { color: hexToRgba(highlightClr || '#facc15', 0.75), radius: 4, markerMode: true };
    color = '#000000';
    scaleX = scaleY = 1.15;
  } else if (animType === 'headline_slam' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.28));
    const slam = Math.pow(1 - prog, 3);
    rotation = slam * Math.PI;
    scaleX = scaleY = 1 + slam * 1.5;
    color = highlightClr || '#facc15';
  } else if (animType === 'negative_invert' && shouldAnimate) {
    inlineBoxFill = { color: '#ffffff', radius: 4 };
    color = '#000000';
    scaleX = scaleY = 1.15;
  } else if (animType === 'swiss_split' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.22));
    animOffsetY = (1 - prog) * 10;
    scaleX = scaleY = 1.2;
    color = highlightClr || '#ef4444';
  } else if (animType === 'ribbon_unroll' && shouldAnimate) {
    inlineBoxFill = { color: highlightClr || '#ec4899', radius: 0, ribbonMode: true };
    color = '#ffffff';
    scaleX = scaleY = 1.15;
  } else if (animType === 'weight_morph' && shouldAnimate) {
    scaleX = scaleY = 1.25;
    color = highlightClr || '#facc15';
    lineStrokeW = Math.max(lineStrokeW || 4, 8);
    lineStrokeClr = '#000000';
  } else if (animType === 'sticker_peel' && shouldAnimate) {
    rotation = -0.08;
    scaleX = scaleY = 1.2;
    color = highlightClr || '#facc15';
    targetCtx.shadowColor = 'rgba(0,0,0,0.8)';
    targetCtx.shadowBlur = 10;
    targetCtx.shadowOffsetY = 5;
    handledCustomShadow = true;
  } else if (animType === 'tower_drop' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.2));
    animOffsetY = -25 * Math.pow(1 - prog, 2);
    scaleX = scaleY = 1.2;
    color = highlightClr || '#38bdf8';
  } else if (animType === 'gold_foil' && shouldAnimate) {
    scaleX = scaleY = 1.25;
    color = highlightClr || '#fef08a';
    targetCtx.shadowColor = 'rgba(202, 138, 4, 0.9)';
    targetCtx.shadowBlur = 20;
    handledCustomShadow = true;
  } else if (animType === 'paper_cutout' && shouldAnimate) {
    rotation = Math.floor(currentTime * 12) % 2 === 0 ? -0.04 : 0.04;
    scaleX = scaleY = 1.2;
    color = highlightClr || '#f8fafc';
    targetCtx.shadowColor = '#000000';
    targetCtx.shadowBlur = 0;
    targetCtx.shadowOffsetY = 4;
    handledCustomShadow = true;
  } else if (animType === 'typewriter') {
    if (shouldAnimate) {
      const wordDur = Math.max(0.12, wordEnd - wordStart);
      const prog = Math.min(1, Math.max(0, timeSinceStart / wordDur));
      const numChars = Math.max(1, Math.ceil(prog * m.displayWord.length));
      wordToDraw = m.displayWord.substring(0, numChars);
      color = highlightClr || '#38bdf8';
      if (prog < 0.95 && Math.floor(currentTime * 8) % 2 === 0) {
        wordToDraw += '|';
      }
    } else if (currentTime < wordStart) {
      wordToDraw = '';
    }
  } else if (animType === 'spin_pop' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.3));
    const ease = 1 - Math.pow(1 - prog, 3);
    rotation = (1 - ease) * Math.PI * 2;
    scaleX = scaleY = 0.4 + 0.8 * ease;
    color = highlightClr || '#f59e0b';
  } else if (animType === 'rainbow_cycle' && shouldAnimate) {
    const hue = Math.round((currentTime * 360) % 360);
    color = `hsl(${hue}, 95%, 60%)`;
    scaleX = scaleY = 1.22;
    targetCtx.shadowColor = `hsla(${hue}, 95%, 60%, 0.75)`;
    targetCtx.shadowBlur = 18;
    handledCustomShadow = true;
  } else if (animType === 'ghost_echo' && shouldAnimate) {
    scaleX = scaleY = 1.25;
    color = highlightClr || '#ffffff';
    isGhostEcho = true;
  } else if (animType === 'karaoke') {
    if (m.isCurrentActive) {
      color = highlightClr;
      scaleX = scaleY = 1.12;
    } else if (params.inactiveDim > 0) {
      targetCtx.globalAlpha = Math.max(0.1, 1 - params.inactiveDim);
    }
  } else if (animType === 'boxjump' && shouldAnimate) {
    inlineBoxFill = { color: m.customBg || highlightClr || '#FF6B2B', radius: 6 };
    color = '#000000';
  } else if (animType === 'flip' && shouldAnimate) {
    const prog = Math.min(1, Math.max(0, timeSinceStart / 0.25));
    scaleY = Math.abs(Math.cos(prog * Math.PI * 2)) * 0.3 + 0.7;
    scaleX = 1.2;
    color = highlightClr || '#06b6d4';
  } else if (animType === 'none') {
    if (m.isCurrentActive) color = highlightClr;
  } else if (m.isCurrentActive) {
    color = highlightClr;
  }

  if (!m.isCurrentActive && params.inactiveDim > 0 && animType !== 'karaoke' && animType !== 'spotlight_beam') {
    targetCtx.globalAlpha = Math.min(
      targetCtx.globalAlpha ?? 1,
      Math.max(0.1, 1 - params.inactiveDim),
    );
  }

  if (!handledCustomShadow && params.shadowBlur > 0) {
    targetCtx.shadowColor = hexToRgba(params.shadowColor, params.shadowOpacity);
    targetCtx.shadowBlur = params.shadowBlur;
    targetCtx.shadowOffsetY = params.shadowOffsetY;
  }

  targetCtx.translate(wordCenterX + glitchOffset + animOffsetX, posY + animOffsetY);
  targetCtx.rotate(rotation + pathAngle);
  targetCtx.scale(scaleX * perspScale, scaleY * perspScale);

  const bPad = Math.max(4, params.fontSize * 0.13);

  // Per-word highlight box or inline animation pill/marker/ribbon
  const boxFillColor =
    inlineBoxFill?.color ??
    (m.customBg && m.customBg !== 'none' ? m.customBg : null);

  if (boxFillColor) {
    targetCtx.save();
    targetCtx.fillStyle = boxFillColor;
    if (inlineBoxFill?.ribbonMode) {
      const rx = -m.width / 2 - bPad;
      const ry = -params.fontSize / 2 - bPad;
      const rw = m.width + bPad * 2;
      const rh = params.fontSize + bPad * 2;
      targetCtx.beginPath();
      targetCtx.moveTo(rx + 8, ry);
      targetCtx.lineTo(rx + rw, ry);
      targetCtx.lineTo(rx + rw - 8, ry + rh);
      targetCtx.lineTo(rx, ry + rh);
      targetCtx.closePath();
      targetCtx.fill();
    } else if (inlineBoxFill?.markerMode) {
      drawRoundedRectPath(
        targetCtx,
        -m.width / 2 - bPad,
        -params.fontSize * 0.2,
        m.width + bPad * 2,
        params.fontSize * 0.65,
        4,
      );
      targetCtx.fill();
    } else {
      drawRoundedRectPath(
        targetCtx,
        -m.width / 2 - bPad,
        -params.fontSize / 2 - bPad,
        m.width + bPad * 2,
        params.fontSize + bPad * 2,
        inlineBoxFill?.radius ?? 6,
      );
      targetCtx.fill();
    }
    targetCtx.restore();
  }

  if (wordToDraw) {
    if (isGhostEcho) {
      targetCtx.save();
      targetCtx.globalAlpha = 0.55;
      targetCtx.fillStyle = '#06b6d4';
      targetCtx.fillText(wordToDraw, -6, 0);
      targetCtx.fillStyle = '#ec4899';
      targetCtx.fillText(wordToDraw, 6, 0);
      targetCtx.restore();
    }

    if (lineStrokeW > 0) {
      targetCtx.strokeStyle = lineStrokeClr;
      targetCtx.lineWidth = lineStrokeW;
      targetCtx.lineJoin = 'round';
      targetCtx.miterLimit = 2;
      targetCtx.strokeText(wordToDraw, 0, 0);
    }

    targetCtx.fillStyle = color;
    targetCtx.fillText(wordToDraw, 0, 0);
  }

  if (m.emoji) {
    targetCtx.font = `${Math.round(params.fontSize * 0.72)}px sans-serif`;
    targetCtx.fillText(m.emoji, 0, -params.fontSize * 0.82);
  }

  targetCtx.restore();
}

export const captionTemplate: OverlayTemplate<CaptionPayload> = {
  id: 'caption-dynamic',
  type: 'caption',
  name: 'Word-Synced Studio Caption',
  defaultParams: DEFAULT_CAPTION_PAYLOAD,
  draw(
    ctx: Canvas2DContext,
    t: number,
    duration: number,
    props: CaptionPayload,
    frame: FrameContext,
  ) {
    const safe = getSafeMetrics(frame);
    const { width, height, currentTimeSec, transparentOnly } = frame;
    const masterAlpha = Math.max(0, Math.min(1, props.opacity ?? 1));
    if (masterAlpha <= 0.005) return;

    const clipStart = currentTimeSec - t;
    const clipEnd = clipStart + duration;
    const rawWords = getEffectiveCaptionWords(props, clipStart, clipEnd);
    if (rawWords.length === 0) return;

    const baseFontSize = Math.round((props.fontSize || 48) * safe.scale);
    const baseFontWeight = props.fontWeight || 900;
    const baseFontFamily = props.fontFamily || 'Montserrat';
    const baseLetterSpacing = (props.letterSpacing ?? 1) * safe.scale;
    const baseAnim = props.animationStyle || 'bounce';
    const baseAnimScope = props.animScope ?? 'word';
    const baseAnimScale = props.animScale ?? 1.25;
    const baseInactiveDim = props.inactiveDim ?? 0.3;
    const baseStrokeClr = props.strokeColor || '#000000';
    const baseStrokeW = (props.strokeWidth ?? 8) * safe.scale;
    const baseShadowClr = props.shadowColor || '#000000';
    const baseShadowBlur = (props.shadowBlur ?? 12) * safe.scale;
    const baseShadowOffY = (props.shadowOffsetY ?? 4) * safe.scale;
    const baseShadowOpacity = props.shadowOpacity ?? 0.9;
    const baseBgStyle =
      props.bgStyle ?? (props.backgroundOpacity > 0.01 ? 'solid' : 'none');
    const baseBgColor = props.backgroundColor || '#000000';
    const baseBgOpacity = props.backgroundOpacity ?? 0.75;
    const baseBgPattern = props.bgPattern ?? 'stripes';
    const baseBgPad = (props.bgPadding ?? 16) * safe.scale;
    const baseBgRad = (props.bgRadius ?? 12) * safe.scale;
    const baseBlendMode = props.blendMode || 'source-over';
    const posY = ((props.positionY ?? 80) / 100) * height;
    const centerX = width / 2;

    ctx.save();
    ctx.globalAlpha = masterAlpha;
    if (!transparentOnly && baseBlendMode && baseBlendMode !== 'source-over') {
      ctx.globalCompositeOperation = baseBlendMode as GlobalCompositeOperation;
    }

    const layout = props.stackLayout;

    // =========================================================================
    // PATH A: MULTI-LINE STACKED CAPTIONS (When Stack Builder Layout is active)
    // =========================================================================
    if (layout && layout.stacks && layout.stacks.length > 0) {
      const effectiveLayout =
        layout.stacks.length > 0
          ? layout
          : createStackLayoutFromPreset(rawWords, rawWords.length >= 4 ? '2stack' : '1line');
      const lineGap = (effectiveLayout.lineGap ?? 10) * safe.scale;
      const textAlign = effectiveLayout.textAlign || 'center';

      const lineMetrics = effectiveLayout.stacks
        .map((stack) => {
          const st = stack.style || {};
          const fFam = st.fontFamily && st.fontFamily !== 'inherit' ? st.fontFamily : baseFontFamily;
          const fSz =
            st.fontSize && st.fontSize !== 'inherit'
              ? Math.round(Number(st.fontSize) * safe.scale)
              : baseFontSize;
          const fWt =
            st.fontWeight && st.fontWeight !== 'inherit' ? Number(st.fontWeight) : baseFontWeight;
          const tTrans =
            st.textTransform && st.textTransform !== 'inherit'
              ? st.textTransform
              : props.textTransform;
          const lSp =
            st.letterSpacing !== undefined && st.letterSpacing !== 'inherit'
              ? Number(st.letterSpacing) * safe.scale
              : baseLetterSpacing;

          const textClr = st.textColor && st.textColor !== 'inherit' ? st.textColor : props.textColor;
          const highlightClr =
            st.highlightColor && st.highlightColor !== 'inherit'
              ? st.highlightColor
              : props.activeWordColor;
          const strokeClr =
            st.strokeColor && st.strokeColor !== 'inherit' ? st.strokeColor : baseStrokeClr;
          const strokeW =
            st.strokeWidth !== undefined && st.strokeWidth !== 'inherit'
              ? Number(st.strokeWidth) * safe.scale
              : baseStrokeW;
          const shadowClr =
            st.shadowColor && st.shadowColor !== 'inherit' ? st.shadowColor : baseShadowClr;
          const shadowB =
            st.shadowBlur !== undefined && st.shadowBlur !== 'inherit'
              ? Number(st.shadowBlur) * safe.scale
              : baseShadowBlur;
          const shadowOffY =
            st.shadowOffsetY !== undefined && st.shadowOffsetY !== 'inherit'
              ? Number(st.shadowOffsetY) * safe.scale
              : baseShadowOffY;
          const shadowOp =
            st.shadowOpacity !== undefined && st.shadowOpacity !== 'inherit'
              ? Number(st.shadowOpacity) / 100
              : baseShadowOpacity;

          const lineBgStyle = st.bgStyle && st.bgStyle !== 'inherit' ? st.bgStyle : 'none';
          const lineBgColor = st.bgColor && st.bgColor !== 'inherit' ? st.bgColor : baseBgColor;
          const lineBgOp =
            st.bgOpacity !== undefined && st.bgOpacity !== 'inherit'
              ? Number(st.bgOpacity) / 100
              : baseBgOpacity;
          const lineBgPad =
            st.bgPadding !== undefined && st.bgPadding !== 'inherit'
              ? Number(st.bgPadding) * safe.scale
              : baseBgPad;
          const lineBgRad =
            st.bgRadius !== undefined && st.bgRadius !== 'inherit'
              ? Number(st.bgRadius) * safe.scale
              : baseBgRad;

          const stackWords = (stack.wordIndices || [])
            .map((wIdx) => {
              const w = rawWords[wIdx];
              return w ? { ...w, globalIndex: wIdx } : null;
            })
            .filter((x): x is CaptionWordItem & { globalIndex: number } => x !== null);

          if (stackWords.length === 0) return null;

          ctx.font = `${fWt} ${fSz}px "${fFam}", sans-serif`;
          const spaceWidth = ctx.measureText(' ').width + lSp;
          const measuredWords: MeasuredWord[] = stackWords.map((wObj) => {
            const displayWord = applyTextTransform(wObj.word, tTrans, props.uppercase);
            const widthPx = ctx.measureText(displayWord).width;
            const isCurrentActive =
              currentTimeSec >= wObj.start && currentTimeSec <= wObj.end;
            return {
              ...wObj,
              displayWord,
              width: widthPx,
              isCurrentActive,
            };
          });
          const lineTotalWidth =
            measuredWords.reduce((sum, item) => sum + item.width, 0) +
            Math.max(0, measuredWords.length - 1) * spaceWidth;

          return {
            stack,
            measuredWords,
            lineTotalWidth,
            lineHeight: fSz * 1.25,
            spaceWidth,
            fFam,
            fSz,
            fWt,
            textClr,
            highlightClr,
            strokeClr,
            strokeW,
            shadowClr,
            shadowB,
            shadowOffY,
            shadowOp,
            lineBgStyle,
            lineBgColor,
            lineBgOp,
            lineBgPad,
            lineBgRad,
            animOverride: st.animation && st.animation !== 'inherit' ? st.animation : baseAnim,
            animScopeOverride:
              st.animScope && st.animScope !== 'inherit' ? st.animScope : baseAnimScope,
            blendOverride: st.blendMode ?? null,
            zIndex: stack.zIndex || 1,
            posY: 0,
            startX: 0,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      if (lineMetrics.length > 0) {
        const totalBlockH =
          lineMetrics.reduce((s, l) => s + l.lineHeight, 0) +
          Math.max(0, lineMetrics.length - 1) * lineGap;
        const maxLineW = Math.max(...lineMetrics.map((l) => l.lineTotalWidth));

        let curY = posY - totalBlockH / 2;
        for (const l of lineMetrics) {
          l.posY = curY + l.lineHeight / 2;
          curY += l.lineHeight + lineGap;
          if (textAlign === 'left') l.startX = centerX - maxLineW / 2;
          else if (textAlign === 'right') l.startX = centerX + maxLineW / 2 - l.lineTotalWidth;
          else l.startX = centerX - l.lineTotalWidth / 2;
        }

        const gBg = effectiveLayout.globalBg;
        const gStyle = gBg && gBg.style !== 'inherit' ? gBg.style : 'none';
        if (gStyle !== 'none') {
          const gColor = gBg?.color || baseBgColor;
          const gOp = ((gBg?.opacity ?? 80) / 100) * masterAlpha;
          const gPad = (gBg?.padding ?? 16) * safe.scale;
          const gRad = (gBg?.radius ?? 12) * safe.scale;
          const boxX = centerX - maxLineW / 2 - gPad;
          const boxY = posY - totalBlockH / 2 - gPad;
          const boxW = maxLineW + gPad * 2;
          const boxH = totalBlockH + gPad * 2;

          ctx.save();
          ctx.globalAlpha = gOp;
          if (gStyle === 'pattern') {
            drawPatternBackground(
              ctx,
              boxX,
              boxY,
              boxW,
              boxH,
              gRad,
              gBg?.pattern || 'stripes',
              gBg?.patternImgUrl,
              gColor,
            );
          } else {
            ctx.fillStyle = gColor;
            drawRoundedRectPath(
              ctx,
              boxX,
              boxY,
              boxW,
              boxH,
              gStyle === 'pill' ? boxH / 2 : gRad,
            );
            ctx.fill();
          }
          ctx.restore();
        }

        const sortedLines = [...lineMetrics].sort((a, b) => a.zIndex - b.zIndex);
        for (const l of sortedLines) {
          if (l.lineBgStyle !== 'none') {
            const bx = l.startX - l.lineBgPad;
            const by = l.posY - l.fSz / 2 - l.lineBgPad;
            const bw = l.lineTotalWidth + l.lineBgPad * 2;
            const bh = l.fSz + l.lineBgPad * 2;
            ctx.save();
            ctx.globalAlpha = l.lineBgOp * masterAlpha;
            if (l.lineBgStyle === 'pattern') {
              drawPatternBackground(
                ctx,
                bx,
                by,
                bw,
                bh,
                l.lineBgRad,
                l.stack.style?.bgPattern || 'stripes',
                l.stack.style?.bgPatternImgUrl,
                l.lineBgColor,
              );
            } else {
              ctx.fillStyle = l.lineBgColor;
              drawRoundedRectPath(
                ctx,
                bx,
                by,
                bw,
                bh,
                l.lineBgStyle === 'pill' ? bh / 2 : l.lineBgRad,
              );
              ctx.fill();
            }
            ctx.restore();
          }

          ctx.font = `${l.fWt} ${l.fSz}px "${l.fFam}", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          const linePathCfg = {
            shape:
              l.stack.style?.pathShape && l.stack.style.pathShape !== 'inherit'
                ? l.stack.style.pathShape
                : props.path?.shape ?? 'none',
            curvature:
              l.stack.style?.pathCurvature !== undefined &&
              l.stack.style.pathCurvature !== 'inherit'
                ? Number(l.stack.style.pathCurvature)
                : props.path?.curvature ?? 40,
            radius: (props.path?.radius ?? 350) * safe.scale,
            angle: props.path?.angle ?? 0,
            autoOrient: props.path?.autoOrient !== false,
            customPoints: l.stack.style?.pathCustomPoints ?? props.path?.customPoints ?? null,
          };

          const linePerspCfg = {
            preset:
              l.stack.style?.perspPreset && l.stack.style.perspPreset !== 'inherit'
                ? l.stack.style.perspPreset
                : props.perspective?.preset ?? 'none',
            rotateX:
              l.stack.style?.perspRotateX !== undefined &&
              l.stack.style.perspRotateX !== 'inherit'
                ? Number(l.stack.style.perspRotateX)
                : props.perspective?.rotateX ?? 0,
            rotateY:
              l.stack.style?.perspRotateY !== undefined &&
              l.stack.style.perspRotateY !== 'inherit'
                ? Number(l.stack.style.perspRotateY)
                : props.perspective?.rotateY ?? 0,
            rotateZ: props.perspective?.rotateZ ?? 0,
            depth: (props.perspective?.depth ?? 800) * safe.scale,
            zDist: (props.perspective?.zDist ?? 0) * safe.scale,
            vpY: (props.perspective?.vpY ?? 0) * safe.scale,
          };

          const positioned = evaluatePathLayout(
            l.measuredWords,
            linePathCfg,
            l.startX + l.lineTotalWidth / 2,
            l.posY,
            l.lineTotalWidth,
            l.spaceWidth,
          );

          for (const pw of positioned) {
            const p3d = projectPoint3D(
              pw.wordCenterX,
              pw.wordCenterY,
              0,
              centerX,
              posY,
              linePerspCfg,
            );
            renderWordWithEffects(
              ctx,
              pw.item,
              p3d.projectedX,
              p3d.projectedY,
              clipStart,
              clipEnd,
              currentTimeSec,
              {
                fontSize: l.fSz,
                strokeWidth: l.strokeW,
                strokeColor: l.strokeClr,
                shadowBlur: l.shadowB,
                shadowOffsetY: l.shadowOffY,
                shadowColor: l.shadowClr,
                shadowOpacity: l.shadowOp,
                defaultTextColor: l.textClr,
                highlightColor: l.highlightClr,
                defaultAnim: l.animOverride,
                animScope: l.animScopeOverride,
                animScale: baseAnimScale,
                inactiveDim: baseInactiveDim,
                globalBlendMode: baseBlendMode,
                stackBlendMode: l.blendOverride,
                transparentOnly,
              },
              pw.pathAngle,
              p3d.scale3D,
            );
          }
        }
      }

      ctx.restore();
      return;
    }

    // =========================================================================
    // PATH B: SINGLE-LINE STUDIO CAPTIONS (straight OR curved path + 3D spatial)
    // =========================================================================
    ctx.font = `${baseFontWeight} ${baseFontSize}px "${baseFontFamily}", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const measuredWords: MeasuredWord[] = rawWords.map((wObj, idx) => {
      const displayWord = applyTextTransform(wObj.word, props.textTransform, props.uppercase);
      const widthPx = ctx.measureText(displayWord).width;
      const isCurrentActive = currentTimeSec >= wObj.start && currentTimeSec <= wObj.end;
      return {
        ...wObj,
        displayWord,
        width: widthPx,
        isCurrentActive,
        globalIndex: idx,
      };
    });

    const spaceWidth = ctx.measureText(' ').width + baseLetterSpacing;
    const totalTextWidth =
      measuredWords.reduce((sum, item) => sum + item.width, 0) +
      Math.max(0, measuredWords.length - 1) * spaceWidth;

    const pathCfg = props.path
      ? {
          ...props.path,
          radius: (props.path.radius ?? 350) * safe.scale,
        }
      : { shape: 'none' as const };
    const perspCfg = props.perspective
      ? {
          ...props.perspective,
          depth: (props.perspective.depth ?? 800) * safe.scale,
          zDist: (props.perspective.zDist ?? 0) * safe.scale,
          vpY: (props.perspective.vpY ?? 0) * safe.scale,
        }
      : { preset: 'none' as const, rotateX: 0, rotateY: 0, rotateZ: 0 };

    // Straight-line backdrop box when flat 2D
    if (
      baseBgStyle !== 'none' &&
      pathCfg.shape === 'none' &&
      perspCfg.preset === 'none' &&
      !perspCfg.rotateX &&
      !perspCfg.rotateY &&
      !perspCfg.rotateZ
    ) {
      const boxX = centerX - totalTextWidth / 2 - baseBgPad;
      const boxY = posY - baseFontSize / 2 - baseBgPad;
      const boxW = totalTextWidth + baseBgPad * 2;
      const boxH = baseFontSize + baseBgPad * 2;

      ctx.save();
      ctx.globalAlpha = baseBgOpacity * masterAlpha;
      if (baseBgStyle === 'pattern') {
        drawPatternBackground(
          ctx,
          boxX,
          boxY,
          boxW,
          boxH,
          baseBgRad,
          baseBgPattern,
          props.bgPatternImgUrl,
          baseBgColor,
        );
      } else {
        ctx.fillStyle = baseBgColor;
        drawRoundedRectPath(
          ctx,
          boxX,
          boxY,
          boxW,
          boxH,
          baseBgStyle === 'pill' ? boxH / 2 : baseBgRad,
        );
        ctx.fill();
      }
      ctx.restore();
    }

    const positioned = evaluatePathLayout(
      measuredWords,
      pathCfg,
      centerX,
      posY,
      totalTextWidth,
      spaceWidth,
    );

    for (const pw of positioned) {
      const p3d = projectPoint3D(pw.wordCenterX, pw.wordCenterY, 0, centerX, posY, perspCfg);
      renderWordWithEffects(
        ctx,
        pw.item,
        p3d.projectedX,
        p3d.projectedY,
        clipStart,
        clipEnd,
        currentTimeSec,
        {
          fontSize: baseFontSize,
          strokeWidth: baseStrokeW,
          strokeColor: baseStrokeClr,
          shadowBlur: baseShadowBlur,
          shadowOffsetY: baseShadowOffY,
          shadowColor: baseShadowClr,
          shadowOpacity: baseShadowOpacity,
          defaultTextColor: props.textColor,
          highlightColor: props.activeWordColor,
          defaultAnim: baseAnim,
          animScope: baseAnimScope,
          animScale: baseAnimScale,
          inactiveDim: baseInactiveDim,
          globalBlendMode: baseBlendMode,
          transparentOnly,
        },
        pw.pathAngle,
        p3d.scale3D,
      );
    }

    ctx.restore();
  },
};
