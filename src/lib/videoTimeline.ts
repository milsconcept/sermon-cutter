import type {
  AudioSegmentTransition,
  Clip,
  Project,
  SegmentTransition,
  SourceVideoClip,
  TimelineMediaClip,
  TimelineTrackDef,
} from '../types/project';
import { groupWordsIntoLines } from './srtParser';

export interface MappedSourceVideoClip {
  clip: SourceVideoClip;
  index: number;
  outStart: number;
  outEnd: number;
  duration: number;
}

export const DEFAULT_TIMELINE_TRACKS: TimelineTrackDef[] = [
  { id: 'v2', kind: 'visual', name: 'Visual 2 (Overlays)' },
  { id: 'v1', kind: 'visual', name: 'Visual 1' },
  { id: 'a1', kind: 'audio', name: 'Audio 1', volume: 1 },
];

export function getBaseMediaDuration(project: Project): number {
  let maxTrackEnd = 0;
  for (const mc of project.mediaClips ?? []) {
    const end = mc.timelineStart + Math.max(0.1, mc.sourceEnd - mc.sourceStart);
    if (end > maxTrackEnd) maxTrackEnd = end;
  }
  return Math.max(
    1,
    project.audio.duration || 0,
    project.words.at(-1)?.end ?? 0,
    project.clipRange.end || 0,
    maxTrackEnd,
  );
}

export function getNormalizedTracks(project: Project): TimelineTrackDef[] {
  if (project.tracks && project.tracks.length > 0) {
    return project.tracks;
  }
  return DEFAULT_TIMELINE_TRACKS.map((t) => ({ ...t }));
}

export function getMediaClipEnd(clip: TimelineMediaClip): number {
  return clip.timelineStart + Math.max(0.2, clip.sourceEnd - clip.sourceStart);
}

/**
 * Returns true whenever any clips exist on the multi-track NLE timeline so live playback,
 * embedded audio mixing, transitions, and export stay 100% consistent.
 */
export function hasCustomMultiTrackMediaClips(project: Project): boolean {
  return (project.mediaClips?.length ?? 0) > 0;
}

export function getMainVisualTrackId(tracks: TimelineTrackDef[]): string {
  const visual = tracks.filter((t) => t.kind === 'visual');
  return visual.find((t) => t.id === 'v1')?.id ?? visual[visual.length - 1]?.id ?? 'v1';
}

export function getMainAudioTrackId(tracks: TimelineTrackDef[]): string {
  const audio = tracks.filter((t) => t.kind === 'audio');
  return audio.find((t) => t.id === 'a1')?.id ?? audio[0]?.id ?? 'a1';
}

export interface TimelineGapSpan {
  trackId: string;
  start: number;
  end: number;
  duration: number;
}

/**
 * Finds empty timeline spaces on `trackId` (both leading gap before the first clip
 * and spaces between consecutive clips) longer than `minGapSec`.
 */
export function findTimelineGapsOnTrack(
  clips: TimelineMediaClip[],
  trackId: string,
  minGapSec = 0.08,
): TimelineGapSpan[] {
  const sorted = clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelineStart - b.timelineStart);
  if (sorted.length === 0) return [];

  const gaps: TimelineGapSpan[] = [];
  let cursor = 0;
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    if (c.timelineStart - cursor >= minGapSec) {
      gaps.push({
        trackId,
        start: Number(cursor.toFixed(3)),
        end: Number(c.timelineStart.toFixed(3)),
        duration: Number((c.timelineStart - cursor).toFixed(3)),
      });
    }
    cursor = Math.max(cursor, getMediaClipEnd(c));
  }
  return gaps;
}

/**
 * Packs all clips on `trackId` magnetically from t = 0 so every clip starts
 * immediately where the previous clip stops.
 */
export function packTrackMagnetically(
  clips: TimelineMediaClip[],
  trackId: string,
): TimelineMediaClip[] {
  const trackClips = clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelineStart - b.timelineStart);

  let cursor = 0;
  const packedById = new Map<string, number>();
  for (const c of trackClips) {
    packedById.set(c.id, Number(cursor.toFixed(3)));
    cursor += Math.max(0.2, c.sourceEnd - c.sourceStart);
  }

  return clips.map((c) =>
    packedById.has(c.id) ? { ...c, timelineStart: packedById.get(c.id)! } : c,
  );
}

export interface TimelinePlacementParams {
  clips: TimelineMediaClip[];
  tracks: TimelineTrackDef[];
  movingClip: TimelineMediaClip;
  desiredStart: number;
  targetTrackId: string;
  magnetEnabled: boolean;
  allowCreateTrackOnOverlap?: boolean;
  /** Active overlay/caption clips so visual tracks remain strictly 1-clip-per-time (1 track = 1 layer). */
  overlayClips?: Clip[];
}

export interface TimelinePlacementResult {
  tracks: TimelineTrackDef[];
  clips: TimelineMediaClip[];
  placedClip: TimelineMediaClip;
  createdTrack?: TimelineTrackDef;
}

/**
 * Resolves dropping/placing/moving a media clip onto a track under Magnet ON vs Magnet OFF rules:
 * - Magnet ON: Main Visual (`v1`) & Main Audio (`a1`) pull elements forward to stop right where
 *   the previous element stops; dragging in front of another clip pushes subsequent clips back.
 * - Magnet OFF: If the target slot overlaps an existing clip on `targetTrackId`, creates a new
 *   Visual track ABOVE or Audio track BELOW (when `allowCreateTrackOnOverlap` is true).
 */
export function getTopVisualTrackId(tracks: TimelineTrackDef[]): string {
  return tracks.find((t) => t.kind === 'visual')?.id ?? 'v2';
}

function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd - 0.02 && aEnd > bStart + 0.02;
}

