import type {
  AspectRatio,
  Clip,
  CustomAspectSize,
  MotionTrackData,
  MotionTrackerEngine,
  MotionTrackSourceType,
  PlanarQuadPoint,
  Project,
  TimelineMediaClip,
} from '../types/project';
import type { ResolvedMediaAsset } from '../render/types';
import { resolveAspectDimensions } from '../lib/aspect';
import { getElementMotionTracks, upsertMotionTrackOnElement } from '../lib/motionTracks';
import { getMediaClipEnd } from '../lib/videoTimeline';
import { evaluateElementTransformAndFx } from '../lib/keyframes';
import { syncVideoAssetToTime } from '../render/mediaCache';
import {
  useProjectStore,
  type DetectedAiPreviewCandidate,
} from '../store/useProjectStore';
import {
  createDefaultMaskConfig,
  mapCanvasNormPointToSourceNorm,
  mapCanvasNormToSourceNorm,
  mapSourceNormToCanvasNorm,
  type NormBox,
} from './trackingMath';
import { bakeHumanSourceMattesForClip } from './humanSourceMatte';
import {
  bakeSubjectMaskTrackForClip,
  detectSubjectsInFrame,
  segmentSpecificSubjectFromPrompts,
  trackClipMotion,
} from './aiVisionEngine';
import {
  buildAutoHumanMaskKey,
  notifyMaskCacheReady,
  preloadBrushMaskImage,
  putCachedAutoHumanMask,
  quantizeMaskTimeMs,
} from './maskCache';
import { renderTransformedMediaToCanvas } from './exportMaskPrep';

function findMediaAssetForClip(
  project: Project,
  mc: TimelineMediaClip,
  mediaAssets: Record<string, ResolvedMediaAsset>,
): ResolvedMediaAsset | undefined {
  const libItem = project.mediaLibrary?.find((m) => m.id === mc.mediaId);
  return libItem ? mediaAssets[libItem.blobRef] : undefined;
}

/**
 * Captures the current raw source video/image frame (for AI detectors & tracker seed).
 */
async function syncAndCaptureMediaFrameForAi(
  mc: TimelineMediaClip,
  asset: ResolvedMediaAsset,
  playheadSec: number,
  aspectRatio: AspectRatio,
  customAspectSize: CustomAspectSize | undefined,
  mode: 'raw-source' | 'rendered-canvas',
): Promise<{ canvas: HTMLCanvasElement; w: number; h: number }> {
  if (asset.kind === 'video') {
    const localSec = Math.max(0, playheadSec - mc.timelineStart);
    const srcTime = Math.min(
      Math.max(mc.sourceStart, mc.sourceEnd),
      mc.sourceStart + localSec * (mc.speed ?? 1),
    );
    await syncVideoAssetToTime(asset.source as HTMLVideoElement, srcTime, true);
  }

  const dims = resolveAspectDimensions(aspectRatio, customAspectSize);
  const targetW =
    mode === 'raw-source'
      ? Math.min(640, asset.width || 640)
      : Math.min(640, dims.w);
  const targetH =
    mode === 'raw-source'
      ? Math.max(64, Math.round((targetW * (asset.height || 360)) / Math.max(1, asset.width || 640)))
      : Math.max(64, Math.round((targetW * dims.h) / Math.max(1, dims.w)));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d')!;
  if (mode === 'raw-source') {
    ctx.drawImage(asset.source, 0, 0, targetW, targetH);
  } else {
    renderTransformedMediaToCanvas(ctx, targetW, targetH, mc, asset, playheadSec);
  }
  return { canvas, w: targetW, h: targetH };
}

/**
 * Runs AI person or object detection on the current paused frame and populates selectable boxes on Preview.
 */
