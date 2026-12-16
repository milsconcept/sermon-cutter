import type {
  Clip,
  Cut,
  EndCandidate,
  Project,
  StartCandidate,
  WordToken,
} from '../types/project';

function sumAppliedCutOverlap(cuts: Cut[], start: number, end: number): number {
  let total = 0;
  for (const c of cuts) {
    if (!c.applied) continue;
    const overlap = Math.min(end, c.end) - Math.max(start, c.start);
    if (overlap > 0) total += overlap;
  }
  return total;
}

/**
 * Computes the effective end-finder search window:
 * When useRelativeEndWindow is enabled (default), targets (targetMin..targetMax minutes)
 * AFTER the sermon start point, automatically compensating for applied cuts inside that range.
 */
export function resolveEffectiveEndWindow(
  project: Project,
  startCandidate: StartCandidate | null,
  cuts: Cut[] = project.cuts,
): { start: number; end: number } {
  if (project.settings.useRelativeEndWindow === false) {
    return project.settings.endFinderWindow;
  }

  const maxTime =
    project.words.at(-1)?.end ??
    project.audio.duration ??
    project.clipRange.end ??
    0;
  const anchorStart =
    startCandidate?.time ??
    (project.clipRange.start > 0 ? project.clipRange.start : 0);

  const minSec = (project.settings.targetClipMinutes?.min ?? 30) * 60;
  const maxSec = (project.settings.targetClipMinutes?.max ?? 35) * 60;

  // Two-pass fixed-point expansion to compensate for applied cuts within the target duration
  let winStart = anchorStart + minSec;
  winStart = anchorStart + minSec + sumAppliedCutOverlap(cuts, anchorStart, winStart);
  winStart = anchorStart + minSec + sumAppliedCutOverlap(cuts, anchorStart, winStart);

  let winEnd = anchorStart + maxSec + sumAppliedCutOverlap(cuts, anchorStart, winStart);
  winEnd = anchorStart + maxSec + sumAppliedCutOverlap(cuts, anchorStart, winEnd);

  if (maxTime > anchorStart + 120 && winStart >= maxTime - 30) {
    const fallbackStart = Math.max(anchorStart + 60, maxTime - 300);
    return {
      start: Math.round(fallbackStart),
      end: Math.round(maxTime),
    };
  }

  return {
    start: Math.round(Math.max(anchorStart + 60, winStart)),
    end: Math.round(Math.min(maxTime > 0 ? maxTime : winEnd, Math.max(winStart + 60, winEnd))),
  };
}

/**
 * Finds the best opening line where the speaker states the message topic,
 * skipping initial worship, prayer, greetings, and announcements.
 */
