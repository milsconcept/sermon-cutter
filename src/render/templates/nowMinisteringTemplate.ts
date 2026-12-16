import type { CardTextField, NowMinisteringPayload } from '../../types/project';
import type { Canvas2DContext, FrameContext, OverlayTemplate } from '../types';
import { clipEnvelope } from '../easing';
import { getDesignDefaults, resolveOverlayDesign } from '../overlayDesign';
import { drawSpeakerPack } from './packSpeaker';

/** 'card' is the full-screen layout; anything else sits over the video. */
export function nowMinisteringLayout(props: Pick<NowMinisteringPayload, 'variant'>) {
  return props.variant === 'card' ? ('fullscreen' as const) : ('lower-third' as const);
}

/**
 * "Now ministering" speaker card with a profile picture (Media Library photo, a live crop of the
 * preacher, or initials). The look comes from the theme pack — see packSpeaker.ts.
 */
export const nowMinisteringTemplate: OverlayTemplate<NowMinisteringPayload> = {
  id: 'now-ministering-pack',
  type: 'nowMinistering',
  name: 'Now Ministering',
  defaultParams: {
    speakerName: 'Pastor Afolarin Odidiomo',
    label: 'Now Ministering',
    variant: 'card',
    blendMode: 'source-over',
    trackingAmplitude: 10,
  },
  draw(ctx: Canvas2DContext, t: number, duration: number, props: NowMinisteringPayload, frame: FrameContext) {
    const { alpha, inProgress, outProgress } = clipEnvelope(t, duration, props.animInSec ?? 0.55, props.animOutSec ?? 0.42);
    if (alpha <= 0.005) return;
    const design = resolveOverlayDesign(
      frame.nowMinisteringDesign ?? getDesignDefaults('nowMinistering'),
      props.design,
      nowMinisteringLayout(props),
    );
    const name = props.speakerName?.trim() || frame.speakerName?.trim() || 'Guest Minister';
    // A hidden slot is drawn as empty text, which every theme leaves out
    const hidden = new Set(props.hiddenFields ?? []);
    const show = (field: CardTextField, value: string) => (hidden.has(field) ? '' : value);
    drawSpeakerPack(
      ctx,
      frame,
      design,
      {
        name,
        label: show('label', props.label?.trim() || 'Now Ministering'),
        role: show('role', props.role?.trim() ?? ''),
        churchName: show('church', props.churchName?.trim() || frame.brand.churchName || ''),
        details: show('details', props.details?.trim() ?? ''),
        avatar: {
          photoRef: props.photoBlobRef ?? frame.speakerPhotoBlobRef,
          mode: props.photoMode ?? 'auto',
          name,
        },
      },
      { t, alpha, inP: inProgress, outP: outProgress, now: frame.currentTimeSec, textDelay: Math.max(0, props.textDelaySec ?? 0) },
    );
  },
};
