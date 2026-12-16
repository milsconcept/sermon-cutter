import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  buildAutoReframeKeyframes,
  buildMaskKeyframesFromTrack,
  buildOverlayPinKeyframes,
  computeMaskCentroidAndBox,
  computeTrackPatchMatch,
  createDefaultMaskConfig,
  detectFrameCutScore,
  evaluateMaskShapeAtTime,
  extractLumaPatch,
  mapCanvasNormToSourceNorm,
  mapSourceNormToCanvasNorm,
  smoothTrackSamplesCutAware,
} from '../trackingMath';
import { evaluateKeyframes } from '../../lib/keyframes';
import { useProjectStore } from '../../store/useProjectStore';
import { createDefaultProject } from '../../lib/defaults';
import { TransformFxInspector } from '../../components/TransformFxInspector';
import { renderFrame } from '../../render/renderFrame';
import type { Clip, TimelineMediaClip } from '../../types/project';

function makeLumaFrame(w: number, h: number, blobX: number, blobY: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Subtle textured backdrop + bright patterned target patch
      const bg = 0.12 + 0.03 * Math.sin(x * 0.4) * Math.cos(y * 0.4);
      const dx = x - blobX;
      const dy = y - blobY;
      const dist = Math.hypot(dx, dy);
      if (dist < 10) {
        const ring = 0.72 + 0.15 * Math.cos(dx * 0.9) * Math.sin(dy * 0.9);
        out[y * w + x] = ring;
      } else {
        out[y * w + x] = bg;
      }
    }
  }
  return out;
}

