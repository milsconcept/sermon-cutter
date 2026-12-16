import type { Clip, Project } from '../types/project';
import { getDesignDefaults, projectHasVideo } from '../render/overlayDesign';

interface TimeSpan {
  start: number;
  end: number;
}

function mergeBlockedSpans(spans: TimeSpan[], boundStart: number, boundEnd: number): TimeSpan[] {
  const clamped = spans
    .map((s) => ({
      start: Math.max(boundStart, s.start),
      end: Math.min(boundEnd, s.end),
    }))
    .filter((s) => s.end > s.start)
    .toSorted((a, b) => a.start - b.start);

  const merged: TimeSpan[] = [];
  for (const seg of clamped) {
    const prev = merged.at(-1);
    if (prev && seg.start <= prev.end + 0.05) {
      prev.end = Math.max(prev.end, seg.end);
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

/**
 * Section F Auto-Fill for Title and Now Ministering cards.
 * Audio only: covers every open span inside clipRange where there is NO active Scripture, B-Roll,
 * Punchline, Points, manual title/now-ministering card, or applied cut with alternating cards
 * (about 30s each). Captions, text and shapes don't block.
 * With video: one title near the start and one now-ministering card a little later, no repeats.
 * Enforces priority: SCRIPTURE > B-ROLL > PUNCHLINE > NOW MINISTERING > TITLE,
 * minimum clearance >= 0.5s from content overlays, and minimum duration >= 2.0s.
 */
export function runAutoFillSectionF(project: Project): Clip[] {
  const { clipRange, settings, meta, clips, cuts } = project;
  const startBase = clipRange.start;
  const endBase = clipRange.end;
  if (endBase - startBase < 4) return clips;

  const cfg = settings.autoFill;
  const minGap = Math.max(0.5, cfg.minGapSec);
  const minLen = Math.max(2.0, cfg.minClipSec);

  // Preserve all content tracks (scripture, punchline, broll) plus any manually edited title/nowMinistering
  const preserved = clips.filter(
    (c) =>
      c.source === 'manual' ||
      (c.track !== 'title' && c.track !== 'nowMinistering'),
  );

  // Content overlays create a minGap buffer; applied cuts block directly. Captions, text and shapes
  // sit alongside the cards (captions usually run the whole sermon), so they never block them.
  const blockedRaw: TimeSpan[] = [];
  for (const c of preserved) {
    if (c.status === 'rejected') continue;
    if (c.track === 'caption' || c.track === 'text' || c.track === 'shape') continue;
    blockedRaw.push({ start: c.start - minGap, end: c.end + minGap });
  }
  for (const cut of cuts) {
    if (!cut.applied) continue;
    blockedRaw.push({ start: cut.start, end: cut.end });
  }

  const blocked = mergeBlockedSpans(blockedRaw, startBase, endBase);

  // Compute complement free intervals inside [startBase, endBase]
  const freeSpans: TimeSpan[] = [];
  let cursor = startBase;
  for (const blk of blocked) {
    if (blk.start - cursor >= minLen) {
      freeSpans.push({ start: cursor, end: blk.start });
    }
    cursor = Math.max(cursor, blk.end);
  }
  if (endBase - cursor >= minLen) {
    freeSpans.push({ start: cursor, end: endBase });
  }

  const placedAuto: Clip[] = [];
  const targetTitleDur = cardDuration(cfg.titleDuration);
  const targetNmDur = cardDuration(cfg.nowMinisteringDuration);
  const hasVideo = projectHasVideo(project);
  const titleFull = getDesignDefaults('title', settings, hasVideo).layout === 'fullscreen';
  const nmFull = getDesignDefaults('nowMinistering', settings, hasVideo).layout === 'fullscreen';

  const pushTitle = (segStart: number, segEnd: number, isIntro: boolean) =>
    placedAuto.push({
          id: crypto.randomUUID(),
          track: 'title',
          start: segStart,
          end: segEnd,
          status: 'accepted',
          confidence: 1,
          source: 'auto',
          warnings: [],
          payload: {
            type: 'title',
            data: {
              title: meta.title || 'Untitled Message',
              subtitle: meta.brand.churchName,
              churchName: meta.brand.churchName,
              variant: isIntro || titleFull ? 'intro-full' : 'lower-third',
              blendMode: 'source-over',
              trackingAmplitude: settings.defaultTrackingAmplitude,
            },
          },
        });
  const pushNm = (segStart: number, segEnd: number) =>
    placedAuto.push({
          id: crypto.randomUUID(),
          track: 'nowMinistering',
          start: segStart,
          end: segEnd,
          status: 'accepted',
          confidence: 1,
          source: 'auto',
          warnings: [],
          payload: {
            type: 'nowMinistering',
            data: {
              speakerName: meta.speakerName || 'Guest Minister',
              label: 'NOW MINISTERING',
              variant: nmFull ? 'card' : 'lower-third',
              blendMode: 'source-over',
              trackingAmplitude: 10,
            },
          },
        });

  if (hasVideo) {
    // The preacher is on screen: introduce the message and the speaker once each, then get out of the way
    const placeOnce = (from: number, ideal: number): TimeSpan | null => {
      for (const span of freeSpans) {
        const s = Math.max(span.start, from);
        if (span.end - s < minLen) continue;
        return { start: Number(s.toFixed(3)), end: Number(Math.min(span.end, s + ideal).toFixed(3)) };
      }
      return null;
    };
    const title = placeOnce(startBase, VIDEO_CARD_SEC);
    if (title) pushTitle(title.start, title.end, title.start - startBase < 0.05);
    const nmFrom = (title?.end ?? startBase) + Math.max(0, cfg.nowMinisteringDelay ?? 8);
    const nm = placeOnce(nmFrom, VIDEO_CARD_SEC);
    if (nm) pushNm(nm.start, nm.end);
    return [...preserved, ...placedAuto].toSorted((a, b) => a.start - b.start);
  }

  // Audio only: the cards are the picture, so they alternate and cover every free stretch
  let useTitleNext = true;
  for (let spanIdx = 0; spanIdx < freeSpans.length; spanIdx++) {
    const span = freeSpans[spanIdx];
    let t = span.start;

    while (span.end - t >= minLen) {
      const remaining = span.end - t;
      const isIntro = spanIdx === 0 && t === span.start;
      const ideal = useTitleNext ? targetTitleDur : targetNmDur;
      // Consume the entire remaining window so no <minLen orphan gap stays behind
      const dur = remaining <= ideal + minLen ? remaining : ideal;

      const segEnd = Math.min(span.end, Number((t + dur).toFixed(3)));
      const segStart = Number(t.toFixed(3));
      if (segEnd - segStart < minLen) break;

      if (useTitleNext) pushTitle(segStart, segEnd, isIntro);
      else pushNm(segStart, segEnd);

      t = segEnd;
      useTitleNext = !useTitleNext;
    }
  }

  return [...preserved, ...placedAuto].toSorted((a, b) => a.start - b.start);
}

/** How long one title / now-ministering card stays up when the sermon is audio only. */
export const AUDIO_CARD_SEC = 30;
/** How long the one-off title and now-ministering cards stay up over video. */
export const VIDEO_CARD_SEC = 8;

function cardDuration(stored: number | undefined): number {
  // 6 and 7 were the old built-in defaults (cards flashed by); treat them as "not chosen"
  if (!stored || stored === 6 || stored === 7) return AUDIO_CARD_SEC;
  return Math.max(6, Math.min(90, stored));
}