export function findStartCandidateDeterministic(
  words: WordToken[],
): StartCandidate | null {
  if (words.length === 0) return null;
  const searchLimit = Math.min(words.length, Math.floor(words.length * 0.6));

  const patterns: Array<{ re: RegExp; weight: number; reason: string }> = [
    {
      re: /\bi want to speak on\b/i,
      weight: 100,
      reason: 'Speaker explicitly introduces the sermon topic ("I want to speak on…").',
    },
    {
      re: /\bwhat i call\b/i,
      weight: 85,
      reason: 'Speaker announces the message title ("what I call…").',
    },
    {
      re: /\b(today i am speaking|i'm speaking on|title of my message|my subject is)\b/i,
      weight: 90,
      reason: 'Speaker declares the message subject.',
    },
    {
      re: /\blet'?s dive into the word\b/i,
      weight: 60,
      reason: 'Transition from prayer into the Word.',
    },
  ];

  let best: StartCandidate | null = null;
  let bestScore = -1;

  for (let i = 0; i < searchLimit - 8; i++) {
    const windowText = words
      .slice(i, Math.min(words.length, i + 12))
      .map((w) => w.text)
      .join(' ');

    for (const pat of patterns) {
      if (!pat.re.test(windowText)) continue;

      // Prefer opening right at the start of the sentence ("I want to speak on...")
      let startIdx = i;
      while (
        startIdx > Math.max(0, i - 6) &&
        !/[.!?]["']?$/.test(words[startIdx - 1]?.text ?? '.')
      ) {
        startIdx--;
      }
      // Trim filler hesitations ("Ah, I, I, I") at sentence start
      while (
        startIdx < i &&
        /^(ah|uh|um|so|and|but|i)$/i.test(words[startIdx].clean) &&
        words[startIdx + 1]?.clean === words[startIdx].clean
      ) {
        startIdx++;
      }
      if (words[startIdx].clean === 'ah' && startIdx + 1 <= i) startIdx++;

      let score = pat.weight;
      // Reward being past initial 10 minutes if announcements precede it, or early if short file
      if (words[startIdx].start > 600) score += 10;

      if (score > bestScore) {
        bestScore = score;
        best = {
          wordIndex: startIdx,
          time: words[startIdx].start,
          reason: pat.reason,
          preview: words
            .slice(startIdx, Math.min(words.length, startIdx + 15))
            .map((w) => w.text)
            .join(' '),
          confidence: 0.9,
        };
      }
    }
  }

  return best;
}

const TRANSITION_END_RE =
  /\b(look at the next verse|next verse|for example|let's read|he said|she said|do you know|if you try it|tell me|read with me|number one|verse \d+)\b[.?!]?$/i;

const STORY_START_CUES = [
  /\bwhen that sperm\b/i,
  /\bin the midst of millions\b/i,
  /\bi met a graduate\b/i,
  /\bi record those day\b/i,
  /\bi recall those days\b/i,
];

/**
 * Ranks the top 3 clean sermon ending boundaries inside [windowStart, windowEnd],
 * strictly avoiding scripture read spans, story arcs, and transitional lead-ins.
 */
export function findEndCandidatesDeterministic(
  words: WordToken[],
  window: { start: number; end: number },
  scriptureClips: Clip[] = [],
  brollClips: Clip[] = [],
): EndCandidate[] {
  if (words.length === 0) return [];

  // Build exclusion spans from scripture readSpans + explicit/heuristic story blocks
  const exclusions: Array<{ start: number; end: number }> = [];
  for (const sc of scriptureClips) {
    if (sc.payload.type === 'scripture') {
      const spans = sc.payload.data.readSpans;
      for (let idx = 0; idx < spans.length; idx++) {
        const rs = spans[idx];
        exclusions.push({ start: rs.startTime - 1.5, end: rs.endTime + 0.4 });
        // If the speaker is unpacking the same verse across consecutive re-reads (< 110s apart), don't cut mid-passage
        const nextRs = spans[idx + 1];
        if (nextRs && nextRs.startTime - rs.endTime < 110) {
          exclusions.push({ start: rs.startTime - 1.5, end: nextRs.endTime + 0.4 });
        }
      }
      if (spans.length === 0) {
        exclusions.push({ start: sc.start - 1, end: sc.end });
      }
    }
  }
  for (const br of brollClips) {
    exclusions.push({ start: br.start - 1, end: br.end + 0.5 });
  }

  // Heuristic story exclusion if B-roll pass hasn't run yet
  for (let i = 0; i < words.length - 6; i++) {
    const chunk = words
      .slice(i, i + 6)
      .map((w) => w.text)
      .join(' ');
    if (STORY_START_CUES.some((re) => re.test(chunk))) {
      exclusions.push({ start: words[i].start - 1, end: words[i].start + 150 });
    }
  }

  const isExcluded = (t: number) =>
    exclusions.some((ex) => t >= ex.start && t <= ex.end);
  const straddlingExclusions = exclusions.filter(
    (ex) => ex.start > window.start && ex.start < window.end && ex.end >= window.end - 10,
  );

  const candidates: EndCandidate[] = [];

  for (let i = 4; i < words.length - 1; i++) {
    const w = words[i];
    if (w.end < window.start || w.end > window.end) continue;
    if (!/[.!?]["']?$/.test(w.text)) continue;
    if (isExcluded(w.end)) continue;

    // Gather sentence ending at word i
    let sentStart = i;
    while (
      sentStart > 0 &&
      i - sentStart < 26 &&
      !/[.!?]["']?$/.test(words[sentStart - 1].text)
    ) {
      sentStart--;
    }
    const sentenceText = words
      .slice(sentStart, i + 1)
      .map((t) => t.text)
      .join(' ');
    const sentLen = i - sentStart + 1;

    if (sentLen < 4) continue;
    if (TRANSITION_END_RE.test(sentenceText)) continue;
    if (/\?["']?$/.test(w.text)) continue;

    const pauseDuration = Math.max(0, words[i + 1].start - w.end);
    const next14 = words
      .slice(i + 1, Math.min(words.length, i + 15))
      .map((t) => t.text)
      .join(' ');

    let score = 50;
    score += Math.min(18, pauseDuration * 14);

    // Declarative punchline closure bonus
    if (
      /\b(created to do|is me|back to base|not your business|same|different|made|god|alive)\b/i.test(
        sentenceText,
      ) &&
      !/^if\b/i.test(sentenceText)
    ) {
      score += 24;
    }
    if (sentLen >= 8 && sentLen <= 20) score += 12;

    // Strong bonus for terminating right before a straddling story/next-verse section near window end
    const nearStraddle = straddlingExclusions.some(
      (ex) => ex.start - w.end >= 0 && ex.start - w.end <= 18,
    );
    if (nearStraddle) {
      score += 36;
    } else if (/\b(next verse|look at)\b/i.test(next14) || isExcluded(w.end + 8)) {
      score += 18;
    }

    // Penalize trailing conditional clauses ("If you are...") or short interjections
    if (/^(if |so |and |but )/i.test(sentenceText) && !/\bis me\b/i.test(sentenceText)) {
      score -= 18;
    }

    const previewStart = Math.max(0, i - 14);
    const preview = words
      .slice(previewStart, i + 1)
      .map((t) => t.text)
      .join(' ');

    candidates.push({
      wordIndex: i,
      time: Number(w.end.toFixed(3)),
      pauseDuration: Number(pauseDuration.toFixed(2)),
      score: Number(score.toFixed(1)),
      reason:
        pauseDuration >= 0.4
          ? `Complete declarative thought with ${pauseDuration.toFixed(1)}s pause before next section.`
          : 'Clean sentence boundary right before a topic/scripture transition.',
      preview,
    });
  }

  // Deduplicate candidates within 8s of a higher-scoring candidate
  const sorted = candidates.toSorted((a, b) => b.score - a.score);
  const picked: EndCandidate[] = [];
  for (const cand of sorted) {
    if (picked.some((p) => Math.abs(p.time - cand.time) < 8)) continue;
    picked.push(cand);
    if (picked.length === 3) break;
  }

  return picked;
}
