import type { BrollPayload } from '../../types/project';
import type { Canvas2DContext, FrameContext, OverlayTemplate } from '../types';
import { clamp, easeInOutQuart, easeOutCubic } from '../easing';
import { drawCoverMedia } from '../textEffects';

/**
 * B-roll slot. Draws the footage the user dropped in (per storyline beat, or one for the whole slot).
 * With no footage yet it draws nothing, so the speaker stays on screen: the slot only marks where
 * B-roll is needed and what it should be about.
 */
export const brollTemplate: OverlayTemplate<BrollPayload> = {
  id: 'broll-slot',
  type: 'broll',
  name: 'B-Roll Slot',
  defaultParams: {
    summary: 'Story illustration slot',
    storyType: 'personal',
    brollNeeded: true,
    optional: false,
    shots: [],
    transition: 'crossfade',
    startWord: 0,
    endWord: 0,
  },
  draw(
    ctx: Canvas2DContext,
    t: number,
    duration: number,
    props: BrollPayload,
    frame: FrameContext,
  ) {
    const { width, height, currentTimeSec, mediaAssets, transparentOnly, includeBrollInTransparent } = frame;
    if (transparentOnly && !includeBrollInTransparent) return;

    const activeShot = props.shots.find(
      (sh) => currentTimeSec >= sh.start && currentTimeSec <= sh.end,
    );
    const mediaRef = activeShot?.mediaBlobRef ?? props.mediaBlobRef;
    const asset = mediaRef ? mediaAssets[mediaRef] : undefined;
    if (!asset) return;

    const TRANS_DUR = Math.min(0.42, duration * 0.24);
    const inP = clamp(t / TRANS_DUR);
    const outP = duration - t < TRANS_DUR ? clamp((duration - t) / TRANS_DUR) : 1;
    const transAlpha = easeOutCubic(inP) * easeOutCubic(outP);
    if (transAlpha <= 0.005) return;

    ctx.save();
    ctx.globalAlpha = transAlpha;
    if (props.transition === 'push' && inP < 1) {
      ctx.translate((1 - easeInOutQuart(inP)) * width * 0.14, 0);
    }
    const zoom = 1 + 0.05 * clamp(t / Math.max(1, duration));
    drawCoverMedia(ctx, asset.source, asset.width, asset.height, 0, 0, width, height, zoom);
    ctx.restore();
  },
};
