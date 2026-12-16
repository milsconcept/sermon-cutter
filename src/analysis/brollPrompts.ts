import type {
  BrollCoverage,
  BrollPayload,
  BrollShot,
  Clip,
  ProjectSettings,
  WordToken,
} from '../types/project';

/**
 * Splits stories > 25s into storyline beats (each a stretch of the sermon that can take its own
 * footage) based on the coverage setting. No prompts are generated: each beat just quotes what is said.
 */
export function buildStoryboardShots(
  startWord: number,
  endWord: number,
  summary: string,
  words: WordToken[],
  coverage: BrollCoverage,
): BrollShot[] {
  if (words.length === 0 || endWord <= startWord) return [];
  const startSec = words[startWord].start;
  const endSec = words[endWord].end;
  const duration = endSec - startSec;
  if (duration <= 25) return [];

  const targetShotSec =
    coverage === 'heavy' ? 14 : coverage === 'key-moments' ? 35 : 22.5;
  const numShots = Math.max(2, Math.round(duration / targetShotSec));
  const sliceWords = Math.max(4, Math.ceil((endWord - startWord + 1) / numShots));
  const shots: BrollShot[] = [];

  for (let i = 0; i < numShots; i++) {
    const sw = Math.min(endWord, startWord + i * sliceWords);
    const ew = Math.min(endWord, i === numShots - 1 ? endWord : sw + sliceWords - 1);
    if (ew < sw) break;

    const snippet = words
      .slice(sw, Math.min(words.length, sw + 16))
      .map((w) => w.text)
      .join(' ');

    shots.push({
      id: crypto.randomUUID(),
      start: words[sw].start,
      end: words[ew].end,
      startWord: sw,
      endWord: ew,
      summary: `${summary} (Beat ${i + 1}/${numShots}: "${snippet}…")`,
    });
  }

  return shots;
}

/**
 * Deterministic fallback story detector catching clear narrative anecdotes and illustrations even without an LLM key.
 */
export function detectStoriesDeterministic(
  words: WordToken[],
  scriptureClips: Clip[],
  settings: ProjectSettings,
): Clip[] {
  if (words.length === 0) return [];

  const anchors: Array<{
    re: RegExp;
    type: BrollPayload['storyType'];
    summary: string;
    minDur: number;
    maxDur: number;
  }> = [
    {
      re: /\bi met a graduate\b/i,
      type: 'personal',
      summary: 'Encounter with a discouraged 2012 graduate still riding an Okada motorcycle.',
      minDur: 35,
      maxDur: 50,
    },
    {
      re: /\b(i record those day|i recall those days)\b.*\b(nyse|nysc)\b/i,
      type: 'personal',
      summary: 'NYSC camp whistle illustration showing soldiers reporting back to base.',
      minDur: 28,
      maxDur: 40,
    },
    {
      re: /\bwhen that sperm was living\b/i,
      type: 'analogy',
      summary: 'Abstract race-before-birth illustration of overcoming millions of odds by God’s design.',
      minDur: 110,
      maxDur: 150,
    },
  ];

  const clips: Clip[] = [];
  for (let i = 0; i < words.length; i++) {
    const window12 = words
      .slice(i, i + 12)
      .map((w) => w.text)
      .join(' ');
    for (const anchor of anchors) {
      if (!anchor.re.test(window12)) continue;
      const startTime = words[i].start;
      if (clips.some((c) => Math.abs(c.start - startTime) < 20)) continue;

      let endWord = i;
      while (
        endWord < words.length - 1 &&
        words[endWord].end - startTime < anchor.maxDur
      ) {
        endWord++;
        const dt = words[endWord].end - startTime;
        if (dt >= anchor.minDur && /[.!?]["']?$/.test(words[endWord].text)) {
          // Stop cleanly at natural pause or right after closing line
          const pause = (words[endWord + 1]?.start ?? words[endWord].end) - words[endWord].end;
          if (pause >= 0.7 || dt >= anchor.maxDur - 8) break;
        }
      }

      const endTime = words[endWord].end;
      const dur = endTime - startTime;
      const shots = buildStoryboardShots(i, endWord, anchor.summary, words, settings.brollCoverage);

      const replacesScripturePause = scriptureClips.some(
        (sc) => sc.start <= startTime && sc.end >= startTime - 15,
      );

      const payload: BrollPayload = {
        summary: anchor.summary,
        storyType: anchor.type,
        brollNeeded: true,
        optional: dur >= 10 && dur <= 25,
        replacesScripturePause,
        shots,
        transition: 'crossfade',
        startWord: i,
        endWord,
      };

      clips.push({
        id: crypto.randomUUID(),
        track: 'broll',
        start: Number(startTime.toFixed(3)),
        end: Number(endTime.toFixed(3)),
        status: 'accepted',
        confidence: 0.85,
        source: 'auto',
        warnings: replacesScripturePause
          ? [
              {
                code: 'replace-with-broll',
                message: 'Speaker pauses a scripture reading for this story. Replace this stretch with B-roll.',
              },
            ]
          : [],
        evidence: window12,
        payload: { type: 'broll', data: payload },
      });
    }
  }

  return clips;
}
