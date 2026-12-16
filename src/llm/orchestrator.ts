import type {
  BrollPayload,
  BrollShot,
  Clip,
  Cut,
  EndCandidate,
  InstalledBibleVersion,
  Project,
  PunchlineDensity,
  PunchlinePayload,
  ScripturePayload,
  ScriptureReadSpan,
  SermonPoint,
  StartCandidate,
} from '../types/project';
import { buildPointsPayload } from '../lib/points';
import { getCachedLlmResult, setCachedLlmResult } from '../lib/storage';
import { formatTimecode } from '../lib/timeMap';
import { resolveScriptureVerses } from '../analysis/bibleLibrary';
import { alignVersesToSpeech, computeMismatchScore } from '../analysis/fuzzyAlign';
import { SCRIPTURE_SHOW_GAP_SEC } from '../analysis/scriptureDetector';
import type { KjvIndex } from '../analysis/kjvIndex';
import {
  findStartCandidateDeterministic,
  resolveEffectiveEndWindow,
} from '../analysis/startEndFinder';
import { callStructuredLlm } from './providers';
import { getDesignDefaults, projectHasVideo } from '../render/overlayDesign';
import {
  buildTranscriptWindows,
  LlmRateLimiter,
  type TranscriptWindow,
} from './rateLimiter';
import {
  buildDatedPrompt,
  buildPointsPrompt,
  buildPunchlinePrompt,
  buildScripturePrompt,
  buildStartEndPrompt,
  buildStoryPrompt,
  formatWindowTranscript,
} from './prompts';
import {
  DatedPassResponseSchema,
  PointsPassResponseSchema,
  PunchlinePassResponseSchema,
  ScripturePassResponseSchema,
  StartEndPassResponseSchema,
  StoryPassResponseSchema,
} from './schemas';

export type AnalysisPassName =
  | 'scriptures'
  | 'punchlines'
  | 'stories'
  | 'dated'
  | 'points'
  | 'startEnd';

export interface OrchestratorResult {
  scriptures: Clip[];
  punchlines: Clip[];
  broll: Clip[];
  /** Points checklists (only when the 'points' pass ran). */
  points?: Clip[];
  cuts: Cut[];
  startCandidate: StartCandidate | null;
  endCandidates: EndCandidate[];
  requestsUsed: number;
}

function hashString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function clampWordIdx(idx: number, len: number): number {
  return Math.max(0, Math.min(len - 1, Math.round(idx)));
}

function overlapRatio(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  const inter = Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
  const union = Math.max(1e-6, Math.max(aEnd, bEnd) - Math.min(aStart, bStart));
  return inter / union;
}

const STAGE_BANTER_RE =
  /\b(tell your neighbor|turn to your neighbor|look at your neighbor|tap somebody|touch someone|open your bible|turn with me|say amen|clap your hands|put your hands together|give the lord a|help me welcome|you may be seated|stand on your feet)\b/i;

