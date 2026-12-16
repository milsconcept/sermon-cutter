import type { PunchlinePayload } from '../../types/project';
import type { Canvas2DContext, FrameContext, OverlayTemplate } from '../types';
import { clamp, clipEnvelope } from '../easing';
import { buildSyncedDisplayWords, getSafeMetrics } from '../textEffects';
import { getDesignDefaults, resolveOverlayDesign } from '../overlayDesign';
import { drawEditorialOverlay, emphasisSplitIndex, keyWordOf } from './editorialOverlay';

/**
 * Polarity-Flip kinetic type: alternating black/white beats (kept as an optional look).
 */
function drawPolarityFlip(
  ctx: Canvas2DContext,
  text: string,
  textElapsed: number,
  textInDur: number,
  alpha: number,
  frame: FrameContext,
) {
  const safe = getSafeMetrics(frame);
  const { width, height, brand, transparentOnly } = frame;
  const allWords = text.split(/\s+/).filter(Boolean);
  const chunkSize = safe.isVertical ? 3 : 4;
  const beats: Array<{ text: string; bg: string; fg: string }> = [];
  for (let i = 0; i < allWords.length; i += chunkSize) {
    const isDark = beats.length % 2 === 0;
    beats.push({
      text: allWords.slice(i, i + chunkSize).join(' '),
      bg: isDark ? '#09090B' : '#FAFAFA',
      fg: isDark ? '#FAFAFA' : '#09090B',
    });
  }
  if (beats.length === 0) return;
  const pNorm = clamp(textElapsed / Math.max(0.5, textInDur));
  const bIdx = Math.min(beats.length - 1, Math.floor(pNorm * beats.length));
  const beat = beats[bIdx];
  const beatP = clamp(pNorm * beats.length - bIdx);

  ctx.save();
  ctx.globalAlpha = alpha;
  if (!transparentOnly) {
    ctx.fillStyle = beat.bg;
    ctx.fillRect(0, 0, width, height);
  } else {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    ctx.shadowBlur = 14 * safe.scale;
  }

  const basePx = Math.round(Math.min(width, height) * (safe.isVertical ? 0.11 : 0.145));
  ctx.font = `800 ${basePx}px "${brand.headingFont}", sans-serif`;
  const bWords = beat.text.split(/\s+/).filter(Boolean);
  const revealedCount = Math.max(
    1,
    Math.min(bWords.length, Math.ceil(clamp(beatP / 0.44) * bWords.length)),
  );

  const lines: string[] = [];
  let cur = '';
  for (const w of bWords) {
    const cand = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(cand).width > safe.contentW * 0.9 && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = cand;
    }
  }
  if (cur) lines.push(cur);

  const lh = basePx * 1.06;
  const startY = height / 2 - ((lines.length - 1) * lh) / 2;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  let wCursor = 0;
  for (let li = 0; li < lines.length; li++) {
    const lw = lines[li].split(/\s+/).filter(Boolean);
    let lx = width / 2 - ctx.measureText(lines[li]).width / 2;
    const ly = startY + li * lh;
    for (const wStr of lw) {
      const ww = ctx.measureText(`${wStr} `).width;
      if (wCursor < revealedCount) {
        ctx.fillStyle = transparentOnly ? '#FFFFFF' : beat.fg;
        ctx.fillText(wStr, lx, ly);
      }
      lx += ww;
      wCursor++;
    }
  }
  ctx.restore();
}

export const punchlineTemplate: OverlayTemplate<PunchlinePayload> = {
  id: 'punchline-kinetic',
  type: 'punchline',
  name: 'Editorial Quote',
  defaultParams: {
    displayText: 'Every child of God has a base.',
    score: 5,
    star: true,
    variant: 'large-centered',
    placement: 'fullscreen',
    startWord: 0,
    endWord: 0,
    blendMode: 'source-over',
    trackingAmplitude: 14,
  },
  draw(
    ctx: Canvas2DContext,
    t: number,
    duration: number,
    props: PunchlinePayload,
    frame: FrameContext,
  ) {
    const { currentTimeSec, words } = frame;
    const { alpha, inProgress, outProgress } = clipEnvelope(
      t,
      duration,
      props.animInSec ?? 0.5,
      props.animOutSec ?? 0.4,
    );
    if (alpha <= 0.005) return;

    const text = (props.displayText || '').trim();
    if (!text) return;

    const textDelay = Math.max(0, props.textDelaySec ?? 0);
    const textElapsed = Math.max(0, t - textDelay);
    const textInDur = Math.max(0.15, props.textInSec ?? 1.2);
    const hasCustomTextTiming = props.textDelaySec !== undefined || props.textInSec !== undefined;

    if (props.variant === 'polarity-flip') {
      if (t >= textDelay) drawPolarityFlip(ctx, text, textElapsed, textInDur, alpha, frame);
      return;
    }

    const clipStart = currentTimeSec - t;
    const textAnchorStart = clipStart + textDelay;
    const spokenSlice =
      props.endWord >= props.startWord && words.length > props.endWord
        ? words.slice(props.startWord, props.endWord + 1)
        : [];
    const timed = buildSyncedDisplayWords(
      text,
      spokenSlice,
      textAnchorStart,
      textAnchorStart + textInDur,
      {
        fixedDurationSec: textInDur,
        preferFixedTiming: hasCustomTextTiming || spokenSlice.length === 0,
      },
    );
    const tokens = text.split(/\s+/).filter(Boolean);

    const design = resolveOverlayDesign(
      frame.quoteDesign ?? getDesignDefaults('quote'),
      props.design,
      props.placement,
    );

    drawEditorialOverlay(
      ctx,
      frame,
      design,
      {
        family: 'quote',
        words: timed,
        emphasisFrom: emphasisSplitIndex(tokens),
        verseNumberIdx: new Set(),
        highlight: 'reveal',
        reference: frame.speakerName?.trim() || 'Key quote',
        tag: 'Quote',
        ghost: '“',
        ghostWord: keyWordOf(text),
        eyebrow: 'Key quote',
        indexLabel: props.star ? '[KEY]' : '[QTE]',
      },
      {
        t,
        alpha,
        inP: inProgress,
        outP: outProgress,
        textAlpha: t >= textDelay ? 1 : 0,
        now: currentTimeSec,
      },
    );
  },
};
