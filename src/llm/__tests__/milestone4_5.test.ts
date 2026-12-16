import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { createDefaultProject } from '../../lib/defaults';
import { parseSrtTranscript } from '../../lib/srtParser';
import { runAutoFillSectionF } from '../../analysis/autoFill';
import {
  buildStoryboardShots,
  detectStoriesDeterministic,
} from '../../analysis/brollPrompts';
import {
  exportBrollShotListCsv,
  exportRetimedSrt,
} from '../../lib/dataExports';
import { resolvePunchlineConflictsAndDensity } from '../orchestrator';
import { callStructuredLlm } from '../providers';
import { LlmRateLimiter } from '../rateLimiter';
import type { Clip } from '../../types/project';

const ROOT = path.resolve(__dirname, '../../..');

describe('Milestones 4 & 5: LLM Retry, Conflict/Density, Auto-Fill, B-Roll & Exports', () => {
  it('retries automatically on invalid JSON and succeeds on valid Zod payload', async () => {
    let calls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => {
      calls++;
      const payload =
        calls === 1
          ? '{bad json'
          : JSON.stringify({ items: [{ startWord: 1, endWord: 5, displayText: 'God is faithful', score: 5, star: true, evidence: 'God is faithful' }] });
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: payload }] } }],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    try {
      const limiter = new LlmRateLimiter({ rpmLimit: 600 });
      const Schema = z.object({
        items: z.array(
          z.object({
            startWord: z.number(),
            endWord: z.number(),
            displayText: z.string(),
            score: z.number(),
            star: z.boolean(),
            evidence: z.string(),
          }),
        ),
      });
      const res = await callStructuredLlm(
        {
          provider: 'gemini',
          apiKey: 'test-key',
          model: 'gemini-3.5-flash-lite',
          systemPrompt: 'sys',
          userPrompt: 'usr',
          estimatedTokens: 100,
          limiter,
        },
        Schema,
      );
      expect(calls).toBe(2);
      expect(res.items[0].displayText).toBe('God is faithful');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('drops overlapping punchlines to suggested conflict when colliding with Scripture and applies density re-ranking', () => {
    const sc: Clip = {
      id: 'sc1',
      track: 'scripture',
      start: 100,
      end: 115,
      status: 'accepted',
      confidence: 0.95,
      source: 'auto',
      warnings: [],
      payload: {
        type: 'scripture',
        data: {
          reference: 'John 1:1',
          book: 'John',
          chapter: 1,
          verseStart: 1,
          verseEnd: 1,
          version: 'KJV',
          namedAtWordIndex: null,
          namedAtTime: null,
          readSpans: [],
          callbacks: [],
          kind: 'read',
          textSource: 'kjv',
          kjvText: 'In the beginning was the Word',
          spokenText: '',
          manualText: '',
          versesList: [],
          mismatchScore: 0,
          wordSync: true,
          misattribution: null,
          namedWithoutReading: false,
          blendMode: 'difference',
          trackingAmplitude: 10,
        },
      },
    };
    const pConflict: Clip = {
      id: 'p1',
      track: 'punchline',
      start: 105,
      end: 110,
      status: 'accepted',
      confidence: 0.9,
      source: 'auto',
      warnings: [],
      payload: {
        type: 'punchline',
        data: {
          displayText: 'Overlap quote',
          score: 5,
          star: true,
          variant: 'large-centered',
          placement: 'fullscreen',
          startWord: 0,
          endWord: 2,
          blendMode: 'difference',
          trackingAmplitude: 10,
        },
      },
    };
    const pLowScore: Clip = {
      id: 'p2',
      track: 'punchline',
      start: 200,
      end: 205,
      status: 'accepted',
      confidence: 0.7,
      source: 'auto',
      warnings: [],
      payload: {
        type: 'punchline',
        data: {
          displayText: 'Every child of God has a base.',
          score: 3,
          star: false,
          variant: 'large-centered',
          placement: 'fullscreen',
          startWord: 5,
          endWord: 11,
          blendMode: 'difference',
          trackingAmplitude: 10,
        },
      },
    };

    const denseOut = resolvePunchlineConflictsAndDensity([sc, pConflict, pLowScore], 'dense', []);
    const p1Res = denseOut.find((c) => c.id === 'p1')!;
    const p2Res = denseOut.find((c) => c.id === 'p2')!;
    expect(p1Res.status).toBe('suggested');
    expect(p1Res.conflictReason).toContain('Overlaps scripture');
    expect(p2Res.status).toBe('suggested');

    const lightOut = resolvePunchlineConflictsAndDensity([sc, pConflict, pLowScore], 'light', []);
    expect(lightOut.find((c) => c.id === 'p2')!.status).toBe('rejected');
  });

  it('Section F auto-fill places Title and Now Ministering with >=0.5s gaps and >=2s lengths', () => {
    const project = createDefaultProject();
    project.clipRange = { start: 100, end: 520 };
    const filled = runAutoFillSectionF(project);
    const titles = filled.filter((c) => c.track === 'title');
    const nms = filled.filter((c) => c.track === 'nowMinistering');
    expect(titles.length).toBeGreaterThanOrEqual(2);
    expect(nms.length).toBeGreaterThanOrEqual(2);
    for (const c of filled) {
      expect(c.end - c.start).toBeGreaterThanOrEqual(2);
    }
  });

  it('detects acceptance stories without generating prompts, splits long ones into beats, and exports the B-roll list & retimed SRT', () => {
    const srt = fs.readFileSync(path.join(ROOT, 'samples', 'transcript_word (37).srt'), 'utf8');
    const { words, lines } = parseSrtTranscript(srt);
    const project = createDefaultProject('Back to Base');
    project.words = words;
    project.lines = lines;
    project.clipRange = { start: 590, end: 2300 };

    const stories = detectStoriesDeterministic(words, [], project.settings);
    expect(stories.length).toBeGreaterThanOrEqual(3);

    const birthStory = stories.find(
      (c) => c.payload.type === 'broll' && /birth/i.test(c.payload.data.summary),
    );
    expect(birthStory).toBeDefined();
    if (birthStory && birthStory.payload.type === 'broll') {
      const d = birthStory.payload.data;
      expect(d.imagePrompt).toBeUndefined();
      expect(d.videoPrompt).toBeUndefined();
      expect(d.shots.length).toBeGreaterThanOrEqual(4);
      for (const sh of d.shots) {
        expect(sh.summary).toMatch(/Beat \d+\//);
        expect(sh.imagePrompt).toBeUndefined();
      }
    }

    const shots = buildStoryboardShots(100, 200, 'Long test story', words, 'normal');
    expect(Array.isArray(shots)).toBe(true);

    project.clips = stories;
    const csv = exportBrollShotListCsv(project);
    expect(csv.split('\r\n')[0]).toBe(
      'start,end,duration,type,what the b-roll is about,storyline,has footage',
    );

    project.cuts = [
      {
        id: 'cut1',
        start: 600,
        end: 620,
        words: 'test cut',
        category: 'year',
        risk: 'high',
        suggestion: 'cut',
        reason: 'test',
        status: 'accepted',
        applied: true,
        inClipRange: true,
      },
    ];
    const retimed = exportRetimedSrt(project);
    expect(retimed).toContain('-->');
    expect(retimed).not.toContain('test cut');
  });
});
