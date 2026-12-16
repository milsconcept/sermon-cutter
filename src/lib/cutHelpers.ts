import type { Cut, WordToken } from '../types/project';

/**
 * Computes silence-aware cut bounds so padding only uses real pause gaps
 * and never clips into the preceding or following spoken words.
 */
export function computeGapSafeCutBounds(
  words: WordToken[],
  startWord: number,
  endWord: number,
): { start: number; end: number } {
  if (words.length === 0) return { start: 0, end: 0 };
  const sIdx = Math.max(0, Math.min(words.length - 1, startWord));
  const eIdx = Math.max(sIdx, Math.min(words.length - 1, endWord));

  const prevEnd = sIdx > 0 ? words[sIdx - 1].end : 0;
  const gapBefore = Math.max(0, words[sIdx].start - prevEnd);
  const padLeft = Math.min(0.055, gapBefore * 0.45);

  const nextStart = eIdx + 1 < words.length ? words[eIdx + 1].start : words[eIdx].end + 0.25;
  const gapAfter = Math.max(0, nextStart - words[eIdx].end);
  const padRight = Math.min(0.055, gapAfter * 0.45);

  const start = Math.max(0, Number((words[sIdx].start - padLeft).toFixed(3)));
  const end = Math.max(start + 0.05, Number((words[eIdx].end + padRight).toFixed(3)));
  return { start, end };
}

