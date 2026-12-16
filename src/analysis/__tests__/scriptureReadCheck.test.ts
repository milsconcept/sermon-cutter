import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { WordToken } from '../../types/project';
import { buildKjvIndex, type KjvDataset } from '../kjvIndex';
import { detectScripturesDeterministic } from '../scriptureDetector';
import { alignVersesToSpeech, findBestVerseReadSpan } from '../fuzzyAlign';

const ROOT = path.resolve(__dirname, '../../..');
const kjv = buildKjvIndex(
  JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'kjv.json'), 'utf8')) as KjvDataset,
);

/** Words spoken one every 0.4 s, with optional pauses (in seconds) before given word positions. */
function speak(text: string, pauses: Record<number, number> = {}): WordToken[] {
  let t = 0;
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => {
      t += pauses[i] ?? 0;
      const tok = { text: w, clean: w.toLowerCase().replace(/[^a-z0-9':]/g, ''), start: t, end: t + 0.35 } as WordToken;
      t += 0.4;
      return tok;
    });
}

const filler =
  'and so the people of the house went on and on and they said to him that the day was for them and for all of us';

describe('scripture shows only while it is read', () => {
  it('does not treat everyday talk full of small words as a reading', () => {
    const words = speak(filler);
    // John 3:16 has many small words ("for", "the", "that"), but none of its meaningful ones are said
    const verse = kjv.getVerse('John', 3, 16)!.text;
    expect(findBestVerseReadSpan(words, 0, words.length - 1, verse)).toBeNull();
  });

  it('hides a reference the speaker names but does not read', () => {
    const words = speak(
      `turn with me to John chapter 3 verse 16 but before we go there let me tell you a story ${filler} ${filler} ${filler}`,
    );
    const clips = detectScripturesDeterministic(words, kjv).filter(
      (c) => c.payload.type === 'scripture' && c.payload.data.book === 'John',
    );
    expect(clips.length).toBeGreaterThan(0);
    for (const c of clips) {
      expect(c.status).toBe('rejected');
      expect(c.warnings.some((w) => w.code === 'named-not-read')).toBe(true);
    }
  });

  it('starts the card when the reading starts and ends it when the reading ends', () => {
    const intro = 'turn with me to John chapter 3 verse 16 we are going to read it together';
    const verse =
      'for God so loved the world that he gave his only begotten Son that whosoever believeth in him should not perish but have everlasting life';
    const after = 'now listen that is the love we are talking about this morning church';
    const introLen = intro.split(' ').length;
    const verseLen = verse.split(' ').length;
    const words = speak(`${intro} ${verse} ${after} ${filler}`);
    const clips = detectScripturesDeterministic(words, kjv).filter(
      (c) => c.payload.type === 'scripture' && c.payload.data.book === 'John' && c.status !== 'rejected',
    );
    expect(clips.length).toBe(1);
    const readStart = words[introLen].start; // "for"
    const readEnd = words[introLen + verseLen - 1].end; // "life"
    expect(Math.abs(clips[0].start - readStart)).toBeLessThan(0.5);
    expect(clips[0].end).toBeGreaterThanOrEqual(readEnd);
    expect(clips[0].end).toBeLessThanOrEqual(readEnd + 1.2);
  });

  it('splits a reading interrupted by a long explanation into separate stretches', () => {
    const v1 = kjv.getVerse('Psalm', 23, 1)!.text;
    const v2 = kjv.getVerse('Psalm', 23, 2)!.text;
    const v1Len = v1.split(/\s+/).length;
    const words = speak(`${v1} ${filler} ${v2}`, { [v1Len]: 1 });
    const spans = alignVersesToSpeech(
      words,
      [
        { verse: 1, text: v1 },
        { verse: 2, text: v2 },
      ],
      0,
      words.length - 1,
    );
    expect(spans.length).toBe(2);
    expect(spans[0].verses.map((v) => v.verse)).toEqual([1]);
    expect(spans[1].verses.map((v) => v.verse)).toEqual([2]);
    expect(spans[0].startWord).toBe(0);
  });
});
