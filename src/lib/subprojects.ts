import type {
  MediaItemTranscript,
  Project,
  ReelSegment,
  SubprojectDef,
  WordToken,
} from '../types/project';
import { buildReelTimelineMap, reelTimeToSourceTime } from '../export/reelExporter';
import { groupWordsIntoLines } from './srtParser';

export function findSubproject(
  project: Project,
  subprojectId?: string | null,
): SubprojectDef | undefined {
  if (!subprojectId) return undefined;
  return project.subprojects?.find((s) => s.id === subprojectId || s.reelDraftId === subprojectId);
}

/**
 * Resolves the underlying primary video and audio blob refs used by Reel subprojects.
 */
export function resolveSubprojectMediaSources(project: Project): {
  videoBlobRef: string;
  audioBlobRef: string | undefined;
  mimeType: string;
  width?: number;
  height?: number;
} {
  const speakerVideo =
    project.meta.speakerMedia?.mediaType === 'video' ? project.meta.speakerMedia.blobRef : undefined;
  const libVideo = (project.mediaLibrary ?? []).find((m) => m.kind === 'video');
  const libAudio = (project.mediaLibrary ?? []).find((m) => m.kind === 'audio');
  return {
    videoBlobRef: speakerVideo || libVideo?.blobRef || libAudio?.blobRef || '',
    audioBlobRef: project.audio.blobRef || libAudio?.blobRef || libVideo?.audioBlobRef,
    mimeType: libVideo?.mimeType || libAudio?.mimeType || 'video/mp4',
    width: libVideo?.width,
    height: libVideo?.height,
  };
}

/**
 * Maps a subproject compound clip offset `subTimeSec` back onto its underlying source segment time.
 */
export function resolveSubprojectAtOffset(
  project: Project,
  subprojectId: string | undefined,
  subTimeSec: number,
) {
  const sub = findSubproject(project, subprojectId);
  if (!sub || sub.segments.length === 0) {
    return null;
  }
  const mapped = reelTimeToSourceTime(Math.max(0, subTimeSec), sub.segments);
  return { sub, ...mapped };
}

/**
 * Splices transcript words for an ordered Reel/Subproject segment list into subproject-local `[0..dur]` timings.
 */
export function buildSubprojectTranscript(
  segments: ReelSegment[],
  sourceWords: WordToken[],
): MediaItemTranscript | undefined {
  if (segments.length === 0 || sourceWords.length === 0) return undefined;
  const { mapped, totalDuration } = buildReelTimelineMap(segments);
  const outWords: WordToken[] = [];

  for (const item of mapped) {
    const seg = item.segment;
    const wordsInSeg = sourceWords.filter(
      (w) => w.end > seg.sourceStart + 0.02 && w.start < seg.sourceEnd - 0.02,
    );
    for (const w of wordsInSeg) {
      const clampedStart = Math.max(seg.sourceStart, w.start);
      const clampedEnd = Math.min(seg.sourceEnd, Math.max(clampedStart + 0.04, w.end));
      const relStart = item.reelStart + (clampedStart - seg.sourceStart);
      const relEnd = item.reelStart + (clampedEnd - seg.sourceStart);
      outWords.push({
        index: outWords.length,
        start: Number(relStart.toFixed(3)),
        end: Number(relEnd.toFixed(3)),
        text: w.text,
        clean: w.clean,
      });
    }
  }

  if (outWords.length === 0) return undefined;
  const lines = groupWordsIntoLines(outWords);
  return {
    words: outWords,
    lines,
    wordCount: outWords.length,
    durationSec: Number(totalDuration.toFixed(2)),
    transcribedAt: Date.now(),
  };
}
