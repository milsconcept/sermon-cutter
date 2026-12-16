import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseSrtTranscript, findWordIndexAtTime } from '../srtParser';
import {
  editedToSourceTime,
  getEditedDuration,
  sourceToEditedTime,
  formatTimecode,
} from '../timeMap';
import type { Cut } from '../../types/project';

const ROOT = path.resolve(__dirname, '../../..');

describe('Milestone 1: SRT, TimeMap & KJV Dataset', () => {
  it('parses the sample SRT into ~7,804 words ending around 1:17:20 and ~15-word lines', () => {
    const srtPath = path.join(ROOT, 'samples', 'transcript_word (37).srt');
    const content = fs.readFileSync(srtPath, 'utf8');
    const { words, lines, duration } = parseSrtTranscript(content);

    expect(words.length).toBeGreaterThanOrEqual(7750);
    expect(words.length).toBeLessThanOrEqual(7850);
    expect(duration).toBeGreaterThan(4639);
    expect(duration).toBeLessThan(4642);
    expect(formatTimecode(duration)).toBe('1:17:20');

    expect(lines.length).toBeGreaterThan(450);
    expect(lines[0].startWord).toBe(0);
    expect(lines.at(-1)?.endWord).toBe(words.length - 1);

    const idxAt2504 = findWordIndexAtTime(words, 25 * 60 + 4.5);
    expect(idxAt2504).toBeGreaterThan(0);
    expect(words[idxAt2504].start).toBeLessThanOrEqual(25 * 60 + 5);
  });

  it('converts accurately between source time and edited time across cuts', () => {
    const clipRange = { start: 100, end: 500 };
    const cuts: Cut[] = [
      {
        id: 'c1',
        start: 150,
        end: 170,
        words: 'cut one',
        category: 'announcement',
        risk: 'high',
        suggestion: 'cut',
        reason: 'test',
        status: 'accepted',
        applied: true,
        inClipRange: true,
      },
      {
        id: 'c2',
        start: 300,
        end: 330,
        words: 'cut two',
        category: 'dated',
        risk: 'medium',
        suggestion: 'cut',
        reason: 'test',
        status: 'accepted',
        applied: true,
        inClipRange: true,
      },
      {
        id: 'c3-unapplied',
        start: 200,
        end: 210,
        words: 'ignored',
        category: 'dated',
        risk: 'low',
        suggestion: 'keep',
        reason: 'test',
        status: 'suggested',
        applied: false,
        inClipRange: true,
      },
    ];

    expect(getEditedDuration(cuts, clipRange)).toBeCloseTo(350, 4);
    expect(sourceToEditedTime(100, cuts, clipRange)).toBeCloseTo(0, 4);
    expect(sourceToEditedTime(140, cuts, clipRange)).toBeCloseTo(40, 4);
    expect(sourceToEditedTime(160, cuts, clipRange)).toBeNull();
    expect(sourceToEditedTime(200, cuts, clipRange)).toBeCloseTo(80, 4);
    expect(sourceToEditedTime(350, cuts, clipRange)).toBeCloseTo(200, 4);

    expect(editedToSourceTime(0, cuts, clipRange)).toBeCloseTo(100, 4);
    expect(editedToSourceTime(50, cuts, clipRange)).toBeCloseTo(170, 4);
    expect(editedToSourceTime(200, cuts, clipRange)).toBeCloseTo(350, 4);
  });

  it('loads normalized KJV dataset with 66 books and 31,102 verses', () => {
    const kjvPath = path.join(ROOT, 'public', 'data', 'kjv.json');
    const data = JSON.parse(fs.readFileSync(kjvPath, 'utf8')) as {
      books: Array<{ name: string; abbr: string; chapters: string[][] }>;
    };
    expect(data.books.length).toBe(66);
    let verseCount = 0;
    for (const b of data.books) {
      for (const ch of b.chapters) verseCount += ch.length;
    }
    expect(verseCount).toBe(31102);
  });
});
