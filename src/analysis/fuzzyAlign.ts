import type { ScriptureReadSpan, VerseTimingSpan, WordToken } from '../types/project';
import { isScriptureStopword, normalizeWordForScripture } from './kjvIndex';

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function normalizedSim(na: string, nb: string): number {
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.length >= 4 && nb.length >= 4 && (na.startsWith(nb) || nb.startsWith(na))) {
    return 0.85;
  }
  const maxLen = Math.max(na.length, nb.length);
  if (Math.abs(na.length - nb.length) / maxLen > 0.45) return 0;
  const dist = levenshtein(na, nb);
  return Math.max(0, 1 - dist / maxLen);
}

export function tokenSimilarity(a: string, b: string): number {
  return normalizedSim(normalizeWordForScripture(a), normalizeWordForScripture(b));
}

/**
 * Computes percentage mismatch (0 = identical, 100 = unrelated) between reference text and spoken text.
 */
export function computeMismatchScore(targetText: string, spokenText: string): number {
  const tTokens = targetText
    .split(/\s+/)
    .map(normalizeWordForScripture)
    .filter(Boolean);
  const sTokens = spokenText
    .split(/\s+/)
    .map(normalizeWordForScripture)
    .filter(Boolean);

  if (tTokens.length === 0 || sTokens.length === 0) return 100;

  let hits = 0;
  const used = new Set<number>();
  for (const st of sTokens) {
    let bestSim = 0;
    let bestIdx = -1;
    for (let i = 0; i < tTokens.length; i++) {
      if (used.has(i)) continue;
      const sim = tokenSimilarity(st, tTokens[i]);
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = i;
      }
    }
    if (bestSim >= 0.72 && bestIdx >= 0) {
      hits += bestSim;
      used.add(bestIdx);
    }
  }

  const recall = hits / Math.max(1, tTokens.length);
  const precision = hits / Math.max(1, sTokens.length);
  const f1 = (2 * recall * precision) / Math.max(1e-6, recall + precision);
  return Math.round(Math.max(0, Math.min(100, (1 - f1) * 100)));
}

export interface AlignedVerseMatch {
  startWord: number;
  endWord: number;
  score: number;
}

/**
 * Slides across a candidate transcript slice to find where a single verse's text is read aloud.
 * Handles ASR noise, repetitions, and modern translation paraphrases (NKJV/NIV vs KJV).
 */
