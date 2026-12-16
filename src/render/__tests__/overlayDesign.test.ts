import { describe, expect, it } from 'vitest';
import { createDefaultProject } from '../../lib/defaults';
import { renderFrame } from '../renderFrame';
import {
  OVERLAY_STYLE_ORDER,
  getDesignDefaults,
  resolveOverlayDesign,
} from '../overlayDesign';
import { emphasisSplitIndex, keyWordOf } from '../templates/editorialOverlay';
import type {
  Clip,
  OverlayBackground,
  OverlayDesignStyle,
  OverlayLayout,
} from '../../types/project';

function recordingCtx() {
  const ops: string[] = [];
  const gradient = { addColorStop: () => undefined };
  const ctx = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: () => ops.push('save'),
    restore: () => ops.push('restore'),
    clearRect: () => undefined,
    fillRect: (...a: number[]) => ops.push(`fillRect:${a.map((n) => n.toFixed(0)).join(',')}`),
    fillText: (t: string) => ops.push(`fillText:${t}`),
    measureText: (t: string) => ({ width: t.length * 10 }),
    createLinearGradient: () => {
      ops.push('linearGradient');
      return gradient;
    },
    createRadialGradient: () => gradient,
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    arcTo: () => undefined,
    arc: () => undefined,
    quadraticCurveTo: () => undefined,
    bezierCurveTo: () => undefined,
    ellipse: () => undefined,
    rotate: () => undefined,
    setLineDash: () => undefined,
    strokeText: () => undefined,
    rect: () => undefined,
    closePath: () => undefined,
    fill: () => undefined,
    stroke: () => undefined,
    translate: () => undefined,
    scale: () => undefined,
    clip: () => undefined,
    drawImage: () => ops.push('drawImage'),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, ops };
}

function scriptureClip(style: OverlayDesignStyle, layout: OverlayLayout, background?: OverlayBackground): Clip {
  return {
    id: `s-${style}-${layout}`,
    track: 'scripture',
    start: 0,
    end: 10,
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
        manualText: 'For God so loved the world, that he gave his only begotten Son',
        versesList: [],
        mismatchScore: 0,
        wordSync: false,
        misattribution: null,
        namedWithoutReading: false,
        blendMode: 'source-over',
        trackingAmplitude: 10,
        layout,
        design: { style, background },
      },
    },
  };
}

function quoteClip(style: OverlayDesignStyle, layout: OverlayLayout): Clip {
  return {
    id: `q-${style}-${layout}`,
    track: 'punchline',
    start: 0,
    end: 10,
    status: 'accepted',
    confidence: 1,
    source: 'manual',
    warnings: [],
    payload: {
      type: 'punchline',
      data: {
        displayText: 'Every child of God has a base.',
        score: 5,
        star: true,
        variant: 'large-centered',
        placement: layout,
        startWord: 0,
        endWord: 0,
        blendMode: 'source-over',
        trackingAmplitude: 10,
        design: { style },
      },
    },
  };
}

describe('Editorial scripture and quote designs', () => {
  for (const style of OVERLAY_STYLE_ORDER) {
    for (const layout of ['fullscreen', 'lower-third'] as const) {
      for (const [w, h] of [
        [1920, 1080],
        [1080, 1920],
      ]) {
        it(`draws ${style} ${layout} scripture and quote at ${w}x${h}`, () => {
          for (const clip of [scriptureClip(style, layout), quoteClip(style, layout)]) {
            const project = createDefaultProject('Design');
            project.clipRange = { start: 0, end: 20 };
            project.clips.push(clip);
            const a = recordingCtx();
            const b = recordingCtx();
            renderFrame(a.ctx, 4, project, { width: w, height: h, aspectRatio: w > h ? '16:9' : '9:16' });
            renderFrame(b.ctx, 4, project, { width: w, height: h, aspectRatio: w > h ? '16:9' : '9:16' });
            expect(a.ops).toEqual(b.ops);
            const words = clip.payload.type === 'scripture' ? ['loved', 'Son'] : ['child', 'base.'];
            for (const word of words) {
              expect(a.ops.some((op) => op === `fillText:${word}`)).toBe(true);
            }
          }
        });
      }
    }
  }

  it('never paints a gradient unless one is chosen', () => {
    const project = createDefaultProject('No gradients');
    project.clipRange = { start: 0, end: 20 };
    project.clips.push(scriptureClip('ember', 'fullscreen'));
    const plain = recordingCtx();
    renderFrame(plain.ctx, 4, project, { width: 1920, height: 1080, aspectRatio: '16:9' });
    expect(plain.ops.includes('linearGradient')).toBe(false);

    project.clips = [
      scriptureClip('ember', 'fullscreen', { kind: 'gradient', gradientFrom: '#112233', gradientTo: '#445566' }),
    ];
    const withGradient = recordingCtx();
    renderFrame(withGradient.ctx, 4, project, { width: 1920, height: 1080, aspectRatio: '16:9' });
    expect(withGradient.ops.includes('linearGradient')).toBe(true);
  });

  it('draws image backgrounds from the media library and falls back to colour when missing', () => {
    const project = createDefaultProject('Image bg');
    project.clipRange = { start: 0, end: 20 };
    project.clips.push(scriptureClip('poster', 'fullscreen', { kind: 'image', mediaBlobRef: 'img-1', dim: 0.3 }));
    const missing = recordingCtx();
    renderFrame(missing.ctx, 4, project, { width: 1920, height: 1080, aspectRatio: '16:9' });
    expect(missing.ops.includes('drawImage')).toBe(false);

    const present = recordingCtx();
    renderFrame(present.ctx, 4, project, {
      width: 1920,
      height: 1080,
      aspectRatio: '16:9',
      mediaAssets: { 'img-1': { kind: 'image', source: {} as CanvasImageSource, width: 1280, height: 720 } },
    });
    expect(present.ops.includes('drawImage')).toBe(true);
  });

  it('lets a clip override the project default style, colour and background', () => {
    // Style and colour come from the project theme; the family keeps layout and background
    const defaults = getDesignDefaults('quote', {
      themePack: 'poster',
      themeColor: '#123456',
      quoteDesign: { style: 'lecture', layout: 'lower-third', background: { kind: 'none' } },
    });
    const inherited = resolveOverlayDesign(defaults, undefined, undefined);
    expect(inherited).toMatchObject({ style: 'poster', layout: 'lower-third', color: '#123456' });
    expect(inherited.background.kind).toBe('none');

    const switched = resolveOverlayDesign(defaults, { style: 'ember' }, 'fullscreen');
    expect(switched.style).toBe('ember');
    expect(switched.layout).toBe('fullscreen');
    expect(switched.color).toBe('#E4553B'); // the new style's own colour, not the default's

    const custom = resolveOverlayDesign(defaults, { background: { kind: 'color', color: '#FFFFFF' } }, undefined);
    expect(custom.background).toEqual({ kind: 'color', color: '#FFFFFF' });
  });

  it('splits emphasis at a natural break and picks a key word', () => {
    const tokens = 'For God so loved the world, that he gave his only begotten Son'.split(' ');
    expect(tokens[emphasisSplitIndex(tokens)]).toBe('that');
    expect(keyWordOf('Every child of God has a base.')).toBe('EVERY');
  });
});
