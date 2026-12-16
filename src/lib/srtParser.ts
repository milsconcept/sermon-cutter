import type { Cut, TranscriptLine, WordToken } from '../types/project';

function parseSrtTime(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 3) {
    return (
      Number(parts[0]) * 3600 +
      Number(parts[1]) * 60 +
      Number(parts[2])
    );
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  return Number(cleaned) || 0;
}

export function cleanWordToken(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, "'")
    .replace(/[^a-z0-9'-]/g, '')
    .trim();
}

/**
 * Parses a word-level (or phrase-level) SRT/VTT transcript into indexed words and ~15-word readable lines.
 */
export function parseSrtTranscript(content: string): {
  words: WordToken[];
  lines: TranscriptLine[];
  duration: number;
} {
  const normalized = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const blocks = normalized.split(/\n\s*\n/);
  const words: WordToken[] = [];

  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    if (!block || /^WEBVTT/i.test(block) || /^NOTE\b/i.test(block)) continue;

    const lines = block.split('\n');
    let timeLine = '';
    const textLines: string[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (!timeLine && line.includes('-->')) {
        timeLine = line;
      } else if (timeLine) {
        textLines.push(line);
      }
    }

    if (!timeLine || textLines.length === 0) continue;
    const [startRaw, endRawWithSettings] = timeLine.split(/\s*-->\s*/);
    if (!startRaw || !endRawWithSettings) continue;

    const endRaw = endRawWithSettings.split(/\s+/)[0];
    const startSec = parseSrtTime(startRaw);
    const endSec = Math.max(startSec + 0.01, parseSrtTime(endRaw));

    const plainText = textLines
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\{[^}]+\}/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!plainText) continue;

    const tokens = plainText.split(/\s+/).filter(Boolean);
    if (tokens.length === 1) {
      const text = tokens[0];
      words.push({
        index: words.length,
        start: Number(startSec.toFixed(3)),
        end: Number(endSec.toFixed(3)),
        text,
        clean: cleanWordToken(text),
      });
    } else {
      const weights = tokens.map((t) => Math.max(2, t.length));
      const totalWeight = weights.reduce((acc, w) => acc + w, 0);
      const dur = endSec - startSec;
      let cursor = startSec;

      for (let i = 0; i < tokens.length; i++) {
        const slice = (weights[i] / totalWeight) * dur;
        const wStart = cursor;
        const wEnd = i === tokens.length - 1 ? endSec : cursor + slice;
        cursor += slice;

        words.push({
          index: words.length,
          start: Number(wStart.toFixed(3)),
          end: Number(wEnd.toFixed(3)),
          text: tokens[i],
          clean: cleanWordToken(tokens[i]),
        });
      }
    }
  }

  const lines = groupWordsIntoLines(words, 15);
  const duration = words.length > 0 ? words[words.length - 1].end : 0;
  return { words, lines, duration };
}

/**
 * Groups words into readable transcript lines of ~15 words, preferring natural sentence/pause breaks nearby.
 */
export function groupWordsIntoLines(
  words: WordToken[],
  targetWords = 15,
): TranscriptLine[] {
  if (words.length === 0) return [];
  const lines: TranscriptLine[] = [];

  let startIdx = 0;
  while (startIdx < words.length) {
    let endIdx = Math.min(words.length - 1, startIdx + targetWords - 1);

    // Search nearby [target-4 .. target+3] for a sentence end or pause >= 1.2s
    const minSearch = Math.min(words.length - 1, startIdx + Math.max(8, targetWords - 4));
    const maxSearch = Math.min(words.length - 1, startIdx + targetWords + 3);

    if (endIdx < words.length - 1) {
      let chosen = -1;
      for (let i = minSearch; i <= maxSearch; i++) {
        const w = words[i];
        const next = words[i + 1];
        const isSentenceEnd = /[.!?]["']?$/.test(w.text);
        const hasLongPause = next ? next.start - w.end >= 1.2 : false;
        if (hasLongPause || (isSentenceEnd && i >= startIdx + 10)) {
          chosen = i;
          break;
        }
      }
      if (chosen !== -1) {
        endIdx = chosen;
      }
    }

    const slice = words.slice(startIdx, endIdx + 1);
    lines.push({
      id: `line-${lines.length}`,
      startWord: startIdx,
      endWord: endIdx,
      startTime: slice[0].start,
      endTime: slice[slice.length - 1].end,
      text: slice.map((w) => w.text).join(' '),
    });

    startIdx = endIdx + 1;
  }

  return lines;
}

/**
 * Binary search returning the active or nearest word index at a given source timestamp.
 */
export function findWordIndexAtTime(words: WordToken[], timeSec: number): number {
  if (words.length === 0) return -1;
  let lo = 0;
  let hi = words.length - 1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const w = words[mid];
    if (timeSec < w.start) {
      hi = mid - 1;
    } else if (timeSec > w.end) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }

  return Math.max(0, Math.min(words.length - 1, hi >= 0 ? hi : 0));
}

function isWordCoveredByAppliedCut(
  word: WordToken,
  idx: number,
  appliedCuts: Cut[],
): boolean {
  const mid = (word.start + word.end) * 0.5;
  for (const c of appliedCuts) {
    if (c.startWord !== undefined && c.endWord !== undefined) {
      if (idx >= c.startWord && idx <= c.endWord) return true;
    }
    if (mid >= c.start - 0.005 && mid <= c.end + 0.005) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves the active transcript word index for playback & scrolling.
 * In `withCuts` mode, never leaves the cursor stranded on crossed-out cut words — advances
 * straight to the first kept word after the cut so transcript jumps smoothly across cuts.
 */
export function findActiveTranscriptWordIndex(
  words: WordToken[],
  timeSec: number,
  cuts: Cut[],
  viewMode: 'withCuts' | 'original',
): number {
  const rawIdx = findWordIndexAtTime(words, timeSec);
  if (rawIdx < 0 || viewMode !== 'withCuts') return rawIdx;

  const appliedCuts = cuts.filter((c) => c.applied);
  if (appliedCuts.length === 0) return rawIdx;

  const insideCutAtTime = appliedCuts.some(
    (c) => timeSec >= c.start - 0.02 && timeSec < c.end,
  );
  if (!insideCutAtTime && !isWordCoveredByAppliedCut(words[rawIdx], rawIdx, appliedCuts)) {
    return rawIdx;
  }

  for (let j = rawIdx; j < words.length; j++) {
    if (!isWordCoveredByAppliedCut(words[j], j, appliedCuts)) {
      return j;
    }
  }
  for (let j = rawIdx - 1; j >= 0; j--) {
    if (!isWordCoveredByAppliedCut(words[j], j, appliedCuts)) {
      return j;
    }
  }
  return rawIdx;
}
