import { describe, expect, it } from 'vitest';
import { createDefaultProject } from '../defaults';
import { applyOverlayDesignToAll, countApplyTargets } from '../applyOverlayDesign';
import { getDesignDefaults, projectHasVideo, resolveOverlayDesign } from '../../render/overlayDesign';
import type { Clip, PunchlinePayload, ScripturePayload } from '../../types/project';

function scripture(id: string, extra: Partial<ScripturePayload> = {}): Clip {
  return {
    id,
    track: 'scripture',
    start: 0,
    end: 5,
    status: 'accepted',
    confidence: 1,
    source: 'manual',
    warnings: [],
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
        manualText: 'For God so loved the world',
        versesList: [],
        mismatchScore: 0,
        wordSync: false,
        misattribution: null,
        namedWithoutReading: false,
        blendMode: 'source-over',
        trackingAmplitude: 10,
        ...extra,
      },
    },
  };
}

function quote(id: string, extra: Partial<PunchlinePayload> = {}): Clip {
  return {
    id,
    track: 'punchline',
    start: 0,
    end: 5,
    status: 'accepted',
    confidence: 1,
    source: 'manual',
    warnings: [],
    payload: {
      type: 'punchline',
      data: {
        displayText: 'Grace is enough.',
        score: 5,
        star: true,
        variant: 'large-centered',
        placement: 'fullscreen',
        startWord: 0,
        endWord: 0,
        blendMode: 'source-over',
        trackingAmplitude: 10,
        ...extra,
      },
    },
  };
}

const sData = (c: Clip) => (c.payload.type === 'scripture' ? c.payload.data : null)!;
const qData = (c: Clip) => (c.payload.type === 'punchline' ? c.payload.data : null)!;

describe('apply scripture/quote design to all', () => {
  it('copies one scripture look to the others and keeps locked ones as they were', () => {
    const p = createDefaultProject('Apply');
    const lockedBefore = scripture('locked', {
      designLocked: true,
      design: { style: 'poster' },
    });
    p.clips = [
      scripture('src', {
        layout: 'fullscreen',
        design: { style: 'ember', color: '#112233', background: { kind: 'gradient', gradientFrom: '#000000' } },
      }),
      scripture('a', { design: { style: 'lecture' } }),
      scripture('b', { styleTheme: 'polarity-flip' }),
      lockedBefore,
      quote('q'),
    ];
    const lockedLookBefore = resolveOverlayDesign(
      getDesignDefaults('scripture', p.settings, projectHasVideo(p)),
      sData(lockedBefore).design,
      sData(lockedBefore).layout,
    );

    expect(countApplyTargets(p, 'src')).toEqual({ targets: 2, locked: 1 });
    const { project: next, changed } = applyOverlayDesignToAll(p, 'src');
    // 2 other scriptures + the quote, which follows the new project theme (style + colour)
    expect(changed).toBe(3);
    expect(next.settings.themePack).toBe('ember');
    expect(next.settings.themeColor).toBe('#112233');

    const defaults = getDesignDefaults('scripture', next.settings, projectHasVideo(next));
    expect(defaults).toMatchObject({ style: 'ember', layout: 'fullscreen', color: '#112233' });
    expect(defaults.background.kind).toBe('gradient');

    for (const id of ['src', 'a', 'b']) {
      const d = sData(next.clips.find((c) => c.id === id)!);
      expect(d.design).toBeUndefined();
      expect(d.layout).toBeUndefined();
      expect(d.styleTheme).toBeUndefined();
      expect(resolveOverlayDesign(defaults, d.design, d.layout)).toMatchObject({ style: 'ember', layout: 'fullscreen' });
    }

    const locked = sData(next.clips.find((c) => c.id === 'locked')!);
    expect(resolveOverlayDesign(defaults, locked.design, locked.layout)).toEqual(lockedLookBefore);

    // The quote clip and its layout/background defaults are untouched (it follows the theme)
    expect(next.clips.find((c) => c.id === 'q')).toEqual(p.clips.find((c) => c.id === 'q'));
    expect(next.settings.quoteDesign).toEqual(p.settings.quoteDesign);
  });

  it('applies a quote placement and polarity-flip look to the other quotes', () => {
    const p = createDefaultProject('Quotes');
    p.clips = [
      quote('src', { variant: 'polarity-flip', placement: 'lower-third' }),
      quote('a'),
      quote('b', { design: { style: 'poster' } }),
    ];
    const { project: next, changed } = applyOverlayDesignToAll(p, 'src');
    expect(changed).toBe(2);
    for (const c of next.clips) {
      expect(qData(c)).toMatchObject({ variant: 'polarity-flip', placement: 'lower-third' });
      expect(qData(c).design).toBeUndefined();
    }
  });
});

describe('auto layout follows the media', () => {
  it('uses lower third for video sermons and full screen for audio-only', () => {
    const audioOnly = createDefaultProject('Audio');
    expect(projectHasVideo(audioOnly)).toBe(false);
    expect(getDesignDefaults('scripture', audioOnly.settings, false).layout).toBe('fullscreen');
    expect(getDesignDefaults('quote', audioOnly.settings, false).layout).toBe('fullscreen');

    const video = createDefaultProject('Video');
    video.meta.speakerMedia = { blobRef: 'speaker-x', mediaType: 'video', name: 'sermon.mp4' };
    expect(projectHasVideo(video)).toBe(true);
    expect(getDesignDefaults('scripture', video.settings, true).layout).toBe('lower-third');
    expect(getDesignDefaults('quote', video.settings, true).layout).toBe('lower-third');
  });

  it('respects a layout picked explicitly in settings', () => {
    const settings = {
      scriptureDesign: {
        style: 'ember' as const,
        layout: 'fullscreen' as const,
        autoLayout: false,
        background: { kind: 'color' as const },
      },
    };
    expect(getDesignDefaults('scripture', settings, true).layout).toBe('fullscreen');
  });
});
