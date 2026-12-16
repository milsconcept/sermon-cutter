import type { ScripturePayload, WordToken } from '../../types/project';
import type { Canvas2DContext, FrameContext, OverlayTemplate } from '../types';
import { clamp, clipEnvelope, easeOutCubic } from '../easing';
import {
  buildSyncedDisplayWords,
  getSafeMetrics,
  type TimedRenderWord,
} from '../textEffects';
import { getDesignDefaults, resolveOverlayDesign } from '../overlayDesign';
import { drawEditorialOverlay, emphasisSplitIndex } from './editorialOverlay';

export interface ScripturePage {
  items: Array<{ verse?: number; text: string }>;
  startSec: number;
  endSec: number;
  wordCount: number;
}

/**
 * Splits scripture verses into <= ~50-word pages mapped cleanly onto spoken timing boundaries.
 */
export function paginateScripture(
  props: ScripturePayload,
  clipStart: number,
  clipDuration: number,
): ScripturePage[] {
  const clipEnd = clipStart + clipDuration;
  const activeText =
    props.textSource === 'spoken'
      ? props.spokenText || props.kjvText
      : props.textSource === 'manual'
        ? props.manualText || props.kjvText || props.spokenText
        : props.kjvText || props.spokenText;

  const useVerseList =
    props.textSource === 'kjv' &&
    Array.isArray(props.versesList) &&
    props.versesList.length > 0;

  const chunks: Array<{ verse?: number; text: string }> = [];
  if (useVerseList) {
    for (const v of props.versesList) {
      const words = v.text.trim().split(/\s+/).filter(Boolean);
      if (words.length <= 50) {
        chunks.push({ verse: v.verse, text: v.text.trim() });
      } else {
        for (let i = 0; i < words.length; i += 45) {
          chunks.push({
            verse: i === 0 ? v.verse : undefined,
            text: words.slice(i, i + 45).join(' '),
          });
        }
      }
    }
  } else {
    const words = activeText.trim().split(/\s+/).filter(Boolean);
    if (words.length <= 52) {
      chunks.push({ text: activeText.trim() });
    } else {
      for (let i = 0; i < words.length; i += 48) {
        chunks.push({ text: words.slice(i, i + 48).join(' ') });
      }
    }
  }

  if (chunks.length === 0) {
    return [
      {
        items: [{ text: activeText || props.reference }],
        startSec: clipStart,
        endSec: clipEnd,
        wordCount: 1,
      },
    ];
  }

  // Group chunks into pages of <= ~50 words
  const pagesRaw: Array<Array<{ verse?: number; text: string }>> = [];
  let curPage: Array<{ verse?: number; text: string }> = [];
  let curCount = 0;

  for (const ch of chunks) {
    const wc = ch.text.split(/\s+/).filter(Boolean).length;
    if (curPage.length > 0 && curCount + wc > 52) {
      pagesRaw.push(curPage);
      curPage = [ch];
      curCount = wc;
    } else {
      curPage.push(ch);
      curCount += wc;
    }
  }
  if (curPage.length > 0) pagesRaw.push(curPage);

  // Align pages with verse timing spans if available, else proportional by word count
  const verseTimings = props.readSpans.flatMap((rs) => rs.verses);
  const totalWords = pagesRaw.reduce(
    (sum, pg) =>
      sum + pg.reduce((s, it) => s + it.text.split(/\s+/).filter(Boolean).length, 0),
    0,
  );

  // Bound unaligned pagination to natural speech duration (~0.36s/word) so extending clip tail holds final page
  const naturalTotalSpan = Math.min(clipDuration, Math.max(2, totalWords * 0.36));
  let cursorTime = clipStart;
  return pagesRaw.map((items, idx) => {
    const wc = items.reduce(
      (s, it) => s + it.text.split(/\s+/).filter(Boolean).length,
      0,
    );
    const firstVerseNum = items.find((i) => i.verse !== undefined)?.verse;
    const lastVerseNum = items.findLast((i) => i.verse !== undefined)?.verse;
    const startMatch =
      firstVerseNum !== undefined
        ? verseTimings.find((vt) => vt.verse === firstVerseNum)
        : undefined;
    const endMatch =
      lastVerseNum !== undefined
        ? verseTimings.findLast((vt) => vt.verse === lastVerseNum)
        : undefined;

    const fracDur = (wc / Math.max(1, totalWords)) * naturalTotalSpan;
    const startSec = idx === 0 ? clipStart : startMatch?.startTime ?? cursorTime;
    const endSec =
      idx === pagesRaw.length - 1
        ? clipEnd
        : Math.max(startSec + 0.5, endMatch?.endTime ?? startSec + fracDur);
    cursorTime = endSec;
    return { items, startSec, endSec, wordCount: wc };
  });
}

