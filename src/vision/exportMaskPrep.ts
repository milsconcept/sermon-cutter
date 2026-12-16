import type { AspectRatio, MediaLibraryItem, Project, TimelineMediaClip } from '../types/project';
import type { ResolvedMediaAsset } from '../render/types';
import { getMediaClipEnd } from '../lib/videoTimeline';
import { evaluateElementTransformAndFx } from '../lib/keyframes';
import { applyElementTransformAndColor, getMediaClipBaseBox } from '../render/previewElements';
import { drawCoverMedia } from '../render/textEffects';
import {
  buildAutoHumanMaskKey,
  getCachedAutoHumanMask,
  putCachedAutoHumanMask,
  quantizeMaskTimeMs,
} from './maskCache';
import {
  computeAutoHumanMaskFromCanvas,
  segmentSpecificSubjectFromPrompts,
} from './aiVisionEngine';
import { evaluateMaskShapeAtTime } from './trackingMath';
import { getClipSourceTimeAt } from './personMatteCache';
import { preparePersonMatteAt } from './personSegmentation';
import { prepareHumanSourceMatteAt } from './humanSourceMatte';

let prepCanvas: HTMLCanvasElement | null = null;

function getPrepCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  prepCanvas = prepCanvas || document.createElement('canvas');
  if (prepCanvas.width !== w) prepCanvas.width = w;
  if (prepCanvas.height !== h) prepCanvas.height = h;
  const ctx = prepCanvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { canvas: prepCanvas, ctx };
}

export function renderTransformedMediaToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  mc: TimelineMediaClip,
  asset: ResolvedMediaAsset,
  timelineSec: number,
): void {
  const localSec = Math.max(0, timelineSec - mc.timelineStart);
  const evalState = evaluateElementTransformAndFx(mc, localSec, 1);
  ctx.save();
  applyElementTransformAndColor(
    ctx,
    getMediaClipBaseBox(width, height),
    evalState,
    width,
    height,
    '',
  );
  const zoom = asset.kind === 'image' ? 1.03 : 1.0;
  drawCoverMedia(ctx, asset.source, asset.width, asset.height, 0, 0, width, height, zoom);
  ctx.restore();
}

/**
 * Computes and caches Auto-Human alpha mattes synchronously-ready before `renderFrame()` during export.
 */
export async function prepareAutoHumanMasksAtTime(
  timelineSec: number,
  project: Project,
  mediaAssets: Record<string, ResolvedMediaAsset>,
  aspectRatio: AspectRatio,
  renderW: number,
  renderH: number,
): Promise<void> {
  if (typeof document === 'undefined') return;
  const mediaClips = project.mediaClips ?? [];
  const activeMasked = mediaClips.filter(
    (mc) =>
      (mc.kind === 'video' || mc.kind === 'image' || mc.kind === 'subproject') &&
      mc.mask?.enabled &&
      (mc.mask.mode === 'auto-human' ||
        mc.mask.mode === 'ai-subject-brush' ||
        mc.mask.mode === 'person') &&
      timelineSec >= mc.timelineStart &&
      timelineSec <= getMediaClipEnd(mc),
  );
  if (activeMasked.length === 0) return;

  const scaleFactor = Math.min(1, 512 / Math.max(renderW, renderH));
  const w = Math.max(64, Math.round(renderW * scaleFactor));
  const h = Math.max(64, Math.round(renderH * scaleFactor));
  const libMap = new Map<string, MediaLibraryItem>((project.mediaLibrary ?? []).map((m) => [m.id, m]));

  for (const mc of activeMasked) {
    const item = libMap.get(mc.mediaId);
    const asset = item ? mediaAssets[item.blobRef] : undefined;
    if (!asset) continue;

    if (mc.mask?.mode === 'person') {
      // Source-space matte: the exporter has already synced the video element to this frame.
      const localSec = Math.max(0, timelineSec - mc.timelineStart);
      await preparePersonMatteAt(mc.id, mc.mask, asset, getClipSourceTimeAt(mc, localSec));
      continue;
    }

    if (mc.mask?.mode === 'ai-subject-brush') {
      const bucket = quantizeMaskTimeMs(timelineSec, 15);
      const key = buildAutoHumanMaskKey(mc.id, bucket, 0.5, aspectRatio, 'subject');
      if (getCachedAutoHumanMask(key)) continue;

      const prompts = mc.mask.subjectPrompts ?? [];
      if (prompts.length === 0) continue;
      const anchor = mc.mask.brushAnchor ?? mc.mask.shape;
      const localSec = Math.max(0, timelineSec - mc.timelineStart);
      const curBox = evaluateMaskShapeAtTime(mc.mask, localSec);
      const sx = anchor.w > 0.02 ? curBox.w / anchor.w : 1;
      const sy = anchor.h > 0.02 ? curBox.h / anchor.h : 1;
      const warpedStrokes = [
        {
          isPositive: true,
          points: prompts
            .filter((p) => p.label === 1)
            .map((p) => ({
              x: Math.min(0.99, Math.max(0.01, curBox.cx + (p.x - anchor.cx) * sx)),
              y: Math.min(0.99, Math.max(0.01, curBox.cy + (p.y - anchor.cy) * sy)),
            })),
        },
        {
          isPositive: false,
          points: prompts
            .filter((p) => p.label === 0)
            .map((p) => ({
              x: Math.min(0.99, Math.max(0.01, curBox.cx + (p.x - anchor.cx) * sx)),
              y: Math.min(0.99, Math.max(0.01, curBox.cy + (p.y - anchor.cy) * sy)),
            })),
        },
      ].filter((s) => s.points.length > 0);
      if (warpedStrokes.length === 0) continue;

      const prep = getPrepCanvas(w, h);
      if (!prep) continue;
      renderTransformedMediaToCanvas(prep.ctx, w, h, mc, asset, timelineSec);
      const res = await segmentSpecificSubjectFromPrompts(prep.canvas, w, h, warpedStrokes, {
        clipId: mc.id,
        cacheTimeKey: timelineSec,
        backend: mc.mask.aiBackend ?? 'mediapipe',
      });
      putCachedAutoHumanMask(key, res.maskCanvas);
      continue;
    }

    if (mc.kind === 'subproject') {
      // Nested timelines have no single source frame: keep the old output-space matte
      const thresh = mc.mask?.humanThreshold ?? 0.5;
      const bucket = quantizeMaskTimeMs(timelineSec, 15);
      const key = buildAutoHumanMaskKey(mc.id, bucket, thresh, aspectRatio, 'human');
      if (getCachedAutoHumanMask(key)) continue;
      const prep = getPrepCanvas(w, h);
      if (!prep) continue;
      renderTransformedMediaToCanvas(prep.ctx, w, h, mc, asset, timelineSec);
      const maskCanvas = await computeAutoHumanMaskFromCanvas(prep.canvas, thresh);
      if (maskCanvas) putCachedAutoHumanMask(key, maskCanvas);
      continue;
    }

    // Auto Human: source-space matte of the exact frame (the exporter has synced the video to it)
    await prepareHumanSourceMatteAt(mc, asset, timelineSec, renderW, renderH);
  }
}