export async function detectCandidatesOnCurrentFrame(
  targetKind: 'media' | 'clip',
  targetId: string,
  detectKind: 'human' | 'object',
  mediaAssets: Record<string, ResolvedMediaAsset>,
): Promise<DetectedAiPreviewCandidate[]> {
  const store = useProjectStore.getState();
  const { project, playheadSec, aspectRatio, customAspectSize } = store;
  const dims = resolveAspectDimensions(aspectRatio, customAspectSize);

  store.setVisionJobStatus({
    busy: true,
    progress: 0.1,
    message: detectKind === 'human' ? 'Detecting people in frame…' : 'Detecting objects in frame…',
    activeModel: detectKind === 'human' ? 'BlazeFace + Pose' : 'EfficientDet',
  });

  try {
    if (targetKind === 'media') {
      const mc = (project.mediaClips ?? []).find((m) => m.id === targetId);
      if (!mc) return [];
      const asset = findMediaAssetForClip(project, mc, mediaAssets);
      if (!asset) return [];
      const { canvas, w, h } = await syncAndCaptureMediaFrameForAi(
        mc,
        asset,
        playheadSec,
        aspectRatio,
        customAspectSize,
        'raw-source',
      );
      const localSec = Math.max(0, playheadSec - mc.timelineStart);
      const evalTx = evaluateElementTransformAndFx(mc, localSec, 1);
      const rawCandidates = await detectSubjectsInFrame(canvas, w, h, detectKind, (info) =>
        useProjectStore.getState().setVisionJobStatus({ busy: true, ...info }),
      );
      const mapped: DetectedAiPreviewCandidate[] = rawCandidates.map((c) => ({
        ...c,
        canvasBox: mapSourceNormToCanvasNorm(
          c.box,
          asset.width,
          asset.height,
          dims.w,
          dims.h,
          evalTx,
          asset.kind === 'image' ? 1.03 : 1,
        ),
      }));
      store.setAiDetectedCandidates(mapped);
      store.setStatusMessage(
        mapped.length > 0
          ? `Detected ${mapped.length} ${detectKind}(s) — click any highlighted box on Preview to lock target.`
          : `No ${detectKind}s detected at this frame; try drawing a box or brushing directly.`,
      );
      return mapped;
    }
    return [];
  } finally {
    useProjectStore.getState().setVisionJobStatus(null);
  }
}

/**
 * Tracks a subject (drawn box, tight pixel patch, planar quad, brushed area, AI human, or AI object) and saves it to the element's track list.
 */
