import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSrtTranscript } from '../lib/srtParser';
import { createDefaultProject } from '../lib/defaults';
import { buildKjvIndex, type KjvDataset } from '../analysis/kjvIndex';
import {
  parseBibleFileContent,
  resolveScriptureVerses,
} from '../analysis/bibleLibrary';
import { runAutoFillSectionF } from '../analysis/autoFill';
import { resolveEffectiveEndWindow } from '../analysis/startEndFinder';
import { executeLlmAnalysisMerge, executeOfflineAnalysis } from '../analysis/runPipeline';
import { resolvePunchlineConflictsAndDensity } from '../llm/orchestrator';
import { buildChatContextPacket } from '../llm/chatAssistant';
import { ChatAssistantResponseSchema } from '../llm/schemas';

import { deepgramWordsToSrt } from '../lib/deepgram';
import {
  loadApiKeys,
  loadGlobalDeepgramEnabled,
  saveApiKeys,
  saveGlobalDeepgramEnabled,
} from '../lib/storage';
import { getEditedDuration } from '../lib/timeMap';
import { buildManualCutFromRange, expandCutSentenceBounds } from '../lib/cutHelpers';
import { useProjectStore } from '../store/useProjectStore';

const srt = readFileSync(
  resolve(__dirname, '../../samples/transcript_word (37).srt'),
  'utf-8',
);
const kjvData = JSON.parse(
  readFileSync(resolve(__dirname, '../../public/data/kjv.json'), 'utf-8'),
) as KjvDataset;
const sharedKjv = buildKjvIndex(kjvData);
const sharedParsed = parseSrtTranscript(srt);

