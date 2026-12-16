import { describe, expect, it } from 'vitest';
import { createDefaultProject } from '../../lib/defaults';
import { renderFrame } from '../renderFrame';
import { OVERLAY_STYLE_ORDER, getDesignDefaults, resolveOverlayDesign } from '../overlayDesign';
import { itemStates } from '../templates/packPoints';
import { applyOverlayDesignToAll, applyThemePackToProject, readClipDesign } from '../../lib/applyOverlayDesign';
import { buildDetectedPointsClips, detectSermonPoints } from '../../lib/points';
import type { Clip, OverlayDesignStyle, OverlayLayout, WordToken } from '../../types/project';

/** A 2D context that records text and image draws and quietly accepts every other call. */
function recordingCtx() {
  const ops: string[] = [];
  const gradient = { addColorStop: () => undefined };
  const base: Record<string | symbol, unknown> = {
    canvas: undefined,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    filter: 'none',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    fillText: (t: string) => ops.push(`fillText:${t}`),
    strokeText: (t: string) => ops.push(`strokeText:${t}`),
    measureText: (t: string) => ({ width: t.length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    createLinearGradient: () => {
      ops.push('linearGradient');
      return gradient;
    },
    createRadialGradient: () => gradient,
    createPattern: () => null,
    getLineDash: () => [],
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    drawImage: () => ops.push('drawImage'),
  };
  const ctx = new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return typeof prop === 'string' ? () => undefined : undefined;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, ops };
}

const texts = (ops: string[]) =>
  ops
    .filter((op) => op.startsWith('fillText:') || op.startsWith('strokeText:'))
    .map((op) => op.slice(op.indexOf(':') + 1).toLowerCase())
    .join(' | ');

function baseClip(id: string, track: Clip['track']): Omit<Clip, 'payload'> {
  return { id, track, start: 0, end: 10, status: 'accepted', confidence: 1, source: 'manual', warnings: [] };
}

function titleClip(style: OverlayDesignStyle, layout: OverlayLayout): Clip {
  return {
    ...baseClip(`t-${style}-${layout}`, 'title'),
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
        design: { style },
      },
    },
  };
}

function speakerClip(style: OverlayDesignStyle, layout: OverlayLayout): Clip {
  return {
    ...baseClip(`n-${style}-${layout}`, 'nowMinistering'),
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
        design: { style },
      },
    },
  };
}

function pointsClip(style: OverlayDesignStyle | undefined, layout: OverlayLayout | undefined): Clip {
  return {
    ...baseClip(`p-${style}-${layout}`, 'points'),
    end: 20,
    payload: {
      type: 'points',
      data: {
        title: '5 ways to be favoured by God and men',
        items: [
          { text: 'Walk in humility', atSec: 1 },
          { text: 'Honour those over you', atSec: 3 },
          { text: 'Serve with gladness', atSec: 6 },
        ],
        layout,
        tickPrevious: true,
        blendMode: 'source-over',
        trackingAmplitude: 10,
        design: style ? { style } : undefined,
      },
    },
  };
}

function render(clip: Clip, t: number, w = 1920, h = 1080) {
  const project = createDefaultProject('Packs');
  project.clipRange = { start: 0, end: 30 };
  project.clips.push(clip);
  const rec = recordingCtx();
  renderFrame(rec.ctx, t, project, { width: w, height: h, aspectRatio: w > h ? '16:9' : '9:16' });
  return rec.ops;
}