describe('Tracking Math & Multi-Purpose Motion Track Store Actions', () => {
  beforeEach(() => {
    useProjectStore.setState({
      project: createDefaultProject('Test'),
      aspectRatio: '16:9',
      selectedClipId: null,
      selectedClipIds: [],
      selectedMediaClipId: null,
      selectedMediaClipIds: [],
    });
  });

  it('tracks a textured patch accurately across shifted luma frames with zero AI dependencies', () => {
    const w = 128;
    const h = 72;
    const box0 = { cx: 40 / w, cy: 32 / h, w: 22 / w, h: 22 / h };
    const frame0 = makeLumaFrame(w, h, 40, 32);
    const tpl0 = extractLumaPatch(frame0, w, h, box0);

    const frame1 = makeLumaFrame(w, h, 52, 38);
    const match = computeTrackPatchMatch(
      frame1,
      w,
      h,
      box0,
      tpl0.patch,
      tpl0.pw,
      tpl0.ph,
      tpl0.patch,
    );

    expect(match.confidence).toBeGreaterThan(0.75);
    expect(Math.abs(match.nextBox.cx - 52 / w)).toBeLessThan(0.03);
    expect(Math.abs(match.nextBox.cy - 38 / h)).toBeLessThan(0.04);
  });

  it('detects hard scene cuts accurately between dissimilar frames', () => {
    const w = 64;
    const h = 36;
    const f1 = makeLumaFrame(w, h, 20, 18);
    const fSame = makeLumaFrame(w, h, 22, 18);
    const fInverted = Float32Array.from(f1, (v) => 1 - v);

    expect(detectFrameCutScore(f1, fSame)).toBeLessThan(0.15);
    expect(detectFrameCutScore(f1, fInverted)).toBeGreaterThan(0.35);
  });

  it('maps normalized boxes cleanly back and forth between source video and transformed 9:16 canvas', () => {
    const srcBox = { cx: 0.72, cy: 0.44, w: 0.16, h: 0.3 };
    const tx = { posX: -0.25, posY: 0.08, scale: 1.15, rotation: 12, flipX: true, flipY: false };
    const canvasBox = mapSourceNormToCanvasNorm(srcBox, 1920, 1080, 1080, 1920, tx);
    const back = mapCanvasNormToSourceNorm(canvasBox, 1920, 1080, 1080, 1920, tx);

    expect(Math.abs(back.cx - srcBox.cx)).toBeLessThan(0.002);
    expect(Math.abs(back.cy - srcBox.cy)).toBeLessThan(0.002);
    expect(Math.abs(back.w - srcBox.w)).toBeLessThan(0.002);
    expect(Math.abs(back.h - srcBox.h)).toBeLessThan(0.002);
  });

  it('auto-reframes 16:9 speaker paths into 9:16 with clamped black-bar safety, deadzone smoothing, and cut holds', () => {
    const samples = [
      { time: 0, cx: 0.05, cy: 0.4, w: 0.18, h: 0.4, confidence: 0.95 }, // extreme left edge -> clamp at +maxPanX
      { time: 0.5, cx: 0.06, cy: 0.4, w: 0.18, h: 0.4, confidence: 0.95 }, // tiny jitter suppressed by deadzone
      { time: 1.0, cx: 0.85, cy: 0.4, w: 0.2, h: 0.42, confidence: 0.96, isCut: true }, // scene cut -> instant hold jump
    ];

    const maxPanTheoretical = (1920 * (16 / 9) - 1080) / (2 * 1080); // ~1.0802
    const kfs = buildAutoReframeKeyframes(samples, 1920, 1080, 1080, 1920, {
      deadZoneNorm: 0.02,
      smoothingWindow: 2,
    });

    expect(kfs.posX.length).toBeGreaterThanOrEqual(2);
    for (const pt of kfs.posX) {
      expect(Math.abs(pt.value)).toBeLessThanOrEqual(maxPanTheoretical + 0.001);
    }
    expect(kfs.posX[0].value).toBeCloseTo(maxPanTheoretical, 2);
    const cutKf = kfs.posX.find((k) => Math.abs(k.time - 1.0) < 0.05);
    expect(cutKf?.easing).toBe('hold');
    expect(cutKf?.value).toBeCloseTo(-maxPanTheoretical, 2);
  });

  it('pins overlays, creates tracked callouts, creates blur regions, and locks masks (not just auto-reframe)', () => {
    const videoClip: TimelineMediaClip = {
      id: 'mc-v1',
      trackId: 'v1',
      kind: 'video',
      mediaId: 'lib-1',
      name: 'Pastor Stage',
      timelineStart: 0,
      sourceStart: 0,
      sourceEnd: 10,
      mediaDurationSec: 10,
      motionTrack: {
        id: 'trk-1',
        name: 'Guitarist',
        engine: 'hybrid-ai',
        sourceType: 'box',
        roi: { cx: 0.3, cy: 0.5, w: 0.2, h: 0.3 },
        label: 'Guitarist',
        sampleFps: 5,
        anchorTime: 0,
        samples: [
          { time: 0, cx: 0.25, cy: 0.5, w: 0.16, h: 0.25, confidence: 0.9 },
          { time: 2, cx: 0.75, cy: 0.4, w: 0.24, h: 0.3, confidence: 0.9 },
        ],
        createdAt: Date.now(),
      },
    };
    const titleClip: Clip = {
      id: 'ov-title',
      track: 'title',
      start: 0,
      end: 10,
      status: 'accepted',
      confidence: 1,
      source: 'manual',
      warnings: [],
      payload: {
        type: 'title',
        data: {
          title: 'Worship Solo',
          subtitle: '',
          churchName: '',
          variant: 'intro-full',
          blendMode: 'source-over',
          trackingAmplitude: 0,
          animInSec: 0.3,
          animOutSec: 0.3,
        },
      },
    };

    const proj = createDefaultProject('Track Outputs');
    proj.mediaLibrary = [
      {
        id: 'lib-1',
        kind: 'video',
        name: 'stage.mp4',
        blobRef: 'blob-1',
        mimeType: 'video/mp4',
        fileSize: 1000,
        durationSec: 10,
        width: 1920,
        height: 1080,
        addedAt: Date.now(),
      },
    ];
    proj.mediaClips = [videoClip];
    proj.clips = [titleClip];
    useProjectStore.setState({ project: proj, aspectRatio: '16:9' });

    const store = useProjectStore.getState();

    // 1. Pin existing overlay with optional scale tracking
    store.applyTrackPinToTarget('mc-v1', 'clip', 'ov-title', { trackScale: true });
    const pinnedTitle = useProjectStore.getState().project.clips.find((c) => c.id === 'ov-title')!;
    expect(evaluateKeyframes(0, pinnedTitle.keyframes?.posX, 0)).toBeCloseTo(-0.25, 1);
    expect(evaluateKeyframes(0, pinnedTitle.keyframes?.posX, 2)).toBeCloseTo(0.25, 1);
    expect((pinnedTitle.keyframes?.scale ?? []).length).toBeGreaterThanOrEqual(2);

    // 2. Create tracked text callout clip directly from track
    store.createPinnedCalloutFromTrack('mc-v1', { labelText: 'Lead Guitar' });
    const createdCallout = useProjectStore
      .getState()
      .project.clips.find((c) => c.payload.type === 'caption' && c.payload.data.text === 'Lead Guitar');
    expect(createdCallout).toBeDefined();
    expect((createdCallout?.keyframes?.posX ?? []).length).toBeGreaterThanOrEqual(2);

    // 3. Create tracked blur spot layer above video
    store.createTrackedBlurRegionClip('mc-v1', 18);
    const blurLayer = useProjectStore
      .getState()
      .project.mediaClips?.find((m) => m.name.includes('Tracked Blur'));
    expect(blurLayer).toBeDefined();
    expect(blurLayer?.color?.blur).toBe(18);
    expect(blurLayer?.mask?.enabled).toBe(true);
    expect((blurLayer?.mask?.keyframes ?? []).length).toBeGreaterThanOrEqual(2);

    // 4. Auto-Reframe 16:9 -> 9:16
    store.applyTrackAutoReframe('mc-v1', '9:16');
    const reframed = useProjectStore.getState().project.mediaClips?.find((m) => m.id === 'mc-v1')!;
    expect(useProjectStore.getState().aspectRatio).toBe('9:16');
    expect((reframed.keyframes?.posX ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it('computes mask centroid & evaluates animated shape/polygon masks over time', () => {
    const w = 20;
    const h = 20;
    const alpha = new Uint8Array(w * h);
    for (let y = 8; y < 14; y++) {
      for (let x = 10; x < 16; x++) {
        alpha[y * w + x] = 255;
      }
    }
    const centroid = computeMaskCentroidAndBox(alpha, w, h, 0.5, false);
    expect(centroid).not.toBeNull();
    expect(centroid!.cx).toBeCloseTo(13 / 20, 1);

    const mask = createDefaultMaskConfig('polygon');
    mask.keyframes = buildMaskKeyframesFromTrack([
      { time: 0, cx: 0.4, cy: 0.5, w: 0.2, h: 0.3, confidence: 1 },
      { time: 2, cx: 0.8, cy: 0.5, w: 0.4, h: 0.3, confidence: 1 },
    ]);
    const mid = evaluateMaskShapeAtTime(mask, 1);
    expect(mid.cx).toBeCloseTo(0.6, 2);
    expect(mid.scaleMul).toBeCloseTo(1.5, 2);
  });

  it('smooths non-cut track segments separately without blurring across cuts', () => {
    const smoothed = smoothTrackSamplesCutAware(
      [
        { time: 0, cx: 0.2, cy: 0.5, w: 0.2, h: 0.3, confidence: 1 },
        { time: 0.2, cx: 0.21, cy: 0.5, w: 0.2, h: 0.3, confidence: 1 },
        { time: 0.4, cx: 0.8, cy: 0.5, w: 0.2, h: 0.3, confidence: 1, isCut: true },
        { time: 0.6, cx: 0.8, cy: 0.5, w: 0.2, h: 0.3, confidence: 1 },
      ],
      2,
      0.015,
    );
    expect(smoothed[0].cx).toBeCloseTo(0.2, 1);
    expect(smoothed[2].cx).toBeCloseTo(0.8, 2);
  });

  it('shows Tracking & Masking controls ONLY on visual elements and hides them on audio clips', () => {
    const audioOnly = render(
      <TransformFxInspector
        kind="audio"
        elementId="aud-1"
        element={{ gain: 1, speed: 1 }}
        clipStart={0}
        clipEnd={10}
        playheadSec={2}
        onSeek={() => undefined}
        onPatch={() => undefined}
      />,
    );
    expect(screen.queryByText(/Motion Tracking/i)).toBeNull();
    expect(screen.queryByText(/Masking/i)).toBeNull();
    audioOnly.unmount();

    const videoEl = render(
      <TransformFxInspector
        kind="video"
        elementId="vid-1"
        element={{ posX: 0, posY: 0, scale: 1, rotation: 0 }}
        clipStart={0}
        clipEnd={10}
        playheadSec={2}
        onSeek={() => undefined}
        onPatch={() => undefined}
      />,
    );
    // Track Studio opens first; Mask Studio is its own tab (no combined view)
    expect(screen.getByText(/Motion Tracking/i)).toBeTruthy();
    expect(screen.queryByText(/Masking & AI Subject Cutout/i)).toBeNull();
    expect(screen.queryByText('Tracking & Mask')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mask Studio' }));
    expect(screen.queryByText(/Motion Tracking \(Pixels/i)).toBeNull();
    expect(screen.getByText(/Masking & AI Subject Cutout/i)).toBeTruthy();
    expect(screen.getByText('Auto Human')).toBeTruthy();
    expect(screen.getByText('Subject AI')).toBeTruthy();
    videoEl.unmount();
  });

  it('generates clean pin keyframes directly via buildOverlayPinKeyframes helper', () => {
    const pin = buildOverlayPinKeyframes(
      [
        { time: 0, cx: 0.5, cy: 0.5, w: 0.2, h: 0.2, confidence: 0.9 },
        { time: 1, cx: 0.65, cy: 0.35, w: 0.2, h: 0.2, confidence: 0.9 },
      ],
      { cx: 0.5, cy: 0.5 },
      { trackScale: false },
    );
    expect(pin.posX?.[0].value).toBeCloseTo(0, 3);
    expect(pin.posX?.[1].value).toBeCloseTo(0.15, 2);
    expect(pin.posY?.[1].value).toBeCloseTo(-0.15, 2);
  });

  it('safely renders masked visual media and overlay clips through renderFrame without throwing in Canvas2D', () => {
    const noop = () => undefined;
    const mockCtx = {
      save: noop,
      restore: noop,
      clearRect: noop,
      fillRect: noop,
      strokeRect: noop,
      translate: noop,
      rotate: noop,
      scale: noop,
      transform: noop,
      setTransform: noop,
      beginPath: noop,
      closePath: noop,
      moveTo: noop,
      lineTo: noop,
      quadraticCurveTo: noop,
      bezierCurveTo: noop,
      rect: noop,
      ellipse: noop,
      arc: noop,
      arcTo: noop,
      setLineDash: noop,
      fill: noop,
      stroke: noop,
      clip: noop,
      drawImage: noop,
      fillText: noop,
      strokeText: noop,
      measureText: () => ({ width: 50 }),
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      fillStyle: '#000',
      strokeStyle: '#000',
      font: '16px sans-serif',
      textAlign: 'left',
      textBaseline: 'top',
      filter: 'none',
    } as unknown as CanvasRenderingContext2D;

    const proj = createDefaultProject('Masked Render');
    proj.mediaLibrary = [
      {
        id: 'lib-m1',
        kind: 'image',
        name: 'bg.png',
        blobRef: 'blob-bg',
        mimeType: 'image/png',
        fileSize: 500,
        durationSec: 10,
        width: 1920,
        height: 1080,
        addedAt: Date.now(),
      },
    ];
    proj.mediaClips = [
      {
        id: 'mc-masked',
        trackId: 'v1',
        kind: 'image',
        mediaId: 'lib-m1',
        name: 'Masked Image',
        timelineStart: 0,
        sourceStart: 0,
        sourceEnd: 5,
        mediaDurationSec: 5,
        mask: {
          ...createDefaultMaskConfig('ellipse'),
          invert: true,
          featherPx: 12,
        },
      },
    ];

    expect(() =>
      renderFrame(mockCtx, 1.0, proj, {
        width: 1280,
        height: 720,
        aspectRatio: '16:9',
        mediaAssets: {
          'blob-bg': {
            kind: 'image',
            source: {} as HTMLImageElement,
            width: 1920,
            height: 1080,
          },
        },
      }),
    ).not.toThrow();
  });
});
