import type { Clip, Cut, EndCandidate, Project, StartCandidate, WordToken } from '../types/project';
import { snapCutToPhrase } from '../lib/cutHelpers';
import {
  loadKjvIndex,
  type KjvIndex,
} from './kjvIndex';
import { detectScripturesDeterministic } from './scriptureDetector';
import { detectDatedRefsDeterministic } from './datedDetector';
import {
  findEndCandidatesDeterministic,
  findStartCandidateDeterministic,
  resolveEffectiveEndWindow,
} from './startEndFinder';
import { detectStoriesDeterministic } from './brollPrompts';
import { runAutoFillSectionF } from './autoFill';
import { buildDetectedPointsClips } from '../lib/points';
import {
  resolvePunchlineConflictsAndDensity,
  type AnalysisPassName,
  type OrchestratorResult,
} from '../llm/orchestrator';

export interface PipelineRunResult {
  clips: Clip[];
  cuts: Cut[];
  startCandidate: StartCandidate | null;
  endCandidates: EndCandidate[];
  summaryText: string;
}

function mergeScriptureLists(detClips: Clip[], llmClips: Clip[]): Clip[] {
  const merged = [...detClips];

  for (const lc of llmClips) {
    if (lc.payload.type !== 'scripture') continue;
    const lp = lc.payload.data;

    const matchIdx = merged.findIndex((dc) => {
      if (dc.payload.type !== 'scripture') return false;
      const dp = dc.payload.data;
      const sameVerse =
        dp.book.toLowerCase() === lp.book.toLowerCase() &&
        dp.chapter === lp.chapter &&
        Math.abs(dp.verseStart - lp.verseStart) <= 1;
      const closeTime = Math.min(dc.end, lc.end) - Math.max(dc.start, lc.start) > -8;
      return sameVerse && closeTime;
    });

    if (matchIdx >= 0) {
      const existing = merged[matchIdx];
      if (existing.status === 'rejected' && lc.status !== 'rejected') {
        // The scan thought it wasn't read, but the AI found a reading that checks out: use that
        merged[matchIdx] = lc;
      } else if (existing.payload.type === 'scripture' && lp.callbacks.length > 0) {
        merged[matchIdx] = {
          ...existing,
          payload: {
            type: 'scripture',
            data: {
              ...existing.payload.data,
              callbacks:
                existing.payload.data.callbacks.length > 0
                  ? existing.payload.data.callbacks
                  : lp.callbacks,
            },
          },
        };
      }
    } else {
      merged.push(lc);
    }
  }

  return merged.toSorted((a, b) => a.start - b.start);
}

function mergeCutsPreserveManual(
  existingCuts: Cut[],
  incomingCuts: Cut[],
  words: WordToken[],
  clipRange: { start: number; end: number },
): Cut[] {
  const manual = existingCuts.filter((c) => c.category === 'manual');
  const merged = [...manual];

  // Widen AI/keyword cuts to their whole phrase so the removal isn't noticeable
  for (const cut of incomingCuts.map((c) => snapCutToPhrase(c, words, clipRange))) {
    const dup = merged.some(
      (ex) => Math.min(ex.end, cut.end) - Math.max(ex.start, cut.start) > 0.5,
    );
    if (!dup) merged.push(cut);
  }

  return merged.toSorted((a, b) => a.start - b.start);
}

function mergeBrollLists(primary: Clip[], secondary: Clip[]): Clip[] {
  const out = [...primary];
  for (const s of secondary) {
    const overlap = out.some(
      (p) => Math.min(p.end, s.end) - Math.max(p.start, s.start) > 8,
    );
    if (!overlap) out.push(s);
  }
  return out.toSorted((a, b) => a.start - b.start);
}

/**
 * Points lists: earlier entries win; a later list is dropped when it overlaps one already kept by more
 * than half of the shorter list (the AI result goes first so its wording beats the keyword detector).
 */
function mergePointsLists(primary: Clip[], secondary: Clip[]): Clip[] {
  const out = [...primary];
  for (const s of secondary) {
    const dup = out.some((p) => {
      const inter = Math.min(p.end, s.end) - Math.max(p.start, s.start);
      return inter > 0.5 * Math.min(p.end - p.start, s.end - s.start);
    });
    if (!dup) out.push(s);
  }
  return out.toSorted((a, b) => a.start - b.start);
}

/**
 * Runs the complete deterministic offline scan (Scriptures, Dated Cuts, Stories, Start/End Finder, Section F Auto-Fill).
 */