describe('Theme packs: titles, now ministering and points', () => {
  for (const style of OVERLAY_STYLE_ORDER) {
    for (const layout of ['fullscreen', 'lower-third'] as const) {
      for (const [w, h] of [
        [1920, 1080],
        [1080, 1920],
      ]) {
        it(`draws ${style} ${layout} at ${w}x${h}`, () => {
          const title = render(titleClip(style, layout), 4, w, h);
          expect(render(titleClip(style, layout), 4, w, h)).toEqual(title); // deterministic
          expect(texts(title)).toMatch(/base/);

          const speaker = render(speakerClip(style, layout), 4, w, h);
          expect(texts(speaker)).toMatch(/adebayo/);

          const points = render(pointsClip(style, layout), 4, w, h);
          const p = texts(points);
          expect(p).toMatch(/favoured/);
          expect(p).toMatch(/humility|honour/);
          // The third point is only said at 6s
          expect(p).not.toMatch(/gladness/);
          expect(texts(render(pointsClip(style, layout), 7, w, h))).toMatch(/gladness/);
        });
      }
    }
  }

  // Every card text slot can be filled with anything, or hidden so nothing of it is drawn
  for (const style of OVERLAY_STYLE_ORDER) {
    for (const layout of ['fullscreen', 'lower-third'] as const) {
      for (const [w, h] of [
        [1920, 1080],
        [1080, 1920],
      ]) {
        it(`${style} ${layout} ${w}x${h}: custom fields show once, hidden fields never`, () => {
          const count = (all: string, s: string) => all.split(s).length - 1;
          const speaker = speakerClip(style, layout);
          const title = titleClip(style, layout);
          if (speaker.payload.type !== 'nowMinistering' || title.payload.type !== 'title') throw new Error('bad clip');
          Object.assign(speaker.payload.data, { label: 'Overcomers Live', churchName: 'Hope Hall', details: 'Night One' });
          Object.assign(title.payload.data, { speakerName: 'Ada Obi', details: 'Night One' });

          const shown = texts(render(speaker, 6, w, h));
          expect(shown).toMatch(/adebayo/);
          // The label is never repeated (it used to appear in several places)
          expect(count(shown, 'overcomers live')).toBeLessThanOrEqual(1);
          expect(count(shown, 'hope hall')).toBeLessThanOrEqual(1);
          expect(shown).not.toMatch(/now ministering/);

          speaker.payload.data.hiddenFields = ['label', 'role', 'church', 'details'];
          const hidden = texts(render(speaker, 6, w, h));
          expect(hidden).toMatch(/adebayo/);
          expect(hidden).not.toMatch(/overcomers|hope hall|night one|lead pastor|now ministering/);

          title.payload.data.hiddenFields = ['subtitle', 'church', 'details', 'speaker'];
          const t = texts(render(title, 6, w, h));
          expect(t).toMatch(/base/);
          expect(t).not.toMatch(/sunday service|grace chapel|night one|ada obi|watch the message/);
        });
      }
    }
  }

  it('reveals each point when spoken and ticks the previous one', () => {
    const c = {
      title: 'x',
      items: [
        { text: 'One', atSec: 1 },
        { text: 'Two', atSec: 3 },
        { text: 'Three', atSec: 6 },
      ],
      tickPrevious: true,
      churchName: '',
      endSec: 20,
    };
    const early = itemStates(c, 2);
    expect(early.map((s) => s.show > 0)).toEqual([true, false, false]);
    expect(early.every((s) => s.tick === 0)).toBe(true);

    const mid = itemStates(c, 4);
    expect(mid.map((s) => s.show > 0)).toEqual([true, true, false]);
    expect(mid[0].tick).toBe(1);
    expect(mid[1].tick).toBe(0);

    // The last point is ticked just before the clip ends
    const end = itemStates(c, 19.8);
    expect(end.every((s) => s.tick > 0)).toBe(true);

    expect(itemStates({ ...c, tickPrevious: false }, 10).every((s) => s.tick === 0)).toBe(true);
  });

  it('follows the project default when a points clip has no design of its own', () => {
    const project = createDefaultProject('Defaults');
    const d = getDesignDefaults('points', project.settings, false);
    expect(d.layout).toBe('fullscreen'); // audio-only project
    const clip = pointsClip(undefined, undefined);
    const view = readClipDesign(clip)!;
    expect(resolveOverlayDesign(d, view.design, view.layout).style).toBe(d.style);
  });
});

