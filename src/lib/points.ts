import type { Clip, PointsPayload, Project, SermonPoint, WordToken } from '../types/project';

/**
 * Points checklists: when the preacher announces a list ("five ways to be favoured by God and men")
 * and then counts through it ("number one… secondly… the third key…"), we show the heading and
 * reveal each point as it is said, ticking the previous ones.
 *
 * detectSermonPoints is deterministic (no AI quota); the AI pass can refine the wording.
 */

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};
const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12,
};
const ORDINAL_LY: Record<string, number> = {
  firstly: 1, secondly: 2, thirdly: 3, fourthly: 4, fifthly: 5, sixthly: 6, seventhly: 7, eighthly: 8, ninthly: 9, tenthly: 10,
};
const LIST_NOUNS = new Set([
  'ways', 'keys', 'things', 'steps', 'reasons', 'principles', 'points', 'lessons', 'secrets', 'signs', 'truths',
  'habits', 'marks', 'types', 'kinds', 'levels', 'stages', 'pillars', 'benefits', 'qualities', 'facts', 'laws',
  'rules', 'questions', 'dimensions', 'areas', 'characteristics', 'blessings', 'dangers', 'enemies', 'weapons',
  'gifts', 'fruits', 'requirements', 'conditions', 'functions', 'results', 'mistakes', 'attitudes', 'virtues',
  'commandments', 'promises', 'reasons', 'tips', 'strategies', 'practices', 'factors', 'elements', 'phases',
]);
const SINGULAR_NOUNS = new Set([...LIST_NOUNS].map((n) => n.replace(/ies$/, 'y').replace(/s$/, '')));