function isWeakStageBanter(text: string): boolean {
  const clean = text.trim();
  if (!clean) return true;
  if (STAGE_BANTER_RE.test(clean)) return true;
  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  if (wordCount <= 3 && /^(back to base|let'?s read|praise god|hallelujah|amen)\.?$/i.test(clean)) {
    return true;
  }
  return false;
}

/**
 * Resolves Scripture-over-Punchline collisions and client-side density ranking without re-calling the LLM.
 */
export function resolvePunchlineConflictsAndDensity(
  clips: Clip[],
  density: PunchlineDensity,
  cuts: Cut[],
  kjv?: KjvIndex | null,
): Clip[] {
  const scriptureClips = clips.filter(
    (c) => c.track === 'scripture' && c.status !== 'rejected',
  );
  const appliedCuts = cuts.filter((c) => c.applied || c.risk === 'high');

  const minScore =
    density === 'light' ? 4.4 : density === 'normal' ? 3.4 : 1.0;
  const minSpacingSec =
    density === 'light' ? 110 : density === 'normal' ? 62 : 28;

  const punchlines = clips
    .filter((c) => c.track === 'punchline')
    .toSorted((a, b) => a.start - b.start);

  const nonPunchlines = clips.filter((c) => c.track !== 'punchline');
  const updatedPunchlines: Clip[] = [];
  let lastAcceptedEnd = -999;

  for (const p of punchlines) {
    if (p.source === 'manual') {
      updatedPunchlines.push(p);
      continue;
    }
    if (p.payload.type !== 'punchline') continue;
    const data = p.payload.data;

    // 1. Check scripture overlap -> scripture wins, punchline dropped to suggested, conflict
    const collidingScripture = scriptureClips.find(
      (sc) => Math.min(p.end, sc.end) - Math.max(p.start, sc.start) > 0.2,
    );
    if (collidingScripture) {
      updatedPunchlines.push({
        ...p,
        status: 'suggested',
        conflictReason: `Overlaps scripture (${
          collidingScripture.payload.type === 'scripture'
            ? collidingScripture.payload.data.reference
            : 'Scripture'
        })`,
      });
      continue;
    }

    // 2. Check scripture quotation rule via KJV mismatch (<35% mismatch against any verse = quotation)
    if (kjv && data.displayText.split(/\s+/).length >= 6) {
      // Quick check against nearby scripture clips' KJV texts
      const closeVerse = scriptureClips.find(
        (sc) =>
          sc.payload.type === 'scripture' &&
          sc.payload.data.kjvText &&
          computeMismatchScore(sc.payload.data.kjvText, data.displayText) < 35,
      );
      if (closeVerse) {
        updatedPunchlines.push({
          ...p,
          status: 'suggested',
          conflictReason: 'Close scripture quotation belongs on Scripture track',
        });
        continue;
      }
    }

    // 3. Exclude cut regions & stage banter/filler prompts
    const inCut = appliedCuts.some(
      (cut) => Math.min(p.end, cut.end) - Math.max(p.start, cut.start) > 0.3,
    );
    if (inCut) {
      updatedPunchlines.push({
        ...p,
        status: 'rejected',
        conflictReason: 'Inside dated/announcement cut region',
      });
      continue;
    }

    if (isWeakStageBanter(data.displayText)) {
      updatedPunchlines.push({
        ...p,
        status: 'rejected',
        conflictReason: 'Stage banter / filler prompt excluded',
      });
      continue;
    }

    // 4. Density rank & spacing filter
    const meetsDensity =
      (data.score >= minScore || (density !== 'light' && data.star)) &&
      p.start - lastAcceptedEnd >= minSpacingSec;

    if (meetsDensity) {
      lastAcceptedEnd = p.end;
      updatedPunchlines.push({
        ...p,
        status: data.score >= 4 || data.star ? 'accepted' : 'suggested',
        conflictReason: undefined,
      });
    } else {
      updatedPunchlines.push({
        ...p,
        status: 'rejected',
      });
    }
  }

  return [...nonPunchlines, ...updatedPunchlines].toSorted((a, b) => a.start - b.start);
}

export async function runLlmAnalysisPasses(options: {
  project: Project;
  apiKey: string;
  passes: AnalysisPassName[];
  kjv: KjvIndex | null;
  installedBibles?: InstalledBibleVersion[];
  signal?: AbortSignal;
  onStatus?: (msg: string) => void;
  onProgress?: (done: number, total: number) => void;
}): Promise<OrchestratorResult> {
  const {
    project,
    apiKey,
    passes,
    kjv,
    installedBibles = [],
    signal,
    onStatus,
    onProgress,
  } = options;
  const { words, lines, clipRange, settings } = project;
  const provider = settings.llmProvider;
  const model =
    provider === 'gemini' ? settings.geminiModel : settings.claudeModel;

  const limiter = new LlmRateLimiter({
    rpmLimit: settings.rpmLimit,
    onStatus,
  });

  const windows = buildTranscriptWindows(
    words,
    clipRange,
    settings.geminiFreeTierSafe,
  );
  const windowPasses = passes.filter((p) => p !== 'startEnd');
  const totalSteps =
    windows.length * windowPasses.length + (passes.includes('startEnd') ? 1 : 0);
  let completedSteps = 0;
  let requestsUsed = 0;

  const bump = () => {
    completedSteps++;
    onProgress?.(completedSteps, Math.max(1, totalSteps));
  };

  async function runCachedWindow<T>(
    passName: string,
    win: TranscriptWindow,
    promptBuilder: (chunkText: string) => { systemPrompt: string; userPrompt: string },
    schema: Parameters<typeof callStructuredLlm<T>>[1],
  ): Promise<T> {
    const chunkText = formatWindowTranscript(words, lines, win.startWord, win.endWord);
    // Other passes keep their old key (older projects still store the retired image style block, so
    // cached answers stay valid); the stories pass changed shape, so it gets a new one.
    const legacyStyle = (settings as { imageStyleBlock?: string }).imageStyleBlock ?? '';
    const keyExtra =
      passName === 'stories' ? `${settings.brollCoverage}:storyline-v2` : settings.brollCoverage + legacyStyle;
    const cacheKey = `${passName}:${provider}:${model}:${hashString(chunkText + keyExtra)}`;
    const cached = await getCachedLlmResult<T>(cacheKey);
    if (cached !== undefined) {
      bump();
      return cached;
    }

    const { systemPrompt, userPrompt } = promptBuilder(chunkText);
    requestsUsed++;
    const result = await callStructuredLlm(
      {
        provider,
        apiKey,
        model,
        systemPrompt,
        userPrompt,
        estimatedTokens: win.estimatedTokens,
        limiter,
        signal,
        onStatus,
      },
      schema,
    );
    await setCachedLlmResult(cacheKey, result);
    bump();
    return result;
  }

  const scriptures: Clip[] = [];
  const rawPunchlines: Clip[] = [];
  const broll: Clip[] = [];
  const cuts: Cut[] = [];

  // 1. Scriptures Pass
  if (passes.includes('scriptures')) {
    for (const win of windows) {
      onStatus?.(
        `AI Scriptures pass (${win.index + 1}/${windows.length}) [${formatTimecode(win.startSec)}â€“${formatTimecode(win.endSec)}]â€¦`,
      );
      const res = await runCachedWindow(
        'scriptures',
        win,
        buildScripturePrompt,
        ScripturePassResponseSchema,
      );
      for (const item of res.items) {
        // The AI's word positions are only a hint: they can point at the place a verse was named,
        // or drift by a few words. Each verse is re-found in the transcript below.
        const hintSpans = item.readSpans
          .filter((rs) => rs.endWord >= rs.startWord)
          .map((rs) => {
            const sw = clampWordIdx(rs.startWord, words.length);
            const ew = clampWordIdx(rs.endWord, words.length);
            return { startWord: sw, endWord: ew, startTime: words[sw].start, endTime: words[ew].end };
          });

        const namedIdx =
          item.namedAtWordIndex !== null
            ? clampWordIdx(item.namedAtWordIndex, words.length)
            : null;

        const hintSpokenText = hintSpans
          .map((rs) =>
            words
              .slice(rs.startWord, rs.endWord + 1)
              .map((w) => w.text)
              .join(' '),
          )
          .join(' â€¦ ');

        const resolvedBible = resolveScriptureVerses({
          kjv,
          installedBibles,
          preferredVersion: item.version ?? 'KJV',
          book: item.book,
          chapter: item.chapter,
          verseStart: item.verseStart,
          verseEnd: item.verseEnd,
          spokenFallbackText: hintSpokenText,
        });
        const allVerses = resolvedBible.verses;

        // Where to look for the reading: from just before the AI's span (or the mention) to a
        // little after it; when only a mention was given, the next two minutes.
        const anchorWord =
          hintSpans[0]?.startWord ?? namedIdx ?? clampWordIdx(win.startWord, words.length);
        const searchFrom = Math.max(0, Math.min(anchorWord, namedIdx ?? anchorWord) - 25);
        const searchUntilSec =
          hintSpans.length > 0
            ? hintSpans[hintSpans.length - 1].endTime + 30
            : words[anchorWord].start + 120;
        let searchTo = anchorWord;
        while (searchTo + 1 < words.length && words[searchTo + 1].start <= searchUntilSec) searchTo++;

        const verified = resolvedBible.matchedFromLibrary
          ? alignVersesToSpeech(words, allVerses, searchFrom, searchTo, SCRIPTURE_SHOW_GAP_SEC)
          : [];

        const hintText = allVerses.map((v) => v.text).join(' ');
        const hintLooksRead =
          hintSpans.length > 0 &&
          (!resolvedBible.matchedFromLibrary ||
            (hintSpokenText !== '' && computeMismatchScore(hintText, hintSpokenText) <= 55));

        let stretches: ScriptureReadSpan[];
        const warnings: Clip['warnings'] = item.warning
          ? [{ code: 'misattribution', message: item.warning }]
          : [];
        let notRead = false;
        if (verified.length > 0) {
          stretches = verified;
        } else if (hintLooksRead) {
          // Probably read from a version we don't have, or paraphrased: keep the AI's timing for review
          stretches = hintSpans.map((rs) => ({ ...rs, verses: [] }));
          warnings.push({
            code: 'low-confidence',
            message: "Couldn't match the spoken words to the verse text exactly; check the timing.",
          });
        } else {
          notRead = true;
          stretches = [];
          warnings.push({
            code: 'named-not-read',
            message: `Speaker named ${item.reference} but moved on without reading it, so it isn't shown.`,
          });
        }

        const showings: ScriptureReadSpan[][] = stretches.length > 0 ? stretches.map((s) => [s]) : [[]];
        showings.forEach((group, gIdx) => {
          const span = group[0];
          const groupVerses = span ? span.verses.map((v) => v.verse) : [];
          const subset =
            groupVerses.length > 0 && showings.length > 1
              ? allVerses.filter(
                  (v) => v.verse >= Math.min(...groupVerses) && v.verse <= Math.max(...groupVerses),
                )
              : [];
          const versesList = subset.length > 0 ? subset : allVerses;
          const vStart = subset.length > 0 ? subset[0].verse : item.verseStart;
          const vEnd = subset.length > 0 ? subset[subset.length - 1].verse : item.verseEnd;
          const reference =
            subset.length > 0
              ? `${item.book} ${item.chapter}:${vStart}${vEnd > vStart ? `â€“${vEnd}` : ''}`
              : item.reference;

          const nextStart = showings[gIdx + 1]?.[0]?.startTime ?? Number.POSITIVE_INFINITY;
          const startTime = span
            ? span.startTime
            : namedIdx !== null
              ? words[namedIdx].start
              : win.startSec;
          const endTime = span
            ? Math.min(span.endTime + 0.8, nextStart - 0.1)
            : startTime + 2.5;

          if (
            scriptures.some(
              (existing) =>
                existing.payload.type === 'scripture' &&
                existing.payload.data.book.toLowerCase() === item.book.toLowerCase() &&
                existing.payload.data.chapter === item.chapter &&
                overlapRatio(existing.start, existing.end, startTime, endTime) > 0.35,
            )
          ) {
            return;
          }

          const spokenText = span
            ? words
                .slice(span.startWord, span.endWord + 1)
                .map((w) => w.text)
                .join(' ')
            : '';
          const kjvText = versesList.map((v) => v.text).join(' ');

          const payload: ScripturePayload = {
            reference,
            book: item.book,
            chapter: item.chapter,
            verseStart: vStart,
            verseEnd: vEnd,
            version: item.version ?? resolvedBible.resolvedVersion,
            namedAtWordIndex: namedIdx,
            namedAtTime: namedIdx !== null ? words[namedIdx].start : null,
            readSpans: group,
            callbacks:
              gIdx > 0
                ? []
                : item.callbacks.map((cb) => {
                    const sw = clampWordIdx(cb.startWord, words.length);
                    const ew = clampWordIdx(cb.endWord, words.length);
                    return {
                      startWord: sw,
                      endWord: ew,
                      startTime: words[sw].start,
                      endTime: words[ew].end,
                      kind: 'callback' as const,
                      evidence: words
                        .slice(sw, ew + 1)
                        .map((w) => w.text)
                        .join(' '),
                    };
                  }),
            kind: item.type,
            textSource: resolvedBible.matchedFromLibrary ? 'kjv' : 'spoken',
            kjvText,
            spokenText,
            manualText: '',
            versesList,
            mismatchScore:
              kjvText && spokenText ? computeMismatchScore(kjvText, spokenText) : 0,
            wordSync: settings.scriptureWordSyncDefault,
            misattribution: null,
            namedWithoutReading: notRead,
            blendMode: settings.defaultBlendMode,
            trackingAmplitude: 10,
          };

          scriptures.push({
            id: crypto.randomUUID(),
            track: 'scripture',
            start: Number(startTime.toFixed(3)),
            end: Number(endTime.toFixed(3)),
            // Named but never read: kept for review, but not shown in the video
            status: notRead ? 'rejected' : warnings.length > 0 ? 'suggested' : 'accepted',
            confidence: notRead ? Math.min(item.confidence, 0.5) : item.confidence,
            source: 'auto',
            warnings,
            evidence: spokenText || undefined,
            payload: { type: 'scripture', data: payload },
          });
        });
      }
    }
  }

  // 2. Punchlines Pass
  if (passes.includes('punchlines')) {
    for (const win of windows) {
      onStatus?.(
        `AI Punchlines pass (${win.index + 1}/${windows.length}) [${formatTimecode(win.startSec)}â€“${formatTimecode(win.endSec)}]â€¦`,
      );
      const res = await runCachedWindow(
        'punchlines',
        win,
        buildPunchlinePrompt,
        PunchlinePassResponseSchema,
      );
      for (const item of res.items) {
        const sw = clampWordIdx(item.startWord, words.length);
        const ew = Math.max(sw, clampWordIdx(item.endWord, words.length));
        const start = words[sw].start;
        const end = Math.max(start + 2.2, words[ew].end + 0.5);

        if (
          rawPunchlines.some(
            (ex) => overlapRatio(ex.start, ex.end, start, end) > 0.4,
          )
        ) {
          continue;
        }

        const payload: PunchlinePayload = {
          displayText: item.displayText,
          score: item.score,
          star: item.star,
          variant: 'large-centered',
          placement: getDesignDefaults('quote', settings, projectHasVideo(project)).layout,
          startWord: sw,
          endWord: ew,
          blendMode: settings.defaultBlendMode,
          trackingAmplitude: settings.defaultTrackingAmplitude,
        };

        rawPunchlines.push({
          id: crypto.randomUUID(),
          track: 'punchline',
          start: Number(start.toFixed(3)),
          end: Number(end.toFixed(3)),
          status: item.score >= 4 || item.star ? 'accepted' : 'suggested',
          confidence: Math.min(0.98, 0.55 + item.score * 0.08),
          source: 'auto',
          warnings: [],
          evidence: item.evidence,
          payload: { type: 'punchline', data: payload },
        });
      }
    }
  }

  // 3. Stories & B-Roll Pass
  if (passes.includes('stories')) {
    for (const win of windows) {
      onStatus?.(
        `AI Stories & B-Roll pass (${win.index + 1}/${windows.length}) [${formatTimecode(win.startSec)}â€“${formatTimecode(win.endSec)}]â€¦`,
      );
      const res = await runCachedWindow(
        'stories',
        win,
        (chunk) => buildStoryPrompt(chunk, settings),
        StoryPassResponseSchema,
      );
      for (const item of res.items) {
        const sw = clampWordIdx(item.startWord, words.length);
        const ew = Math.max(sw, clampWordIdx(item.endWord, words.length));
        const start = words[sw].start;
        const end = words[ew].end;
        const dur = end - start;
        if (dur < 8) continue;

        if (
          broll.some((ex) => overlapRatio(ex.start, ex.end, start, end) > 0.45)
        ) {
          continue;
        }

        const shots: BrollShot[] = item.shots
          .filter((sh) => sh.endWord >= sh.startWord)
          .map((sh) => {
            const s0 = clampWordIdx(sh.startWord, words.length);
            const s1 = Math.max(s0, clampWordIdx(sh.endWord, words.length));
            return {
              id: crypto.randomUUID(),
              start: words[s0].start,
              end: words[s1].end,
              startWord: s0,
              endWord: s1,
              summary: sh.summary || item.summary,
            };
          });

        const isOptional = dur >= 10 && dur <= 25;
        const payload: BrollPayload = {
          summary: item.summary,
          storyline: item.storyline?.trim() || undefined,
          storyType: item.type,
          brollNeeded: item.brollNeeded,
          optional: isOptional,
          replacesScripturePause: item.replacesScripturePause,
          shots,
          transition: 'crossfade',
          startWord: sw,
          endWord: ew,
        };

        broll.push({
          id: crypto.randomUUID(),
          track: 'broll',
          start: Number(start.toFixed(3)),
          end: Number(end.toFixed(3)),
          status: isOptional && !settings.includeOptionalBroll ? 'rejected' : 'accepted',
          confidence: 0.88,
          source: 'auto',
          warnings: item.replacesScripturePause
            ? [
                {
                  code: 'replace-with-broll',
                  message: 'Speaker pauses scripture reading to tell a story. Replace this stretch with B-roll.',
                },
              ]
            : [],
          evidence: item.summary,
          payload: { type: 'broll', data: payload },
        });
      }
    }
  }

  // 4. Dated References Pass
  if (passes.includes('dated')) {
    for (const win of windows) {
      onStatus?.(
        `AI Dated-References pass (${win.index + 1}/${windows.length}) [${formatTimecode(win.startSec)}â€“${formatTimecode(win.endSec)}]â€¦`,
      );
      const res = await runCachedWindow(
        'dated',
        win,
        buildDatedPrompt,
        DatedPassResponseSchema,
      );
      for (const item of res.items) {
        const sw = clampWordIdx(item.startWord, words.length);
        const ew = Math.max(sw, clampWordIdx(item.endWord, words.length));
        const start = words[sw].start;
        const end = words[ew].end;
        if (item.risk === 'low' && item.suggestion === 'keep') continue;
        if (cuts.some((ex) => overlapRatio(ex.start, ex.end, start, end) > 0.4)) continue;

        cuts.push({
          id: crypto.randomUUID(),
          start,
          end,
          startWord: sw,
          endWord: ew,
          words: item.words,
          category: item.category,
          risk: item.risk,
          suggestion: item.suggestion,
          reason: item.reason,
          status: 'suggested',
          applied: false,
          inClipRange: start >= clipRange.start && end <= clipRange.end,
        });
      }
    }
  }

  // 4b. Points Checklist Pass ("5 ways to be favoured by God and men" â†’ timed checklist)
  const pointsClips: Clip[] = [];
  if (passes.includes('points')) {
    for (const win of windows) {
      onStatus?.(
        `AI Points pass (${win.index + 1}/${windows.length}) [${formatTimecode(win.startSec)}â€“${formatTimecode(win.endSec)}]â€¦`,
      );
      const res = await runCachedWindow('points', win, buildPointsPrompt, PointsPassResponseSchema);
      for (const item of res.items) {
        const items: SermonPoint[] = item.points
          .map((pt) => {
            const sw = clampWordIdx(pt.startWord, words.length);
            return { text: pt.text.trim(), atSec: Number(words[sw].start.toFixed(3)), startWord: sw };
          })
          .filter((pt) => pt.text)
          .toSorted((a, b) => a.atSec - b.atSec);
        if (items.length < 2) continue;
        const titleWord = item.titleWord !== null ? clampWordIdx(item.titleWord, words.length) : undefined;
        const start = Math.max(0, (titleWord !== undefined ? words[titleWord].start : items[0].atSec) - 0.4);
        const gaps = items.slice(1).map((pt, k) => pt.atSec - items[k].atSec);
        const avgGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 20;
        const end = items.at(-1)!.atSec + Math.min(45, Math.max(12, avgGap));

        // A list split across two windows: extend the earlier one instead of adding a duplicate
        const prev = pointsClips.find(
          (c) =>
            overlapRatio(c.start, c.end, start, end) > 0 ||
            (titleWord === undefined && start >= c.start && start - c.end < 30),
        );
        if (prev && prev.payload.type === 'points') {
          const merged = [...prev.payload.data.items];
          for (const pt of items) {
            if (!merged.some((m) => Math.abs(m.atSec - pt.atSec) < 3)) merged.push(pt);
          }
          merged.sort((a, b) => a.atSec - b.atSec);
          prev.end = Number(Math.max(prev.end, end).toFixed(3));
          prev.payload = { type: 'points', data: { ...prev.payload.data, items: merged } };
          continue;
        }

        pointsClips.push({
          id: crypto.randomUUID(),
          track: 'points',
          start: Number(start.toFixed(3)),
          end: Number(end.toFixed(3)),
          status: 'accepted',
          confidence: 0.9,
          source: 'auto',
          warnings: [],
          evidence: item.title,
          payload: { type: 'points', data: buildPointsPayload(project, item.title.trim(), items, titleWord) },
        });
      }
    }
  }

  // 5. Start & End Finder Pass (single targeted call)
  let startCandidate: StartCandidate | null = null;
  let endCandidates: EndCandidate[] = [];
  if (passes.includes('startEnd') && words.length > 0) {
    onStatus?.('AI Start & End Finder passâ€¦');
    const introEndIdx = words.findIndex((w) => w.start > (words.at(-1)?.end ?? 0) * 0.5);
    const introText = formatWindowTranscript(
      words,
      lines,
      0,
      introEndIdx > 0 ? introEndIdx : Math.min(words.length - 1, 2500),
    );

    const detStartAnchor =
      project.startCandidate ?? findStartCandidateDeterministic(words);
    const activeCutList = [...project.cuts, ...cuts];
    const ew = resolveEffectiveEndWindow(project, detStartAnchor, activeCutList);
    const ewStart = Math.max(
      0,
      words.findIndex((w) => w.start >= ew.start),
    );
    const ewEndRaw = words.findIndex((w) => w.start > ew.end);
    const ewEnd = ewEndRaw > 0 ? ewEndRaw : words.length - 1;
    const ewText = formatWindowTranscript(words, lines, ewStart, ewEnd);

    const cacheKey = `startEnd:v2:${provider}:${model}:${hashString(introText.slice(0, 1200) + `${ew.start}-${ew.end}` + ewText)}`;
    let seRes = await getCachedLlmResult<{
      startCandidate: { wordIndex: number; reason: string } | null;
      endCandidates: Array<{ wordIndex: number; reason: string }>;
    }>(cacheKey);

    if (!seRes) {
      const { systemPrompt, userPrompt } = buildStartEndPrompt(
        introText.slice(0, 14000),
        ewText,
        `${formatTimecode(ew.start)}â€“${formatTimecode(ew.end)}`,
      );
      requestsUsed++;
      seRes = await callStructuredLlm(
        {
          provider,
          apiKey,
          model,
          systemPrompt,
          userPrompt,
          estimatedTokens: 3200,
          limiter,
          signal,
          onStatus,
        },
        StartEndPassResponseSchema,
      );
      await setCachedLlmResult(cacheKey, seRes);
    }

    if (seRes.startCandidate) {
      const idx = clampWordIdx(seRes.startCandidate.wordIndex, words.length);
      startCandidate = {
        wordIndex: idx,
        time: words[idx].start,
        reason: seRes.startCandidate.reason,
        preview: words
          .slice(idx, Math.min(words.length, idx + 15))
          .map((w) => w.text)
          .join(' '),
        confidence: 0.9,
      };
    }

    endCandidates = seRes.endCandidates.slice(0, 3).map((ec, i) => {
      const idx = clampWordIdx(ec.wordIndex, words.length);
      const pause =
        idx + 1 < words.length ? Math.max(0, words[idx + 1].start - words[idx].end) : 0.8;
      return {
        wordIndex: idx,
        time: words[idx].end,
        pauseDuration: Number(pause.toFixed(2)),
        score: 95 - i * 10,
        reason: ec.reason,
        preview: words
          .slice(Math.max(0, idx - 14), idx + 1)
          .map((w) => w.text)
          .join(' '),
      };
    });
    bump();
  }

  return {
    scriptures,
    punchlines: rawPunchlines,
    broll,
    points: pointsClips,
    cuts,
    startCandidate,
    endCandidates,
    requestsUsed,
  };
}
