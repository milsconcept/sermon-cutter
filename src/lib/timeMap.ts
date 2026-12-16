import type { Cut } from '../types/project';

export interface TimeInterval {
  start: number;
  end: number;
}

/**
 * Merges active (applied) cuts clipped to the active clipRange and sorted ascending.
 */
export function getActiveCutIntervals(
  cuts: Cut[],
  clipRange: TimeInterval,
): TimeInterval[] {
  const rangeStart = Math.max(0, clipRange.start);
  const rangeEnd = Math.max(rangeStart, clipRange.end);

  const clamped = cuts
    .filter((c) => c.applied && c.end > rangeStart && c.start < rangeEnd)
    .map((c) => ({
      start: Math.max(rangeStart, c.start),
      end: Math.min(rangeEnd, c.end),
    }))
    .filter((c) => c.end > c.start + 0.001)
    .toSorted((a, b) => a.start - b.start);

  const merged: TimeInterval[] = [];
  for (const interval of clamped) {
    const prev = merged.at(-1);
    if (prev && interval.start <= prev.end + 0.001) {
      prev.end = Math.max(prev.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}

/**
 * Returns non-cut kept segments inside clipRange, each annotated with its edited start time.
 */
export function getKeptSegments(
  cuts: Cut[],
  clipRange: TimeInterval,
): Array<{ sourceStart: number; sourceEnd: number; editedStart: number; editedEnd: number }> {
  const rangeStart = Math.max(0, clipRange.start);
  const rangeEnd = Math.max(rangeStart, clipRange.end);
  const activeCuts = getActiveCutIntervals(cuts, { start: rangeStart, end: rangeEnd });

  const segments: Array<{
    sourceStart: number;
    sourceEnd: number;
    editedStart: number;
    editedEnd: number;
  }> = [];

  let cursor = rangeStart;
  let editedCursor = 0;

  for (const cut of activeCuts) {
    if (cut.start > cursor) {
      const len = cut.start - cursor;
      segments.push({
        sourceStart: cursor,
        sourceEnd: cut.start,
        editedStart: editedCursor,
        editedEnd: editedCursor + len,
      });
      editedCursor += len;
    }
    cursor = Math.max(cursor, cut.end);
  }

  if (cursor < rangeEnd) {
    const len = rangeEnd - cursor;
    segments.push({
      sourceStart: cursor,
      sourceEnd: rangeEnd,
      editedStart: editedCursor,
      editedEnd: editedCursor + len,
    });
  }

  return segments;
}

export function getEditedDuration(cuts: Cut[], clipRange: TimeInterval): number {
  const segments = getKeptSegments(cuts, clipRange);
  const last = segments.at(-1);
  return last ? last.editedEnd : 0;
}

/**
 * Converts a source-audio timestamp to edited-timeline seconds (relative to clipRange.start with cuts removed).
 * Returns null if the source time falls strictly inside an applied cut or outside clipRange.
 */
export function sourceToEditedTime(
  sourceSec: number,
  cuts: Cut[],
  clipRange: TimeInterval,
): number | null {
  if (sourceSec < clipRange.start - 1e-6 || sourceSec > clipRange.end + 1e-6) {
    return null;
  }
  const segments = getKeptSegments(cuts, clipRange);
  for (const seg of segments) {
    if (sourceSec >= seg.sourceStart - 1e-6 && sourceSec <= seg.sourceEnd + 1e-6) {
      const clamped = Math.min(seg.sourceEnd, Math.max(seg.sourceStart, sourceSec));
      return seg.editedStart + (clamped - seg.sourceStart);
    }
  }
  return null;
}

/**
 * Converts an edited-timeline timestamp (0..editedDuration) back to source-audio seconds.
 */
export function editedToSourceTime(
  editedSec: number,
  cuts: Cut[],
  clipRange: TimeInterval,
): number {
  const segments = getKeptSegments(cuts, clipRange);
  if (segments.length === 0) return clipRange.start;
  if (editedSec <= 0) return segments[0].sourceStart;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const isLast = i === segments.length - 1;
    if (isLast ? editedSec <= seg.editedEnd + 1e-6 : editedSec < seg.editedEnd - 1e-6) {
      return seg.sourceStart + Math.max(0, editedSec - seg.editedStart);
    }
  }
  return segments[segments.length - 1].sourceEnd;
}

/**
 * Converts a source-audio duration interval inside a clip into active (non-cut) edited duration.
 */
export function getActiveDurationBetween(
  startSource: number,
  endSource: number,
  cuts: Cut[],
  clipRange: TimeInterval,
): number {
  if (endSource <= startSource) return 0;
  const segments = getKeptSegments(cuts, clipRange);
  let total = 0;
  for (const seg of segments) {
    const overlapStart = Math.max(startSource, seg.sourceStart);
    const overlapEnd = Math.min(endSource, seg.sourceEnd);
    if (overlapEnd > overlapStart) total += overlapEnd - overlapStart;
  }
  return total;
}

export function formatTimecode(sec: number, showTenths = false): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);

  const hh = String(hours);
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  const base = hours > 0 ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`;
  return showTenths ? `${base}.${tenths}` : base;
}

export function formatSrtTimestamp(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function parseTimecodeInput(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(':').map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}
