import type { Project } from '../types/project';
import { decodeAudioRangeForExport } from '../lib/audioEngine';
import { getEditedDuration } from '../lib/timeMap';
import {
  getBaseMediaDuration,
  getNormalizedSourceClips,
  hasCustomMultiTrackMediaClips,
  hasCustomSourceVideoSequence,
  mapSourceClipsToTimeline,
} from '../lib/videoTimeline';
import { loadMediaBlob } from '../lib/storage';
import { spliceAudioWithCrossfades } from './audioSplicer';
import { mixTimelineAudioTracksToPcm } from './multiTrackAudio';
import { spliceOrderedSegmentsFromPcm } from './reelExporter';
import { TimeStretchStream, clampOutputSpeed, type StereoPcm } from './timeStretch';
import {
  buildSplicedAudioWindow,
  createEditedToTimelineMapper,
  getTimelineKeptSegments,
  type KeptSegment,
} from './timelineCutMap';

/** How the export walks the project: which mode it is in and how long the edit runs. */
export interface EditedTimelinePlan {
  multiTrack: boolean;
  customSeq: boolean;
  srcClips: ReturnType<typeof getNormalizedSourceClips>;
  keptSegments: KeptSegment[];
  toTimelineSec: (editedSec: number) => number;
  /** Seconds of edited output at normal speed */
  editedDuration: number;
}

export function planEditedTimeline(project: Project): EditedTimelinePlan {
  const multiTrack = hasCustomMultiTrackMediaClips(project);
  const customSeq = !multiTrack && hasCustomSourceVideoSequence(project);
  const srcClips = customSeq ? getNormalizedSourceClips(project) : [];
  // Timeline projects: only what's inside In/Out and not cut makes it into the file
  const keptSegments = multiTrack ? getTimelineKeptSegments(project, getBaseMediaDuration(project)) : [];
  const toTimelineSec = createEditedToTimelineMapper(keptSegments);
  const editedDuration = multiTrack
    ? Math.max(0.5, keptSegments.at(-1)?.editedEnd ?? getBaseMediaDuration(project))
    : customSeq
      ? Math.max(0.5, mapSourceClipsToTimeline(srcClips).totalDuration)
      : Math.max(0.5, getEditedDuration(project.cuts, project.clipRange));
  return { multiTrack, customSeq, srcClips, keptSegments, toTimelineSec, editedDuration };
}

function sliceOrPad(a: Float32Array, start: number, count: number): Float32Array {
  const out = new Float32Array(Math.max(0, count));
  if (start >= a.length || count <= 0) return out;
  const from = Math.max(0, start);
  out.set(a.subarray(from, Math.min(a.length, start + count)), from - start);
  return out;
}

export interface EditedAudioSource {
  sampleRate: number;
  /** Output samples at the chosen speed */
  totalSamples: number;
  /**
   * The next `count` samples of the final audio. Call in order from the start: sped-up audio is
   * produced as a stream.
   */
  next: (count: number) => Promise<StereoPcm>;
}

/**
 * The audio exactly as the export hears it: inside In/Out, cuts removed and crossfaded, every
 * audio track mixed with its volume, fades and audio effects, then sped up or slowed down
 * (pitch kept) when an output speed is set.
 */
export async function createEditedAudioSource(
  project: Project,
  audioBlob: Blob | null,
  sampleRate: number,
  speedRaw: number = 1,
  plan: EditedTimelinePlan = planEditedTimeline(project),
): Promise<EditedAudioSource> {
  const { multiTrack, customSeq, srcClips, keptSegments, editedDuration } = plan;
  const speed = clampOutputSpeed(speedRaw);
  const inputSamples = Math.ceil(editedDuration * sampleRate);

  let readInput: (first: number, count: number) => Promise<StereoPcm>;

  if (multiTrack) {
    const blobCache = new Map<string, Promise<Blob | null>>();
    const resolveBlob = (mediaId: string) => {
      let p = blobCache.get(mediaId);
      if (!p) {
        p = (async () => {
          const item = project.mediaLibrary?.find((m) => m.id === mediaId);
          const ref = item?.audioBlobRef || item?.blobRef;
          if (ref) {
            const rec = await loadMediaBlob(ref);
            if (rec) return rec.blob;
          }
          return audioBlob;
        })();
        blobCache.set(mediaId, p);
      }
      return p;
    };
    readInput = async (first, count) => {
      const end = Math.min(inputSamples, first + count);
      if (end <= first) return { left: new Float32Array(count), right: new Float32Array(count) };
      if (keptSegments.length > 0) {
        const spliced = await buildSplicedAudioWindow(
          keptSegments,
          sampleRate,
          first,
          end - first,
          inputSamples,
          (s, e) => mixTimelineAudioTracksToPcm(project, s, e, sampleRate, resolveBlob),
        );
        return { left: sliceOrPad(spliced.left, 0, count), right: sliceOrPad(spliced.right, 0, count) };
      }
      const mixed = await mixTimelineAudioTracksToPcm(project, first / sampleRate, end / sampleRate, sampleRate, resolveBlob);
      return { left: sliceOrPad(mixed.left, 0, count), right: sliceOrPad(mixed.right, 0, count) };
    };
  } else if (audioBlob) {
    // Older single-track projects: decode once
    let L: Float32Array;
    let R: Float32Array;
    if (customSeq && srcClips.length > 0) {
      const minSrc = Math.min(...srcClips.map((c) => c.start));
      const maxSrc = Math.max(...srcClips.map((c) => c.end));
      const raw = await decodeAudioRangeForExport(audioBlob, minSrc, maxSrc, sampleRate);
      const spliced = spliceOrderedSegmentsFromPcm(
        raw.left,
        raw.right,
        minSrc,
        sampleRate,
        srcClips.map((c) => ({
          id: c.id,
          role: 'build' as const,
          sourceStart: c.start,
          sourceEnd: c.end,
          quoteText: '',
          transitionIn: c.transitionIn,
        })),
      );
      L = spliced.left;
      R = spliced.right;
    } else {
      const raw = await decodeAudioRangeForExport(audioBlob, project.clipRange.start, project.clipRange.end, sampleRate);
      const spliced = spliceAudioWithCrossfades(raw.left, raw.right, sampleRate, project.cuts, project.clipRange);
      L = spliced.left;
      R = spliced.right;
    }
    readInput = async (first, count) => ({
      left: sliceOrPad(L, first, Math.min(count, Math.max(0, inputSamples - first))),
      right: sliceOrPad(R, first, Math.min(count, Math.max(0, inputSamples - first))),
    });
  } else {
    readInput = async (_first, count) => ({ left: new Float32Array(count), right: new Float32Array(count) });
  }

  if (Math.abs(speed - 1) < 0.001) {
    let cursor = 0;
    return {
      sampleRate,
      totalSamples: inputSamples,
      next: async (count) => {
        const got = await readInput(cursor, count);
        cursor += count;
        return { left: sliceOrPad(got.left, 0, count), right: sliceOrPad(got.right, 0, count) };
      },
    };
  }

  const stream = new TimeStretchStream(readInput, inputSamples, speed);
  return { sampleRate, totalSamples: stream.outputLength, next: (count) => stream.next(count) };
}
