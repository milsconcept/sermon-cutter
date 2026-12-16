import type { Project } from '../types/project';
import { getActiveCutIntervals, getKeptSegments } from '../lib/timeMap';

export interface TimeRange {
  start: number;
  end: number;
}

export interface KeptSegment {
  /** Timeline seconds */
  sourceStart: number;
  sourceEnd: number;
  /** Output (edited) seconds */
  editedStart: number;
  editedEnd: number;
}

/**
 * Timeline projects keep cuts and the In/Out range in timeline seconds (that is how the timeline
 * draws them). Returns the parts of the timeline that make it into the export: inside In/Out,
 * outside every applied cut. An unset or out-of-bounds In/Out falls back to the whole timeline.
 */
export function getTimelineKeptSegments(project: Project, timelineDuration: number): KeptSegment[] {
  const total = Math.max(0, timelineDuration);
  const range = project.clipRange ?? { start: 0, end: 0 };
  let start = Math.min(Math.max(0, range.start || 0), total);
  let end = range.end > 0 ? Math.min(range.end, total) : total;
  if (end <= start + 0.1) {
    start = 0;
    end = total;
  }
  return getKeptSegments(project.cuts ?? [], { start, end });
}

/** The Out point if it's set and inside the timeline, else the timeline end. */
export function getTimelinePlaybackEnd(project: Project, timelineDuration: number): number {
  const r = project.clipRange;
  if (r && r.end > (r.start || 0) + 0.1 && r.end < timelineDuration) return r.end;
  return timelineDuration;
}

/**
 * Timeline ranges the preview should play from `fromSec` up to `toSec`, skipping applied cuts
 * (the red areas) when `skipCuts` is on.
 */
export function getTimelinePlaybackRanges(
  project: Project,
  fromSec: number,
  toSec: number,
  skipCuts: boolean,
): TimeRange[] {
  if (toSec <= fromSec + 0.001) return [];
  if (!skipCuts) return [{ start: fromSec, end: toSec }];
  const cuts = getActiveCutIntervals(project.cuts ?? [], { start: 0, end: Number.MAX_SAFE_INTEGER })
    .filter((c) => c.end > fromSec && c.start < toSec);
  const out: TimeRange[] = [];
  let cursor = fromSec;
  for (const c of cuts) {
    if (c.start > cursor + 0.001) out.push({ start: cursor, end: c.start });
    cursor = Math.max(cursor, c.end);
  }
  if (cursor < toSec - 0.001) out.push({ start: cursor, end: toSec });
  return out;
}

/** The applied cut containing `sec`, if any. */
export function findActiveCutAt(project: Project, sec: number): TimeRange | null {
  for (const c of project.cuts ?? []) {
    if (c.applied && sec >= c.start && sec < c.end - 0.001) {
      // Follow touching/overlapping cuts to the true end
      let end = c.end;
      let grew = true;
      while (grew) {
        grew = false;
        for (const d of project.cuts ?? []) {
          if (d.applied && d.start <= end + 0.001 && d.end > end) {
            end = d.end;
            grew = true;
          }
        }
      }
      return { start: c.start, end };
    }
  }
  return null;
}

/**
 * Maps output time to timeline time. Fastest when called with increasing times (the export loop),
 * but correct for any order.
 */
export function createEditedToTimelineMapper(segments: KeptSegment[]): (editedSec: number) => number {
  let idx = 0;
  return (editedSec: number) => {
    if (segments.length === 0) return 0;
    if (idx >= segments.length || editedSec < segments[idx].editedStart) idx = 0;
    while (idx < segments.length - 1 && editedSec >= segments[idx].editedEnd) idx++;
    const seg = segments[idx];
    const t = seg.sourceStart + Math.max(0, editedSec - seg.editedStart);
    return Math.min(seg.sourceEnd, t);
  };
}

type MixRange = (
  startSec: number,
  endSec: number,
) => Promise<{ left: Float32Array; right: Float32Array }>;

export interface SplicedAudioWindowOptions {
  /** Equal-power crossfade across every join, like the single-track export (default 120 ms) */
  crossfadeSec?: number;
  /** Fade-out at the very end (default 1.5 s) */
  endFadeSec?: number;
  /**
   * Timeline ranges closer together than this are mixed in one call instead of several, so
   * many small cuts don't mean many decodes (default 20 s).
   */
  mergeGapSec?: number;
}

