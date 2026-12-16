import type {
  Clip,
  Project,
  TimelineMediaClip,
  TranscriptLine,
  WordToken,
} from '../types/project';
import { groupWordsIntoLines } from './srtParser';
import { getMediaClipEnd } from './videoTimeline';

export interface EffectiveTranscriptResult {
  words: WordToken[];
  lines: TranscriptLine[];
  syncedFromTimeline: boolean;
}

function getRawWordsForMediaClip(
  project: Project,
  mc: TimelineMediaClip,
): WordToken[] {
  const mediaItem = project.mediaLibrary?.find((m) => m.id === mc.mediaId);
  if (mediaItem?.transcript?.words?.length) {
    return mediaItem.transcript.words;
  }
  const trAsset = project.transcripts?.find((t) => t.linkedMediaId === mc.mediaId);
  return trAsset?.words ?? [];
}

function extractWordsFromCaptionClip(clip: Clip): WordToken[] {
  if (clip.track !== 'caption' || clip.payload.type !== 'caption') return [];
  const data = clip.payload.data;
  if (data.wordItems && data.wordItems.length > 0) {
    return data.wordItems.map((wi, idx) => ({
      index: idx,
      start: Number(wi.start.toFixed(3)),
      end: Number(Math.max(wi.start + 0.05, wi.end).toFixed(3)),
      text: wi.word,
      clean: wi.word.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase() || wi.word.toLowerCase(),
    }));
  }
  if (data.words && data.words.length > 0) {
    return data.words.filter((w) => w.end >= clip.start - 0.05 && w.start <= clip.end + 0.05);
  }
  const tokens = data.text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const dur = Math.max(0.2, clip.end - clip.start);
  return tokens.map((text, idx) => {
    const start = Number((clip.start + (idx / tokens.length) * dur).toFixed(3));
    const end = Number((clip.start + ((idx + 1) / tokens.length) * dur).toFixed(3));
    return {
      index: idx,
      start,
      end,
      text,
      clean: text.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase() || text.toLowerCase(),
    };
  });
}

function mapMediaClipWordsToTimeline(
  mc: TimelineMediaClip,
  rawWords: WordToken[],
): WordToken[] {
  const speed = mc.speed && mc.speed > 0 ? mc.speed : 1;
  const clipEnd = getMediaClipEnd(mc);
  const out: WordToken[] = [];
  for (const w of rawWords) {
    if (w.end < mc.sourceStart + 0.02 || w.start > mc.sourceEnd - 0.02) continue;
    const clampedSrcStart = Math.max(mc.sourceStart, w.start);
    const clampedSrcEnd = Math.min(mc.sourceEnd, Math.max(clampedSrcStart + 0.04, w.end));
    const tlStart = Number(
      Math.max(
        mc.timelineStart,
        mc.timelineStart + (clampedSrcStart - mc.sourceStart) / speed,
      ).toFixed(3),
    );
    const tlEnd = Number(
      Math.min(
        clipEnd,
        Math.max(tlStart + 0.05, mc.timelineStart + (clampedSrcEnd - mc.sourceStart) / speed),
      ).toFixed(3),
    );
    out.push({
      index: out.length,
      start: tlStart,
      end: tlEnd,
      text: w.text,
      clean: w.clean,
    });
  }
  return out;
}

/**
 * Synthesizes a unified timeline-aligned transcript across all active caption overlays
 * and all placed transcribed media clips (respecting timeline positions, splits, trims, and deletions).
 * Preserves per-asset source transcripts untouched on `mediaLibrary`.
 */
export function buildEffectiveTimelineTranscript(
  project: Project,
): EffectiveTranscriptResult {
  const mediaClips = project.mediaClips ?? [];
  const captionClips = project.clips.filter(
    (c) => c.track === 'caption' && c.status !== 'rejected' && c.payload.type === 'caption',
  );

  // Deduplicate linked V+A media pairs by linkGroupId so one spoken performance isn't emitted twice
  const seenLinkGroups = new Set<string>();
  const dedupedSpeechMedia: TimelineMediaClip[] = [];
  const orderedMedia = [...mediaClips].sort((a, b) => {
    const rank = (k: TimelineMediaClip['kind']) =>
      k === 'video' || k === 'subproject' ? 0 : k === 'audio' ? 1 : 2;
    return rank(a.kind) - rank(b.kind) || a.timelineStart - b.timelineStart;
  });

  for (const mc of orderedMedia) {
    if (mc.kind !== 'video' && mc.kind !== 'audio' && mc.kind !== 'subproject') continue;
    if (mc.linkGroupId) {
      if (seenLinkGroups.has(mc.linkGroupId)) continue;
      seenLinkGroups.add(mc.linkGroupId);
    }
    if (getRawWordsForMediaClip(project, mc).length > 0) {
      dedupedSpeechMedia.push(mc);
    }
  }

  if (captionClips.length === 0 && dedupedSpeechMedia.length === 0) {
    return {
      words: project.words,
      lines: project.lines,
      syncedFromTimeline: false,
    };
  }

  // Track which mediaClips (and linked peers) are already represented by timeline captions
  const coveredMediaIds = new Set<string>();
  for (const c of captionClips) {
    if (!c.linkedMediaClipId) continue;
    coveredMediaIds.add(c.linkedMediaClipId);
    const owner = mediaClips.find((m) => m.id === c.linkedMediaClipId);
    if (owner?.linkGroupId) {
      for (const peer of mediaClips) {
        if (peer.linkGroupId === owner.linkGroupId) coveredMediaIds.add(peer.id);
      }
    }
  }

  const combined: WordToken[] = [];
  for (const cap of captionClips) {
    combined.push(...extractWordsFromCaptionClip(cap));
  }

  for (const mc of dedupedSpeechMedia) {
    if (coveredMediaIds.has(mc.id)) continue;
    const raw = getRawWordsForMediaClip(project, mc);
    combined.push(...mapMediaClipWordsToTimeline(mc, raw));
  }

  // When unlinked manual/auto captions exist alongside a standalone project transcript on main range,
  // avoid returning empty if all captions are cleared — fallback to project.words cleanly.
  if (combined.length === 0) {
    return {
      words: project.words,
      lines: project.lines,
      syncedFromTimeline: false,
    };
  }

  combined.sort((a, b) => a.start - b.start || a.end - b.end);

  const deduped: WordToken[] = [];
  for (const w of combined) {
    const prev = deduped[deduped.length - 1];
    if (
      prev &&
      prev.clean === w.clean &&
      Math.abs(prev.start - w.start) < 0.04 &&
      Math.abs(prev.end - w.end) < 0.08
    ) {
      continue;
    }
    deduped.push({ ...w, index: deduped.length });
  }

  return {
    words: deduped,
    lines: groupWordsIntoLines(deduped),
    syncedFromTimeline: true,
  };
}