describe('Theme pack and apply-to-all', () => {
  it('applies one pack to every family, keeping layouts, image backgrounds and locked clips', () => {
    const p = createDefaultProject('Pack');
    const locked = titleClip('ember', 'fullscreen');
    if (locked.payload.type === 'title') locked.payload.data.designLocked = true;
    const withImage = speakerClip('lecture', 'lower-third');
    if (withImage.payload.type === 'nowMinistering') {
      withImage.payload.data.design = { style: 'lecture', background: { kind: 'image', mediaBlobRef: 'img-9' } };
    }
    p.clips = [titleClip('poster', 'lower-third'), locked, withImage, pointsClip('widget', 'fullscreen')];

    const { project: next, changed } = applyThemePackToProject(p, 'glass');
    expect(changed).toBe(3);
    expect(next.settings.themePack).toBe('glass');
    for (const fam of ['title', 'nowMinistering', 'scripture', 'quote', 'points'] as const) {
      expect(getDesignDefaults(fam, next.settings, false).style).toBe('glass');
    }

    const [t0, t1, n0, p0] = next.clips;
    // Unlocked title keeps its lower third and follows the pack
    const v0 = readClipDesign(t0)!;
    expect(v0.layout).toBe('lower-third');
    expect(resolveOverlayDesign(getDesignDefaults('title', next.settings), v0.design, v0.layout).style).toBe('glass');
    // Locked title is frozen as ember
    const v1 = readClipDesign(t1)!;
    expect(resolveOverlayDesign(getDesignDefaults('title', next.settings), v1.design, v1.layout).style).toBe('ember');
    // Now ministering keeps its image background
    expect(readClipDesign(n0)!.design?.background).toEqual({ kind: 'image', mediaBlobRef: 'img-9' });
    // Points keep full screen
    expect(readClipDesign(p0)!.layout).toBe('fullscreen');
  });

  it('applies a title look to the other titles', () => {
    const p = createDefaultProject('Titles');
    p.clips = [titleClip('broadcast', 'lower-third'), { ...titleClip('ember', 'fullscreen'), id: 'other' }];
    const { project: next, changed } = applyOverlayDesignToAll(p, p.clips[0].id);
    expect(changed).toBe(1);
    const d = getDesignDefaults('title', next.settings, false);
    expect(d).toMatchObject({ style: 'broadcast', layout: 'lower-third' });
    const other = next.clips.find((c) => c.id === 'other')!;
    expect(other.payload.type === 'title' && other.payload.data.variant).toBe('lower-third');
    expect(readClipDesign(other)!.design).toBeUndefined();
  });
});

function wordsOf(text: string, gap = 0.4): WordToken[] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((t, index) => ({
      index,
      text: t,
      clean: t.toLowerCase().replace(/[^a-z0-9']/g, ''),
      start: index * gap,
      end: index * gap + gap * 0.8,
    }));
}

describe('Sermon points detection', () => {
  it('finds an announced list and times each point', () => {
    const words = wordsOf(
      'Church, today I want to show you five ways to be favoured by God and men. ' +
        'Number one, walk in humility before the Lord. He resists the proud. ' +
        'Number two is that you must honour those over you. ' +
        'Thirdly, serve with gladness every single day. Amen.',
    );
    const found = detectSermonPoints(words);
    expect(found).toHaveLength(1);
    expect(found[0].title).toBe('5 ways to be favoured by God and men');
    expect(found[0].items.map((i) => i.text)).toEqual([
      'Walk in humility before the Lord',
      'You must honour those over you',
      'Serve with gladness every single day',
    ]);
    const at = found[0].items.map((i) => i.atSec);
    expect(at[0]).toBeLessThan(at[1]);
    expect(at[1]).toBeLessThan(at[2]);
    expect(found[0].startSec).toBeLessThan(at[0]);
    expect(found[0].endSec).toBeGreaterThan(at[2] + 10);
  });

  it('ignores ordinary counting that is not a list', () => {
    const words = wordsOf('I have two children and the first time I prayed was at number ten Downing street.');
    expect(detectSermonPoints(words)).toHaveLength(0);
  });

  it('builds suggested points clips that follow the project look', () => {
    const p = createDefaultProject('Detect');
    const words = wordsOf('Three keys to joy. Firstly, pray. Secondly, give thanks always. Thirdly, rejoice in hope.');
    const clips = buildDetectedPointsClips(p, words);
    expect(clips).toHaveLength(1);
    expect(clips[0].status).toBe('suggested');
    expect(clips[0].payload.type).toBe('points');
    if (clips[0].payload.type === 'points') {
      expect(clips[0].payload.data.items).toHaveLength(3);
      expect(clips[0].payload.data.layout).toBeUndefined();
      expect(clips[0].payload.data.design).toBeUndefined();
    }
  });
});