export function getVisualBlockingIntervalsOnTrack(
  trackId: string,
  mediaClips: TimelineMediaClip[],
  overlayClips: Clip[],
  topVisualTrackId: string,
  ignoreMediaId?: string,
  ignoreOverlayId?: string,
): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  for (const mc of mediaClips) {
    if (mc.id === ignoreMediaId || mc.kind === 'audio' || mc.trackId !== trackId) continue;
    out.push({ start: mc.timelineStart, end: getMediaClipEnd(mc) });
  }
  for (const c of overlayClips) {
    if (c.id === ignoreOverlayId || c.status === 'rejected') continue;
    if ((c.trackId ?? topVisualTrackId) !== trackId) continue;
    out.push({ start: c.start, end: Math.max(c.start + 0.1, c.end) });
  }
  return out;
}

export function applyTimelinePlacementOrMove({
  clips,
  tracks,
  movingClip,
  desiredStart,
  targetTrackId,
  magnetEnabled,
  allowCreateTrackOnOverlap = true,
  overlayClips = [],
}: TimelinePlacementParams): TimelinePlacementResult {
  const visualTracks = tracks.filter((t) => t.kind === 'visual');
  const audioTracks = tracks.filter((t) => t.kind === 'audio');
  const mainV = getMainVisualTrackId(tracks);
  const mainA = getMainAudioTrackId(tracks);
  const topV = getTopVisualTrackId(tracks);

  const isAudioClip = movingClip.kind === 'audio';
  const safeTrackId = isAudioClip
    ? (audioTracks.some((t) => t.id === targetTrackId) ? targetTrackId : mainA)
    : (visualTracks.some((t) => t.id === targetTrackId) ? targetTrackId : mainV);

  const dur = Math.max(0.2, movingClip.sourceEnd - movingClip.sourceStart);
  const clampedDesired = Math.max(0, Number(desiredStart.toFixed(3)));

  const otherClips = clips.filter((c) => c.id !== movingClip.id);
  const othersOnTrack = otherClips
    .filter((c) => c.trackId === safeTrackId)
    .sort((a, b) => a.timelineStart - b.timelineStart);
  const isMainTrack = safeTrackId === mainV || safeTrackId === mainA;

  // Enforce 1 track = 1 layer: check overlay clips sitting on the visual track too
  const overlayBlockersOnTrack = isAudioClip
    ? []
    : overlayClips.filter(
        (c) => c.status !== 'rejected' && (c.trackId ?? topV) === safeTrackId,
      );

  if (magnetEnabled) {
    if (isMainTrack) {
      // Main track magnetic ordering: insert before first clip whose midpoint is past desiredStart,
      // then pack continuously from 0 with zero gaps and zero overlaps.
      let insertIdx = othersOnTrack.length;
      for (let i = 0; i < othersOnTrack.length; i++) {
        const c = othersOnTrack[i];
        const mid = c.timelineStart + Math.max(0.2, c.sourceEnd - c.sourceStart) * 0.55;
        if (clampedDesired < mid) {
          insertIdx = i;
          break;
        }
      }

      const ordered = [...othersOnTrack];
      const baseClip: TimelineMediaClip = { ...movingClip, trackId: safeTrackId };
      ordered.splice(insertIdx, 0, baseClip);

      let cursor = 0;
      const packedTrack: TimelineMediaClip[] = [];
      let placedClip = baseClip;
      for (const item of ordered) {
        const updated: TimelineMediaClip = {
          ...item,
          timelineStart: Number(cursor.toFixed(3)),
        };
        if (item.id === baseClip.id) placedClip = updated;
        packedTrack.push(updated);
        cursor += Math.max(0.2, item.sourceEnd - item.sourceStart);
      }

      const nextAll = [...otherClips.filter((c) => c.trackId !== safeTrackId), ...packedTrack];
      return { tracks, clips: nextAll, placedClip };
    }

    // If a non-main visual track already has overlays/captions occupying this range, don't merge onto it
    const hitsOverlay = overlayBlockersOnTrack.some((c) =>
      intervalsOverlap(clampedDesired, clampedDesired + dur, c.start, c.end),
    );
    if (!hitsOverlay) {
      // Secondary track with Magnet ON: push overlapped/downstream clips forward when placing in front
      const placedClip: TimelineMediaClip = {
        ...movingClip,
        trackId: safeTrackId,
        timelineStart: clampedDesired,
      };
      const placedEnd = clampedDesired + dur;
      const pushedOnTrack: TimelineMediaClip[] = [];
      let pushBarrier = placedEnd;

      const before: TimelineMediaClip[] = [];
      const afterOrOverlapping: TimelineMediaClip[] = [];
      for (const c of othersOnTrack) {
        const cEnd = getMediaClipEnd(c);
        if (cEnd <= clampedDesired + 0.02) {
          before.push(c);
        } else if (c.timelineStart < placedEnd - 0.02 || c.timelineStart < cEnd) {
          afterOrOverlapping.push(c);
        }
      }

      for (const c of afterOrOverlapping) {
        const start = Math.max(c.timelineStart, pushBarrier);
        const updated: TimelineMediaClip = {
          ...c,
          timelineStart: Number(start.toFixed(3)),
        };
        pushedOnTrack.push(updated);
        pushBarrier = getMediaClipEnd(updated);
      }

      const nextAll = [
        ...otherClips.filter((c) => c.trackId !== safeTrackId),
        ...before,
        placedClip,
        ...pushedOnTrack,
      ];
      return { tracks, clips: nextAll, placedClip };
    }
  }

  // Magnet OFF (or secondary track already occupied by overlays): never stack 2 layers inside 1 track
  const overlapsMedia = othersOnTrack.some((c) =>
    intervalsOverlap(clampedDesired, clampedDesired + dur, c.timelineStart, getMediaClipEnd(c)),
  );
  const overlapsOverlay = overlayBlockersOnTrack.some((c) =>
    intervalsOverlap(clampedDesired, clampedDesired + dur, c.start, c.end),
  );
  const overlaps = overlapsMedia || overlapsOverlay;

  if (!overlaps) {
    const placedClip: TimelineMediaClip = {
      ...movingClip,
      trackId: safeTrackId,
      timelineStart: clampedDesired,
    };
    return {
      tracks,
      clips: [...otherClips, placedClip],
      placedClip,
    };
  }

  if (allowCreateTrackOnOverlap) {
    const count = (isAudioClip ? audioTracks.length : visualTracks.length) + 1;
    const newId = `${isAudioClip ? 'a' : 'v'}-${crypto.randomUUID().slice(0, 4)}`;
    const newTrack: TimelineTrackDef = {
      id: newId,
      kind: isAudioClip ? 'audio' : 'visual',
      name: isAudioClip ? `Audio ${count}` : `Visual ${count}`,
      ...(isAudioClip ? { volume: 1 } : {}),
    };
    const nextTracks = isAudioClip
      ? [...visualTracks, ...audioTracks, newTrack]
      : [newTrack, ...visualTracks, ...audioTracks];
    const placedClip: TimelineMediaClip = {
      ...movingClip,
      trackId: newId,
      timelineStart: clampedDesired,
    };
    return {
      tracks: nextTracks,
      clips: [...otherClips, placedClip],
      placedClip,
      createdTrack: newTrack,
    };
  }

  // During mid-drag preview without spawning tracks yet: stay on target track or snap beside blocking item cleanly
  const allBlockers = [
    ...othersOnTrack.map((c) => ({ start: c.timelineStart, end: getMediaClipEnd(c) })),
    ...overlayBlockersOnTrack.map((c) => ({ start: c.start, end: c.end })),
  ];
  const blocking = allBlockers.find((b) =>
    intervalsOverlap(clampedDesired, clampedDesired + dur, b.start, b.end),
  );
  const clampedPreviewStart = blocking
    ? clampedDesired < blocking.start + (blocking.end - blocking.start) * 0.5
      ? Math.max(0, blocking.start - dur)
      : blocking.end
    : clampedDesired;

  const placedClip: TimelineMediaClip = {
    ...movingClip,
    trackId: safeTrackId,
    timelineStart: Number(Math.max(0, clampedPreviewStart).toFixed(3)),
  };
  return {
    tracks,
    clips: [...otherClips, placedClip],
    placedClip,
  };
}