export async function executeClipMotionTracking(opts: {
  targetKind: 'media' | 'clip';
  targetId: string;
  engine: MotionTrackerEngine;
  sourceType: MotionTrackSourceType;
  direction?: 'full' | 'forward' | 'backward';
  initialRawBox?: NormBox;
  initialCanvasBox?: NormBox;
  planeCorners?: PlanarQuadPoint[];
  canvasPlaneCorners?: PlanarQuadPoint[];
  customName?: string;
  followSpeed?: number;
  label?: string;
  sampleFps?: number;
  mediaAssets: Record<string, ResolvedMediaAsset>;
  signal?: AbortSignal;
}): Promise<MotionTrackData | null> {
  const store = useProjectStore.getState();
  const { project, playheadSec, aspectRatio, customAspectSize } = store;
  const dims = resolveAspectDimensions(aspectRatio, customAspectSize);

  const buildDefaultTrackName = (): string => {
    if (opts.customName?.trim()) return opts.customName.trim();
    if (opts.label?.trim()) return opts.label.trim();
    if (opts.sourceType === 'pixel-patch') return 'Pixel Patch Track';
    if (opts.sourceType === 'plane') return 'Planar Surface Track';
    if (opts.engine === 'ai-human') return 'Human Speaker Track';
    if (opts.sourceType === 'brush') return 'Brushed Subject Track';
    return 'Subject Track';
  };

  if (opts.targetKind === 'clip') {
    const clip: Clip | undefined = project.clips.find((c) => c.id === opts.targetId);
    if (!clip) return null;
    const dur = Math.max(0.25, clip.end - clip.start);
    const box = opts.initialCanvasBox ?? { cx: 0.5, cy: 0.5, w: 0.3, h: 0.3 };
    const corners = opts.canvasPlaneCorners ?? opts.planeCorners;
    const nextIdx = getElementMotionTracks(clip).length + 1;
    const track: MotionTrackData = {
      id: `trk-${crypto.randomUUID().slice(0, 8)}`,
      name: opts.customName?.trim() || opts.label || `Overlay Track ${nextIdx}`,
      engine: opts.engine,
      sourceType: opts.sourceType,
      coordinateSpace: 'canvas',
      roi: box,
      ...(corners && corners.length >= 4 ? { planeCorners: corners } : {}),
      defaultFollowSpeed: opts.followSpeed ?? 1,
      label: opts.label,
      sampleFps: 6,
      anchorTime: Math.max(0, Math.min(dur, playheadSec - clip.start)),
      samples: [
        {
          time: 0,
          ...box,
          rotationDeg: 0,
          scaleMul: 1,
          ...(corners && corners.length >= 4 ? { corners } : {}),
          confidence: 1,
        },
        {
          time: Number(dur.toFixed(3)),
          ...box,
          rotationDeg: 0,
          scaleMul: 1,
          ...(corners && corners.length >= 4 ? { corners } : {}),
          confidence: 1,
        },
      ],
      createdAt: Date.now(),
    };
    const nextFields = upsertMotionTrackOnElement(clip, track);
    store.updateClip(clip.id, nextFields, true);
    return track;
  }

  const mc = (project.mediaClips ?? []).find((m) => m.id === opts.targetId);
  if (!mc) return null;
  const asset = findMediaAssetForClip(project, mc, opts.mediaAssets);
  if (!asset) {
    store.setStatusMessage('Media asset not loaded yet — wait a moment and retry tracking.');
    return null;
  }

  const dur = Math.max(0.25, getMediaClipEnd(mc) - mc.timelineStart);
  const anchorLocalSec = Math.max(0, Math.min(dur, playheadSec - mc.timelineStart));
  const evalTx = evaluateElementTransformAndFx(mc, anchorLocalSec, 1);
  const zoomFactor = asset.kind === 'image' ? 1.03 : 1;
  const minBox = opts.sourceType === 'pixel-patch' ? 0.012 : 0.03;

  const hasAnimatedImageTransforms =
    asset.kind === 'image' &&
    Boolean(
      mc.keyframes?.posX?.length ||
        mc.keyframes?.posY?.length ||
        mc.keyframes?.scale?.length ||
        mc.keyframes?.rotation?.length,
    );
  const trackInCanvasSpace = hasAnimatedImageTransforms;

  let startBox = trackInCanvasSpace
    ? (opts.initialCanvasBox ?? opts.initialRawBox)
    : opts.initialRawBox;
  if (!startBox && opts.initialCanvasBox) {
    startBox = mapCanvasNormToSourceNorm(
      opts.initialCanvasBox,
      asset.width,
      asset.height,
      dims.w,
      dims.h,
      evalTx,
      zoomFactor,
      minBox,
    );
  }

  let startCorners = trackInCanvasSpace
    ? (opts.canvasPlaneCorners ?? opts.planeCorners)
    : opts.planeCorners;
  if (!startCorners && opts.canvasPlaneCorners && opts.canvasPlaneCorners.length >= 4) {
    startCorners = opts.canvasPlaneCorners.map((pt) =>
      mapCanvasNormPointToSourceNorm(
        pt,
        asset.width,
        asset.height,
        dims.w,
        dims.h,
        evalTx,
        zoomFactor,
      ),
    );
  }

  if (!startBox && startCorners && startCorners.length >= 4) {
    const xs = startCorners.map((p) => p.x);
    const ys = startCorners.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    startBox = {
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
      w: Math.max(0.03, maxX - minX),
      h: Math.max(0.03, maxY - minY),
    };
  }

  store.setVisionJobStatus({
    busy: true,
    progress: 0.05,
    message: `Starting ${opts.engine} motion tracking…`,
    activeModel: opts.engine,
  });

  try {
    const samples = await trackClipMotion({
      sourceAsset: asset,
      clipSourceStart: mc.sourceStart,
      clipSourceEnd: mc.sourceEnd,
      clipSpeed: mc.speed ?? 1,
      speedKeyframes: mc.keyframes?.speed,
      clipDuration: dur,
      anchorLocalSec,
      direction: opts.direction ?? 'full',
      initialBox: startBox,
      planeCorners: startCorners,
      sourceType: opts.sourceType,
      targetLabel: opts.label,
      engine: opts.engine,
      sampleFps: opts.sampleFps ?? (opts.sourceType === 'pixel-patch' || opts.sourceType === 'plane' ? 10 : 6),
      ...(trackInCanvasSpace
        ? {
            canvasAspect: dims.w / Math.max(1, dims.h),
            renderImageFrameInto: (ctx: CanvasRenderingContext2D, w: number, h: number, localSec: number) => {
              renderTransformedMediaToCanvas(ctx, w, h, mc, asset, mc.timelineStart + localSec);
            },
          }
        : {}),
      signal: opts.signal,
      onProgress: (info) =>
        useProjectStore.getState().setVisionJobStatus({ busy: true, ...info }),
    });

    if (samples.length === 0) return null;

    const firstRoi = startBox ?? samples[0];
    const latestMc =
      (useProjectStore.getState().project.mediaClips ?? []).find((m) => m.id === mc.id) ?? mc;
    const baseName = buildDefaultTrackName();
    const existingCount = getElementMotionTracks(latestMc).length;
    const uniqueName =
      opts.customName?.trim() || existingCount === 0
        ? baseName
        : `${baseName} ${existingCount + 1}`;

    const track: MotionTrackData = {
      id: `trk-${crypto.randomUUID().slice(0, 8)}`,
      name: uniqueName,
      engine: opts.engine,
      sourceType: opts.sourceType,
      coordinateSpace: trackInCanvasSpace ? 'canvas' : 'source',
      roi: { cx: firstRoi.cx, cy: firstRoi.cy, w: firstRoi.w, h: firstRoi.h },
      ...(startCorners && startCorners.length >= 4 ? { planeCorners: startCorners } : {}),
      defaultFollowSpeed: opts.followSpeed ?? 1,
      label: opts.label,
      sampleFps: opts.sampleFps ?? (opts.sourceType === 'pixel-patch' || opts.sourceType === 'plane' ? 10 : 6),
      anchorTime: Number(anchorLocalSec.toFixed(3)),
      samples,
      createdAt: Date.now(),
    };

    const nextFields = upsertMotionTrackOnElement(latestMc, track);
    useProjectStore.getState().updateMediaClip(mc.id, nextFields, true);
    useProjectStore.getState().setPendingTrackSelection(null);
    useProjectStore.getState().setAiDetectedCandidates([]);
    useProjectStore.getState().setPreviewToolMode('transform');
    useProjectStore
      .getState()
      .setStatusMessage(`Tracked "${track.name}" across ${samples.length} keyframes.`);
    return track;
  } finally {
    useProjectStore.getState().setVisionJobStatus(null);
  }
}

