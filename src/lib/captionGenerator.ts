import type {
  CaptionAnimationStyle,
  CaptionPayload,
  CaptionWordItem,
  Clip,
  WordToken,
} from '../types/project';

export interface CaptionGenerationOptions {
  maxWordsPerClip?: number;
  maxGapSec?: number;
  trackId?: string;
  animationStyle?: CaptionAnimationStyle;
  fontSize?: number;
  textColor?: string;
  activeWordColor?: string;
  positionY?: number;
  styleTemplate?: Partial<CaptionPayload>;
}

export const DEFAULT_CAPTION_PAYLOAD: CaptionPayload = {
  text: 'Type caption text here',
  animationStyle: 'bounce',
  fontFamily: 'Montserrat',
  fontSize: 48,
  fontWeight: 800,
  textTransform: 'none',
  letterSpacing: 1,
  textColor: '#FFFFFF',
  activeWordColor: '#FF6B2B',
  backgroundColor: '#09090B',
  backgroundOpacity: 0.75,
  bgStyle: 'solid',
  bgPattern: 'stripes',
  bgPatternImgUrl: null,
  bgPadding: 16,
  bgRadius: 12,
  strokeColor: '#000000',
  strokeWidth: 8,
  shadowColor: '#000000',
  shadowBlur: 12,
  shadowOffsetY: 4,
  shadowOpacity: 0.9,
  opacity: 1,
  blendMode: 'source-over',
  positionY: 80,
  maxWordsPerLine: 5,
  uppercase: false,
  animScope: 'word',
  animScale: 1.25,
  inactiveDim: 0.3,
  path: {
    shape: 'none',
    curvature: 40,
    radius: 350,
    angle: 0,
    autoOrient: true,
    closedLoop: false,
    customPoints: null,
  },
  perspective: {
    preset: 'none',
    rotateX: 0,
    rotateY: 0,
    rotateZ: 0,
    depth: 800,
    zDist: 0,
    vpY: 0,
  },
  stackLayout: null,
  animInSec: 0.12,
  animOutSec: 0.12,
};

/**
 * Resolves the editable CaptionWordItem array from a CaptionPayload,
 * migrating seamlessly from legacy WordToken[] or raw text strings.
 */