export async function executeOfflineAnalysis(
  project: Project,
  preloadedKjv?: KjvIndex | null,
): Promise<PipelineRunResult> {
  const kjv = preloadedKjv ?? (await loadKjvIndex());
  const detScriptures = detectScripturesDeterministic(
    project.words,
    kjv,
    project.clipRange,
    project.settings.scriptureWordSyncDefault,
  );
  const detCuts = detectDatedRefsDeterministic(project.words, project.clipRange);
  const detStories = detectStoriesDeterministic(
    project.words,
    detScriptures,
    project.settings,
  );

  const startCandidate = findStartCandidateDeterministic(project.words);
  const mergedCuts = mergeCutsPreserveManual(project.cuts, detCuts, project.words, project.clipRange);
  const endWindow = resolveEffectiveEndWindow(project, startCandidate, mergedCuts);
  const endCandidates = findEndCandidatesDeterministic(
    project.words,
    endWindow,
    detScriptures,
    detStories,
  );

  const manualAndPunchlines = project.clips.filter(
    (c) =>
      c.source === 'manual' ||
      c.track === 'punchline',
  );

  const manualPoints = manualAndPunchlines.filter((c) => c.track === 'points');
  const detPoints = mergePointsLists(manualPoints, buildDetectedPointsClips(project, project.words)).filter(
    (c) => c.source !== 'manual',
  );

  const combined = [
    ...manualAndPunchlines.filter((c) => c.track !== 'scripture' && c.track !== 'broll'),
    ...manualAndPunchlines.filter((c) => c.track === 'scripture' || c.track === 'broll'),
    ...detScriptures,
    ...detStories,
    ...detPoints,
  ];

  const resolved = resolvePunchlineConflictsAndDensity(
    combined,
    project.settings.punchlineDensity,
    mergedCuts,
    kjv,
  );

  const autoFilled = runAutoFillSectionF({
    ...project,
    clips: resolved,
    cuts: mergedCuts,
  });

  return {
    clips: autoFilled,
    cuts: mergedCuts,
    startCandidate,
    endCandidates,
    summaryText: `Offline scan: ${detScriptures.length} scriptures, ${detStories.length} stories, ${detPoints.length} point lists, ${detCuts.length} cut suggestions`,
  };
}

/**
 * Merges LLM analysis passes with deterministic safeguards (never dropping KJV/misattribution warnings),
 * enforces Scripture > Punchline + density rules, and runs Section F Auto-Fill.
 */
export async function executeLlmAnalysisMerge(
  project: Project,
  llmResult: OrchestratorResult,
  passes: AnalysisPassName[],
  preloadedKjv?: KjvIndex | null,
): Promise<PipelineRunResult> {
  const kjv = preloadedKjv ?? (await loadKjvIndex());

  const detScriptures = passes.includes('scriptures')
    ? detectScripturesDeterministic(
        project.words,
        kjv,
        project.clipRange,
        project.settings.scriptureWordSyncDefault,
      )
    : [];

  const detCuts = passes.includes('dated')
    ? detectDatedRefsDeterministic(project.words, project.clipRange)
    : [];

  const manualClips = project.clips.filter((c) => c.source === 'manual');
  const keepExistingTrack = (track: Clip['track'], pass: AnalysisPassName) =>
    passes.includes(pass)
      ? manualClips.filter((c) => c.track === track)
      : project.clips.filter((c) => c.track === track);

  const nextScriptures = passes.includes('scriptures')
    ? [
        ...keepExistingTrack('scripture', 'scriptures'),
        ...mergeScriptureLists(detScriptures, llmResult.scriptures),
      ]
    : project.clips.filter((c) => c.track === 'scripture');

  const detStories = passes.includes('stories')
    ? detectStoriesDeterministic(project.words, nextScriptures, project.settings)
    : [];

  const nextBroll = passes.includes('stories')
    ? [
        ...keepExistingTrack('broll', 'stories'),
        ...mergeBrollLists(llmResult.broll, detStories),
      ]
    : project.clips.filter((c) => c.track === 'broll');

  const nextPunchlines = passes.includes('punchlines')
    ? [...keepExistingTrack('punchline', 'punchlines'), ...llmResult.punchlines]
    : project.clips.filter((c) => c.track === 'punchline');

  const nextPoints = passes.includes('points')
    ? mergePointsLists(keepExistingTrack('points', 'points'), [
        ...(llmResult.points ?? []),
        ...buildDetectedPointsClips(project, project.words),
      ])
    : project.clips.filter((c) => c.track === 'points');

  // Everything the passes above don't own (titles, now ministering, captions, text, shapes) stays as is
  const ownedTracks = new Set<Clip['track']>(['scripture', 'broll', 'punchline', 'points']);
  const untouchedBranding = project.clips.filter((c) => !ownedTracks.has(c.track));

  const mergedCuts = passes.includes('dated')
    ? mergeCutsPreserveManual(
        project.cuts,
        [...llmResult.cuts, ...detCuts],
        project.words,
        project.clipRange,
      )
    : project.cuts;

  const resolved = resolvePunchlineConflictsAndDensity(
    [...untouchedBranding, ...nextScriptures, ...nextBroll, ...nextPunchlines, ...nextPoints],
    project.settings.punchlineDensity,
    mergedCuts,
    kjv,
  );

  const autoFilled = runAutoFillSectionF({
    ...project,
    clips: resolved,
    cuts: mergedCuts,
  });

  let startCandidate = project.startCandidate;
  let endCandidates = project.endCandidates;
  if (passes.includes('startEnd')) {
    startCandidate =
      llmResult.startCandidate ?? findStartCandidateDeterministic(project.words);
    const endWindow = resolveEffectiveEndWindow(
      project,
      startCandidate,
      mergedCuts,
    );
    endCandidates =
      llmResult.endCandidates.length > 0
        ? llmResult.endCandidates
        : findEndCandidatesDeterministic(
            project.words,
            endWindow,
            nextScriptures,
            nextBroll,
          );
  }

  return {
    clips: autoFilled,
    cuts: mergedCuts,
    startCandidate,
    endCandidates,
    summaryText: `AI scan (${llmResult.requestsUsed} requests): ${nextScriptures.length} scriptures, ${nextPunchlines.length} punchlines, ${nextBroll.length} B-roll, ${nextPoints.length} point lists`,
  };
}
