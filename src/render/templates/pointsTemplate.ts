import type { PointsPayload } from '../../types/project';
import type { Canvas2DContext, FrameContext, OverlayTemplate } from '../types';
import { clipEnvelope } from '../easing';
import { getDesignDefaults, resolveOverlayDesign } from '../overlayDesign';
import { drawPointsPack } from './packPoints';

/**
 * Points checklist ("5 ways to be favoured by God and men"): heading first, each point appears
 * when it is spoken and the previous ones get ticked. Look comes from the theme pack.
 */
export const pointsTemplate: OverlayTemplate<PointsPayload> = {
  id: 'points-checklist',
  type: 'points',
  name: 'Points Checklist',
  defaultParams: {
    title: '3 keys to a fruitful life',
    items: [],
    blendMode: 'source-over',
    trackingAmplitude: 10,
  },
  draw(ctx: Canvas2DContext, t: number, duration: number, props: PointsPayload, frame: FrameContext) {
    const { alpha, inProgress, outProgress } = clipEnvelope(t, duration, props.animInSec ?? 0.5, props.animOutSec ?? 0.45);
    if (alpha <= 0.005) return;
    const design = resolveOverlayDesign(frame.pointsDesign ?? getDesignDefaults('points'), props.design, props.layout);
    const clipStart = frame.currentTimeSec - t;
    drawPointsPack(
      ctx,
      frame,
      design,
      {
        title: props.title?.trim() || 'Key points',
        items: props.items ?? [],
        tickPrevious: props.tickPrevious !== false,
        churchName: frame.brand.churchName || '',
        endSec: clipStart + duration,
      },
      { t, alpha, inP: inProgress, outP: outProgress, now: frame.currentTimeSec },
    );
  },
};
