import type { Clip, OverlayDesignStyle, OverlayLayout } from '../types/project';
import { createDefaultProject } from './defaults';
import { renderFrame } from '../render/renderFrame';
import type { Canvas2DContext } from '../render/types';

/**
 * Still frames of sample cards, so a theme can be judged before it is applied
 * (used by the theme import dialog).
 */

export type PreviewCard = 'scripture' | 'quote' | 'title' | 'nowMinistering';

const base = (id: string, track: Clip['track']) => ({
  id,
  track,
  start: 0,
  end: 12,
  status: 'accepted' as const,
  confidence: 1,
  source: 'manual' as const,
  warnings: [],
});

export function sampleClip(card: PreviewCard, style: OverlayDesignStyle, layout: OverlayLayout): Clip {
  const design = { style };
  if (card === 'scripture') {
    return {
      ...base('preview-scripture', 'scripture'),
      payload: {
        type: 'scripture',
        data: {
          reference: 'John 3:16',
          book: 'John',
          chapter: 3,
          verseStart: 16,
          verseEnd: 16,
          version: 'KJV',
          namedAtWordIndex: null,
          namedAtTime: null,
          readSpans: [],
          callbacks: [],
          kind: 'read',
          textSource: 'manual',
          kjvText: '',
          spokenText: '',
          manualText: 'For God so loved the world, that he gave his only begotten Son',
          versesList: [],
          mismatchScore: 0,
          wordSync: false,
          misattribution: null,
          namedWithoutReading: false,
          blendMode: 'source-over',
          trackingAmplitude: 10,
          layout,
          design,
        },
      },
    } as Clip;
  }
  if (card === 'quote') {
    return {
      ...base('preview-quote', 'punchline'),
      payload: {
        type: 'punchline',
        data: {
          displayText: 'Grace will take you further than talent ever could.',
          score: 5,
          star: true,
          variant: 'large-centered',
          placement: layout,
          startWord: 0,
          endWord: 0,
          blendMode: 'source-over',
          trackingAmplitude: 10,
          design,
        },
      },
    } as Clip;
  }
  if (card === 'title') {
    return {
      ...base('preview-title', 'title'),
      payload: {
        type: 'title',
        data: {
          title: 'Back to Base',
          subtitle: 'Sunday service',
          churchName: 'Grace Chapel',
          details: 'Part 2',
          variant: layout === 'fullscreen' ? 'intro-full' : 'lower-third',
          blendMode: 'source-over',
          trackingAmplitude: 10,
          design,
        },
      },
    } as Clip;
  }
  return {
    ...base('preview-speaker', 'nowMinistering'),
    payload: {
      type: 'nowMinistering',
      data: {
        label: 'NOW MINISTERING',
        speakerName: 'Pastor Tunde Adebayo',
        role: 'Lead Pastor',
        variant: layout === 'fullscreen' ? 'card' : 'lower-third',
        photoMode: 'initials',
        blendMode: 'source-over',
        trackingAmplitude: 10,
        design,
      },
    },
  } as Clip;
}

/**
 * Draws one sample card, fully animated in (t = 6 s), at the canvas's size.
 * Lower thirds sit on a neutral stand-in for the sermon video.
 */
export function drawThemePreview(
  ctx: Canvas2DContext,
  width: number,
  height: number,
  style: OverlayDesignStyle,
  card: PreviewCard,
  layout: OverlayLayout,
): void {
  const project = createDefaultProject('Theme preview');
  project.clipRange = { start: 0, end: 20 };
  project.clips = [sampleClip(card, style, layout)];
  renderFrame(ctx, 6, project, { width, height, aspectRatio: width >= height ? '16:9' : '9:16' });
  if (layout === 'lower-third') {
    // Paint the "video" behind what was drawn
    ctx.save();
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#3A3F4B';
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
}