function isSentenceEndingWord(w: WordToken): boolean {
  return /[.!?]["'”’)]*$/.test(w.text);
}

/**
 * Expands a word range outward to clean sentence & pause boundaries (e.g. turning "last month"
 * into "I met a graduate last month on Okada.").
 */
export function findContainingSentenceSpan(
  words: WordToken[],
  startWord: number,
  endWord: number,
  maxExpandPerSide = 14,
): { startWord: number; endWord: number } {
  if (words.length === 0) return { startWord: 0, endWord: 0 };
  let sIdx = Math.max(0, Math.min(words.length - 1, startWord));
  let eIdx = Math.max(sIdx, Math.min(words.length - 1, endWord));

  // Scan left to sentence boundary or a clear pause (>= 0.8s; shorter breaths happen mid-sentence)
  for (let steps = 0; steps < maxExpandPerSide && sIdx > 0; steps++) {
    const prev = words[sIdx - 1];
    const pause = words[sIdx].start - prev.end;
    if (isSentenceEndingWord(prev) || pause >= 0.8) break;
    sIdx--;
  }

  // Scan right to sentence boundary or a clear pause (>= 0.8s)
  for (let steps = 0; steps < maxExpandPerSide && eIdx < words.length - 1; steps++) {
    if (isSentenceEndingWord(words[eIdx])) break;
    const next = words[eIdx + 1];
    const pause = next.start - words[eIdx].end;
    if (pause >= 0.8) break;
    eIdx++;
  }

  return { startWord: sIdx, endWord: eIdx };
}

function endsPhrase(w: WordToken): boolean {
  return /[.!?,;:]["'”’)]*$/.test(w.text);
}

/**
 * Widens a word range to the phrase it sits in: back to just after the previous punctuation
 * (".", "?", "!", ",", ";", ":") and forward to the next one, so cutting it doesn't leave a
 * dangling half-sentence ("the last month in the year," → "Are entering into the last month in
 * the year,"). Short breaths inside a phrase are ignored. If no punctuation is close, falls back
 * to a clear pause, else leaves that side as it was.
 */
export function findPhraseSpan(
  words: WordToken[],
  startWord: number,
  endWord: number,
  opts: { maxWords?: number; maxSec?: number; pauseSec?: number } = {},
): { startWord: number; endWord: number } {
  if (words.length === 0) return { startWord: 0, endWord: 0 };
  const maxWords = opts.maxWords ?? 12;
  const maxSec = opts.maxSec ?? 6;
  const pauseSec = opts.pauseSec ?? 0.8;
  const s0 = Math.max(0, Math.min(words.length - 1, startWord));
  const e0 = Math.max(s0, Math.min(words.length - 1, endWord));

  let start = s0;
  let pauseStart = -1;
  for (let k = s0, steps = 0; ; k--, steps++) {
    if (k === 0) {
      start = 0;
      break;
    }
    const prev = words[k - 1];
    if (endsPhrase(prev)) {
      start = k;
      break;
    }
    if (pauseStart < 0 && words[k].start - prev.end >= pauseSec) pauseStart = k;
    if (steps >= maxWords || words[s0].start - prev.start > maxSec) {
      start = pauseStart >= 0 ? pauseStart : s0;
      break;
    }
  }

  let end = e0;
  let pauseEnd = -1;
  for (let k = e0, steps = 0; ; k++, steps++) {
    if (endsPhrase(words[k]) || k === words.length - 1) {
      end = k;
      break;
    }
    const next = words[k + 1];
    if (pauseEnd < 0 && next.start - words[k].end >= pauseSec) pauseEnd = k;
    if (steps >= maxWords || next.end - words[e0].end > maxSec) {
      end = pauseEnd >= 0 ? pauseEnd : e0;
      break;
    }
  }

  return { startWord: start, endWord: end };
}

/**
 * AI and keyword cut suggestions often mark only the dated words. For full cuts, widen them to the
 * whole phrase so the removal isn't noticeable. Manual cuts and short trims are left as they are.
 */
export function snapCutToPhrase(
  cut: Cut,
  words: WordToken[],
  clipRange: { start: number; end: number },
): Cut {
  if (words.length === 0 || cut.category === 'manual' || cut.suggestion !== 'cut') return cut;
  if (cut.startWord === undefined || cut.endWord === undefined) return cut;
  if (cut.startWord < 0 || cut.endWord >= words.length || cut.endWord < cut.startWord) return cut;
  const span = findPhraseSpan(words, cut.startWord, cut.endWord);
  if (span.startWord === cut.startWord && span.endWord === cut.endWord) return cut;
  const bounds = computeGapSafeCutBounds(words, span.startWord, span.endWord);
  const excerpt = words
    .slice(span.startWord, span.endWord + 1)
    .map((w) => w.text)
    .join(' ');
  return {
    ...cut,
    start: Math.min(cut.start, bounds.start),
    end: Math.max(cut.end, bounds.end),
    startWord: span.startWord,
    endWord: span.endWord,
    words: excerpt.length > 140 ? `${excerpt.slice(0, 137)}…` : excerpt,
    inClipRange: bounds.start >= clipRange.start && bounds.end <= clipRange.end,
  };
}

/**
 * True when a cut's times still match its words (nobody dragged its edges), so it is safe to
 * re-snap it.
 */
export function cutMatchesItsWords(cut: Cut, words: WordToken[]): boolean {
  const sw = cut.startWord;
  const ew = cut.endWord;
  if (sw === undefined || ew === undefined || sw < 0 || ew >= words.length || ew < sw) return false;
  return Math.abs(cut.start - words[sw].start) <= 0.15 && Math.abs(cut.end - words[ew].end) <= 0.15;
}

/**
 * Computes updated Cut fields when expanding to contain the full sentence, previous sentence, or next sentence.
 */
export function expandCutSentenceBounds(
  cut: Cut,
  words: WordToken[],
  direction: 'contain' | 'prev' | 'next',
  clipRange: { start: number; end: number },
): Partial<Cut> | null {
  if (words.length === 0) return null;

  let sw =
    cut.startWord ??
    Math.max(
      0,
      words.findIndex((w) => w.end >= cut.start),
    );
  let ew =
    cut.endWord ??
    Math.max(
      sw,
      words.findLastIndex((w) => w.start <= cut.end),
    );
  if (sw < 0) sw = 0;
  if (ew < sw) ew = sw;

  if (direction === 'contain') {
    const span = findContainingSentenceSpan(words, sw, ew, 20);
    sw = span.startWord;
    ew = span.endWord;
  } else if (direction === 'prev' && sw > 0) {
    const prevSpan = findContainingSentenceSpan(words, sw - 1, sw - 1, 22);
    sw = prevSpan.startWord;
  } else if (direction === 'next' && ew < words.length - 1) {
    const nextSpan = findContainingSentenceSpan(words, ew + 1, ew + 1, 22);
    ew = nextSpan.endWord;
  }

  const bounds = computeGapSafeCutBounds(words, sw, ew);
  const excerpt = words
    .slice(sw, Math.min(words.length, ew + 1))
    .map((w) => w.text)
    .join(' ');

  return {
    start: bounds.start,
    end: bounds.end,
    startWord: sw,
    endWord: ew,
    words: excerpt.length > 140 ? `${excerpt.slice(0, 137)}…` : excerpt,
    inClipRange: bounds.start >= clipRange.start && bounds.end <= clipRange.end,
  };
}

/**
 * Builds an applied manual Cut from an arbitrary timeline or transcript time range.
 */
export function buildManualCutFromRange(
  words: WordToken[],
  rawStartSec: number,
  rawEndSec: number,
  clipRange: { start: number; end: number },
  explicitReason = 'Manually selected cut area',
): Cut {
  const sSec = Math.max(0, Math.min(rawStartSec, rawEndSec));
  const eSec = Math.max(sSec + 0.2, Math.max(rawStartSec, rawEndSec));

  const overlapping = words.filter((w) => w.end >= sSec && w.start <= eSec);
  const startWord = overlapping.length > 0 ? overlapping[0].index : undefined;
  const endWord =
    overlapping.length > 0 ? overlapping[overlapping.length - 1].index : undefined;
  const excerpt =
    overlapping.length > 0
      ? overlapping.map((w) => w.text).join(' ')
      : `Selection (${sSec.toFixed(1)}s – ${eSec.toFixed(1)}s)`;

  return {
    id: crypto.randomUUID(),
    start: Number(sSec.toFixed(3)),
    end: Number(eSec.toFixed(3)),
    startWord,
    endWord,
    words: excerpt.length > 140 ? `${excerpt.slice(0, 137)}…` : excerpt,
    category: 'manual',
    risk: 'high',
    suggestion: 'cut',
    reason: explicitReason,
    status: 'accepted',
    applied: true,
    inClipRange: sSec >= clipRange.start && eSec <= clipRange.end,
  };
}