let activeAiBrushAbortController: AbortController | null = null;

/**
 * Segments a specific object/person from user brush strokes (`mask-ai-subject`) on Preview.
 */
export async function executeAiSubjectBrushMask(opts: {
  targetKind: 'media' | 'clip';
  targetId: string;
  strokes: Array<{ isPositive: boolean; points: Array<{ x: number; y: number }> }>;
  backend: 'mediapipe' | 'sam';
  autoScanClip?: boolean;
  mediaAssets: Record<string, ResolvedMediaAsset>;
  previewCanvasEl?: HTMLCanvasElement | null;
  signal?: AbortSignal;
}): Promise<boolean> {
  if (activeAiBrushAbortController) {
    activeAiBrushAbortController.abort();
  }
  const jobAbort = new AbortController();
  activeAiBrushAbortController = jobAbort;
  if (opts.signal) {
    if (opts.signal.aborted) jobAbort.abort();
    else opts.signal.addEventListener('abort', () => jobAbort.abort(), { once: true });
  }
  const effectiveSignal = jobAbort.signal;

  const store = useProjectStore.getState();
  const { project, playheadSec, aspectRatio, customAspectSize } = store;
  let initialResultMaskCanvas: HTMLCanvasElement | null = null;
  let initialResultAnchor: NormBox | null = null;
  let anchorTimelineSec = playheadSec;

  store.setVisionJobStatus({
    busy: true,
    progress: 0.1,
    message:
      opts.backend === 'sam'
        ? 'Segmenting subject with SlimSAM…'
        : 'Segmenting subject with MagicTouch…',
    activeModel: opts.backend === 'sam' ? 'SlimSAM' : 'MagicTouch',
  });

  try {
    let sourceEl: HTMLCanvasElement | null = null;
    let sw = 512;
    let sh = 288;
    let existingMask = createDefaultMaskConfig('ai-subject-brush');

    if (opts.targetKind === 'media') {
      const mc = (project.mediaClips ?? []).find((m) => m.id === opts.targetId);
      if (!mc) return false;
      existingMask = mc.mask ?? existingMask;
      const asset = findMediaAssetForClip(project, mc, opts.mediaAssets);
      if (!asset) return false;
      const captured = await syncAndCaptureMediaFrameForAi(
        mc,
        asset,
        playheadSec,
        aspectRatio,
        customAspectSize,
        'rendered-canvas',
      );
      sourceEl = captured.canvas;
      sw = captured.w;
      sh = captured.h;
    } else {
      const clip = project.clips.find((c) => c.id === opts.targetId);
      if (!clip || !opts.previewCanvasEl) return false;
      existingMask = clip.mask ?? existingMask;
      sourceEl = opts.previewCanvasEl;
      sw = opts.previewCanvasEl.width;
      sh = opts.previewCanvasEl.height;
    }

    if (!sourceEl) return false;

    const result = await segmentSpecificSubjectFromPrompts(sourceEl, sw, sh, opts.strokes, {
      clipId: opts.targetId,
      cacheTimeKey: playheadSec,
      backend: opts.backend,
      onProgress: (info) =>
        useProjectStore.getState().setVisionJobStatus({ busy: true, ...info }),
    });
    if (effectiveSignal.aborted) return false;
    initialResultMaskCanvas = result.maskCanvas;
    initialResultAnchor = result.anchor;

    if (opts.targetKind === 'media') {
      putCachedAutoHumanMask(
        buildAutoHumanMaskKey(
          opts.targetId,
          quantizeMaskTimeMs(playheadSec, 15),
          0.5,
          aspectRatio,
          'subject',
        ),
        result.maskCanvas,
      );
      notifyMaskCacheReady();
    }

    const nextMask = {
      ...existingMask,
      enabled: true,
      mode: 'ai-subject-brush' as const,
      aiBackend: opts.backend,
      brushMaskDataUrl: result.maskDataUrl,
      brushMaskWidth: result.maskWidth,
      brushMaskHeight: result.maskHeight,
      brushAnchor: result.anchor,
      shape: {
        ...existingMask.shape,
        cx: result.anchor.cx,
        cy: result.anchor.cy,
        w: result.anchor.w,
        h: result.anchor.h,
      },
      subjectPrompts: result.prompts,
    };

    if (opts.targetKind === 'media') {
      store.updateMediaClip(opts.targetId, { mask: nextMask }, true);
    } else {
      store.updateClip(opts.targetId, { mask: nextMask }, true);
    }
    store.bumpMaskCacheVersion();
    store.setStatusMessage(
      `Isolated subject mask (${result.usedEngine === 'sam' ? 'SlimSAM' : result.usedEngine === 'mediapipe' ? 'MagicTouch' : 'Color Region'}).`,
    );
  } finally {
    if (activeAiBrushAbortController === jobAbort) {
      useProjectStore.getState().setVisionJobStatus(null);
    }
  }

  // Automatically scan & re-segment the whole clip so mask follows human/object turns & movement
  if (
    opts.targetKind === 'media' &&
    opts.autoScanClip !== false &&
    initialResultMaskCanvas &&
    initialResultAnchor &&
    !effectiveSignal.aborted
  ) {
    await executeBakeAiSubjectMaskTrack(opts.targetId, opts.mediaAssets, {
      anchorTimelineSec,
      anchorBox: initialResultAnchor,
      anchorMaskCanvas: initialResultMaskCanvas,
      backend: opts.backend,
      signal: effectiveSignal,
    });
  }

  if (activeAiBrushAbortController === jobAbort) {
    activeAiBrushAbortController = null;
  }
  return !effectiveSignal.aborted;
}

