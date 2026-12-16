// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Cut, WordToken } from '../../types/project';
import { cutMatchesItsWords, findPhraseSpan, snapCutToPhrase } from '../cutHelpers';

// "...a new month. Are entering into the last month in the year, and I believe that God..."
const timed: Array<[string, number]> = [
  ['a', 24.08], ['new', 24.64], ['month.', 24.96], ['Are', 26.08], ['entering', 26.32],
  ['into', 26.8], ['the', 27.28], ['last', 27.68], ['month', 28.16], ['in', 28.81],
  ['the', 29.13], ['year,', 29.45], ['and', 30.33], ['I', 30.41], ['believe', 30.57],
  ['that', 30.89], ['God', 31.21],
];
const words: WordToken[] = timed.map(([text, start], index) => ({
  index,
  text,
  clean: text.toLowerCase().replace(/[^a-z]/g, ''),
  start,
  end: start + 0.22,
}));

const aiCut = (sw: number, ew: number, extra: Partial<Cut> = {}): Cut => ({
  id: 'c1',
  start: words[sw].start,
  end: words[ew].end,
  startWord: sw,
  endWord: ew,
  words: words.slice(sw, ew + 1).map((w) => w.text).join(' '),
  category: 'relative-time',
  risk: 'high',
  suggestion: 'cut',
  reason: '',
  status: 'accepted',
  applied: true,
  inClipRange: true,
  ...extra,
});

describe('snapping AI cuts to whole phrases', () => {
  it('widens "the last month in the year," back to where the phrase starts', () => {
    // There is a 0.26 s breath before "the" — that must not stop the widening
    expect(findPhraseSpan(words, 6, 11)).toEqual({ startWord: 3, endWord: 11 });
    const snapped = snapCutToPhrase(aiCut(6, 11), words, { start: 0, end: 100 });
    expect(snapped.words).toBe('Are entering into the last month in the year,');
    expect(snapped.start).toBeLessThan(26.08);
    expect(snapped.start).toBeGreaterThan(25.18); // never into "month."
    expect(snapped.end).toBeLessThan(30.33); // stops before "and"
    expect(snapped.applied).toBe(true);
  });

  it('extends forward to the end of the phrase', () => {
    expect(findPhraseSpan(words, 3, 8)).toEqual({ startWord: 3, endWord: 11 });
  });

  it('leaves manual cuts and short trims alone', () => {
    const manual = aiCut(6, 11, { category: 'manual' });
    expect(snapCutToPhrase(manual, words, { start: 0, end: 100 })).toBe(manual);
    const trim = aiCut(6, 11, { suggestion: 'trim' });
    expect(snapCutToPhrase(trim, words, { start: 0, end: 100 })).toBe(trim);
  });

  it('only re-snaps saved cuts whose edges nobody moved', () => {
    expect(cutMatchesItsWords(aiCut(6, 11), words)).toBe(true);
    expect(cutMatchesItsWords(aiCut(6, 11, { start: 26.5 }), words)).toBe(false);
  });
});
