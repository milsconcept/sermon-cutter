import type { BlendMode, WordToken } from '../types/project';
import type { Canvas2DContext, FrameContext } from './types';
import { clamp, easeOutCubic } from './easing';

export interface SafeMetrics {
  padX: number;
  padY: number;
  contentW: number;
  contentH: number;
  scale: number;
  isVertical: boolean;
}

export function getSafeMetrics(frame: FrameContext): SafeMetrics {
  const isVertical = frame.height > frame.width;
  const scale = Math.min(frame.width, frame.height) / 1080;
  const padX = isVertical ? frame.width * 0.08 : frame.width * 0.075;
  const padY = isVertical ? frame.height * 0.1 : frame.height * 0.085;
  return {
    padX,
    padY,
    contentW: frame.width - padX * 2,
    contentH: frame.height - padY * 2,
    scale,
    isVertical,
  };
}

export function measureTrackedText(
  ctx: Canvas2DContext,
  text: string,
  trackingPx: number,
): number {
  const chars = Array.from(text);
  if (chars.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < chars.length; i++) {
    total += ctx.measureText(chars[i]).width;
    if (i < chars.length - 1) total += trackingPx;
  }
  return total;
}

/**
 * Draws text character-by-character with deterministic animated tracking (letter spacing)
 * and optional Canvas2D layer blend mode.
 */
export function drawTrackedText(
  ctx: Canvas2DContext,
  text: string,
  x: number,
  y: number,
  trackingPx: number,
  align: 'left' | 'center' | 'right' = 'center',
  blendMode: BlendMode = 'source-over',
): void {
  const chars = Array.from(text);
  if (chars.length === 0) return;

  const totalWidth = measureTrackedText(ctx, text, trackingPx);
  let cursorX = x;
  if (align === 'center') cursorX = x - totalWidth / 2;
  else if (align === 'right') cursorX = x - totalWidth;

  ctx.save();
  ctx.textAlign = 'left';
  if (blendMode !== 'source-over') {
    ctx.globalCompositeOperation = blendMode;
  }

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    ctx.fillText(ch, cursorX, y);
    cursorX += ctx.measureText(ch).width + trackingPx;
  }

  ctx.restore();
}