/**
 * Deletes an empty space `[gapStart, gapEnd]` on `trackId`, ripples downstream clips forward
 * to close the gap, and automatically keeps existing transcript words, lines, captions,
 * overlay clips, and cuts locked in sync.
 */
export function deleteGapOnTrackAndSyncTranscript(
  project: Project,
  trackId: string,
  gapStart: number,
  gapEnd: number,
): Project {
  const gapDur = Number((gapEnd - gapStart).toFixed(3));
  if (gapDur <= 0.01) return project;

  const allMedia = project.mediaClips ?? [];
  const linkedEnabled = project.linkVideoAudio !== false;

  const downstreamIds = new Set(
    allMedia
      .filter((c) => c.trackId === trackId && c.timelineStart >= gapEnd - 0.02)
      .map((c) => c.id),
  );
  if (downstreamIds.size === 0) return project;

  const linkedGroupsToShift = new Set<string>();
  if (linkedEnabled) {
    for (const c of allMedia) {
      if (downstreamIds.has(c.id) && c.linkGroupId) {
        linkedGroupsToShift.add(c.linkGroupId);
      }
    }
  }

  const nextMediaClips = allMedia.map((c) => {
    const shouldShift =
      downstreamIds.has(c.id) ||
      (linkedGroupsToShift.size > 0 &&
        Boolean(c.linkGroupId) &&
        linkedGroupsToShift.has(c.linkGroupId!) &&
        c.timelineStart >= gapEnd - 0.02);
    if (!shouldShift) return c;
    return {
      ...c,
      timelineStart: Number(Math.max(0, c.timelineStart - gapDur).toFixed(3)),
    };
  });

  // Shift Transcript words (drop any stray words wholly inside deleted empty space) & rebuild lines
  const filteredWords = project.words
    .filter((w) => !(w.start >= gapStart + 0.02 && w.end <= gapEnd - 0.02))
    .map((w, idx) => {
      if (w.start >= gapEnd - 0.05) {
        return {
          ...w,
          index: idx,
          start: Number(Math.max(gapStart, w.start - gapDur).toFixed(3)),
          end: Number(Math.max(gapStart + 0.02, w.end - gapDur).toFixed(3)),
        };
      }
      return { ...w, index: idx };
    });
  const nextLines = filteredWords.length > 0 ? groupWordsIntoLines(filteredWords, 15) : [];

  // Keep active transcript entry in transcripts[] synchronized as well
  const nextTranscripts = project.transcripts?.map((tr) =>
    tr.id === project.activeTranscriptId
      ? {
          ...tr,
          words: filteredWords,
          lines: nextLines,
          wordCount: filteredWords.length,
          durationSec: filteredWords.at(-1)?.end ?? tr.durationSec,
        }
      : tr,
  );

  // Shift timeline overlay & caption clips downstream of the gap
  const nextClips: Clip[] = project.clips
    .filter((c) => !(c.start >= gapStart + 0.02 && c.end <= gapEnd - 0.02))
    .map((c) => {
      if (c.start < gapEnd - 0.05) return c;
      const dur = Math.max(0.1, c.end - c.start);
      const nextStart = Number(Math.max(gapStart, c.start - gapDur).toFixed(3));
      const nextEnd = Number(Math.max(nextStart + dur, c.end - gapDur).toFixed(3));
      if (c.payload.type === 'caption') {
        const cap = c.payload.data;
        return {
          ...c,
          start: nextStart,
          end: nextEnd,
          payload: {
            type: 'caption',
            data: {
              ...cap,
              words: cap.words?.map((w) => ({
                ...w,
                start: Number(Math.max(0, w.start - gapDur).toFixed(3)),
                end: Number(Math.max(0.05, w.end - gapDur).toFixed(3)),
              })),
              wordItems: cap.wordItems?.map((w) => ({
                ...w,
                start: Number(Math.max(0, w.start - gapDur).toFixed(3)),
                end: Number(Math.max(0.05, w.end - gapDur).toFixed(3)),
              })),
            },
          },
        };
      }
      return { ...c, start: nextStart, end: nextEnd };
    });

  // Shift cuts downstream of the gap
  const nextCuts = project.cuts.map((c) => {
    if (c.start < gapEnd - 0.05) return c;
    return {
      ...c,
      start: Number(Math.max(gapStart, c.start - gapDur).toFixed(3)),
      end: Number(Math.max(gapStart + 0.1, c.end - gapDur).toFixed(3)),
    };
  });

  return {
    ...project,
    mediaClips: nextMediaClips,
    words: filteredWords,
    lines: nextLines,
    transcripts: nextTranscripts,
    clips: nextClips,
    cuts: nextCuts,
  };
}