export function findBestVerseReadSpan(
  words: WordToken[],
  searchStartIdx: number,
  searchEndIdx: number,
  verseText: string,
): AlignedVerseMatch | null {
  const vTokens = verseText
    .split(/\s+/)
    .map(normalizeWordForScripture)
    .filter(Boolean);
  if (vTokens.length === 0) return null;

  // Meaningful words of the verse (not "the", "and", "unto"…). Matching only small words is what
  // used to turn ordinary talk into a "reading", so a read must start on, and cover enough of, these.
  const isContent = vTokens.map((t) => t.length >= 3 && !isScriptureStopword(t));
  const contentCount = isContent.filter(Boolean).length;
  const contentNeeded =
    contentCount <= 2 ? contentCount : Math.max(3, Math.min(6, Math.ceil(contentCount * 0.3)));
  const vContent = vTokens.filter((_, k) => isContent[k]);
  const targets = vContent.length >= 2 ? vContent : vTokens;
  const maxWin = Math.min(words.length - searchStartIdx, Math.max(14, Math.ceil(vTokens.length * 1.45)));

  const endBound = Math.min(searchEndIdx, words.length - 1);
  if (endBound < searchStartIdx) return null;

  const normSlice = new Array<string>(endBound - searchStartIdx + 1);
  for (let i = searchStartIdx; i <= endBound; i++) {
    normSlice[i - searchStartIdx] = normalizeWordForScripture(words[i].text);
  }

  let bestScore = 0;
  let bestStart = -1;
  let bestEnd = -1;
  let bestPositions: number[] = [];

  for (let i = searchStartIdx; i <= endBound; i++) {
    const curNorm = normSlice[i - searchStartIdx];
    const anchorHits = targets.some((vt) => normalizedSim(curNorm, vt) >= 0.78);
    if (!anchorHits) continue;

    // Expand forward greedily matching verse tokens in approximate order
    let vCursor = 0;
    let matched = 0;
    let lastMatchedWord = i;
    let unmatchedStreak = 0;
    const contentHit = new Set<number>();
    const positions: number[] = [];

    const limit = Math.min(endBound, i + maxWin);
    for (let j = i; j <= limit; j++) {
      if (j > i && words[j].start - words[j - 1].end > 4.2 && matched >= 3) {
        break;
      }
      const wNorm = normSlice[j - searchStartIdx];
      if (!wNorm) continue;

      let matchedHere = false;
      // Check within lookahead window in verse tokens
      for (let k = Math.max(0, vCursor - 2); k < Math.min(vTokens.length, vCursor + 8); k++) {
        if (normalizedSim(wNorm, vTokens[k]) >= 0.74) {
          matched++;
          positions.push(j);
          if (isContent[k]) contentHit.add(k);
          if (k >= vCursor) vCursor = k + 1;
          if (wNorm.length >= 3 || k >= vCursor - 1) {
            lastMatchedWord = j;
          }
          unmatchedStreak = 0;
          matchedHere = true;
          break;
        }
      }

      if (!matchedHere) {
        unmatchedStreak++;
        // Allow short speaker interjections up to 5 words
        if (unmatchedStreak > 5 && matched >= 4) break;
      }
      if (vCursor >= vTokens.length && unmatchedStreak >= 1) break;
    }

    const coverage = matched / Math.max(1, vTokens.length);
    const spanLen = lastMatchedWord - i + 1;
    const density = matched / Math.max(1, spanLen);
    const score = coverage * 0.65 + density * 0.35;

    if (
      matched >= Math.min(4, targets.length) &&
      contentHit.size >= contentNeeded &&
      score > bestScore
    ) {
      bestScore = score;
      bestStart = i;
      bestEnd = lastMatchedWord;
      bestPositions = positions;
    }
  }

  if (bestStart < 0 || bestScore < 0.36) return null;

  // Drop stray matched words sitting apart from the reading ("God still have you in his mind. He
  // said to the children…"): the card starts at the first word of the run and ends at its last.
  const pos = bestPositions.filter((p) => p <= bestEnd);
  while (pos.length > 3 && pos[1] - pos[0] > 2) pos.shift();
  while (pos.length > 3 && pos[pos.length - 1] - pos[pos.length - 2] > 2) pos.pop();
  if (pos.length > 0) {
    bestStart = Math.max(bestStart, pos[0]);
    bestEnd = Math.min(bestEnd, pos[pos.length - 1]);
  }

  // The match starts on a meaningful word; pull it back over the verse's opening small words the
  // speaker said right before it ("Then said the | LORD…"), so the card appears as the reading begins.
  const opening = vTokens.slice(0, 6);
  let start = bestStart;
  while (
    start - 1 >= searchStartIdx &&
    bestStart - (start - 1) <= 4 &&
    words[start].start - words[start - 1].end < 1 &&
    opening.some((t) => normalizedSim(normalizeWordForScripture(words[start - 1].text), t) >= 0.74)
  ) {
    start--;
  }
  return { startWord: start, endWord: bestEnd, score: bestScore };
}

/**
 * Finds where each verse is actually read aloud between fromWord and toWord (in order), and groups
 * the verses into reading stretches: a pause longer than gapSec (speaker talking about it) starts
 * a new stretch. Verses that are never read are left out, so an empty result means "not read".
 */
export function alignVersesToSpeech(
  words: WordToken[],
  verses: Array<{ verse: number; text: string }>,
  fromWord: number,
  toWord: number,
  gapSec = 8,
): ScriptureReadSpan[] {
  const hits: VerseTimingSpan[] = [];
  let cursor = Math.max(0, fromWord);
  const last = Math.min(words.length - 1, toWord);
  for (const v of verses) {
    if (cursor > last) break;
    const m = findBestVerseReadSpan(words, cursor, last, v.text);
    if (!m) continue;
    hits.push({
      verse: v.verse,
      startWord: m.startWord,
      endWord: m.endWord,
      startTime: words[m.startWord].start,
      endTime: words[m.endWord].end,
    });
    cursor = m.endWord + 1;
  }
  const spans: ScriptureReadSpan[] = [];
  for (const h of hits) {
    const cur = spans.at(-1);
    if (cur && h.startTime - cur.endTime <= gapSec) {
      cur.endWord = h.endWord;
      cur.endTime = h.endTime;
      cur.verses.push(h);
    } else {
      spans.push({
        startWord: h.startWord,
        endWord: h.endWord,
        startTime: h.startTime,
        endTime: h.endTime,
        verses: [h],
      });
    }
  }
  return spans;
}
