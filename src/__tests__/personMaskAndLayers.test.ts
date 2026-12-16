import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderFrame } from '../render/renderFrame';
import { createDefaultProject } from '../lib/defaults';
import type { Canvas2DContext, ResolvedMediaAsset } from '../render/types';
import type { Clip, MediaLibraryItem, Project, TimelineMediaClip } from '../types/project';
import { createDefaultMaskConfig } from '../vision/trackingMath';
import { putCachedAutoHumanMask } from '../vision/maskCache';
import { personMatteCacheKey } from '../vision/personMatteCache';
import {
  boxFromConfidence,
  composeBoxedPeopleMatte,
  composePersonMatte,
  computePersonCropRegion,
  cropBoxToFrame,
  frameBoxToCrop,
  interpolatePersonTrack,
  PersonTracker,
  selectPersonAtPoint,
  selectPersonInstance,
  trackPersonThroughFrames,
  type NormBoxLike,
  type PersonInstance,
} from '../vision/personIsolation';

// ---------------------------------------------------------------------------
// Recording 2D context: logs drawImage / scale / fillText per context
// ---------------------------------------------------------------------------
interface LogEntry {
  ctx: string;
  op: 'drawImage' | 'scale' | 'fillText';
  arg: unknown;
  comp?: string;
}

function makeRecordingCtx(id: string, log: LogEntry[], canvas?: HTMLCanvasElement) {
  const state: Record<string | symbol, unknown> = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    filter: 'none',
    fillStyle: '#000',
    strokeStyle: '#000',
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'top',
    lineWidth: 1,
    canvas,
  };
  return new Proxy(state, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'symbol') return undefined;
      switch (prop) {
        case 'drawImage':
          return (src: unknown) =>
            log.push({ ctx: id, op: 'drawImage', arg: src, comp: String(target.globalCompositeOperation) });
        case 'scale':
          return (x: number, y: number) => log.push({ ctx: id, op: 'scale', arg: [x, y] });
        case 'fillText':
          return (text: string) => log.push({ ctx: id, op: 'fillText', arg: text });
        case 'measureText':
          return (text: string) => ({ width: String(text).length * 10 });
        case 'createLinearGradient':
        case 'createRadialGradient':
        case 'createPattern':
          return () => ({ addColorStop: () => undefined });
        case 'getImageData':
        case 'createImageData':
          return (...a: number[]) => {
            const w = a.length >= 4 ? a[2] : a[0];
            const h = a.length >= 4 ? a[3] : a[1];
            return { data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h };
          };
        default:
          return () => undefined;
      }
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  }) as unknown as Canvas2DContext;
}