export function getEffectiveCaptionWords(
  payload: CaptionPayload,
  clipStart = 0,
  clipEnd = 2,
): CaptionWordItem[] {
  if (payload.wordItems && payload.wordItems.length > 0) {
    return payload.wordItems;
  }
  if (payload.words && payload.words.length > 0) {
    return payload.words.map((w) => ({
      word: w.text,
      start: w.start,
      end: w.end,
      customAnim: null,
      customColor: null,
      customBg: null,
      customBlendMode: null,
      emoji: null,
    }));
  }
  const tokens = (payload.text || '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const dur = Math.max(0.15, clipEnd - clipStart);
  return tokens.map((word, idx) => ({
    word,
    start: Number((clipStart + (idx / tokens.length) * dur).toFixed(3)),
    end: Number((clipStart + ((idx + 1) / tokens.length) * dur).toFixed(3)),
    customAnim: null,
    customColor: null,
    customBg: null,
    customBlendMode: null,
    emoji: null,
  }));
}

/**
 * Splits a timed WordToken (or enriched CaptionWordItem) stream into rhythmic
 * short-form Caption overlay Clips while preserving per-word FX & timestamps.
 */
export function generateCaptionClipsFromWords(
  words: Array<WordToken | CaptionWordItem>,
  range: { start: number; end: number },
  opts: CaptionGenerationOptions = {},
): Clip[] {
  const maxWords = Math.max(1, Math.min(12, opts.maxWordsPerClip ?? 5));
  const maxGapSec = opts.maxGapSec ?? 0.45;

  const normalized: CaptionWordItem[] = words.map((w) =>
    'word' in w
      ? {
          word: w.word,
          start: w.start,
          end: w.end,
          customAnim: w.customAnim ?? null,
          customColor: w.customColor ?? null,
          customBg: w.customBg ?? null,
          customBlendMode: w.customBlendMode ?? null,
          emoji: w.emoji ?? null,
        }
      : {
          word: w.text,
          start: w.start,
          end: w.end,
          customAnim: null,
          customColor: null,
          customBg: null,
          customBlendMode: null,
          emoji: null,
        },
  );

  const scoped = normalized.filter(
    (w) => w.end >= range.start && w.start <= Math.max(range.start + 0.1, range.end),
  );
  if (scoped.length === 0) return [];

  const chunks: CaptionWordItem[][] = [];
  let current: CaptionWordItem[] = [];

  for (let i = 0; i < scoped.length; i++) {
    const w = scoped[i];
    const prev = current[current.length - 1];
    const pause = prev ? w.start - prev.end : 0;
    const endedSentence = prev && /[.!?]$/.test(prev.word.trim());
    const commaBreak = prev && /[,;:]$/.test(prev.word.trim()) && current.length >= 3;

    if (
      current.length > 0 &&
      (current.length >= maxWords || pause > maxGapSec || endedSentence || commaBreak)
    ) {
      chunks.push(current);
      current = [];
    }
    current.push(w);
  }
  if (current.length > 0) chunks.push(current);

  const baseStyle: CaptionPayload = {
    ...DEFAULT_CAPTION_PAYLOAD,
    ...(opts.styleTemplate ?? {}),
    ...(opts.animationStyle ? { animationStyle: opts.animationStyle } : {}),
    ...(opts.fontSize ? { fontSize: opts.fontSize } : {}),
    ...(opts.textColor ? { textColor: opts.textColor } : {}),
    ...(opts.activeWordColor ? { activeWordColor: opts.activeWordColor } : {}),
    ...(opts.positionY ? { positionY: opts.positionY } : {}),
    maxWordsPerLine: maxWords,
  };

  return chunks.map((group, idx) => {
    const start = Math.max(0, group[0].start);
    const rawEnd = group[group.length - 1].end;
    const nextGroupStart = chunks[idx + 1] ? Math.max(0, chunks[idx + 1][0].start) : Infinity;
    const paddedEnd = rawEnd + 0.08;
    const maxNonOverlappingEnd = Number.isFinite(nextGroupStart)
      ? Math.max(start + 0.05, nextGroupStart - 0.002)
      : paddedEnd;
    const end = Math.min(maxNonOverlappingEnd, Math.max(start + 0.25, paddedEnd));
    const text = group.map((w) => w.word).join(' ');
    const legacyWords: WordToken[] = group.map((w, idx) => ({
      index: idx,
      start: w.start,
      end: w.end,
      text: w.word,
      clean: w.word.toLowerCase().replace(/[^a-z0-9']/g, ''),
    }));

    return {
      id: `cap-${crypto.randomUUID().slice(0, 8)}`,
      track: 'caption',
      ...(opts.trackId ? { trackId: opts.trackId } : {}),
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      status: 'accepted',
      confidence: 1,
      source: 'auto',
      warnings: [],
      opacity: baseStyle.opacity ?? 1,
      blendMode:
        baseStyle.blendMode === 'color' || baseStyle.blendMode === 'lighter'
          ? 'source-over'
          : (baseStyle.blendMode ?? 'source-over'),
      payload: {
        type: 'caption',
        data: {
          ...baseStyle,
          text,
          words: legacyWords,
          wordItems: group,
          stackLayout: null,
        },
      },
    };
  });
}

/**
 * Extracts all existing wordItems from current caption clips (preserving manual spelling/FX edits),
 * or falls back to project words, and rebuilds clips cleanly at the chosen words-per-screen density.
 */
export function extractAllWordsFromCaptionsOrTranscript(
  existingClips: Clip[],
  transcriptWords: WordToken[],
): CaptionWordItem[] {
  const captionClips = existingClips
    .filter((c) => c.track === 'caption' && c.status !== 'rejected' && c.payload.type === 'caption')
    .sort((a, b) => a.start - b.start);

  if (captionClips.length > 0) {
    const all: CaptionWordItem[] = [];
    for (const c of captionClips) {
      if (c.payload.type === 'caption') {
        all.push(...getEffectiveCaptionWords(c.payload.data, c.start, c.end));
      }
    }
    if (all.length > 0) return all;
  }

  return transcriptWords.map((w) => ({
    word: w.text,
    start: w.start,
    end: w.end,
    customAnim: null,
    customColor: null,
    customBg: null,
    customBlendMode: null,
    emoji: null,
  }));
}