/**
 * Scans the entire clip forward and backward from the anchor frame, updating and caching
 * per-frame AI silhouettes for any human or arbitrary object across turns and movement.
 */
export async function executeBakeAiSubjectMaskTrack(
  mediaClipId: string,
  mediaAssets: Record<string, ResolvedMediaAsset>,
  opts?: {
    anchorTimelineSec?: number;
    anchorBox?: NormBox;
    anchorMaskCanvas?: HTMLCanvasElement;
    backend?: 'mediapipe' | 'sam';
    sampleFps?: number;
    signal?: AbortSignal;
  },
): Promise<number> {
  const store = useProjectStore.getState();
  const { project, aspectRatio, customAspectSize, playheadSec } = store;
  const mc = (project.mediaClips ?? []).find((m) => m.id === mediaClipId);
  if (!mc || !mc.mask) return 0;
  const asset = findMediaAssetForClip(project, mc, mediaAssets);
  if (!asset) return 0;
  const dims = resolveAspectDimensions(aspectRatio, customAspectSize);

  const clipDur = Math.max(0.25, getMediaClipEnd(mc) - mc.timelineStart);
  const anchorTl = opts?.anchorTimelineSec ?? playheadSec;
  const anchorLocalSec = Math.max(0, Math.min(clipDur, anchorTl - mc.timelineStart));
  const backend = opts?.backend ?? mc.mask.aiBackend ?? 'mediapipe';

  let anchorMaskCanvas = opts?.anchorMaskCanvas ?? null;
  let anchorBox = opts?.anchorBox ?? mc.mask.brushAnchor ?? mc.mask.shape;

  if (!anchorMaskCanvas && mc.mask.brushMaskDataUrl) {
    const loadedImg = await preloadBrushMaskImage(mc.mask.brushMaskDataUrl);
    if (loadedImg) {
      const c = document.createElement('canvas');
      c.width = loadedImg.naturalWidth || 384;
      c.height = loadedImg.naturalHeight || 216;
      c.getContext('2d')!.drawImage(loadedImg, 0, 0, c.width, c.height);
      anchorMaskCanvas = c;
    }
  }
  if (!anchorMaskCanvas) {
    const captured = await syncAndCaptureMediaFrameForAi(
      mc,
      asset,
      anchorTl,
      aspectRatio,
      customAspectSize,
      'rendered-canvas',
    );
    const fallbackStrokes =
      (mc.mask.subjectPrompts ?? []).length > 0
        ? [
            {
              isPositive: true,
              points: (mc.mask.subjectPrompts ?? []).filter((p) => p.label === 1),
            },
            {
              isPositive: false,
              points: (mc.mask.subjectPrompts ?? []).filter((p) => p.label === 0),
            },
          ].filter((s) => s.points.length > 0)
        : [{ isPositive: true, points: [{ x: anchorBox.cx, y: anchorBox.cy }] }];
    const seg = await segmentSpecificSubjectFromPrompts(
      captured.canvas,
      captured.w,
      captured.h,
      fallbackStrokes,
      { clipId: mc.id, cacheTimeKey: anchorTl, backend },
    );
    anchorMaskCanvas = seg.maskCanvas;
    anchorBox = seg.anchor;
  }

  store.setVisionJobStatus({
    busy: true,
    progress: 0.08,
    message: 'Scanning clip & locking AI mask onto subject turns…',
    activeModel: backend === 'sam' ? 'SlimSAM' : 'MagicTouch',
  });

  try {
    const res = await bakeSubjectMaskTrackForClip({
      clipId: mc.id,
      sourceAsset: asset,
      clipTimelineStart: mc.timelineStart,
      clipSourceStart: mc.sourceStart,
      clipSourceEnd: mc.sourceEnd,
      clipDuration: clipDur,
      clipSpeed: mc.speed ?? 1,
      speedKeyframes: mc.keyframes?.speed,
      aspectRatio,
      renderWidth: dims.w,
      renderHeight: dims.h,
      anchorLocalSec,
      anchorBox,
      anchorMaskCanvas,
      backend,
      sampleFps: opts?.sampleFps ?? 10,
      signal: opts?.signal,
      renderFrameInto: (canvas, timelineSec) => {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        renderTransformedMediaToCanvas(ctx, canvas.width, canvas.height, mc, asset, timelineSec);
      },
      onProgress: (info) =>
        useProjectStore.getState().setVisionJobStatus({ busy: true, ...info }),
    });

    if (opts?.signal?.aborted) return 0;

    const latestClip = (useProjectStore.getState().project.mediaClips ?? []).find(
      (m) => m.id === mc.id,
    );
    if (latestClip?.mask) {
      const existingMaskTrack = getElementMotionTracks(latestClip).find(
        (t) => t.name === 'Subject Mask Track',
      );
      const motionTrack: MotionTrackData = {
        id: existingMaskTrack?.id ?? `trk-${crypto.randomUUID().slice(0, 8)}`,
        name: existingMaskTrack?.name || 'Subject Mask Track',
        engine: 'hybrid-ai',
        sourceType: existingMaskTrack?.sourceType ?? 'brush',
        coordinateSpace: 'canvas',
        roi: anchorBox,
        sampleFps: opts?.sampleFps ?? 10,
        anchorTime: Number(anchorLocalSec.toFixed(3)),
        samples: res.samples,
        createdAt: existingMaskTrack?.createdAt ?? Date.now(),
      };
      const nextTrackFields = upsertMotionTrackOnElement(latestClip, motionTrack);
      useProjectStore.getState().updateMediaClip(
        mc.id,
        {
          ...nextTrackFields,
          mask: {
            ...latestClip.mask,
            keyframes: res.keyframes,
          },
        },
        true,
      );
    }

    store.bumpMaskCacheVersion();
    store.setStatusMessage(
      `AI subject mask scanned & following across ${res.bakedCount} frames.`,
    );
    return res.bakedCount;
  } finally {
    if (!opts?.signal?.aborted || !activeAiBrushAbortController) {
      useProjectStore.getState().setVisionJobStatus(null);
    }
  }
}