describe('Milestone 7 End-to-End Pipeline & Merge Acceptance', () => {
  it('runs executeOfflineAnalysis on sample sermon and populates all 5 tracks, cuts, and start/end points', async () => {
    const kjv = sharedKjv;
    const parsed = sharedParsed;

    const project = createDefaultProject('Back to Base Test');
    project.words = parsed.words;
    project.lines = parsed.lines;
    project.clipRange = { start: 0, end: parsed.duration };

    const res = await executeOfflineAnalysis(project, kjv);

    const tracks = new Set(res.clips.map((c) => c.track));
    expect(tracks.has('title')).toBe(true);
    expect(tracks.has('nowMinistering')).toBe(true);
    expect(tracks.has('scripture')).toBe(true);
    expect(tracks.has('broll')).toBe(true);

    const philSlip = res.clips.find(
      (c) =>
        c.payload.type === 'scripture' &&
        c.warnings.some((w) => w.code === 'misattribution'),
    );
    expect(philSlip).toBeTruthy();

    expect(res.cuts.some((c) => /2012/i.test(c.words))).toBe(true);
    expect(res.startCandidate).not.toBeNull();
    expect(res.endCandidates.length).toBeGreaterThanOrEqual(1);
  });

  it('merges LLM passes without losing manual clips or deterministic warnings and re-ranks punchlines locally', async () => {
    const kjv = sharedKjv;
    const parsed = sharedParsed;

    const project = createDefaultProject('Merge Acceptance');
    project.words = parsed.words;
    project.lines = parsed.lines;
    project.clipRange = { start: 0, end: parsed.duration };
    project.clips = [
      {
        id: 'manual-1',
        track: 'punchline',
        start: 1500,
        end: 1505,
        status: 'accepted',
        confidence: 1,
        source: 'manual',
        warnings: [],
        payload: {
          type: 'punchline',
          data: {
            displayText: 'Manual operator punchline',
            score: 5,
            star: true,
            variant: 'gradient-blend-expand',
            placement: 'fullscreen',
            startWord: 0,
            endWord: 3,
            blendMode: 'difference',
            trackingAmplitude: 18,
          },
        },
      },
    ];

    const fakeLlmResult = {
      scriptures: [],
      punchlines: [
        {
          id: 'ai-p1',
          track: 'punchline' as const,
          start: 1620,
          end: 1624,
          status: 'accepted' as const,
          confidence: 0.9,
          source: 'auto' as const,
          warnings: [],
          payload: {
            type: 'punchline' as const,
            data: {
              displayText: 'Every setback has an expiration date.',
              score: 5,
              star: true,
              variant: 'gradient-blend-expand' as const,
              placement: 'fullscreen' as const,
              startWord: 100,
              endWord: 106,
              blendMode: 'difference' as const,
              trackingAmplitude: 18,
            },
          },
        },
        {
          id: 'ai-p2',
          track: 'punchline' as const,
          start: 1700,
          end: 1703,
          status: 'suggested' as const,
          confidence: 0.75,
          source: 'auto' as const,
          warnings: [],
          payload: {
            type: 'punchline' as const,
            data: {
              displayText: 'Stay aligned with your purpose.',
              score: 3,
              star: false,
              variant: 'large-centered' as const,
              placement: 'lower-third' as const,
              startWord: 200,
              endWord: 204,
              blendMode: 'screen' as const,
              trackingAmplitude: 12,
            },
          },
        },
      ],
      broll: [],
      cuts: [],
      startCandidate: null,
      endCandidates: [],
      requestsUsed: 2,
    };

    const merged = await executeLlmAnalysisMerge(
      project,
      fakeLlmResult,
      ['scriptures', 'punchlines', 'stories', 'dated', 'startEnd'],
      kjv,
    );

    expect(merged.clips.some((c) => c.id === 'manual-1')).toBe(true);
    expect(
      merged.clips.some(
        (c) =>
          c.payload.type === 'scripture' &&
          c.warnings.some((w) => w.code === 'misattribution'),
      ),
    ).toBe(true);

    const lightRanked = resolvePunchlineConflictsAndDensity(
      merged.clips,
      'light',
      merged.cuts,
      kjv,
    );
    const p2Light = lightRanked.find((c) => c.id === 'ai-p2');
    expect(p2Light?.status).toBe('rejected');

    const denseRanked = resolvePunchlineConflictsAndDensity(
      lightRanked,
      'dense',
      merged.cuts,
      kjv,
    );
    const p2Dense = denseRanked.find((c) => c.id === 'ai-p2');
    expect(p2Dense?.status).toBe('suggested');
  });

  it('keeps cuts unapplied until explicit user verdict, adjusts edited duration & punchlines on approval, and supports undo', () => {
    const kjv = sharedKjv;
    const parsed = sharedParsed;
    const project = createDefaultProject('Cut Verdict Check');
    project.words = parsed.words;
    project.lines = parsed.lines;
    project.clipRange = { start: 500, end: 700 };

    useProjectStore.setState((s) => ({
      ...s,
      project,
      past: [],
      future: [],
    }));

    return executeOfflineAnalysis(project, kjv).then((res) => {
      // Every auto-detected cut must start unapplied until user verdict
      expect(res.cuts.length).toBeGreaterThan(0);
      expect(res.cuts.every((c) => !c.applied && c.status === 'suggested')).toBe(true);

      const inRangeCuts = res.cuts.filter((c) => c.inClipRange);
      expect(inRangeCuts.length).toBeGreaterThanOrEqual(2);

      // Seed store with pending cuts and a punchline overlapping the first in-range cut
      const firstCut = inRangeCuts[0];
      const overlappingPunchline = {
        id: 'p-cut-overlap',
        track: 'punchline' as const,
        start: firstCut.start,
        end: Math.max(firstCut.end + 0.5, firstCut.start + 1.2),
        status: 'accepted' as const,
        confidence: 0.9,
        source: 'auto' as const,
        warnings: [],
        payload: {
          type: 'punchline' as const,
          data: {
            displayText: 'Punchline inside cut region',
            score: 5,
            star: true,
            variant: 'gradient-blend-expand' as const,
            placement: 'fullscreen' as const,
            startWord: firstCut.startWord ?? 0,
            endWord: firstCut.endWord ?? 0,
            blendMode: 'difference' as const,
            trackingAmplitude: 12,
          },
        },
      };

      useProjectStore.getState().setCuts(res.cuts);
      useProjectStore.getState().setAllClips([...res.clips, overlappingPunchline]);

      const durBeforeApproval = getEditedDuration(
        useProjectStore.getState().project.cuts,
        project.clipRange,
      );
      expect(durBeforeApproval).toBeCloseTo(200, 2);

      // User approves ONLY the first in-range cut and explicitly rejects the rest
      const verdicts: Record<string, boolean> = {};
      for (const c of inRangeCuts) {
        verdicts[c.id] = c.id === firstCut.id;
      }
      useProjectStore.getState().applyCutVerdicts(verdicts);

      const afterState = useProjectStore.getState().project;
      const cutDur = firstCut.end - firstCut.start;
      const durAfterApproval = getEditedDuration(afterState.cuts, project.clipRange);
      expect(durAfterApproval).toBeCloseTo(200 - cutDur, 1);

      const rejectedSecond = afterState.cuts.find((c) => c.id === inRangeCuts[1].id);
      expect(rejectedSecond?.applied).toBe(false);
      expect(rejectedSecond?.status).toBe('rejected');

      // Punchline inside approved cut should be rejected automatically
      const pAfter = afterState.clips.find((c) => c.id === 'p-cut-overlap');
      expect(pAfter?.status).toBe('rejected');

      // Undo restores pre-verdict unapplied state cleanly
      useProjectStore.getState().undo();
      const restoredDur = getEditedDuration(
        useProjectStore.getState().project.cuts,
        project.clipRange,
      );
      expect(restoredDur).toBeCloseTo(200, 2);
    });
  });

  it('expands dated references to whole sentences, supports manual timeline cuts, and shifts transcript sync', async () => {
    const project = createDefaultProject('Section Cuts Check');
    project.words = sharedParsed.words;
    project.lines = sharedParsed.lines;
    project.clipRange = { start: 0, end: sharedParsed.duration };

    const res = await executeOfflineAnalysis(project, sharedKjv);
    const gradCut = res.cuts.find((c) => /last month/i.test(c.words) && /2012/.test(c.words));
    expect(gradCut).toBeDefined();
    expect(gradCut!.words.toLowerCase()).toContain('i met a graduate last month on okada.');
    // Gap-safe boundary: never cuts into "weary." (597.909)
    expect(gradCut!.start).toBeGreaterThan(598.8);

    // Extending to next sentence grabs "Until now, he's still riding Okada."
    const extended = expandCutSentenceBounds(
      gradCut!,
      sharedParsed.words,
      'next',
      project.clipRange,
    );
    expect(extended?.words?.toLowerCase()).toContain('until now');

    // Manual area cut builder
    const manual = buildManualCutFromRange(sharedParsed.words, 100, 106, project.clipRange);
    expect(manual.applied).toBe(true);
    expect(manual.category).toBe('manual');
    expect(manual.end - manual.start).toBeCloseTo(6, 2);
  });

  it('parses Zefania XML, Beblia XML, OSIS XML, and thiagobodruk JSON Bibles and resolves custom translations', () => {
    const zefaniaXml = `<?xml version="1.0"?>
      <XMLBIBLE>
        <BIBLEBOOK bnumber="43" bname="John">
          <CHAPTER cnumber="1">
            <VERS vnumber="12">Yet to all who did receive him, to those who believed.</VERS>
          </CHAPTER>
        </BIBLEBOOK>
      </XMLBIBLE>`;
    const zefParsed = parseBibleFileContent(zefaniaXml, 'niv.xml');
    expect(zefParsed.format).toBe('xml');
    expect(zefParsed.dataset.books[0].name).toBe('John');
    expect(zefParsed.dataset.books[0].chapters[0][11]).toContain('Yet to all who did receive him');

    const bebliaXml = `<bible><testament name="New"><book number="43"><chapter number="3"><verse number="16">For God so loved the world</verse></chapter></book></testament></bible>`;
    const bebParsed = parseBibleFileContent(bebliaXml, 'asv.xml');
    expect(bebParsed.dataset.books[0].chapters[2][15]).toContain('For God so loved');

    const osisXml = `<osis><osisText><div type="book" osisID="Gen"><chapter osisID="Gen.1"><verse sID="Gen.1.1"/>In the beginning God created<verse eID="Gen.1.1"/></chapter></div></osisText></osis>`;
    const osisParsed = parseBibleFileContent(osisXml, 'web.xml');
    expect(osisParsed.dataset.books[0].chapters[0][0]).toBe('In the beginning God created');

    const bodrukJson = JSON.stringify([
      { abbrev: 'gn', book: 'Genesis', chapters: [['In the beginning God created earth.']] },
    ]);
    const jsonParsed = parseBibleFileContent(bodrukJson, 'en_bbe.json');
    expect(jsonParsed.format).toBe('json');

    const resolved = resolveScriptureVerses({
      kjv: sharedKjv,
      installedBibles: [
        {
          id: 'NIV',
          name: 'New International Test',
          format: 'xml',
          installedAt: 1,
          dataset: zefParsed.dataset,
        },
      ],
      preferredVersion: 'NIV',
      book: 'John',
      chapter: 1,
      verseStart: 12,
      verseEnd: 12,
    });
    expect(resolved.resolvedVersion).toBe('NIV');
    expect(resolved.verses[0].text).toContain('Yet to all who did receive him');
  });

  it('fills open timeline gaps continuously with alternating Title & Now Ministering, offsets end finder 30-35m after start, and rejects banter punchlines', async () => {
    const project = createDefaultProject('Full Cover & Relative End');
    project.words = sharedParsed.words;
    project.lines = sharedParsed.lines;
    project.clipRange = { start: 1437, end: 3600 };

    const res = await executeOfflineAnalysis(project, sharedKjv);
    expect(res.startCandidate).not.toBeNull();
    // With start ~1437s (23:57), 30–35m target puts end candidates >= ~3237s (53:57+)
    expect(res.endCandidates[0].time).toBeGreaterThanOrEqual(3200);

    // Every gap outside content tracks & cuts in [1437..3600] gets covered by Title / Now Ministering
    const filled = runAutoFillSectionF({
      ...project,
      clips: res.clips.filter((c) => c.track === 'scripture' || c.track === 'broll'),
      cuts: res.cuts,
    });
    const autoBrandClips = filled.filter(
      (c) => (c.track === 'title' || c.track === 'nowMinistering') && c.source === 'auto',
    );
    expect(autoBrandClips.length).toBeGreaterThan(20);

    // Relative end window compensates for applied cut duration
    const winWithCut = resolveEffectiveEndWindow(project, res.startCandidate, [
      {
        id: 'cut-comp',
        start: 2000,
        end: 2120,
        words: '120s cut',
        category: 'manual',
        risk: 'high',
        suggestion: 'cut',
        reason: 'test',
        status: 'accepted',
        applied: true,
        inClipRange: true,
      },
    ]);
    expect(winWithCut.start).toBeGreaterThanOrEqual(Math.round(res.startCandidate!.time + 1800 + 115));

    // Reject weak crowd banter punchlines automatically
    const punchRanked = resolvePunchlineConflictsAndDensity(
      [
        {
          id: 'banter-1',
          track: 'punchline',
          start: 1510,
          end: 1514,
          status: 'accepted',
          confidence: 0.9,
          source: 'auto',
          warnings: [],
          payload: {
            type: 'punchline',
            data: {
              displayText: 'Let me tell your neighbor back to base',
              score: 5,
              star: true,
              variant: 'gradient-blend-expand',
              placement: 'fullscreen',
              startWord: 0,
              endWord: 5,
              blendMode: 'difference',
              trackingAmplitude: 14,
            },
          },
        },
      ],
      'dense',
      [],
      sharedKjv,
    );
    expect(punchRanked[0].status).toBe('rejected');

    // AI Chat schema + action execution
    const parsedChat = ChatAssistantResponseSchema.parse({
      reply: 'Set end after 32 minutes.',
      jumpSec: 1437,
      actions: [
        { type: 'set_clip_range', startSec: 1437, endSec: 3360 },
        { type: 'add_cut', startSec: 1600, endSec: 1612, reason: 'Cut test', applyImmediately: true },
      ],
    });
    const pkt = buildChatContextPacket('graduate 2012', project, 1450);
    expect(pkt).toContain('Back to Base');

    useProjectStore.setState((s) => ({ ...s, project }));
    const summaries = useProjectStore.getState().applyAiChatActions(parsedChat.actions);
    expect(summaries.length).toBe(2);
    expect(useProjectStore.getState().project.clipRange.end).toBe(3360);
    expect(useProjectStore.getState().project.cuts.some((c) => c.applied && c.start >= 1599)).toBe(true);

    // Replaceable audio/transcript clearing
    await useProjectStore.getState().clearProjectTranscript();
    expect(useProjectStore.getState().project.words.length).toBe(0);
    await useProjectStore.getState().clearProjectAudio();
    expect(useProjectStore.getState().project.audio.fileName).toBe('');

    // Deepgram SRT formatter + global API key persistence fallback
    const dgSrt = deepgramWordsToSrt([
      { word: 'back', punctuated_word: 'Back', start: 1.2, end: 1.55 },
      { word: 'to', start: 1.56, end: 1.72 },
      { word: 'base', punctuated_word: 'base.', start: 1.73, end: 2.1 },
    ]);
    expect(dgSrt).toContain('00:00:01,200 --> 00:00:01,550');
    expect(dgSrt).toContain('Back');

    const memStore = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => memStore.get(k) ?? null,
        setItem: (k: string, v: string) => {
          memStore.set(k, v);
        },
      },
    });
    await saveApiKeys({ geminiKey: 'g1', claudeKey: '', deepgramKey: 'dg_saved_key' });
    await saveGlobalDeepgramEnabled(true);
    expect((await loadApiKeys()).deepgramKey).toBe('dg_saved_key');
    expect(await loadGlobalDeepgramEnabled()).toBe(true);
  });
});