/**
 * Non-destructively trims either the left ('start') or right ('end') edge of a TimelineMediaClip.
 * Dragging inward cuts footage; dragging outward extends back up to 0 (start) or mediaDurationSec (end)
 * without colliding past neighbor clips on the same track.
 */
export function trimTimelineMediaClip(
  clip: TimelineMediaClip,
  edge: 'start' | 'end',
  targetTimelineSec: number,
  sameTrackClips: TimelineMediaClip[],
): TimelineMediaClip {
  const minDur = 0.25;
  const curDur = Math.max(minDur, clip.sourceEnd - clip.sourceStart);
  const curTimelineEnd = clip.timelineStart + curDur;

  const others = sameTrackClips
    .filter((o) => o.id !== clip.id)
    .map((o) => ({ start: o.timelineStart, end: getMediaClipEnd(o) }));

  if (edge === 'start') {
    const leftBound = others
      .filter((o) => o.end <= clip.timelineStart + 0.01)
      .reduce((maxEnd, o) => Math.max(maxEnd, o.end), 0);

    // Earliest timelineStart is bounded by left neighbor and available source headroom before sourceStart
    const earliestBySource =
      clip.kind === 'image' ? 0 : clip.timelineStart - clip.sourceStart;
    const minTimelineStart = Math.max(leftBound, earliestBySource, 0);
    const maxTimelineStart = curTimelineEnd - minDur;
    const nextTimelineStart = Math.max(
      minTimelineStart,
      Math.min(maxTimelineStart, targetTimelineSec),
    );
    const delta = nextTimelineStart - clip.timelineStart;

    if (clip.kind === 'image') {
      // Images have infinite source length; extend duration smoothly on left trim
      return {
        ...clip,
        timelineStart: Number(nextTimelineStart.toFixed(3)),
        sourceStart: 0,
        sourceEnd: Number(Math.max(minDur, curDur - delta).toFixed(3)),
      };
    }

    return {
      ...clip,
      timelineStart: Number(nextTimelineStart.toFixed(3)),
      sourceStart: Number(Math.max(0, clip.sourceStart + delta).toFixed(3)),
    };
  }

  // Right edge trim / extend
  const rightBound = others
    .filter((o) => o.start >= curTimelineEnd - 0.01)
    .reduce((minStart, o) => Math.min(minStart, o.start), Number.POSITIVE_INFINITY);

  const maxSourceDur =
    clip.kind === 'image'
      ? 3600
      : Math.max(clip.mediaDurationSec, clip.sourceEnd);
  const maxTimelineEndBySource = clip.timelineStart + (maxSourceDur - clip.sourceStart);
  const maxTimelineEnd = Math.min(rightBound, maxTimelineEndBySource);
  const minTimelineEnd = clip.timelineStart + minDur;
  const nextTimelineEnd = Math.max(
    minTimelineEnd,
    Math.min(maxTimelineEnd, targetTimelineSec),
  );
  const nextDur = nextTimelineEnd - clip.timelineStart;

  return {
    ...clip,
    sourceEnd: Number((clip.sourceStart + nextDur).toFixed(3)),
  };
}

/**
 * Splits a TimelineMediaClip at `splitTimelineSec` into two non-destructive slices
 * preserving the original source media boundaries so either edge can later extend or trim.
 */
export function splitTimelineMediaClipAt(
  clips: TimelineMediaClip[],
  clipId: string,
  splitTimelineSec: number,
  includeLinked = true,
): { nextClips: TimelineMediaClip[]; rightIds: string[] } {
  const target = clips.find((c) => c.id === clipId);
  if (!target) return { nextClips: clips, rightIds: [] };

  const targetEnd = getMediaClipEnd(target);
  if (splitTimelineSec <= target.timelineStart + 0.25 || splitTimelineSec >= targetEnd - 0.25) {
    return { nextClips: clips, rightIds: [] };
  }

  const newLinkGroup = target.linkGroupId && includeLinked ? `link-${crypto.randomUUID()}` : undefined;
  const rightIds: string[] = [];

  const nextClips = clips.flatMap((c) => {
    const shouldSplit =
      c.id === clipId ||
      (includeLinked && Boolean(target.linkGroupId) && c.linkGroupId === target.linkGroupId);
    if (!shouldSplit) return [c];

    const cEnd = getMediaClipEnd(c);
    if (splitTimelineSec <= c.timelineStart + 0.25 || splitTimelineSec >= cEnd - 0.25) {
      return [c];
    }

    const offset = splitTimelineSec - c.timelineStart;
    const splitSrc = Number((c.sourceStart + offset).toFixed(3));
    const rightId = crypto.randomUUID();
    rightIds.push(rightId);

    const leftPiece: TimelineMediaClip = {
      ...c,
      sourceEnd: splitSrc,
    };
    const rightPiece: TimelineMediaClip = {
      ...c,
      id: rightId,
      timelineStart: Number(splitTimelineSec.toFixed(3)),
      sourceStart: splitSrc,
      sourceEnd: c.sourceEnd,
      linkGroupId: newLinkGroup ?? (c.linkGroupId ? `link-${crypto.randomUUID()}` : undefined),
      transitionIn: c.kind === 'audio' ? undefined : { type: 'cut', durationSec: 0.35 },
      audioTransitionIn:
        c.kind === 'audio' || (c.kind === 'video' && !c.audioDetached)
          ? { type: 'micro-declick', durationSec: 0.12 }
          : undefined,
    };
    return [leftPiece, rightPiece];
  });

  return { nextClips, rightIds };
}

