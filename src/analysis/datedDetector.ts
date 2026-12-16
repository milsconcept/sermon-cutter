import type { Cut, DatedRisk, DatedSuggestion, WordToken } from '../types/project';
import {
  computeGapSafeCutBounds,
  findContainingSentenceSpan,
} from '../lib/cutHelpers';

interface RawDatedHit {
  startWord: number;
  endWord: number;
  category: string;
  risk: DatedRisk;
  suggestion: DatedSuggestion;
  reason: string;
}

const MONTHS =
  'january|february|march|april|june|july|august|september|october|november|december';
const HOLIDAYS =
  'christmas|easter|new year|valentine|good friday|independence day|boxing day';

const SAFE_TODAY_CONTEXT =
  /\b(impact today|feel the impact today|yesterday today and forever|same today|still saves today|still heals today|alive today|even today|until today|up till today|up until today)\b/i;

const RISKY_TODAY_CONTEXT =
  /\b(birthday|service|celebrate|fasting|this church|with us|eating|feeding|address|program|programme|meeting)\b/i;

/**
 * Deterministic detector for dated references, years, relative-time markers,
 * announcements, local trends/brands, and travel whereabouts.
 */
export function detectDatedRefsDeterministic(
  words: WordToken[],
  clipRange: { start: number; end: number },
): Cut[] {
  if (words.length === 0) return [];
  const hits: RawDatedHit[] = [];

  const getContextText = (idx: number, radius = 8) =>
    words
      .slice(Math.max(0, idx - radius), Math.min(words.length, idx + radius + 1))
      .map((w) => w.text)
      .join(' ');

  for (let i = 0; i < words.length; i++) {
    const cur = words[i].clean;
    const next1 = words[i + 1]?.clean ?? '';
    const next2 = words[i + 2]?.clean ?? '';
    const next3 = words[i + 3]?.clean ?? '';
    const bigram = `${cur} ${next1}`.trim();
    const trigram = `${cur} ${next1} ${next2}`.trim();
    const quadgram = `${cur} ${next1} ${next2} ${next3}`.trim();

    // 1. 4-digit years (1950..2039)
    if (/^(19[5-9]\d|20[0-3]\d)$/.test(cur)) {
      hits.push({
        startWord: i,
        endWord: i,
        category: 'year',
        risk: 'high',
        suggestion: 'cut',
        reason: `Explicit calendar year "${words[i].text}" dates the recording.`,
      });
      continue;
    }

    // 2. Month names / holidays (guard "May" unless paired with date/month context)
    if (
      new RegExp(`^(${MONTHS})$`, 'i').test(cur) ||
      new RegExp(`\\b(${HOLIDAYS})\\b`, 'i').test(bigram)
    ) {
      hits.push({
        startWord: i,
        endWord: new RegExp(`\\b(${HOLIDAYS})\\b`, 'i').test(bigram) && bigram !== cur ? i + 1 : i,
        category: 'date',
        risk: 'medium',
        suggestion: 'trim',
        reason: `Calendar month or seasonal holiday "${words[i].text}"`,
      });
      continue;
    }

    // 3. Relative time phrases
    if (
      /^(last year|this year|next year|last month|this month|next month|last week|next week)$/.test(
        bigram,
      )
    ) {
      hits.push({
        startWord: i,
        endWord: i + 1,
        category: 'relative-time',
        risk: 'high',
        suggestion: 'cut',
        reason: `Relative calendar phrase "${bigram}" dates the sermon.`,
      });
      i += 1;
      continue;
    }

    if (bigram === 'this morning') {
      hits.push({
        startWord: i,
        endWord: i + 1,
        category: 'relative-time',
        risk: 'medium',
        suggestion: 'trim',
        reason: 'Time-of-day service anchor ("this morning").',
      });
      i += 1;
      continue;
    }

    if (trigram === 'as we speak' || quadgram === 'see you next week') {
      hits.push({
        startWord: i,
        endWord: i + (quadgram === 'see you next week' ? 3 : 2),
        category: 'relative-time',
        risk: 'medium',
        suggestion: 'trim',
        reason: `Live-moment anchor ("${quadgram === 'see you next week' ? quadgram : trigram}").`,
      });
      continue;
    }

    if (cur === 'yesterday' || cur === 'tomorrow' || cur === 'tonight') {
      const ctx = getContextText(i, 6);
      if (!/yesterday,?\s*today,?\s*and\s*forever/i.test(ctx)) {
        hits.push({
          startWord: i,
          endWord: i,
          category: 'relative-time',
          risk: 'medium',
          suggestion: 'trim',
          reason: `Relative day reference "${words[i].text}".`,
        });
      }
      continue;
    }

    // Context-aware "today" check: safe evergreen ("we feel the impact today") vs service-tied ("today is sister X's birthday")
    if (cur === 'today') {
      const ctx = getContextText(i, 9);
      if (SAFE_TODAY_CONTEXT.test(ctx)) continue;
      if (RISKY_TODAY_CONTEXT.test(ctx) || /today\s+is\b/i.test(ctx)) {
        hits.push({
          startWord: i,
          endWord: i,
          category: 'relative-time',
          risk: 'high',
          suggestion: 'cut',
          reason: `Service/date-tied "today" in context: "${ctx}"`,
        });
      }
      continue;
    }

    // 4. Announcements, birthdays, fasting/eating plans, program shout-outs
    if (
      cur === 'birthday' ||
      cur === 'fasting' ||
      bigram === 'foundation class' ||
      bigram === 'next service' ||
      bigram === 'previous service' ||
      trigram === 'after the service' ||
      trigram === 'eating and feeding' ||
      quadgram === 'give you the address' ||
      trigram === 'this church today'
    ) {
      hits.push({
        startWord: i,
        endWord: i + (cur === 'birthday' || cur === 'fasting' ? 0 : 2),
        category: 'announcement',
        risk: 'high',
        suggestion: 'cut',
        reason: `One-time local announcement / shout-out ("${words[i].text}").`,
      });
      continue;
    }

    // 5. Public events, economy, trends, brands, celebrities
    if (
      cur === 'lockdown' ||
      cur === 'pandemic' ||
      cur === 'covid' ||
      cur === 'naira' ||
      cur === 'dollar' ||
      cur === 'tantalizer' ||
      cur === 'tantalizers' ||
      bigram === 'fuel price' ||
      bigram === 'mister beast' ||
      bigram === 'mr beast' ||
      bigram === 'mister bix' ||
      bigram === 'mister bis'
    ) {
      hits.push({
        startWord: i,
        endWord:
          bigram.startsWith('mister ') || bigram.startsWith('mr ') || bigram === 'fuel price'
            ? i + 1
            : i,
        category: 'trend-or-event',
        risk: 'high',
        suggestion: 'cut',
        reason: `Pop-culture / brand / topical reference ("${bigram.startsWith('mister') ? bigram : words[i].text}").`,
      });
      continue;
    }

    // 6. Travel / speaker whereabouts
    if (
      trigram === 'i traveled to' ||
      quadgram === 'when i went to' ||
      quadgram === 'when i was in'
    ) {
      hits.push({
        startWord: i,
        endWord: Math.min(words.length - 1, i + 4),
        category: 'travel',
        risk: 'medium',
        suggestion: 'trim',
        reason: `Travel / location reference ("${quadgram}").`,
      });
    }
  }

  // Expand high-risk dated hits to clean containing sentence boundaries so removing them doesn't chop mid-sentence
  const expandedHits = hits.map((h) => {
    if (h.risk === 'high') {
      const span = findContainingSentenceSpan(words, h.startWord, h.endWord, 12);
      return {
        ...h,
        startWord: span.startWord,
        endWord: span.endWord,
      };
    }
    return { ...h };
  });

  // Merge adjacent hits within 4s (consecutive dated sentences like "I met a graduate last month... He finished service 2012.")
  // or within 18s when part of an announcement/trend block (e.g. 0:22:11..0:23:48)
  const sorted = expandedHits.toSorted((a, b) => a.startWord - b.startWord);
  const grouped: RawDatedHit[] = [];

  for (const h of sorted) {
    const prev = grouped.at(-1);
    const gapSec = prev ? words[h.startWord].start - words[prev.endWord].end : 999;
    const isBlockCategory =
      prev &&
      (prev.category === 'announcement' || prev.category === 'trend-or-event') &&
      (h.category === 'announcement' ||
        h.category === 'trend-or-event' ||
        h.category === 'relative-time');
    const contiguousDatedPair =
      prev &&
      gapSec <= 4.0 &&
      (prev.risk === 'high' || h.risk === 'high');

    if (prev && (contiguousDatedPair || (isBlockCategory && gapSec <= 18))) {
      prev.endWord = Math.max(prev.endWord, h.endWord);
      prev.category =
        prev.category === h.category
          ? prev.category
          : prev.category === 'announcement' || h.category === 'announcement' || prev.category === 'trend-or-event'
            ? 'announcement / trend'
            : prev.category;
      prev.risk = prev.risk === 'high' || h.risk === 'high' ? 'high' : 'medium';
      if (!prev.reason.includes(h.reason)) {
        prev.reason = `${prev.reason} + ${h.reason}`;
      }
    } else {
      grouped.push({ ...h });
    }
  }

  return grouped.map((g) => {
    const { start, end } = computeGapSafeCutBounds(words, g.startWord, g.endWord);
    const excerpt = words
      .slice(g.startWord, Math.min(words.length, g.endWord + 1))
      .map((w) => w.text)
      .join(' ');
    const inClipRange = start >= clipRange.start && end <= clipRange.end;

    return {
      id: crypto.randomUUID(),
      start,
      end,
      startWord: g.startWord,
      endWord: g.endWord,
      words: excerpt.length > 140 ? `${excerpt.slice(0, 137)}…` : excerpt,
      category: g.category,
      risk: g.risk,
      suggestion: g.suggestion,
      reason: g.reason,
      status: 'suggested',
      applied: false,
      inClipRange,
    };
  });
}
