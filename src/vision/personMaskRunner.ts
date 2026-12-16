/**
 * Store-facing actions for "Keep Person" masking: pick a person on the preview (box or click),
 * follow them through the clip, and list the people on the current frame as clickable boxes.
 */
import type { ClipMaskConfig, TimelineMediaClip } from '../types/project';
import type { ResolvedMediaAsset } from '../render/types';
import { resolveAspectDimensions } from '../lib/aspect';
import { evaluateElementTransformAndFx } from '../lib/keyframes';
import { getMediaClipEnd } from '../lib/videoTimeline';
import { syncVideoAssetToTime } from '../render/mediaCache';
import { useProjectStore, type DetectedAiPreviewCandidate } from '../store/useProjectStore';
import { clearAutoHumanMasksForClip, notifyMaskCacheReady, putCachedAutoHumanMask } from './maskCache';
import { getClipSourceTimeAt, personMatteCacheKey } from './personMatteCache';
import {
  bakePersonTrackForClip,
  detectPeopleOnFrame,
  pickPersonOnFrame,
} from './personSegmentation';
import {
  createDefaultMaskConfig,
  mapCanvasNormPointToSourceNorm,
  mapCanvasNormToSourceNorm,
  mapSourceNormToCanvasNorm,
  type NormBox,
} from './trackingMath';

let activeJob: AbortController | null = null;

function resolveClipAndAsset(
  mediaClipId: string,
  mediaAssets: Record<string, ResolvedMediaAsset>,
): { mc: TimelineMediaClip; asset: ResolvedMediaAsset } | null {
  const { project } = useProjectStore.getState();
  const mc = (project.mediaClips ?? []).find((m) => m.id === mediaClipId);
  if (!mc || (mc.kind !== 'video' && mc.kind !== 'image')) return null;
  const lib = project.mediaLibrary?.find((m) => m.id === mc.mediaId);
  const asset = lib ? mediaAssets[lib.blobRef] : undefined;
  return asset ? { mc, asset } : null;
}

/** Local clip time + source time + clip transform at the playhead. */
function frameContextAtPlayhead(mc: TimelineMediaClip) {
  const { playheadSec, aspectRatio, customAspectSize } = useProjectStore.getState();
  const dur = Math.max(0.2, getMediaClipEnd(mc) - mc.timelineStart);
  const localSec = Math.max(0, Math.min(dur, playheadSec - mc.timelineStart));
  return {
    localSec,
    srcTime: getClipSourceTimeAt(mc, localSec),
    evalTx: evaluateElementTransformAndFx(mc, localSec, 1),
    dims: resolveAspectDimensions(aspectRatio, customAspectSize),
  };
}

function cancelActiveJob(): AbortController {
  activeJob?.abort();
  const ac = new AbortController();
  activeJob = ac;
  return ac;
}

/** Stops a running person pick / tracking job. */
export function cancelPersonMaskJob(): void {
  activeJob?.abort();
  activeJob = null;
  useProjectStore.getState().setVisionJobStatus(null);
}

/**
 * Picks the person inside `canvasBox` (or under `canvasPoint`) on the preview frame at the playhead,
 * switches the clip's mask to "Keep Person", then follows that person through the whole clip.
 * Coordinates are normalized to the preview canvas.
 */
export async function executeSelectPersonMask(opts: {
  mediaClipId: string;
  mediaAssets: Record<string, ResolvedMediaAsset>;
  canvasBox?: NormBox;
  canvasPoint?: { x: number; y: number };
  trackClip?: boolean;
}): Promise<boolean> {
  const resolved = resolveClipAndAsset(opts.mediaClipId, opts.mediaAssets);
  const store = useProjectStore.getState();
  if (!resolved) {
    store.setStatusMessage('Select a video or image clip on the timeline first.');
    return false;
  }
  const { mc, asset } = resolved;
  const ac = cancelActiveJob();
  const { srcTime, evalTx, dims } = frameContextAtPlayhead(mc);
  const zoom = asset.kind === 'image' ? 1.03 : 1;

  const box = opts.canvasBox
    ? mapCanvasNormToSourceNorm(
        opts.canvasBox,
        asset.width,
        asset.height,
        dims.w,
        dims.h,
        evalTx,
        zoom,
        0.02,
      )
    : undefined;
  const point = opts.canvasPoint
    ? mapCanvasNormPointToSourceNorm(
        opts.canvasPoint,
        asset.width,
        asset.height,
        dims.w,
        dims.h,
        evalTx,
        zoom,
      )
    : undefined;

  store.setAiDetectedCandidates([]);
  store.setVisionJobStatus({
    busy: true,
    progress: 0.05,
    message: 'Finding the person you picked…',
    activeModel: 'PoseLandmarker',
  });

  try {
    if (asset.kind === 'video') {
      await syncVideoAssetToTime(asset.source as HTMLVideoElement, srcTime, true);
    }
    const picked = await pickPersonOnFrame(asset, { box, point }, (info) =>
      useProjectStore.getState().setVisionJobStatus({ busy: true, ...info }),
    );
    if (ac.signal.aborted) return false;
    if (!picked) {
      useProjectStore
        .getState()
        .setStatusMessage('No person found where you clicked. Drag a box around the person instead.');
      return false;
    }

    clearAutoHumanMasksForClip(mc.id);
    putCachedAutoHumanMask(personMatteCacheKey(mc.id, srcTime), picked.maskCanvas);
    notifyMaskCacheReady();

    const latest = (useProjectStore.getState().project.mediaClips ?? []).find((m) => m.id === mc.id);
    const prevMask = latest?.mask;
    const base: ClipMaskConfig =
      prevMask && prevMask.mode === 'person' ? prevMask : createDefaultMaskConfig('person');
    const nextMask: ClipMaskConfig = {
      ...base,
      enabled: true,
      mode: 'person',
      invert: false,
      personBox: picked.box,
      personAnchorSrcTime: Number(srcTime.toFixed(3)),
      personTrack: [{ srcTime: Number(srcTime.toFixed(3)), ...picked.box }],
    };
    useProjectStore.getState().updateMediaClip(mc.id, { mask: nextMask }, true);
    useProjectStore.getState().bumpMaskCacheVersion();
    useProjectStore
      .getState()
      .setStatusMessage(
        picked.matched
          ? `Person selected (${picked.instances.length} ${picked.instances.length === 1 ? 'person' : 'people'} in view). Everything else is now transparent.`
          : 'Could not isolate a full body here — keeping only the person-shaped area inside your box.',
      );
  } finally {
    if (activeJob === ac) useProjectStore.getState().setVisionJobStatus(null);
  }

  if (opts.trackClip !== false && asset.kind === 'video' && !ac.signal.aborted) {
    await executeTrackPersonMask(mc.id, opts.mediaAssets, ac);
  }
  return true;
}