/**
 * Returns the explicit list of main-timeline video/audio clips,
 * falling back to one contiguous segment spanning [0, duration] if never split.
 */
export function getNormalizedSourceClips(project: Project): SourceVideoClip[] {
  if (project.sourceVideoClips && project.sourceVideoClips.length > 0) {
    return project.sourceVideoClips;
  }
  return [
    {
      id: `base-${project.id}`,
      start: 0,
      end: Number(getBaseMediaDuration(project).toFixed(3)),
    },
  ];
}

export function hasCustomSourceVideoSequence(project: Project): boolean {
  const clips = project.sourceVideoClips;
  if (!clips || clips.length === 0) return false;
  if (clips.length > 1) return true;
  const c = clips[0];
  const fullDur = getBaseMediaDuration(project);
  return (
    c.start > 0.05 ||
    Math.abs(c.end - fullDur) > 0.25 ||
    Boolean(c.transitionIn && c.transitionIn.type !== 'cut') ||
    Boolean(c.audioTransitionIn && c.audioTransitionIn.type !== 'none')
  );
}

export function mapSourceClipsToTimeline(clips: SourceVideoClip[]): {
  mapped: MappedSourceVideoClip[];
  totalDuration: number;
} {
  let cursor = 0;
  const mapped: MappedSourceVideoClip[] = clips.map((clip, index) => {
    const duration = Math.max(0.2, clip.end - clip.start);
    const item: MappedSourceVideoClip = {
      clip,
      index,
      outStart: cursor,
      outEnd: cursor + duration,
      duration,
    };
    cursor += duration;
    return item;
  });
  return { mapped, totalDuration: cursor };
}

export function outputSecToSourceClip(
  outputSec: number,
  clips: SourceVideoClip[],
): {
  sourceSec: number;
  entry: MappedSourceVideoClip | null;
  prevEntry: MappedSourceVideoClip | null;
  clipElapsed: number;
  transition: SegmentTransition | null;
  audioTransition: AudioSegmentTransition | null;
  transitionProgress: number;
  totalDuration: number;
} {
  const { mapped, totalDuration } = mapSourceClipsToTimeline(clips);
  if (mapped.length === 0) {
    return {
      sourceSec: outputSec,
      entry: null,
      prevEntry: null,
      clipElapsed: 0,
      transition: null,
      audioTransition: null,
      transitionProgress: 1,
      totalDuration: 0,
    };
  }
  const safeT = Math.max(0, Math.min(totalDuration, outputSec));
  for (let i = 0; i < mapped.length; i++) {
    const item = mapped[i];
    const isLast = i === mapped.length - 1;
    if (isLast ? safeT <= item.outEnd + 1e-6 : safeT < item.outEnd - 1e-6) {
      const elapsed = Math.max(0, safeT - item.outStart);
      const prev = i > 0 ? mapped[i - 1] : null;
      const trans = item.clip.transitionIn;
      const transDur =
        trans && trans.type !== 'cut' && prev
          ? Math.min(trans.durationSec || 0.35, item.duration * 0.45, prev.duration * 0.45)
          : 0;
      const inTransition = Boolean(trans && transDur > 0.05 && elapsed < transDur);
      return {
        sourceSec: item.clip.start + elapsed,
        entry: item,
        prevEntry: prev,
        clipElapsed: elapsed,
        transition: inTransition ? { type: trans!.type, durationSec: transDur } : null,
        audioTransition: item.clip.audioTransitionIn ?? null,
        transitionProgress: inTransition ? elapsed / transDur : 1,
        totalDuration,
      };
    }
  }
  const last = mapped[mapped.length - 1];
  return {
    sourceSec: last.clip.end,
    entry: last,
    prevEntry: mapped.length > 1 ? mapped[mapped.length - 2] : null,
    clipElapsed: last.duration,
    transition: null,
    audioTransition: null,
    transitionProgress: 1,
    totalDuration,
  };
}

export function splitSourceClipAtOutputSec(
  clips: SourceVideoClip[],
  outputSec: number,
): SourceVideoClip[] {
  const { mapped } = mapSourceClipsToTimeline(clips);
  const hit = mapped.find(
    (m) => outputSec > m.outStart + 0.3 && outputSec < m.outEnd - 0.3,
  );
  if (!hit) return clips;
  const splitSourceSec = Number((hit.clip.start + (outputSec - hit.outStart)).toFixed(3));
  const left: SourceVideoClip = {
    ...hit.clip,
    end: splitSourceSec,
  };
  const right: SourceVideoClip = {
    id: crypto.randomUUID(),
    start: splitSourceSec,
    end: hit.clip.end,
    transitionIn: { type: 'cut', durationSec: 0.35 },
    audioTransitionIn: { type: 'micro-declick', durationSec: 0.12 },
  };
  return clips.flatMap((c) => (c.id === hit.clip.id ? [left, right] : [c]));
}