/**
 * Pre-bakes all Auto-Human frames across a clip so playback & export run effortlessly.
 */
export async function executeBakeAutoHumanMask(
  mediaClipId: string,
  mediaAssets: Record<string, ResolvedMediaAsset>,
): Promise<number> {
  const store = useProjectStore.getState();
  const { project, aspectRatio, customAspectSize } = store;
  const mc = (project.mediaClips ?? []).find((m) => m.id === mediaClipId);
  if (!mc) return 0;
  const asset = findMediaAssetForClip(project, mc, mediaAssets);
  if (!asset) return 0;
  const dims = resolveAspectDimensions(aspectRatio, customAspectSize);

  store.setVisionJobStatus({
    busy: true,
    progress: 0.05,
    message: 'Baking AI Auto-Human masks across clip…',
    activeModel: 'SelfieSegmenter',
  });

  try {
    // Source-space mattes: they follow the person and stay valid if the clip is moved or zoomed
    const count = await bakeHumanSourceMattesForClip({
      mc,
      asset,
      clipDuration: Math.max(0.25, getMediaClipEnd(mc) - mc.timelineStart),
      frameW: dims.w,
      frameH: dims.h,
      onProgress: (info) =>
        useProjectStore.getState().setVisionJobStatus({ busy: true, ...info }),
    });
    store.bumpMaskCacheVersion();
    store.setStatusMessage(`Auto Human mask ready on ${count} frames — it now follows the person.`);
    return count;
  } finally {
    useProjectStore.getState().setVisionJobStatus(null);
  }
}