/**
 * Builds output samples [firstSample, firstSample + count) of the spliced audio: kept timeline
 * ranges played back to back, crossfaded at each join. Works one window at a time so the whole
 * mix never has to sit in memory.
 */
export async function buildSplicedAudioWindow(
  segments: KeptSegment[],
  sampleRate: number,
  firstSample: number,
  count: number,
  totalSamples: number,
  mixRange: MixRange,
  options: SplicedAudioWindowOptions = {},
): Promise<{ left: Float32Array; right: Float32Array }> {
  const outL = new Float32Array(Math.max(0, count));
  const outR = new Float32Array(Math.max(0, count));
  if (count <= 0 || segments.length === 0) return { left: outL, right: outR };

  const half = Math.floor(Math.round((options.crossfadeSec ?? 0.12) * sampleRate) / 2);
  const winEnd = firstSample + count;
  const last = segments.length - 1;

  // Which part of each segment lands in this window, and which timeline seconds that needs
  const parts: Array<{ seg: number; a: number; b: number; srcStart: number; srcEnd: number }> = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const eStart = Math.round(seg.editedStart * sampleRate);
    const eEnd = Math.round(seg.editedEnd * sampleRate);
    const a = Math.max(firstSample, eStart - (i > 0 ? half : 0));
    const b = Math.min(winEnd, eEnd + (i < last ? half : 0));
    if (b <= a) continue;
    const srcStart = seg.sourceStart + (a - eStart) / sampleRate;
    parts.push({ seg: i, a, b, srcStart, srcEnd: srcStart + (b - a) / sampleRate });
  }
  if (parts.length === 0) return { left: outL, right: outR };

  // Group nearby timeline ranges into shared mix calls
  const mergeGap = options.mergeGapSec ?? 20;
  const groups: Array<{ start: number; end: number; parts: typeof parts }> = [];
  for (const p of parts) {
    const g = groups.at(-1);
    if (g && p.srcStart - g.end <= mergeGap && p.srcStart >= g.start) {
      g.end = Math.max(g.end, p.srcEnd);
      g.parts.push(p);
    } else {
      groups.push({ start: p.srcStart, end: p.srcEnd, parts: [p] });
    }
  }

  for (const g of groups) {
    const mixStart = Math.max(0, g.start);
    const mixed = await mixRange(mixStart, Math.max(mixStart + 0.01, g.end));
    for (const p of g.parts) {
      const seg = segments[p.seg];
      const eStart = Math.round(seg.editedStart * sampleRate);
      const eEnd = Math.round(seg.editedEnd * sampleRate);
      const srcOffset = Math.round((p.srcStart - mixStart) * sampleRate);
      for (let n = p.a; n < p.b; n++) {
        let w = 1;
        if (p.seg > 0 && n < eStart + half) {
          const t = (n - (eStart - half)) / Math.max(1, 2 * half - 1);
          w *= Math.sin(Math.min(1, Math.max(0, t)) * Math.PI * 0.5);
        }
        if (p.seg < last && n >= eEnd - half) {
          const t = (n - (eEnd - half)) / Math.max(1, 2 * half - 1);
          w *= Math.cos(Math.min(1, Math.max(0, t)) * Math.PI * 0.5);
        }
        const j = srcOffset + (n - p.a);
        if (j < 0 || j >= mixed.left.length) continue;
        outL[n - firstSample] += mixed.left[j] * w;
        outR[n - firstSample] += (mixed.right[j] ?? mixed.left[j]) * w;
      }
    }
  }

  // Fade out at the end
  const fade = Math.min(totalSamples, Math.round((options.endFadeSec ?? 1.5) * sampleRate));
  const fadeStart = totalSamples - fade;
  if (fade > 0 && winEnd > fadeStart) {
    for (let n = Math.max(firstSample, fadeStart); n < winEnd; n++) {
      const p = (n - fadeStart) / Math.max(1, fade - 1);
      const gain = 0.5 * (1 + Math.cos(Math.PI * Math.min(1, p)));
      outL[n - firstSample] *= gain;
      outR[n - firstSample] *= gain;
    }
  }

  return { left: outL, right: outR };
}