export function shiftCaptionClipTiming(clip: Clip, deltaSec: number): Clip {
  if (clip.track !== 'caption' || clip.payload.type !== 'caption') return clip;
  const shift = Number(Math.max(-clip.start, deltaSec).toFixed(3));
  if (Math.abs(shift) <= 0.0005) return clip;
  const data = clip.payload.data;
  const nextStart = Number((clip.start + shift).toFixed(3));
  const dur = Math.max(0.15, clip.end - clip.start);
  const nextEnd = Number(Math.max(nextStart + dur, clip.end + shift).toFixed(3));
  return {
    ...clip,
    start: nextStart,
    end: nextEnd,
    payload: {
      type: 'caption',
      data: {
        ...data,
        words: data.words?.map((w) => ({
          ...w,
          start: Number(Math.max(0, w.start + shift).toFixed(3)),
          end: Number(Math.max(0.05, w.end + shift).toFixed(3)),
        })),
        wordItems: data.wordItems?.map((w) => ({
          ...w,
          start: Number(Math.max(0, w.start + shift).toFixed(3)),
          end: Number(Math.max(0.05, w.end + shift).toFixed(3)),
        })),
      },
    },
  };
}

/**
 * Binds caption clips lacking an explicit link to the overlapping video or audio media clip
 * under their timeline midpoint.
 */
export function attachCaptionMediaLinks(
  clips: Clip[],
  mediaClips: TimelineMediaClip[],
): Clip[] {
  const candidates = mediaClips.filter(
    (m) => m.kind === 'video' || m.kind === 'audio' || m.kind === 'subproject',
  );
  if (candidates.length === 0) return clips;
  // Prefer video/subproject clips first, then audio clips
  const ordered = [
    ...candidates.filter((m) => m.kind === 'video' || m.kind === 'subproject'),
    ...candidates.filter((m) => m.kind === 'audio'),
  ];
  return clips.map((c) => {
    if (c.track !== 'caption' || c.linkedMediaClipId) return c;
    const mid = (c.start + c.end) * 0.5;
    const owner = ordered.find(
      (m) => mid >= m.timelineStart - 0.15 && mid <= getMediaClipEnd(m) + 0.15,
    );
    return owner ? { ...c, linkedMediaClipId: owner.id } : c;
  });
}

/**
 * Re-binds captions past a split point to the newly created right-hand media clip piece.
 */
export function updateCaptionLinksAfterMediaSplit(
  clips: Clip[],
  leftClipId: string,
  rightClipIds: string[],
  newMediaClips: TimelineMediaClip[],
  splitTimelineSec: number,
): Clip[] {
  const rightSet = new Set(rightClipIds);
  const primaryRight =
    newMediaClips.find((m) => rightSet.has(m.id) && (m.kind === 'video' || m.kind === 'subproject')) ??
    newMediaClips.find((m) => rightSet.has(m.id));
  if (!primaryRight) return clips;

  return clips.flatMap((c) => {
    if (c.track !== 'caption' || c.payload.type !== 'caption') return [c];
    const belongs = c.linkedMediaClipId === leftClipId || !c.linkedMediaClipId;
    if (!belongs) return [c];
    // If split bisects a caption spanning the cut line, split its words & timing accurately!
    if (splitTimelineSec > c.start + 0.12 && splitTimelineSec < c.end - 0.12) {
      const data = c.payload.data;
      const words = data.words ?? [];
      const leftWords = words.filter((w) => (w.start + w.end) * 0.5 < splitTimelineSec);
      const rightWords = words.filter((w) => (w.start + w.end) * 0.5 >= splitTimelineSec);
      const leftClip: Clip = {
        ...c,
        end: Number(splitTimelineSec.toFixed(3)),
        payload: {
          type: 'caption',
          data: {
            ...data,
            text: leftWords.length > 0 ? leftWords.map((w) => w.text).join(' ') : data.text,
            words: leftWords.length > 0 ? leftWords : undefined,
            wordItems: undefined,
          },
        },
      };
      const rightClip: Clip = {
        ...c,
        id: `${c.id}-r-${crypto.randomUUID().slice(0, 4)}`,
        linkedMediaClipId: primaryRight.id,
        start: Number(splitTimelineSec.toFixed(3)),
        payload: {
          type: 'caption',
          data: {
            ...data,
            text: rightWords.length > 0 ? rightWords.map((w) => w.text).join(' ') : data.text,
            words: rightWords.length > 0 ? rightWords : undefined,
            wordItems: undefined,
          },
        },
      };
      return [leftClip, rightClip];
    }
    const mid = (c.start + c.end) * 0.5;
    if (mid < splitTimelineSec - 0.05) return [c];
    return [{ ...c, linkedMediaClipId: primaryRight.id }];
  });
}

export function syncLinkedCaptionsWithMediaMove(
  clips: Clip[],
  oldMediaClips: TimelineMediaClip[],
  newMediaClips: TimelineMediaClip[],
  linkEnabled = true,
): Clip[] {
  if (!linkEnabled || clips.length === 0) return clips;

  const oldMap = new Map(oldMediaClips.map((m) => [m.id, m]));
  const newMap = new Map(newMediaClips.map((m) => [m.id, m]));

  const moved: Array<{
    oldMc: TimelineMediaClip;
    newMc: TimelineMediaClip;
    delta: number;
  }> = [];

  for (const newMc of newMediaClips) {
    if (newMc.kind !== 'video' && newMc.kind !== 'audio' && newMc.kind !== 'subproject') continue;
    const oldMc = oldMap.get(newMc.id);
    if (!oldMc) continue;
    const oldOrigin =
      oldMc.kind === 'image'
        ? oldMc.timelineStart
        : oldMc.timelineStart - oldMc.sourceStart / (oldMc.speed && oldMc.speed > 0 ? oldMc.speed : 1);
    const newOrigin =
      newMc.timelineStart - newMc.sourceStart / (newMc.speed && newMc.speed > 0 ? newMc.speed : 1);
    const delta = Number((newOrigin - oldOrigin).toFixed(3));
    if (Math.abs(delta) > 0.0005) {
      moved.push({ oldMc, newMc, delta });
    }
  }
  if (moved.length === 0) return clips;

  // Prefer video/subproject entry when paired media moves together
  const sortedMoved = [
    ...moved.filter((m) => m.newMc.kind === 'video' || m.newMc.kind === 'subproject'),
    ...moved.filter((m) => m.newMc.kind === 'audio'),
  ];

  return clips.map((c) => {
    if (c.track !== 'caption' || c.payload.type !== 'caption') return c;

    const linkedExists = Boolean(c.linkedMediaClipId && newMap.has(c.linkedMediaClipId));
    let match: (typeof moved)[number] | undefined;

    if (linkedExists && c.linkedMediaClipId) {
      const linkedClip = newMap.get(c.linkedMediaClipId)!;
      match = sortedMoved.find(
        (m) =>
          m.newMc.id === linkedClip.id ||
          m.newMc.detachedFromClipId === linkedClip.id ||
          linkedClip.detachedFromClipId === m.newMc.id ||
          (linkedClip.linkGroupId && m.newMc.linkGroupId === linkedClip.linkGroupId),
      );
    } else {
      const mid = (c.start + c.end) * 0.5;
      match = sortedMoved.find(
        (m) => mid >= m.oldMc.timelineStart - 0.15 && mid <= getMediaClipEnd(m.oldMc) + 0.15,
      );
    }

    if (!match) return c;
    const shifted = shiftCaptionClipTiming(c, match.delta);
    return linkedExists ? shifted : { ...shifted, linkedMediaClipId: match.newMc.id };
  });
}

