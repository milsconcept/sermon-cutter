import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseSrtTranscript } from '../../lib/srtParser';
import { buildKjvIndex, type KjvDataset } from '../kjvIndex';
import { detectScripturesDeterministic } from '../scriptureDetector';
import { detectDatedRefsDeterministic } from '../datedDetector';
import {
  findEndCandidatesDeterministic,
  findStartCandidateDeterministic,
} from '../startEndFinder';

const ROOT = path.resolve(__dirname, '../../..');
const srtText = fs.readFileSync(
  path.join(ROOT, 'samples', 'transcript_word (37).srt'),
  'utf8',
);
const kjvData = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'public', 'data', 'kjv.json'), 'utf8'),
) as KjvDataset;

const { words, duration } = parseSrtTranscript(srtText);
const kjv = buildKjvIndex(kjvData);

describe('Milestone 3 Acceptance Tests (Deterministic, No API Key)', () => {
  const scriptures = detectScripturesDeterministic(words, kjv);
  const dated = detectDatedRefsDeterministic(words, { start: 0, end: duration });

  it('detects all acceptance scriptures and read spans accurately', () => {
    const findRef = (match: RegExp) =>
      scriptures.filter((c) => c.payload.type === 'scripture' && match.test(c.payload.data.reference));

    // Psalm 40:13 named ~0:08:52 / read 0:09:36-0:09:46
    const ps40 = findRef(/Psalm 40/i);
    expect(ps40.length).toBeGreaterThanOrEqual(1);
    const ps40Data = ps40[0].payload.type === 'scripture' ? ps40[0].payload.data : null;
    expect(ps40Data?.namedAtTime).toBeGreaterThanOrEqual(525);
    expect(ps40Data?.namedAtTime).toBeLessThanOrEqual(565);
    expect(ps40Data?.readSpans.length).toBeGreaterThanOrEqual(1);
    expect(ps40Data?.readSpans[0].startTime).toBeGreaterThanOrEqual(573);
    expect(ps40Data?.readSpans[0].endTime).toBeLessThanOrEqual(590);

    // John 1:1-5 read ~0:25:03-0:25:26
    const jn1 = findRef(/John 1:1([–-]|$)/i);
    expect(jn1.length).toBeGreaterThanOrEqual(1);
    const jn1Data = jn1[0].payload.type === 'scripture' ? jn1[0].payload.data : null;
    expect(jn1Data?.readSpans[0].startTime).toBeGreaterThanOrEqual(1500);
    expect(jn1Data?.readSpans[0].startTime).toBeLessThanOrEqual(1510);

    // John 1:12-13 read ~0:25:38-0:25:49 and re-read ~0:26:37-0:26:44
    const jn12 = findRef(/John 1:12/i);
    expect(jn12.length).toBeGreaterThanOrEqual(1);
    // The two readings are a minute apart, so each gets its own card (hidden while the speaker talks)
    // (the re-read is only verse 13, so that card is labelled John 1:13)
    const jn12Spans = [...jn12, ...findRef(/John 1:13$/i)]
      .flatMap((c) => (c.payload.type === 'scripture' ? c.payload.data.readSpans : []))
      .toSorted((a, b) => a.startTime - b.startTime);
    expect(jn12Spans.length).toBeGreaterThanOrEqual(2);
    expect(jn12Spans[0].startTime).toBeGreaterThanOrEqual(1536);
    expect(jn12Spans[1].startTime).toBeGreaterThanOrEqual(1595);
    // Nothing on screen during the minute of talk between the two readings
    const between = scriptures.filter(
      (c) => c.status !== 'rejected' && /John 1:1[23]/.test(c.payload.type === 'scripture' ? c.payload.data.reference : '') && c.start < 1590 && c.end > 1560,
    );
    expect(between).toEqual([]);

    // John 1:14 read ~0:26:44-0:27:01
    const jn14 = findRef(/John 1:14/i);
    expect(jn14.length).toBeGreaterThanOrEqual(1);
    expect(jn14[0].end).toBeLessThanOrEqual(1624);

    // Psalm 139:15 (read ~0:29:58 and ~0:31:27) and Psalm 139:16 (read ~0:34:30)
    const ps139_15 = findRef(/Psalm 139:15/i);
    const ps139_16 = findRef(/Psalm 139:16/i);
    expect(ps139_15.length).toBeGreaterThanOrEqual(1);
    expect(ps139_16.length).toBeGreaterThanOrEqual(1);

    // Unreferenced Genesis 2:24 quoted ~0:33:15 (1995s)
    const gen224 = findRef(/Genesis 2:24/i);
    expect(gen224.length).toBeGreaterThanOrEqual(1);
    expect(gen224[0].start).toBeGreaterThanOrEqual(1990);
    expect(gen224[0].start).toBeLessThanOrEqual(2005);
  });

  it('flags Philippians 3:8 misattribution at 1:05:54 as Philippians 2:9', () => {
    const phil = scriptures.find(
      (c) =>
        c.payload.type === 'scripture' &&
        /Philippians 3:8/i.test(c.payload.data.reference),
    );
    expect(phil).toBeDefined();
    if (phil && phil.payload.type === 'scripture') {
      expect(phil.payload.data.misattribution?.actualRef).toBe('Philippians 2:9');
      expect(phil.warnings.some((w) => w.code === 'misattribution')).toBe(true);
    }
  });

  it('detects dated references and announcements while ignoring "we feel the impact today"', () => {
    // 0:09:58 (598s) "last month" & "2012"
    const has2012 = dated.some((c) => /2012/.test(c.words) && c.risk === 'high');
    const hasLastMonth = dated.some(
      (c) => /last month/i.test(c.words) && c.risk === 'high',
    );
    expect(has2012).toBe(true);
    expect(hasLastMonth).toBe(true);

    // "this morning" hits
    const thisMorningHits = dated.filter((c) => /this morning/i.test(c.words));
    expect(thisMorningHits.length).toBeGreaterThanOrEqual(3);

    // Birthday / fasting / Mister Beast / tantalizer block (~1334s..1420s)
    const block = dated.find(
      (c) => c.start >= 1320 && c.end <= 1435 && /birthday|fasting|mister/i.test(c.words),
    );
    expect(block).toBeDefined();

    // "we feel the impact today" at ~0:27:43 (1663s) must NOT be flagged
    const falseToday = dated.find(
      (c) => c.start >= 1655 && c.end <= 1670 && /today/i.test(c.words),
    );
    expect(falseToday).toBeUndefined();
  });

  it('ranks start candidate ~0:23:57 and top end candidate ~0:34:25 inside 30:00-35:00', () => {
    const startCand = findStartCandidateDeterministic(words);
    expect(startCand).not.toBeNull();
    expect(startCand!.time).toBeGreaterThanOrEqual(1432);
    expect(startCand!.time).toBeLessThanOrEqual(1442);

    const endCands = findEndCandidatesDeterministic(
      words,
      { start: 1800, end: 2100 },
      scriptures,
    );
    expect(endCands.length).toBeGreaterThanOrEqual(1);
    expect(endCands[0].time).toBeGreaterThanOrEqual(2060);
    expect(endCands[0].time).toBeLessThanOrEqual(2068);
    expect(endCands[0].preview.toLowerCase()).toContain('is me');
  });
});