export const scriptureTemplate: OverlayTemplate<ScripturePayload> = {
  id: 'scripture-editorial-card',
  type: 'scripture',
  name: 'Editorial Scripture Plate',
  defaultParams: {
    reference: 'JOHN 1:12–13',
    book: 'John',
    chapter: 1,
    verseStart: 12,
    verseEnd: 13,
    version: 'KJV',
    namedAtWordIndex: null,
    namedAtTime: null,
    readSpans: [],
    callbacks: [],
    kind: 'read',
    textSource: 'kjv',
    kjvText: '',
    spokenText: '',
    manualText: '',
    versesList: [],
    mismatchScore: 0,
    wordSync: true,
    misattribution: null,
    namedWithoutReading: false,
    blendMode: 'difference',
    trackingAmplitude: 10,
  },
  draw(
    ctx: Canvas2DContext,
    t: number,
    duration: number,
    props: ScripturePayload,
    frame: FrameContext,
  ) {
    const safe = getSafeMetrics(frame);
    const { width, height, brand, currentTimeSec, words, transparentOnly } = frame;
    const { alpha, inProgress, outProgress } = clipEnvelope(
      t,
      duration,
      props.animInSec ?? 0.55,
      props.animOutSec ?? 0.4,
    );
    if (alpha <= 0.005) return;

    const textDelay = Math.max(0, props.textDelaySec ?? 0);
    const textElapsed = Math.max(0, t - textDelay);
    const fixedTextIn = Math.max(0.15, props.textInSec ?? 0.9);
    const textEntrance =
      textDelay > 0 || props.textInSec !== undefined
        ? t < textDelay
          ? 0
          : easeOutCubic(clamp(textElapsed / fixedTextIn))
        : 1;

    const clipStart = currentTimeSec - t;
    const pages = paginateScripture(props, clipStart, duration);
    // Hold the most recently active page during commentary pauses or extended tail (never skip ahead or go blank)
    const activePage =
      pages.find((pg) => currentTimeSec >= pg.startSec && currentTimeSec <= pg.endSec) ??
      pages.findLast((pg) => currentTimeSec >= pg.startSec) ??
      pages[0];

    const pageBodyText = activePage.items
      .map((it) => (it.verse !== undefined ? `${it.verse} ${it.text}` : it.text))
      .join(' ');

    // Polarity-Flip Kinetic Type mode (inspired by 02-polarity-flip-kinetic-type.html)
    if (props.styleTheme === 'polarity-flip') {
      const wordsAll = pageBodyText.split(/\s+/).filter(Boolean);
      const beats: Array<{ text: string; bg: string; fg: string }> = [];
      const chunkSize = safe.isVertical ? 4 : 5;
      for (let i = 0; i < wordsAll.length; i += chunkSize) {
        const beatIdx = beats.length;
        const isDark = beatIdx % 2 === 0;
        beats.push({
          text: wordsAll.slice(i, i + chunkSize).join(' '),
          bg: isDark ? '#09090B' : '#FAFAFA',
          fg: isDark ? '#FAFAFA' : '#09090B',
        });
      }
      if (beats.length === 0) {
        beats.push({ text: props.reference, bg: '#09090B', fg: '#FAFAFA' });
      }

      const pageSpan = Math.max(1.2, activePage.endSec - activePage.startSec);
      const pageT = clamp((currentTimeSec - activePage.startSec) / pageSpan);
      const bIdx = Math.min(beats.length - 1, Math.floor(pageT * beats.length));
      const beat = beats[bIdx];
      const beatP = clamp(pageT * beats.length - bIdx);

      ctx.save();
      ctx.globalAlpha = alpha;
      if (!transparentOnly) {
        ctx.fillStyle = beat.bg;
        ctx.fillRect(0, 0, width, height);
      } else {
        ctx.shadowColor = 'rgba(0,0,0,0.75)';
        ctx.shadowBlur = 16 * safe.scale;
      }

      // Top reference eyebrow pill
      ctx.font = `700 ${Math.round(14 * safe.scale)}px "${brand.monoFont}", monospace`;
      ctx.fillStyle = transparentOnly ? brand.accentColor : beat.fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(
        `${props.reference.toUpperCase()} · ${(props.version || 'KJV').toUpperCase()}`,
        width / 2,
        safe.padY + 24 * safe.scale,
      );
      ctx.textAlign = 'start';

      if (t >= textDelay) {
        const basePx = Math.round(Math.min(width, height) * (safe.isVertical ? 0.095 : 0.125));
        ctx.font = `800 ${basePx}px "${brand.headingFont}", sans-serif`;
        const bWords = beat.text.split(/\s+/).filter(Boolean);
        const revP = clamp(beatP / 0.44);
        const revealedCount = Math.max(1, Math.min(bWords.length, Math.ceil(revP * bWords.length)));

        // Wrap beat words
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

        const lh = basePx * 1.08;
        const startY = height / 2 - ((lines.length - 1) * lh) / 2;
        ctx.textBaseline = 'middle';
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
      }

      ctx.restore();
      return;
    }

    // Modern editorial look (Ember / Lecture / Poster / Bold editorial), full screen or lower third
    const multiVerse = activePage.items.filter((it) => it.verse !== undefined).length > 1;
    const tokens: string[] = [];
    const verseNumberIdx = new Set<number>();
    for (const it of activePage.items) {
      if (multiVerse && it.verse !== undefined) {
        verseNumberIdx.add(tokens.length);
        tokens.push(String(it.verse));
      }
      tokens.push(...it.text.trim().split(/\s+/).filter(Boolean));
    }
    const bodyText = tokens.join(' ');

    // Find spoken words covering the active readSpan/page
    const matchingSpan = props.readSpans.find(
      (rs) => currentTimeSec >= rs.startTime - 1 && currentTimeSec <= rs.endTime + 1,
    ) ?? props.readSpans[0];

    const spokenSlice: WordToken[] = matchingSpan
      ? words.slice(matchingSpan.startWord, matchingSpan.endWord + 1)
      : [];

    const hasExplicitTextTiming = props.textDelaySec !== undefined || props.textInSec !== undefined;
    const textWinStart = activePage.startSec + textDelay;
    const timedWords: TimedRenderWord[] = buildSyncedDisplayWords(
      bodyText,
      spokenSlice,
      textWinStart,
      textWinStart + fixedTextIn,
      {
        fixedDurationSec: fixedTextIn,
        preferFixedTiming: hasExplicitTextTiming || spokenSlice.length === 0,
      },
    );

    const design = resolveOverlayDesign(
      frame.scriptureDesign ?? getDesignDefaults('scripture'),
      props.design,
      props.layout,
    );
    const versionLabel = (
      props.version || (props.textSource === 'spoken' ? 'Spoken' : 'KJV')
    ).toUpperCase();
    const pageIdx = pages.indexOf(activePage) + 1;

    drawEditorialOverlay(
      ctx,
      frame,
      design,
      {
        family: 'scripture',
        words: timedWords,
        emphasisFrom: emphasisSplitIndex(tokens),
        verseNumberIdx,
        highlight: props.wordSync ? 'sync' : 'static',
        reference: props.reference,
        tag: versionLabel,
        ghost: `${props.chapter}:${props.verseStart}`,
        ghostWord: (props.book || props.reference.split(/\s+\d/)[0] || 'WORD').toUpperCase(),
        eyebrow: 'Scripture',
        indexLabel: `[${String(props.verseStart).padStart(3, '0')}]`,
        pageLabel: pages.length > 1 ? `${pageIdx} / ${pages.length}` : undefined,
      },
      {
        t,
        alpha,
        inP: inProgress,
        outP: outProgress,
        textAlpha: textEntrance,
        now: currentTimeSec,
      },
    );
  },
};
