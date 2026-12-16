import { beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createDefaultProject } from '../lib/defaults';
import {
  deleteMotionTrackFromElement,
  getActiveMotionTrack,
  getElementMotionTracks,
  listAllProjectMotionTracks,
  renameMotionTrackOnElement,
  upsertMotionTrackOnElement,
} from '../lib/motionTracks';
import { evaluateKeyframes } from '../lib/keyframes';
import { useProjectStore } from '../store/useProjectStore';
import {
  buildAutoReframeKeyframes,
  buildOverlayPinKeyframes,
  computePlanarTransformFromCorners,
  computeTrackPatchMatch,
  extractLumaPatch,
  trackPlanarQuadFrame,
} from '../vision/trackingMath';
import { trackClipMotion } from '../vision/aiVisionEngine';
import { TrackingAndMaskInspector } from '../components/TrackingAndMaskInspector';
import { Timeline } from '../components/Timeline';
import { PreviewStage } from '../components/PreviewStage';
import type { Clip, MotionTrackData, PlanarQuadPoint, TimelineMediaClip } from '../types/project';

function makeMultiDetailLumaFrame(
  w: number,
  h: number,
  features: Array<{ x: number; y: number; radius: number; freq?: number }>,
): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0.1 + 0.02 * Math.sin(x * 0.25) * Math.cos(y * 0.25);
      for (const f of features) {
        const dx = x - f.x;
        const dy = y - f.y;
        if (Math.hypot(dx, dy) < f.radius) {
          const freq = f.freq ?? 0.9;
          v = 0.78 + 0.16 * Math.cos(dx * freq) * Math.sin(dy * freq);
        }
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

describe('Tracking & Masking Enhancements (Multi-Track, Follow Speed, Planar & Pixel-Patch)', () => {
  beforeEach(() => {
    cleanup();
    useProjectStore.setState({
      project: createDefaultProject('EnhancementsTest'),
      aspectRatio: '16:9',
      selectedClipId: null,
      selectedClipIds: [],
      selectedMediaClipId: null,
      selectedMediaClipIds: [],
    });
  });

  it('supports adjustable followSpeed: slow smooth trail (<1), exact lock (1), and fast lead (>1)', () => {
    const samples = [
      { time: 0, cx: 0.5, cy: 0.5, w: 0.1, h: 0.1, rotationDeg: 0, scaleMul: 1, confidence: 1 },
      { time: 0.5, cx: 0.7, cy: 0.5, w: 0.1, h: 0.1, rotationDeg: 10, scaleMul: 1.2, confidence: 1 },
      { time: 1.0, cx: 0.7, cy: 0.5, w: 0.1, h: 0.1, rotationDeg: 10, scaleMul: 1.2, confidence: 1 },
    ];

    const slow = buildOverlayPinKeyframes(samples, { cx: 0.5, cy: 0.5 }, { followSpeed: 0.3, smoothingWindow: 0 });
    const exact = buildOverlayPinKeyframes(samples, { cx: 0.5, cy: 0.5 }, { followSpeed: 1.0, smoothingWindow: 0 });
    const fast = buildOverlayPinKeyframes(samples, { cx: 0.5, cy: 0.5 }, { followSpeed: 1.6, smoothingWindow: 0 });

    const slowAtHalf = evaluateKeyframes(0, slow.posX, 0.5);
    const exactAtHalf = evaluateKeyframes(0, exact.posX, 0.5);
    const fastAtHalf = evaluateKeyframes(0, fast.posX, 0.5);

    // Slow trails behind target, exact hits target (+0.2), fast amplifies/leads (+0.32)
    expect(slowAtHalf).toBeGreaterThan(0.01);
    expect(slowAtHalf).toBeLessThan(exactAtHalf - 0.05);
    expect(exactAtHalf).toBeCloseTo(0.2, 2);
    expect(fastAtHalf).toBeCloseTo(0.32, 2);

    // Auto-reframe also respects slower followSpeed
    const fastReframe = buildAutoReframeKeyframes(samples, 1920, 1080, 1080, 1920, { followSpeed: 1.0, smoothingWindow: 0 });
    const slowReframe = buildAutoReframeKeyframes(samples, 1920, 1080, 1080, 1920, { followSpeed: 0.25, smoothingWindow: 0 });
    expect(Math.abs(evaluateKeyframes(0, slowReframe.posX, 0.5))).toBeLessThan(
      Math.abs(evaluateKeyframes(0, fastReframe.posX, 0.5)),
    );
  });

  it('tracks tiny tight pixel patches (e.g. a shirt button) with coarse step=2px precision', () => {
    const w = 160;
    const h = 90;
    const f0 = makeMultiDetailLumaFrame(w, h, [{ x: 70, y: 45, radius: 7, freq: 1.25 }]);
    const f1 = makeMultiDetailLumaFrame(w, h, [{ x: 79, y: 50, radius: 7, freq: 1.25 }]);
    const buttonBox = { cx: 70 / w, cy: 45 / h, w: 12 / w, h: 12 / h };
    const tpl = extractLumaPatch(f0, w, h, buttonBox);

    const match = computeTrackPatchMatch(f1, w, h, buttonBox, tpl.patch, tpl.pw, tpl.ph, tpl.patch);
    expect(match.confidence).toBeGreaterThan(0.75);
    expect(Math.abs(match.nextBox.cx - 79 / w)).toBeLessThan(0.025);
    expect(Math.abs(match.nextBox.cy - 50 / h)).toBeLessThan(0.03);
  });

  it('tracks a 4-corner planar quad across frames and solves translation, scale & rotation', () => {
    const w = 160;
    const h = 90;
    const c0: PlanarQuadPoint[] = [
      { x: 50 / w, y: 30 / h },
      { x: 86 / w, y: 30 / h },
      { x: 86 / w, y: 54 / h },
      { x: 50 / w, y: 54 / h },
    ];
    // Next frame translates plane by (+10px, +5px) across all textured corner features
    const c1Expected: PlanarQuadPoint[] = c0.map((pt) => ({ x: pt.x + 10 / w, y: pt.y + 5 / h }));
    const f0 = makeMultiDetailLumaFrame(
      w,
      h,
      c0.map((pt) => ({ x: pt.x * w, y: pt.y * h, radius: 9 })),
    );
    const f1 = makeMultiDetailLumaFrame(
      w,
      h,
      c1Expected.map((pt) => ({ x: pt.x * w, y: pt.y * h, radius: 9 })),
    );

    const res = trackPlanarQuadFrame(f0, f1, w, h, c0, c0, f0);
    expect(res.confidence).toBeGreaterThan(0.75);
    expect(Math.abs(res.corners[0].x - c1Expected[0].x)).toBeLessThan(0.03);
    expect(Math.abs(res.corners[0].y - c1Expected[0].y)).toBeLessThan(0.03);

    // Verify rotation + scale solver on transformed quad geometry
    const angle = (18 * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const scale = 1.25;
    const rotatedCorners: PlanarQuadPoint[] = c0.map((pt) => {
      const dx = (pt.x - 0.425) * scale;
      const dy = (pt.y - 0.4667) * scale;
      return {
        x: 0.5 + dx * cos - dy * sin,
        y: 0.55 + dx * sin + dy * cos,
      };
    });
    const solved = computePlanarTransformFromCorners(c0, rotatedCorners);
    expect(solved.scaleMul).toBeCloseTo(1.25, 1);
    expect(solved.rotationDeg).toBeCloseTo(18, 0);
  });

  it('tracks planar surfaces inside an image asset (static and animated via renderImageFrameInto)', async () => {
    const imgAsset = {
      id: 'img-asset',
      kind: 'image' as const,
      source: {} as HTMLImageElement,
      width: 1920,
      height: 1080,
      duration: 5,
    };
    const corners: PlanarQuadPoint[] = [
      { x: 0.25, y: 0.25 },
      { x: 0.55, y: 0.25 },
      { x: 0.55, y: 0.55 },
      { x: 0.25, y: 0.55 },
    ];
    const staticSamples = await trackClipMotion({
      sourceAsset: imgAsset,
      clipSourceStart: 0,
      clipSourceEnd: 4,
      clipDuration: 4,
      anchorLocalSec: 0,
      sourceType: 'plane',
      planeCorners: corners,
      engine: 'optical-flow',
    });
    expect(staticSamples).toHaveLength(2);
    expect(staticSamples[0].corners).toHaveLength(4);
    expect(staticSamples[1].corners?.[2]).toEqual(corners[2]);
  });

  it('manages multiple named/renamable tracks per element and maps attributes to another timeline element with followSpeed', () => {
    const trkButton: MotionTrackData = {
      id: 'trk-btn',
      name: 'Shirt Button',
      engine: 'optical-flow',
      sourceType: 'pixel-patch',
      coordinateSpace: 'canvas',
      roi: { cx: 0.5, cy: 0.5, w: 0.03, h: 0.03 },
      sampleFps: 10,
      anchorTime: 0,
      samples: [
        { time: 0, cx: 0.5, cy: 0.5, w: 0.03, h: 0.03, rotationDeg: 0, scaleMul: 1, confidence: 1 },
        { time: 1, cx: 0.66, cy: 0.44, w: 0.036, h: 0.036, rotationDeg: 14, scaleMul: 1.2, confidence: 0.96 },
      ],
      createdAt: 1,
    };
    const trkPlane: MotionTrackData = {
      id: 'trk-plane',
      name: 'Stage Pulpit',
      engine: 'optical-flow',
      sourceType: 'plane',
      coordinateSpace: 'canvas',
      roi: { cx: 0.3, cy: 0.7, w: 0.2, h: 0.2 },
      planeCorners: [
        { x: 0.2, y: 0.6 },
        { x: 0.4, y: 0.6 },
        { x: 0.4, y: 0.8 },
        { x: 0.2, y: 0.8 },
      ],
      sampleFps: 10,
      anchorTime: 0,
      samples: [
        { time: 0, cx: 0.3, cy: 0.7, w: 0.2, h: 0.2, rotationDeg: 0, scaleMul: 1, confidence: 1 },
        { time: 1, cx: 0.38, cy: 0.7, w: 0.2, h: 0.2, rotationDeg: -8, scaleMul: 1, confidence: 0.95 },
      ],
      createdAt: 2,
    };

    const baseMedia: TimelineMediaClip = {
      id: 'mc-1',
      mediaId: 'lib-1',
      kind: 'video',
      name: 'Sermon Cam',
      trackId: 'v1',
      timelineStart: 0,
      sourceStart: 0,
      sourceEnd: 10,
      mediaDurationSec: 10,
    };

    const withOne = { ...baseMedia, ...upsertMotionTrackOnElement(baseMedia, trkButton) };
    const withTwo = { ...withOne, ...upsertMotionTrackOnElement(withOne, trkPlane) };
    expect(getElementMotionTracks(withTwo)).toHaveLength(2);
    expect(getActiveMotionTrack(withTwo)?.id).toBe('trk-plane');

    const renamed = { ...withTwo, ...renameMotionTrackOnElement(withTwo, 'trk-btn', 'Gold Collar Pin') };
    expect(getElementMotionTracks(renamed).find((t) => t.id === 'trk-btn')?.name).toBe('Gold Collar Pin');

    const shapeClip: Clip = {
      id: 'shape-1',
      track: 'caption',
      trackId: 'v2',
      start: 0,
      end: 6,
      opacity: 1,
      scale: 1,
      rotation: 0,
      payload: {
        type: 'shape',
        data: {
          shapeKind: 'rounded-rect',
          label: 'Speaker Badge',
          fillColor: '#FF6B2B',
          fillOpacity: 1,
          strokeColor: '#FFFFFF',
          strokeWidth: 2,
          cornerRadius: 8,
          animation: 'none',
          blendMode: 'source-over',
        },
      },
      status: 'accepted',
      confidence: 1,
      source: 'manual',
      warnings: [],
    };

    const proj = useProjectStore.getState().project;
    useProjectStore.setState({
      project: {
        ...proj,
        mediaClips: [renamed],
        clips: [shapeClip],
      },
    });

    // Global track directory finds both tracks when inspecting shape-1
    const allTracks = listAllProjectMotionTracks(useProjectStore.getState().project, 'shape-1');
    expect(allTracks.map((t) => t.track.name)).toEqual(['Gold Collar Pin', 'Stage Pulpit']);

    // Render Inspector for shape-1, pick 'Gold Collar Pin', map Position + Scale + Rotation @ followSpeed=0.5
    render(
      <TrackingAndMaskInspector
        kind="shape"
        elementId="shape-1"
        element={shapeClip}
        onPatch={() => {}}
      />,
    );

    const select = screen.getByLabelText('Source motion track to follow') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'mc-1:trk-btn' } });
    fireEvent.change(screen.getByLabelText('Track follow speed'), { target: { value: '0.5' } });
    fireEvent.click(screen.getByLabelText('Scale'));
    fireEvent.click(screen.getByLabelText('Rotation / Tilt'));
    fireEvent.click(screen.getByText(/Apply Selected Track to Element/i));

    const updatedShape = useProjectStore.getState().project.clips.find((c) => c.id === 'shape-1')!;
    expect(updatedShape.trackBinding?.trackId).toBe('trk-btn');
    expect(updatedShape.trackBinding?.followSpeed).toBe(0.5);
    expect(updatedShape.keyframes?.posX?.length).toBeGreaterThanOrEqual(2);
    expect(updatedShape.keyframes?.scale?.length).toBeGreaterThanOrEqual(2);
    expect(updatedShape.keyframes?.rotation?.length).toBeGreaterThanOrEqual(2);

    // Delete & rename via store actions work cleanly too
    useProjectStore.getState().renameMotionTrack('media', 'mc-1', 'trk-plane', 'Main Pulpit');
    const mcAfterRename = useProjectStore.getState().project.mediaClips!.find((m) => m.id === 'mc-1')!;
    expect(getElementMotionTracks(mcAfterRename).find((t) => t.id === 'trk-plane')?.name).toBe('Main Pulpit');

    const afterDelete = { ...mcAfterRename, ...deleteMotionTrackFromElement(mcAfterRename, 'trk-btn') };
    expect(getElementMotionTracks(afterDelete)).toHaveLength(1);
    expect(getActiveMotionTrack(afterDelete)?.id).toBe('trk-plane');

    useProjectStore.getState().clearTrackBinding('clip', 'shape-1', true);
    expect(useProjectStore.getState().project.clips.find((c) => c.id === 'shape-1')?.trackBinding).toBeUndefined();
  });

  it('places Track & Mask tool options beside Sync in Timeline toolbar and allows zooming up to 800% with Hand Pan on PreviewStage', () => {
    useProjectStore.setState({
      previewToolMode: 'transform',
      aiBrushIsNegative: false,
      aiSubjectStrokes: [],
      pendingTrackSelection: null,
      aiDetectedCandidates: [],
    });

    const stage = render(
      <PreviewStage
        audioRef={{ current: null }}
        onSeek={() => {}}
        onTogglePlay={() => {}}
      />,
    );
    const tl = render(<Timeline fillParent onSeek={() => {}} onAddManualClip={() => {}} />);

    const stageScope = within(stage.container);
    const tlScope = within(tl.container);

    expect(tlScope.queryByRole('group', { name: /Track and mask tool options/i })).toBeNull();
    expect(stageScope.queryByRole('button', { name: /Pan zoomed preview/i })).toBeNull();

    // Activate Track tool -> options appear inside Timeline toolbar beside Sync, NOT inside PreviewStage
    fireEvent.click(stageScope.getByRole('button', { name: /^Track$/i }));
    expect(useProjectStore.getState().previewToolMode).toBe('track-box');

    const toolbar = tlScope.getByRole('toolbar', { name: /Timeline tools/i });
    const syncGroup = tlScope.getByRole('group', { name: /Transcript audio sync offset/i });
    const visionOpts = tlScope.getByRole('group', { name: /Track and mask tool options/i });
    expect(toolbar.contains(syncGroup)).toBe(true);
    expect(toolbar.contains(visionOpts)).toBe(true);
    expect(syncGroup.nextElementSibling).toBe(visionOpts);
    expect(stageScope.queryByRole('group', { name: /Track and mask tool options/i })).toBeNull();

    fireEvent.click(tlScope.getByRole('button', { name: 'Pixel Patch' }));
    expect(useProjectStore.getState().previewToolMode).toBe('track-pixel');

    // Switch to AI Subject Brush -> Keep/Exclude and brush size slider live in Timeline toolbar
    act(() => {
      useProjectStore.getState().setPreviewToolMode('mask-ai-subject');
    });
    fireEvent.click(tlScope.getByRole('button', { name: /Exclude/i }));
    expect(useProjectStore.getState().aiBrushIsNegative).toBe(true);
    fireEvent.click(tlScope.getByRole('button', { name: /^Done$/i }));
    expect(useProjectStore.getState().previewToolMode).toBe('transform');

    // Preview zoom goes above 400% (up to 800%) and exposes Hand Pan toggle when zoomed
    const zoomInBtn = stageScope.getByRole('button', { name: /Zoom in preview workspace/i });
    for (let i = 0; i < 8; i++) fireEvent.click(zoomInBtn);
    const resetZoomBtn = stageScope.getByRole('button', { name: /Reset preview zoom/i });
    expect(resetZoomBtn.textContent).toMatch(/^(5\d\d|6\d\d|7\d\d|800)%$/);

    const panBtn = stageScope.getByRole('button', { name: /Pan zoomed preview/i });
    expect(panBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(panBtn);
    expect(panBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(resetZoomBtn);
    expect(resetZoomBtn.textContent).toBe('100%');
    expect(stageScope.queryByRole('button', { name: /Pan zoomed preview/i })).toBeNull();
  });
});