/**
 * Follows the clip's chosen person forward and backward through the whole clip and stores the
 * tracked boxes on the mask (so preview and export use the same path).
 */
export async function executeTrackPersonMask(
  mediaClipId: string,
  mediaAssets: Record<string, ResolvedMediaAsset>,
  existingJob?: AbortController,
): Promise<number> {
  const resolved = resolveClipAndAsset(mediaClipId, mediaAssets);
  if (!resolved) return 0;
  const { mc, asset } = resolved;
  const mask = mc.mask;
  if (!mask || mask.mode !== 'person' || !mask.personBox) return 0;
  const ac = existingJob && activeJob === existingJob ? existingJob : cancelActiveJob();
  const anchorSrcTime = mask.personAnchorSrcTime ?? mc.sourceStart;

  useProjectStore.getState().setVisionJobStatus({
    busy: true,
    progress: 0.05,
    message: 'Following person through the clip…',
    activeModel: 'PoseLandmarker',
  });
  try {
    const track = await bakePersonTrackForClip({
      clipId: mc.id,
      asset,
      srcStart: mc.sourceStart,
      srcEnd: mc.sourceEnd,
      anchorSrcTime,
      anchorBox: mask.personBox,
      // 10 analysed frames/s for normal clips; fewer for very long ones (gaps are filled on demand
      // in the preview, and export always analyses the exact frame).
      sampleFps: Math.max(2, Math.min(10, 2400 / Math.max(1, Math.abs(mc.sourceEnd - mc.sourceStart)))),
      signal: ac.signal,
      onProgress: (info) => {
        if (!ac.signal.aborted) useProjectStore.getState().setVisionJobStatus({ busy: true, ...info });
      },
    });
    if (ac.signal.aborted) return 0;
    const latest = (useProjectStore.getState().project.mediaClips ?? []).find((m) => m.id === mc.id);
    if (!latest?.mask || latest.mask.mode !== 'person') return 0;
    useProjectStore
      .getState()
      .updateMediaClip(mc.id, { mask: { ...latest.mask, personTrack: track } }, true);
    useProjectStore.getState().bumpMaskCacheVersion();
    const lost = track.filter((s) => s.lost).length;
    useProjectStore
      .getState()
      .setStatusMessage(
        lost > 0
          ? `Person followed across ${track.length} frames (${lost} predicted where they were hidden).`
          : `Person followed across ${track.length} frames.`,
      );
    return track.length;
  } finally {
    if (activeJob === ac) {
      activeJob = null;
      useProjectStore.getState().setVisionJobStatus(null);
    }
  }
}

/** Shows every person on the current frame as a clickable box on the preview. */
export async function detectPeopleForPersonMask(
  mediaClipId: string,
  mediaAssets: Record<string, ResolvedMediaAsset>,
): Promise<number> {
  const resolved = resolveClipAndAsset(mediaClipId, mediaAssets);
  const store = useProjectStore.getState();
  if (!resolved) return 0;
  const { mc, asset } = resolved;
  const { srcTime, evalTx, dims } = frameContextAtPlayhead(mc);
  store.setVisionJobStatus({
    busy: true,
    progress: 0.1,
    message: 'Finding people in this frame…',
    activeModel: 'PoseLandmarker',
  });
  try {
    if (asset.kind === 'video') {
      await syncVideoAssetToTime(asset.source as HTMLVideoElement, srcTime, true);
    }
    const people = await detectPeopleOnFrame(asset.source, asset.width, asset.height, (info) =>
      useProjectStore.getState().setVisionJobStatus({ busy: true, ...info }),
    );
    const zoom = asset.kind === 'image' ? 1.03 : 1;
    const candidates: DetectedAiPreviewCandidate[] = people.map((box, i) => ({
      box,
      canvasBox: mapSourceNormToCanvasNorm(box, asset.width, asset.height, dims.w, dims.h, evalTx, zoom),
      label: `Person ${i + 1}`,
      score: 1,
      kind: 'human',
    }));
    useProjectStore.getState().setAiDetectedCandidates(candidates);
    useProjectStore
      .getState()
      .setStatusMessage(
        candidates.length > 0
          ? `Found ${candidates.length} ${candidates.length === 1 ? 'person' : 'people'} — click the one to keep, or drag a box.`
          : 'No people found on this frame. Drag a box around the person to keep.',
      );
    return candidates.length;
  } finally {
    useProjectStore.getState().setVisionJobStatus(null);
  }
}
