import type { CardTextField, TitlePayload } from '../../types/project';
import type { Canvas2DContext, FrameContext, OverlayTemplate } from '../types';
import { clipEnvelope } from '../easing';
import { getDesignDefaults, resolveOverlayDesign } from '../overlayDesign';
import { drawTitlePack } from './packTitle';

/** 'intro-full' is the full-screen layout; anything else sits over the video. */
export function titleLayout(props: Pick<TitlePayload, 'variant'>) {
  return props.variant === 'intro-full' ? ('fullscreen' as const) : ('lower-third' as const);
}

/**
 * Sermon title card. The look comes from the theme pack (project default, or the clip's own override),
 * full screen or lower third — see packTitle.ts for the designs.
 */
export const titleTemplate: OverlayTemplate<TitlePayload> = {
  id: 'title-pack',
  type: 'title',
  name: 'Sermon Title',
  defaultParams: {
    title: 'Back to Base',
    subtitle: 'Message Title',
    churchName: 'Champions Turf International',
    variant: 'intro-full',
    blendMode: 'source-over',
    trackingAmplitude: 18,
  },
  draw(ctx: Canvas2DContext, t: number, duration: number, props: TitlePayload, frame: FrameContext) {
    const { alpha, inProgress, outProgress } = clipEnvelope(t, duration, props.animInSec ?? 0.6, props.animOutSec ?? 0.45);
    if (alpha <= 0.005) return;
    const design = resolveOverlayDesign(frame.titleDesign ?? getDesignDefaults('title'), props.design, titleLayout(props));
    const projectSpeaker = props.speakerName?.trim() || frame.speakerName?.trim() || '';
    // A hidden slot is drawn as empty text, which every theme leaves out
    const hidden = new Set(props.hiddenFields ?? []);
    const show = (field: CardTextField, value: string) => (hidden.has(field) ? '' : value);
    const speakerName = show('speaker', projectSpeaker);
    drawTitlePack(
      ctx,
      frame,
      design,
      {
        title: props.title?.trim() || frame.sermonTitle?.trim() || 'Sermon',
        subtitle: show('subtitle', props.subtitle?.trim() ?? ''),
        churchName: show('church', props.churchName?.trim() || frame.brand.churchName || ''),
        details: show('details', props.details?.trim() ?? ''),
        speakerName,
        avatar: { photoRef: frame.speakerPhotoBlobRef, name: projectSpeaker || 'Speaker' },
      },
      { t, alpha, inP: inProgress, outP: outProgress, now: frame.currentTimeSec, textDelay: Math.max(0, props.textDelaySec ?? 0) },
    );
  },
};