/** Gives every offscreen canvas its own recording context (jsdom has no canvas backend). */
function mockOffscreenCanvases(log: LogEntry[]) {
  const ctxByCanvas = new WeakMap<HTMLCanvasElement, Canvas2DContext>();
  let n = 0;
  return vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(function (this: HTMLCanvasElement) {
      let c = ctxByCanvas.get(this);
      if (!c) {
        c = makeRecordingCtx(`offscreen-${n++}`, log, this);
        ctxByCanvas.set(this, c);
      }
      return c;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext);
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Project helpers
// ---------------------------------------------------------------------------
function libItem(id: string, blobRef: string, kind: 'image' | 'video' = 'image'): MediaLibraryItem {
  return {
    id,
    kind,
    name: `${id}.png`,
    blobRef,
    mimeType: kind === 'image' ? 'image/png' : 'video/mp4',
    fileSize: 100,
    durationSec: 10,
    width: 1920,
    height: 1080,
    addedAt: 0,
  };
}

function mediaClip(id: string, trackId: string, mediaId: string, extra: Partial<TimelineMediaClip> = {}): TimelineMediaClip {
  return {
    id,
    trackId,
    kind: 'image',
    mediaId,
    name: id,
    timelineStart: 0,
    sourceStart: 0,
    sourceEnd: 5,
    mediaDurationSec: 5,
    ...extra,
  };
}

function asset(tag: string): ResolvedMediaAsset {
  return { kind: 'image', source: { tag } as unknown as HTMLImageElement, width: 1920, height: 1080 };
}

function threeLayerProject(): { project: Project; assets: Record<string, ResolvedMediaAsset> } {
  const project = createDefaultProject('Layers');
  if (project.settings.overlayVisibility) project.settings.overlayVisibility.churchWatermark = false;
  project.tracks = [
    { id: 'v3', kind: 'visual', name: 'Visual 3' },
    { id: 'v2', kind: 'visual', name: 'Visual 2' },
    { id: 'v1', kind: 'visual', name: 'Visual 1' },
    { id: 'a1', kind: 'audio', name: 'Audio 1', volume: 1 },
  ];
  project.mediaLibrary = [libItem('m-bottom', 'b-bottom'), libItem('m-mid', 'b-mid'), libItem('m-top', 'b-top')];
  project.mediaClips = [
    mediaClip('c-bottom', 'v1', 'm-bottom'),
    mediaClip('c-mid', 'v2', 'm-mid'),
    mediaClip('c-top', 'v3', 'm-top'),
  ];
  const assets = { 'b-bottom': asset('bottom'), 'b-mid': asset('mid'), 'b-top': asset('top') };
  return { project, assets };
}

function drawnTags(log: LogEntry[], ctxId = 'main'): string[] {
  return log
    .filter((e) => e.ctx === ctxId && e.op === 'drawImage')
    .map((e) => (e.arg as { tag?: string })?.tag)
    .filter((t): t is string => Boolean(t));
}

// ---------------------------------------------------------------------------
// Track layering
// ---------------------------------------------------------------------------
describe('Timeline visual tracks composite like layers (upper covers lower)', () => {
  it('draws the bottom track first and the top track last', () => {
    const { project, assets } = threeLayerProject();
    const log: LogEntry[] = [];
    const ctx = makeRecordingCtx('main', log);
    renderFrame(ctx, 1, project, { width: 1280, height: 720, aspectRatio: '16:9', mediaAssets: assets });
    expect(drawnTags(log)).toEqual(['bottom', 'mid', 'top']);
  });

  it('follows the track order when tracks are reordered, and skips hidden tracks', () => {
    const { project, assets } = threeLayerProject();
    project.tracks = [
      { id: 'v1', kind: 'visual', name: 'Visual 1' },
      { id: 'v3', kind: 'visual', name: 'Visual 3', hidden: true },
      { id: 'v2', kind: 'visual', name: 'Visual 2' },
      { id: 'a1', kind: 'audio', name: 'Audio 1', volume: 1 },
    ];
    const log: LogEntry[] = [];
    renderFrame(makeRecordingCtx('main', log), 1, project, {
      width: 1280,
      height: 720,
      aspectRatio: '16:9',
      mediaAssets: assets,
    });
    // v2 is now the lowest, v1 the highest; hidden v3 never draws.
    expect(drawnTags(log)).toEqual(['mid', 'bottom']);
  });

  it('draws overlays on a lower track underneath media on an upper track', () => {
    const { project, assets } = threeLayerProject();
    project.mediaClips = [mediaClip('c-top', 'v3', 'm-top')];
    const lowerText: Clip = {
      id: 'punch-low',
      track: 'punchline',
      trackId: 'v1',
      start: 0,
      end: 4,
      status: 'accepted',
      confidence: 1,
      source: 'manual',
      warnings: [],
      payload: {
        type: 'punchline',
        data: {
          displayText: 'Grace Wins',
          score: 0.9,
          star: false,
          variant: 'large-centered',
          placement: 'lower-third',
          startWord: 0,
          endWord: 1,
          blendMode: 'source-over',
          trackingAmplitude: 1,
        },
      },
    };
    project.clips = [lowerText];
    const log: LogEntry[] = [];
    renderFrame(makeRecordingCtx('main', log), 1, project, {
      width: 1280,
      height: 720,
      aspectRatio: '16:9',
      mediaAssets: assets,
    });
    const mainOps = log.filter((e) => e.ctx === 'main');
    const topIdx = mainOps.findIndex((e) => e.op === 'drawImage' && (e.arg as { tag?: string })?.tag === 'top');
    const textIdxs = mainOps.map((e, i) => (e.op === 'fillText' ? i : -1)).filter((i) => i >= 0);
    expect(topIdx).toBeGreaterThan(-1);
    expect(textIdxs.length).toBeGreaterThan(0);
    expect(Math.max(...textIdxs)).toBeLessThan(topIdx);
  });

  it('keeps an upper clip at its own position/scale while its transition plays', () => {
    const { project, assets } = threeLayerProject();
    project.mediaClips = [
      mediaClip('c-bottom', 'v1', 'm-bottom'),
      mediaClip('c-top', 'v3', 'm-top', {
        scale: 0.5,
        posX: 0.2,
        transitionIn: { type: 'crossfade', durationSec: 1 },
      }),
    ];
    const log: LogEntry[] = [];
    mockOffscreenCanvases(log);
    renderFrame(makeRecordingCtx('main', log), 0.3, project, {
      width: 1280,
      height: 720,
      aspectRatio: '16:9',
      mediaAssets: assets,
    });
    // Lower layer still drawn first, directly.
    expect(drawnTags(log)[0]).toBe('bottom');
    // The picture-in-picture clip is drawn (on a transition layer) with its 50 % scale applied.
    const topDraw = log.findIndex(
      (e) => e.op === 'drawImage' && (e.arg as { tag?: string })?.tag === 'top',
    );
    expect(topDraw).toBeGreaterThan(-1);
    const topCtx = log[topDraw].ctx;
    const scaledBefore = log
      .slice(0, topDraw)
      .some((e) => e.ctx === topCtx && e.op === 'scale' && (e.arg as number[])[0] === 0.5);
    expect(scaledBefore).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Keep Person mask in the compositor
// ---------------------------------------------------------------------------
describe('Keep Person mask renders through the layer stack', () => {
  function personProject(clipId: string, maskPatch: Partial<TimelineMediaClip['mask']> = {}) {
    const { project, assets } = threeLayerProject();
    project.mediaClips = [
      mediaClip('c-bottom', 'v1', 'm-bottom'),
      mediaClip(clipId, 'v3', 'm-top', {
        scale: 0.8,
        mask: {
          ...createDefaultMaskConfig('person'),
          personBox: { cx: 0.3, cy: 0.5, w: 0.2, h: 0.7 },
          personAnchorSrcTime: 1,
          ...maskPatch,
        },
      }),
    ];
    return { project, assets };
  }

  it('cuts the upper clip with the cached person matte (aligned with the clip transform) over the lower track', () => {
    const clipId = 'c-person-a';
    const { project, assets } = personProject(clipId);
    const matte = document.createElement('canvas');
    // Image clips always show source time 0.
    putCachedAutoHumanMask(personMatteCacheKey(clipId, 0), matte);

    const log: LogEntry[] = [];
    mockOffscreenCanvases(log);
    renderFrame(makeRecordingCtx('main', log), 1, project, {
      width: 1280,
      height: 720,
      aspectRatio: '16:9',
      mediaAssets: assets,
    });

    // Lower layer drawn directly; the masked clip never paints its raw picture onto the frame.
    expect(drawnTags(log)).toEqual(['bottom']);
    const mainCanvases = log.filter(
      (e) => e.ctx === 'main' && e.op === 'drawImage' && e.arg instanceof HTMLCanvasElement,
    );
    expect(mainCanvases.length).toBeGreaterThan(0);

    // The matte was drawn with the clip's 0.8 scale so it lines up with the picture.
    const matteDraw = log.findIndex((e) => e.op === 'drawImage' && e.arg === matte);
    expect(matteDraw).toBeGreaterThan(-1);
    const shapeCtx = log[matteDraw].ctx;
    expect(
      log
        .slice(0, matteDraw)
        .some((e) => e.ctx === shapeCtx && e.op === 'scale' && (e.arg as number[])[0] === 0.8),
    ).toBe(true);
    // And the clip's own layer was cut with destination-in.
    expect(log.some((e) => e.op === 'drawImage' && e.comp === 'destination-in')).toBe(true);
  });

  it('uses the tracked box as a soft placeholder until a matte is ready', () => {
    const clipId = 'c-person-b';
    const { project, assets } = personProject(clipId);
    const log: LogEntry[] = [];
    mockOffscreenCanvases(log);
    renderFrame(makeRecordingCtx('main', log), 1, project, {
      width: 1280,
      height: 720,
      aspectRatio: '16:9',
      mediaAssets: assets,
    });
    expect(drawnTags(log)).toEqual(['bottom']);
    expect(log.some((e) => e.op === 'drawImage' && e.comp === 'destination-in')).toBe(true);
  });

  it('shows the clip unmasked while no person has been picked yet', () => {
    const clipId = 'c-person-c';
    const { project, assets } = personProject(clipId, { personBox: undefined });
    const log: LogEntry[] = [];
    mockOffscreenCanvases(log);
    renderFrame(makeRecordingCtx('main', log), 1, project, {
      width: 1280,
      height: 720,
      aspectRatio: '16:9',
      mediaAssets: assets,
    });
    // Mask buffer is used but nothing cuts it, so the full clip shows (no destination-in).
    expect(log.some((e) => e.op === 'drawImage' && e.comp === 'destination-in')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Person selection / tracking logic
// ---------------------------------------------------------------------------
const box = (cx: number, cy: number, w: number, h: number): NormBoxLike => ({ cx, cy, w, h });

describe('Picking one person out of several', () => {
  const people: PersonInstance[] = [
    { box: box(0.2, 0.5, 0.15, 0.6) },
    { box: box(0.5, 0.5, 0.15, 0.6) },
    { box: box(0.8, 0.5, 0.15, 0.6) },
  ];

  it('picks the person the drawn box is around, even when the box is loose', () => {
    expect(selectPersonInstance(people, box(0.5, 0.5, 0.26, 0.8))).toBe(1);
    expect(selectPersonInstance(people, box(0.21, 0.45, 0.2, 0.5))).toBe(0);
  });

  it('picks the person most of the box covers when the box straddles two people', () => {
    expect(selectPersonInstance(people, box(0.72, 0.5, 0.2, 0.6))).toBe(2);
  });

  it('returns -1 when the box is over nobody', () => {
    expect(selectPersonInstance(people, box(0.5, 0.05, 0.1, 0.05))).toBe(-1);
  });

  it('uses mask-inside fractions to separate people whose boxes overlap', () => {
    const overlapping: PersonInstance[] = [
      { box: box(0.45, 0.5, 0.4, 0.8), inside: 0.2 }, // big person behind, mostly outside the box
      { box: box(0.55, 0.55, 0.2, 0.6), inside: 0.95 }, // person the box was drawn around
    ];
    expect(selectPersonInstance(overlapping, box(0.55, 0.55, 0.22, 0.62))).toBe(1);
  });

  it('a click picks the front-most (smallest) person under the cursor, else the nearest', () => {
    const overlapping: PersonInstance[] = [
      { box: box(0.5, 0.5, 0.5, 0.9) },
      { box: box(0.55, 0.55, 0.15, 0.4) },
    ];
    expect(selectPersonAtPoint(overlapping, 0.56, 0.55)).toBe(1);
    expect(selectPersonAtPoint(people, 0.29, 0.5)).toBe(0);
    expect(selectPersonAtPoint(people, 0.35, 0.95)).toBe(-1);
  });
});

describe('Following the chosen person frame to frame', () => {
  it('stays on the target while another person walks past in the opposite direction', () => {
    const tracker = new PersonTracker(box(0.3, 0.5, 0.12, 0.5));
    let last: NormBoxLike = tracker.box;
    for (let f = 1; f <= 25; f++) {
      const target = box(0.3 + 0.02 * f, 0.5, 0.12, 0.5);
      const walker = box(0.9 - 0.02 * f, 0.5, 0.12, 0.5);
      // Distractor listed first so ties would go to the wrong person.
      const r = tracker.step([{ box: walker }, { box: target }]);
      expect(r.lost).toBe(false);
      last = r.box;
    }
    expect(last.cx).toBeCloseTo(0.3 + 0.02 * 25, 1);
  });

  it('coasts when the person is hidden and re-acquires them nearby', () => {
    const tracker = new PersonTracker(box(0.4, 0.5, 0.15, 0.6));
    tracker.step([{ box: box(0.42, 0.5, 0.15, 0.6) }]);
    const hidden = [tracker.step([]), tracker.step([]), tracker.step([])];
    expect(hidden.every((h) => h.lost && h.index === -1)).toBe(true);
    const back = tracker.step([{ box: box(0.9, 0.5, 0.15, 0.6) }, { box: box(0.47, 0.5, 0.15, 0.6) }]);
    expect(back.lost).toBe(false);
    expect(back.index).toBe(1);
  });

  it('never jumps to a person on the other side of the frame', () => {
    const tracker = new PersonTracker(box(0.2, 0.5, 0.12, 0.5));
    const r = tracker.step([{ box: box(0.85, 0.5, 0.12, 0.5) }]);
    expect(r.lost).toBe(true);
    expect(r.box.cx).toBeCloseTo(0.2, 2);
  });

  it('tracks forward and backward from the frame where the person was picked', () => {
    const frames = Array.from({ length: 11 }, (_, i) => ({
      srcTime: i * 0.1,
      instances: [{ box: box(0.2 + i * 0.03, 0.5, 0.12, 0.5) }, { box: box(0.85, 0.5, 0.12, 0.5) }],
    }));
    const samples = trackPersonThroughFrames(frames, 0.5, box(0.35, 0.5, 0.12, 0.5));
    expect(samples).toHaveLength(11);
    expect(samples.map((s) => s.srcTime)).toEqual([...samples.map((s) => s.srcTime)].sort((a, b) => a - b));
    expect(samples[0].cx).toBeCloseTo(0.2, 1);
    expect(samples[10].cx).toBeCloseTo(0.5, 1);
    expect(samples.every((s) => !s.lost)).toBe(true);
  });

  it('interpolates the tracked box between analysed frames', () => {
    const track = [
      { srcTime: 1, cx: 0.2, cy: 0.5, w: 0.1, h: 0.4 },
      { srcTime: 2, cx: 0.4, cy: 0.5, w: 0.2, h: 0.4 },
    ];
    expect(interpolatePersonTrack(track, 1.5)).toEqual({ cx: 0.30000000000000004, cy: 0.5, w: 0.15000000000000002, h: 0.4 });
    expect(interpolatePersonTrack(track, 0)?.cx).toBe(0.2);
    expect(interpolatePersonTrack(track, 5)?.cx).toBe(0.4);
    expect(interpolatePersonTrack([], 1)).toBeNull();
  });
});

describe('Building the keep-one-person matte', () => {
  it('keeps only the chosen person and drops pixels another person owns', () => {
    const mine = [0.9, 0.9, 0.2, 0.0, 0.95];
    const other = [0.0, 0.99, 0.9, 0.9, 0.7];
    const out = composePersonMatte([mine, other], 0, 5, 1);
    // Pixel 4 is contested but clearly mine; pixel 1 is clearly the other person's.
    expect(Array.from(out)).toEqual([255, 0, 0, 0, 255]);
  });

  it('removes stray blobs outside the gate box', () => {
    const mine = [0.9, 0.9, 0.9, 0.9];
    const out = composePersonMatte([mine], 0, 4, 1, { gate: box(0.25, 0.5, 0.5, 1), gateSoftness: 0.01 });
    expect(out[0]).toBe(255);
    expect(out[1]).toBe(255);
    expect(out[3]).toBe(0);
  });

  it('fallback keeps person pixels inside the box but never another detected person', () => {
    const everyone = new Float32Array(8).fill(1);
    const otherPerson = [0, 0, 0, 0, 0, 0, 0.9, 0.9];
    const out = composeBoxedPeopleMatte(everyone, [otherPerson], 8, 1, box(0.5, 0.5, 1, 1));
    expect(Array.from(out.slice(0, 6)).every((v) => v === 255)).toBe(true);
    expect(out[6]).toBe(0);
    expect(out[7]).toBe(0);
  });

  it('measures mask boxes and maps crops back to the frame', () => {
    const w = 10;
    const h = 10;
    const conf = new Float32Array(w * h);
    for (let y = 2; y < 8; y++) for (let x = 3; x < 6; x++) conf[y * w + x] = 0.9;
    const b = boxFromConfidence(conf, w, h, 0.5, 1)!;
    expect(b.cx).toBeCloseTo(0.45, 5);
    expect(b.w).toBeCloseTo(0.3, 5);
    expect(b.h).toBeCloseTo(0.6, 5);

    const person = box(0.3, 0.5, 0.1, 0.4);
    const crop = computePersonCropRegion(person);
    expect(crop.x).toBeGreaterThanOrEqual(0);
    expect(crop.x + crop.w).toBeLessThanOrEqual(1);
    const round = cropBoxToFrame(frameBoxToCrop(person, crop), crop);
    expect(round.cx).toBeCloseTo(person.cx, 6);
    expect(round.w).toBeCloseTo(person.w, 6);
  });
});