const clean = (w: WordToken | undefined) => (w?.clean ?? w?.text ?? '').toLowerCase().replace(/[^a-z0-9']/g, '');
const endsSentence = (w: WordToken | undefined) => /[.!?]["')\]]*$/.test(w?.text ?? '');

function numberAt(w: WordToken | undefined): number | null {
  const c = clean(w);
  if (!c) return null;
  if (/^\d{1,2}$/.test(c)) {
    const n = Number(c);
    return n >= 1 && n <= 12 ? n : null;
  }
  return NUMBER_WORDS[c] ?? null;
}

export interface DetectedPoints {
  title: string;
  /** Index of the first word of the heading (or of the first point when there is no heading). */
  titleWord: number;
  startSec: number;
  endSec: number;
  items: SermonPoint[];
}

/** Does a counting marker for point k start at word i? Returns the index after the marker. */
function markerAt(words: WordToken[], i: number, k: number): number | null {
  const a = clean(words[i]);
  const b = clean(words[i + 1]);
  const c = clean(words[i + 2]);
  if (a === 'number' && numberAt(words[i + 1]) === k) return i + 2;
  if (a === 'point' && numberAt(words[i + 1]) === k) return i + 2;
  if (a === 'point' && b === 'number' && numberAt(words[i + 2]) === k) return i + 3;
  if (ORDINAL_LY[a] === k) return i + 1;
  if (k === 1 && a === 'first' && b === 'of' && c === 'all') return i + 3;
  if ((a === 'the' || a === 'my' || a === 'our') && ORDINALS[b] === k && (SINGULAR_NOUNS.has(c) || c === 'one' || c === 'is')) {
    return SINGULAR_NOUNS.has(c) || c === 'one' ? i + 3 : i + 2;
  }
  if (ORDINALS[a] === k && SINGULAR_NOUNS.has(b)) return i + 2;
  return null;
}

/** Short, tidy text for a point: the words after its marker up to the end of the sentence. */
function pointTextFrom(words: WordToken[], from: number, maxWords = 10): string {
  const out: string[] = [];
  let i = from;
  // Skip connective filler right after the marker ("number one is that…", "the first key is…")
  while (i < words.length && /^(is|was|are|will|be|that|which|then|so|and|okay|ok|now|here|it's|its)$/.test(clean(words[i])) && out.length === 0 && i - from < 4) {
    i++;
  }
  for (; i < words.length && out.length < maxWords; i++) {
    out.push(words[i].text);
    if (endsSentence(words[i]) || /[,;:]$/.test(words[i].text) && out.length >= 3) break;
  }
  const text = out
    .join(' ')
    .replace(/^[,;:\-–—\s]+/, '')
    .replace(/[,;:\-–—\s.]+$/, '')
    .trim();
  return text ? text[0].toUpperCase() + text.slice(1) : '';
}

function headingFrom(words: WordToken[], i: number): string {
  const out: string[] = [];
  for (let j = i; j < words.length && out.length < 14; j++) {
    out.push(words[j].text);
    if (endsSentence(words[j])) break;
  }
  // "five ways to…" reads better on screen as "5 ways to…"
  const n = numberAt(words[i]);
  if (n !== null && out.length > 0) out[0] = String(n);
  const text = out.join(' ').replace(/[.,;:!?]+$/, '').trim();
  return text ? text[0].toUpperCase() + text.slice(1) : '';
}

/**
 * Finds announced lists and their counted points in a transcript.
 * A list needs a heading with a count ("five ways…") or at least three counted markers in order.
 */
export function detectSermonPoints(words: WordToken[], opts: { maxGapSec?: number } = {}): DetectedPoints[] {
  const maxGap = opts.maxGapSec ?? 600;
  const found: DetectedPoints[] = [];
  let i = 0;
  while (i < words.length) {
    // 1. Heading: "<N> <noun>" within two words ("five ways", "5 key things", "three simple keys")
    let count: number | null = null;
    let headingIdx = -1;
    const n = numberAt(words[i]);
    if (n && n >= 2) {
      for (let k = 1; k <= 3; k++) {
        if (LIST_NOUNS.has(clean(words[i + k]))) {
          count = n;
          headingIdx = i;
          break;
        }
      }
    }
    // 2. Counted markers, in order
    const searchFrom = headingIdx >= 0 ? headingIdx + 2 : i;
    const firstMarker = markerAt(words, i, 1) !== null ? i : -1;
    if (headingIdx < 0 && firstMarker < 0) {
      i++;
      continue;
    }
    const items: SermonPoint[] = [];
    let cursor = headingIdx >= 0 ? searchFrom : firstMarker;
    let lastTime = words[cursor]?.start ?? 0;
    const target = count ?? 12;
    for (let k = 1; k <= target; k++) {
      let hit = -1;
      let after = -1;
      for (let j = cursor; j < words.length; j++) {
        if (words[j].start - lastTime > maxGap) break;
        // A new heading means this list is over
        if (j > cursor && k > 1 && numberAt(words[j]) && LIST_NOUNS.has(clean(words[j + 1]))) break;
        const m = markerAt(words, j, k);
        if (m !== null) {
          hit = j;
          after = m;
          break;
        }
      }
      if (hit < 0) break;
      items.push({ text: pointTextFrom(words, after), atSec: words[hit].start, startWord: hit });
      cursor = after;
      lastTime = words[hit].start;
    }
    const enough = count ? items.length >= Math.min(2, count) : items.length >= 3;
    if (!enough) {
      i++;
      continue;
    }
    const titleWord = headingIdx >= 0 ? headingIdx : items[0].startWord ?? i;
    const title = headingIdx >= 0 ? headingFrom(words, headingIdx) : 'Key points';
    const lastAt = items[items.length - 1].atSec;
    const gaps = items.slice(1).map((it, k) => it.atSec - items[k].atSec);
    const avgGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 20;
    found.push({
      title,
      titleWord,
      startSec: Math.max(0, words[titleWord].start - 0.2),
      endSec: lastAt + Math.min(45, Math.max(12, avgGap)),
      items,
    });
    i = (items[items.length - 1].startWord ?? i) + 1;
  }
  return found;
}

/**
 * Points payload for a new clip. Design and layout are left unset so the clip follows the project's
 * points look (and its auto layout: lower third over video, full screen for audio-only).
 */
export function buildPointsPayload(_project: Project, title: string, items: SermonPoint[], titleWord?: number): PointsPayload {
  return {
    title,
    items,
    titleWord,
    tickPrevious: true,
    blendMode: 'source-over',
    trackingAmplitude: 10,
  };
}

/** Points clips (suggested) from the transcript. */
export function buildDetectedPointsClips(project: Project, words: WordToken[]): Clip[] {
  return detectSermonPoints(words).map((d) => ({
    id: crypto.randomUUID(),
    track: 'points' as const,
    start: Number(d.startSec.toFixed(3)),
    end: Number(d.endSec.toFixed(3)),
    status: 'suggested' as const,
    confidence: 0.7,
    source: 'auto' as const,
    warnings: [],
    evidence: d.title,
    payload: { type: 'points' as const, data: buildPointsPayload(project, d.title, d.items, d.titleWord) },
  }));
}

/**
 * Data for a points clip added by hand: detect the list in the words under the clip when possible,
 * otherwise three placeholder points spread across it.
 */
export function createManualPointsData(project: Project, startSec: number, endSec: number, selectedText?: string): PointsPayload {
  const words = project.words.filter((w) => w.end >= startSec && w.start <= endSec + 60);
  const detected = detectSermonPoints(words)[0];
  if (detected) return buildPointsPayload(project, detected.title, detected.items, detected.titleWord);
  const span = Math.max(6, endSec - startSec);
  const items: SermonPoint[] = [1, 2, 3].map((k) => ({
    text: `Point ${k}`,
    atSec: Number((startSec + 1.5 + ((k - 1) * (span - 3)) / 3).toFixed(2)),
  }));
  return buildPointsPayload(project, selectedText?.trim() || 'Key points', items);
}

/** Moves every point by `deltaSec` (used when a clip is dragged). */
export function shiftPoints(items: SermonPoint[], deltaSec: number): SermonPoint[] {
  return items.map((it) => ({ ...it, atSec: Number((it.atSec + deltaSec).toFixed(3)) }));
}