export function wrapWordsToLines(
  ctx: Canvas2DContext,
  text: string,
  maxWidth: number,
  trackingPx = 0,
): string[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const token of tokens) {
    const candidate = current ? `${current} ${token}` : token;
    const width =
      trackingPx === 0
        ? ctx.measureText(candidate).width
        : measureTrackedText(ctx, candidate, trackingPx);
    if (width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = token;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function fitTrackedHeading(
  ctx: Canvas2DContext,
  text: string,
  fontWeight: string,
  fontFamily: string,
  maxFontPx: number,
  minFontPx: number,
  maxWidth: number,
  maxLines: number,
  trackingPx: number,
): { fontSize: number; lines: string[] } {
  for (let size = Math.round(maxFontPx); size >= minFontPx; size -= 2) {
    ctx.font = `${fontWeight} ${size}px "${fontFamily}", sans-serif`;
    const lines = wrapWordsToLines(ctx, text, maxWidth, trackingPx * (size / maxFontPx));
    if (lines.length <= maxLines) {
      return { fontSize: size, lines };
    }
  }
  ctx.font = `${fontWeight} ${minFontPx}px "${fontFamily}", sans-serif`;
  return {
    fontSize: minFontPx,
    lines: wrapWordsToLines(ctx, text, maxWidth, trackingPx * (minFontPx / maxFontPx)),
  };
}

export function drawCoverMedia(
  ctx: Canvas2DContext,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  zoom = 1,
): void {
  if (!srcW || !srcH) return;
  const srcRatio = srcW / srcH;
  const dstRatio = dw / dh;

  let drawW = dw * zoom;
  let drawH = dh * zoom;
  if (srcRatio > dstRatio) {
    drawH = dh * zoom;
    drawW = drawH * srcRatio;
  } else {
    drawW = dw * zoom;
    drawH = drawW / srcRatio;
  }

  const drawX = dx + (dw - drawW) / 2;
  const drawY = dy + (dh - drawH) / 2;
  ctx.drawImage(source, drawX, drawY, drawW, drawH);
}

export function drawRoundedRectPath(
  ctx: Canvas2DContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export interface TimedRenderWord {
  text: string;
  startTime: number;
  endTime: number;
}

export interface SyncedWordsOptions {
  /** Fixed reveal window duration in seconds (independent of clip hold tail). */
  fixedDurationSec?: number;
  /** When true, always use [fallbackStart, fallbackStart + fixedDurationSec] instead of spoken word times. */
  preferFixedTiming?: boolean;
}

/**
 * Maps display text words onto spoken word timings OR a fixed-duration animation window
 * so extending a clip on the timeline increases hold time without slowing down text reveal.
 */
export function buildSyncedDisplayWords(
  displayText: string,
  spokenWords: WordToken[],
  fallbackStart: number,
  fallbackEnd: number,
  opts?: SyncedWordsOptions,
): TimedRenderWord[] {
  const displayTokens = displayText.trim().split(/\s+/).filter(Boolean);
  if (displayTokens.length === 0) return [];

  if (!opts?.preferFixedTiming && spokenWords.length === displayTokens.length) {
    return displayTokens.map((text, i) => ({
      text,
      startTime: spokenWords[i].start,
      endTime: spokenWords[i].end,
    }));
  }

  const fixedCap = opts?.fixedDurationSec;
  const useSpokenSpan = !opts?.preferFixedTiming && spokenWords.length > 0;
  const start = useSpokenSpan ? spokenWords[0].start : fallbackStart;
  const naturalFallbackEnd =
    fixedCap !== undefined
      ? start + Math.max(0.15, fixedCap)
      : fallbackEnd;
  const end = useSpokenSpan
    ? spokenWords[spokenWords.length - 1].end
    : Math.min(fallbackEnd, Math.max(start + 0.15, naturalFallbackEnd));
  const totalDur = Math.max(0.2, end - start);

  return displayTokens.map((text, i) => {
    const frac0 = i / displayTokens.length;
    const frac1 = (i + 1) / displayTokens.length;
    return {
      text,
      startTime: start + frac0 * totalDur * 0.85,
      endTime: start + frac1 * totalDur * 0.85 + 0.15,
    };
  });
}

/**
 * Draws wrapped synced words with deterministic word-by-word reveal and optional highlight sweep.
 */
export function drawSyncedWordBlock(
  ctx: Canvas2DContext,
  words: TimedRenderWord[],
  currentTimeSec: number,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  align: 'left' | 'center',
  baseColor: string,
  accentColor: string,
  highlightMode: 'reveal' | 'sweep' | 'highlight-only',
  blendMode: BlendMode = 'source-over',
): void {
  if (words.length === 0) return;

  // Build wrapped lines preserving word timing
  const lines: TimedRenderWord[][] = [];
  let curLine: TimedRenderWord[] = [];
  let curWidth = 0;
  const spaceW = ctx.measureText(' ').width;

  for (const w of words) {
    const ww = ctx.measureText(w.text).width;
    const nextWidth = curLine.length === 0 ? ww : curWidth + spaceW + ww;
    if (nextWidth <= maxWidth || curLine.length === 0) {
      curLine.push(w);
      curWidth = nextWidth;
    } else {
      lines.push(curLine);
      curLine = [w];
      curWidth = ww;
    }
  }
  if (curLine.length > 0) lines.push(curLine);

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  if (blendMode !== 'source-over') {
    ctx.globalCompositeOperation = blendMode;
  }

  for (let li = 0; li < lines.length; li++) {
    const lineWords = lines[li];
    const lineWidth =
      lineWords.reduce((acc, w) => acc + ctx.measureText(w.text).width, 0) +
      spaceW * Math.max(0, lineWords.length - 1);
    let cursorX = align === 'center' ? x - lineWidth / 2 : x;
    const lineY = y + li * lineHeight;

    for (const w of lineWords) {
      const ww = ctx.measureText(w.text).width;
      const elapsed = currentTimeSec - w.startTime;
      const isSpoken = currentTimeSec >= w.startTime;
      const isActive =
        currentTimeSec >= w.startTime && currentTimeSec <= w.endTime + 0.14;

      if (highlightMode === 'reveal') {
        const prog = easeOutCubic(clamp(elapsed / 0.18));
        if (prog <= 0.01) {
          cursorX += ww + spaceW;
          continue;
        }
        ctx.save();
        ctx.globalAlpha *= prog;
        ctx.fillStyle = isActive ? accentColor : baseColor;
        const liftY = (1 - prog) * 14;
        ctx.fillText(w.text, cursorX, lineY + liftY);
        ctx.restore();
      } else if (highlightMode === 'sweep') {
        if (isActive) {
          ctx.save();
          ctx.fillStyle = accentColor;
          ctx.globalAlpha *= 0.25;
          drawRoundedRectPath(
            ctx,
            cursorX - 6,
            lineY - lineHeight * 0.72,
            ww + 12,
            lineHeight * 0.92,
            8,
          );
          ctx.fill();
          ctx.restore();
        }
        ctx.save();
        ctx.globalAlpha *= isSpoken ? 1 : 0.32;
        ctx.fillStyle = isActive ? accentColor : baseColor;
        ctx.fillText(w.text, cursorX, lineY);
        ctx.restore();
      } else {
        // highlight-only (e.g. Scripture verse body)
        ctx.save();
        ctx.fillStyle = isActive ? accentColor : baseColor;
        ctx.globalAlpha *= currentTimeSec >= w.startTime ? 1 : 0.72;
        ctx.fillText(w.text, cursorX, lineY);
        ctx.restore();
      }

      cursorX += ww + spaceW;
    }
  }

  ctx.restore();
}