/**
 * Crops or prunes caption clips linked to `trimmedClip` (and any paired linkGroupId media clips)
 * so trimmed edges trim or remove overlapping captions/words cleanly.
 */
export function syncLinkedCaptionsWithMediaTrim(
  clips: Clip[],
  updatedMediaClips: TimelineMediaClip[],
  affectedIds: Set<string>,
): Clip[] {
  if (clips.length === 0 || affectedIds.size === 0) return clips;
  const mediaMap = new Map(updatedMediaClips.map((m) => [m.id, m]));
  return clips.flatMap((c) => {
    if (c.track !== 'caption' || !c.linkedMediaClipId || !affectedIds.has(c.linkedMediaClipId)) {
      return [c];
    }
    const owner = mediaMap.get(c.linkedMediaClipId);
    if (!owner) return [];
    const ownerStart = owner.timelineStart;
    const ownerEnd = getMediaClipEnd(owner);
    if (c.end <= ownerStart + 0.05 || c.start >= ownerEnd - 0.05) {
      return [];
    }
    const clampedStart = Number(Math.max(ownerStart, c.start).toFixed(3));
    const clampedEnd = Number(Math.min(ownerEnd, c.end).toFixed(3));
    if (clampedEnd - clampedStart < 0.15) return [];
    if (clampedStart === c.start && clampedEnd === c.end) return [c];
    if (c.payload.type !== 'caption') return [{ ...c, start: clampedStart, end: clampedEnd }];
    const data = c.payload.data;
    const nextWords = data.words?.filter(
      (w) => w.end > ownerStart + 0.02 && w.start < ownerEnd - 0.02,
    );
    const nextWordItems = data.wordItems?.filter(
      (w) => w.end > ownerStart + 0.02 && w.start < ownerEnd - 0.02,
    );
    if (
      (data.words && data.words.length > 0 && (!nextWords || nextWords.length === 0)) ||
      (data.wordItems && data.wordItems.length > 0 && (!nextWordItems || nextWordItems.length === 0))
    ) {
      return [];
    }
    const nextText =
      nextWordItems && nextWordItems.length > 0
        ? nextWordItems.map((w) => w.word).join(' ')
        : nextWords && nextWords.length > 0
          ? nextWords.map((w) => w.text).join(' ')
          : data.text;
    return [
      {
        ...c,
        start: clampedStart,
        end: clampedEnd,
        payload: {
          type: 'caption',
          data: {
            ...data,
            text: nextText,
            words: nextWords,
            wordItems: nextWordItems,
          },
        },
      },
    ];
  });
}

/**
 * Removes linked caption clips when their owning media clip is deleted from the timeline.
 */
export function removeCaptionsForDeletedMedia(
  clips: Clip[],
  deletedIds: Set<string>,
): Clip[] {
  if (deletedIds.size === 0 || clips.length === 0) return clips;
  return clips.filter(
    (c) => !(c.track === 'caption' && c.linkedMediaClipId && deletedIds.has(c.linkedMediaClipId)),
  );
}

/**
 * Finds the first visual track strictly above `aboveTrackId` that fits all `spans` without
 * overlapping existing media or overlay clips, or creates one new Visual track at the top.
 */
export function findOrCreateFreeVisualTrackAbove(
  tracks: TimelineTrackDef[],
  mediaClips: TimelineMediaClip[],
  overlayClips: Clip[],
  aboveTrackId: string | undefined,
  spans: Array<{ start: number; end: number }>,
  preferredTrackName?: string,
): { tracks: TimelineTrackDef[]; trackId: string } {
  const visualTracks = tracks.filter((t) => t.kind === 'visual');
  const audioTracks = tracks.filter((t) => t.kind === 'audio');
  const topV = visualTracks[0]?.id ?? 'v2';
  const aboveIdx = aboveTrackId ? visualTracks.findIndex((t) => t.id === aboveTrackId) : -1;

  // Candidate tracks strictly above `aboveTrackId` (lower index = higher in stack), bottom-to-top
  const searchPool =
    aboveIdx > 0
      ? visualTracks.slice(0, aboveIdx).reverse()
      : aboveIdx === 0
        ? []
        : [...visualTracks].reverse();

  for (const cand of searchPool) {
    const blockers = getVisualBlockingIntervalsOnTrack(
      cand.id,
      mediaClips,
      overlayClips,
      topV,
    );
    const hits = spans.some((sp) =>
      blockers.some((b) => intervalsOverlap(sp.start, sp.end, b.start, b.end)),
    );
    if (!hits) {
      return { tracks, trackId: cand.id };
    }
  }

  const nextNum = visualTracks.length + 1;
  const newId = `v-${crypto.randomUUID().slice(0, 4)}`;
  const newTrack: TimelineTrackDef = {
    id: newId,
    kind: 'visual',
    name: preferredTrackName || `Visual ${nextNum}`,
  };
  return {
    tracks: [newTrack, ...visualTracks, ...audioTracks],
    trackId: newId,
  };
}

/**
 * Moves or drops an overlay / caption `Clip` onto `targetTrackId`, strictly enforcing 1 track = 1 layer
 * by avoiding stacking over existing media or overlay items on that track.
 */
export function applyOverlayClipPlacementOrMove(opts: {
  overlayClips: Clip[];
  mediaClips: TimelineMediaClip[];
  tracks: TimelineTrackDef[];
  movingClip: Clip;
  desiredStart: number;
  desiredEnd: number;
  targetTrackId: string;
  allowCreateTrackOnOverlap?: boolean;
}): { tracks: TimelineTrackDef[]; clips: Clip[]; placedClip: Clip } {
  const visualTracks = opts.tracks.filter((t) => t.kind === 'visual');
  const audioTracks = opts.tracks.filter((t) => t.kind === 'audio');
  const topV = visualTracks[0]?.id ?? 'v2';
  const safeTrackId = visualTracks.some((t) => t.id === opts.targetTrackId)
    ? opts.targetTrackId
    : opts.movingClip.trackId ?? topV;

  const start = Math.max(0, Number(opts.desiredStart.toFixed(3)));
  const dur = Math.max(0.25, opts.desiredEnd - opts.desiredStart);
  const end = Number((start + dur).toFixed(3));

  const blockers = getVisualBlockingIntervalsOnTrack(
    safeTrackId,
    opts.mediaClips,
    opts.overlayClips,
    topV,
    undefined,
    opts.movingClip.id,
  );
  const overlaps = blockers.some((b) => intervalsOverlap(start, end, b.start, b.end));

  if (!overlaps || !opts.allowCreateTrackOnOverlap) {
    const placedClip: Clip = { ...opts.movingClip, trackId: safeTrackId, start, end };
    return {
      tracks: opts.tracks,
      clips: opts.overlayClips.map((c) => (c.id === opts.movingClip.id ? placedClip : c)),
      placedClip,
    };
  }

  const nextNum = visualTracks.length + 1;
  const newId = `v-${crypto.randomUUID().slice(0, 4)}`;
  const newTrack: TimelineTrackDef = {
    id: newId,
    kind: 'visual',
    name: `Visual ${nextNum}`,
  };
  const nextTracks = [newTrack, ...visualTracks, ...audioTracks];
  const placedClip: Clip = { ...opts.movingClip, trackId: newId, start, end };
  return {
    tracks: nextTracks,
    clips: opts.overlayClips.map((c) => (c.id === opts.movingClip.id ? placedClip : c)),
    placedClip,
  };
}

/**
 * Ensures zero two active visual elements (`TimelineMediaClip` or overlay `Clip`) share overlapping
 * intervals on the same visual track — 1 track strictly equals 1 layer.
 */
export function resolveVisualTrackOverlaps(
  tracks: TimelineTrackDef[],
  mediaClips: TimelineMediaClip[],
  overlayClips: Clip[],
): { tracks: TimelineTrackDef[]; clips: Clip[] } {
  let curTracks = [...tracks];
  const topV = getTopVisualTrackId(curTracks);

  // Check quickly if any visual track actually has an overlap before mutating anything
  const visualTrackIds = new Set(curTracks.filter((t) => t.kind === 'visual').map((t) => t.id));
  const acceptedSpans = new Map<string, Array<{ start: number; end: number }>>();
  for (const tid of visualTrackIds) {
    acceptedSpans.set(
      tid,
      mediaClips
        .filter((m) => m.kind !== 'audio' && m.trackId === tid)
        .map((m) => ({ start: m.timelineStart, end: getMediaClipEnd(m) })),
    );
  }

  // Keep captions grouped first, then other overlays in chronological order
  const orderedIndices = overlayClips
    .map((clip, index) => ({ clip, index }))
    .sort((a, b) => {
      const aCap = a.clip.track === 'caption' ? 0 : 1;
      const bCap = b.clip.track === 'caption' ? 0 : 1;
      if (aCap !== bCap) return aCap - bCap;
      return a.clip.start - b.clip.start || a.index - b.index;
    });

  const nextClips = [...overlayClips];
  const resolvedSoFar: Clip[] = [];
  for (const { clip, index } of orderedIndices) {
    if (clip.status === 'rejected') continue;
    const desiredTrackId =
      clip.trackId && visualTrackIds.has(clip.trackId) ? clip.trackId : topV;
    const existing = acceptedSpans.get(desiredTrackId) ?? [];
    const hits = existing.some((b) => intervalsOverlap(clip.start, clip.end, b.start, b.end));

    if (!hits) {
      existing.push({ start: clip.start, end: clip.end });
      acceptedSpans.set(desiredTrackId, existing);
      const updated = clip.trackId !== desiredTrackId ? { ...clip, trackId: desiredTrackId } : clip;
      nextClips[index] = updated;
      resolvedSoFar.push(updated);
      continue;
    }

    // Collides inside `desiredTrackId` -> move to a free visual track above or create one cleanly
    const res = findOrCreateFreeVisualTrackAbove(
      curTracks,
      mediaClips,
      resolvedSoFar,
      desiredTrackId,
      [{ start: clip.start, end: clip.end }],
    );
    curTracks = res.tracks;
    visualTrackIds.add(res.trackId);
    const list = acceptedSpans.get(res.trackId) ?? [];
    list.push({ start: clip.start, end: clip.end });
    acceptedSpans.set(res.trackId, list);
    const updated = { ...clip, trackId: res.trackId };
    nextClips[index] = updated;
    resolvedSoFar.push(updated);
  }

  return { tracks: curTracks, clips: nextClips };
}
