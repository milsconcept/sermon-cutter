import { useRef, useState } from 'react';
import {
  BoxSelect,
  Check,
  Crosshair,
  Eraser,
  Paintbrush,
  Sparkles,
  SquareDashedBottom,
  UserCheck,
  X,
} from 'lucide-react';
import type { ClipMaskMode, PlanarQuadPoint, Project } from '../types/project';
import type { PreviewElementBox } from '../render/previewElements';
import type { ResolvedMediaAsset } from '../render/types';
import { useResolvedMediaAssets } from '../render/mediaCache';
import { evaluateElementTransformAndFx } from '../lib/keyframes';
import { getActiveMotionTrack, getElementMotionTracks } from '../lib/motionTracks';
import { useProjectStore } from '../store/useProjectStore';
import {
  computeMaskCentroidAndBox,
  createDefaultMaskConfig,
  evaluateMaskShapeAtTime,
  mapCanvasNormPointToSourceNorm,
  mapCanvasNormToSourceNorm,
  mapSourceNormPointToCanvasNorm,
  mapSourceNormToCanvasNorm,
  type NormBox,
} from '../vision/trackingMath';
import { preloadBrushMaskImage } from '../vision/maskCache';
import { getClipSourceTimeAt, getPersonBoxAt } from '../vision/personMatteCache';
import { detectPeopleForPersonMask, executeSelectPersonMask } from '../vision/personMaskRunner';
import {
  executeAiSubjectBrushMask,
  executeClipMotionTracking,
} from '../vision/trackRunner';

function buildStrokesFromCandidateBox(
  box: NormBox,
): Array<{ isPositive: boolean; points: Array<{ x: number; y: number }> }> {
  const clampN = (n: number) => Math.min(0.99, Math.max(0.01, n));
  const posPts = [
    { x: clampN(box.cx), y: clampN(box.cy) },
    { x: clampN(box.cx - box.w * 0.16), y: clampN(box.cy - box.h * 0.16) },
    { x: clampN(box.cx + box.w * 0.16), y: clampN(box.cy + box.h * 0.16) },
    { x: clampN(box.cx), y: clampN(box.cy - box.h * 0.24) },
  ];
  const padX = Math.max(0.03, box.w * 0.5 + 0.04);
  const padY = Math.max(0.03, box.h * 0.5 + 0.04);
  const negPts = [
    { x: clampN(box.cx - padX), y: clampN(box.cy) },
    { x: clampN(box.cx + padX), y: clampN(box.cy) },
    { x: clampN(box.cx), y: clampN(box.cy - padY) },
    { x: clampN(box.cx), y: clampN(box.cy + padY) },
  ];
  return [
    { isPositive: true, points: posPts },
    { isPositive: false, points: negPts },
  ];
}

interface PreviewVisionOverlaySvgProps {
  dims: { w: number; h: number };
  playheadSec: number;
  project: Project;
  mediaAssets: Record<string, ResolvedMediaAsset>;
  selectedPreviewEl: PreviewElementBox | null;
  clientToCanvasPt: (clientX: number, clientY: number) => { x: number; y: number };
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getSelectedRawElement(project: Project, el: PreviewElementBox | null) {
  if (!el) return null;
  return el.kind === 'media'
    ? (project.mediaClips ?? []).find((m) => m.id === el.id) ?? null
    : project.clips.find((c) => c.id === el.id) ?? null;
}

/**
 * Interactive SVG graphics rendered inside `<svg ref={gizmoSvgRef}>` plus pointer capture handlers
 * for drawing tracking boxes/brushes, AI candidate selection, and shape/brush/AI subject masking.
 */
export function usePreviewVisionInteraction({
  dims,
  playheadSec,
  project,
  mediaAssets,
  selectedPreviewEl,
  clientToCanvasPt,
  canvasRef,
}: PreviewVisionOverlaySvgProps) {
  const previewToolMode = useProjectStore((s) => s.previewToolMode);
  const previewBrushRadiusPx = useProjectStore((s) => s.previewBrushRadiusPx);
  const aiBrushIsNegative = useProjectStore((s) => s.aiBrushIsNegative);
  const aiSubjectStrokes = useProjectStore((s) => s.aiSubjectStrokes);
  const pendingTrackSelection = useProjectStore((s) => s.pendingTrackSelection);
  const aiDetectedCandidates = useProjectStore((s) => s.aiDetectedCandidates);
  const setAiSubjectStrokes = useProjectStore((s) => s.setAiSubjectStrokes);

  const [draftBox, setDraftBox] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [liveBrushStroke, setLiveBrushStroke] = useState<Array<{ x: number; y: number }>>([]);
  const [cursorPt, setCursorPt] = useState<{ x: number; y: number } | null>(null);

  const paintCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const rawSelected = getSelectedRawElement(project, selectedPreviewEl);
  const activeMediaClip =
    rawSelected && 'mediaId' in rawSelected ? rawSelected : null;

  const commitMaskPatch = (
    maskPatch: Partial<NonNullable<typeof rawSelected>['mask']>,
    recordHistory = true,
  ) => {
    if (!selectedPreviewEl || !rawSelected) return;
    const baseMask = rawSelected.mask ?? createDefaultMaskConfig('rect');
    const nextMask = { ...baseMask, ...maskPatch };
    if (selectedPreviewEl.kind === 'media') {
      useProjectStore
        .getState()
        .updateMediaClip(selectedPreviewEl.id, { mask: nextMask }, recordHistory);
    } else {
      useProjectStore
        .getState()
        .updateClip(selectedPreviewEl.id, { mask: nextMask }, recordHistory);
    }
  };

  const resolveCanvasToSourceRoi = (canvasRoi: NormBox, minSize = 0.03): NormBox => {
    if (!activeMediaClip) return canvasRoi;
    const libItem = project.mediaLibrary?.find((m) => m.id === activeMediaClip.mediaId);
    const asset = libItem ? mediaAssets[libItem.blobRef] : undefined;
    if (!asset) return canvasRoi;
    const localSec = Math.max(0, playheadSec - activeMediaClip.timelineStart);
    const evalTx = evaluateElementTransformAndFx(activeMediaClip, localSec, 1);
    return mapCanvasNormToSourceNorm(
      canvasRoi,
      asset.width,
      asset.height,
      dims.w,
      dims.h,
      evalTx,
      asset.kind === 'image' ? 1.03 : 1,
      minSize,
    );
  };

  const resolveCanvasPointToSource = (pt: PlanarQuadPoint): PlanarQuadPoint => {
    if (!activeMediaClip) return pt;
    const libItem = project.mediaLibrary?.find((m) => m.id === activeMediaClip.mediaId);
    const asset = libItem ? mediaAssets[libItem.blobRef] : undefined;
    if (!asset) return pt;
    const localSec = Math.max(0, playheadSec - activeMediaClip.timelineStart);
    const evalTx = evaluateElementTransformAndFx(activeMediaClip, localSec, 1);
    return mapCanvasNormPointToSourceNorm(
      pt,
      asset.width,
      asset.height,
      dims.w,
      dims.h,
      evalTx,
      asset.kind === 'image' ? 1.03 : 1,
    );
  };

  const commitPendingPlane = (corners: PlanarQuadPoint[]) => {
    if (!selectedPreviewEl || corners.length < 4) return;
    const xs = corners.map((c) => c.x);
    const ys = corners.map((c) => c.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const canvasRoi: NormBox = {
      cx: clamp((minX + maxX) * 0.5, 0.02, 0.98),
      cy: clamp((minY + maxY) * 0.5, 0.02, 0.98),
      w: clamp(maxX - minX, 0.04, 0.96),
      h: clamp(maxY - minY, 0.04, 0.96),
    };
    const planeCorners = corners.map(resolveCanvasPointToSource);
    const roi = resolveCanvasToSourceRoi(canvasRoi);
    useProjectStore.getState().setPendingTrackSelection({
      targetKind: selectedPreviewEl.kind,
      targetId: selectedPreviewEl.id,
      sourceType: 'plane',
      roi,
      canvasRoi,
      planeCorners,
      canvasPlaneCorners: corners,
      anchorTimeSec: playheadSec,
      label: 'Surface Plane',
    });
  };

  const handleTrackPixelPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!selectedPreviewEl) return false;
    const start = clientToCanvasPt(e.clientX, e.clientY);
    setDraftBox({ x1: start.x, y1: start.y, x2: start.x, y2: start.y });

    const onMove = (ev: PointerEvent) => {
      const cur = clientToCanvasPt(ev.clientX, ev.clientY);
      setDraftBox({ x1: start.x, y1: start.y, x2: cur.x, y2: cur.y });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const end = clientToCanvasPt(ev.clientX, ev.clientY);
      setDraftBox(null);
      const dx = Math.abs(end.x - start.x);
      const dy = Math.abs(end.y - start.y);

      let canvasRoi: NormBox;
      if (dx < 8 && dy < 8) {
        // Single click places a tight 28x28px pixel patch centered on clicked detail (button, logo, eye, mic)
        const patchPx = Math.max(18, Math.min(44, dims.w * 0.025));
        canvasRoi = {
          cx: clamp(end.x / dims.w, 0.02, 0.98),
          cy: clamp(end.y / dims.h, 0.02, 0.98),
          w: clamp(patchPx / dims.w, 0.015, 0.14),
          h: clamp(patchPx / dims.h, 0.015, 0.14),
        };
      } else {
        const minX = Math.max(0, Math.min(start.x, end.x));
        const maxX = Math.min(dims.w, Math.max(start.x, end.x));
        const minY = Math.max(0, Math.min(start.y, end.y));
        const maxY = Math.min(dims.h, Math.max(start.y, end.y));
        canvasRoi = {
          cx: clamp(((minX + maxX) * 0.5) / dims.w, 0.02, 0.98),
          cy: clamp(((minY + maxY) * 0.5) / dims.h, 0.02, 0.98),
          w: clamp((maxX - minX) / dims.w, 0.015, 0.35),
          h: clamp((maxY - minY) / dims.h, 0.015, 0.35),
        };
      }
      const sourceRoi = resolveCanvasToSourceRoi(canvasRoi, 0.012);
      useProjectStore.getState().setPendingTrackSelection({
        targetKind: selectedPreviewEl.kind,
        targetId: selectedPreviewEl.id,
        sourceType: 'pixel-patch',
        roi: sourceRoi,
        canvasRoi,
        anchorTimeSec: playheadSec,
        label: 'Pixel Patch',
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return true;
  };

  const handleTrackPlanePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!selectedPreviewEl) return false;
    const start = clientToCanvasPt(e.clientX, e.clientY);
    setDraftBox({ x1: start.x, y1: start.y, x2: start.x, y2: start.y });

    const onMove = (ev: PointerEvent) => {
      const cur = clientToCanvasPt(ev.clientX, ev.clientY);
      setDraftBox({ x1: start.x, y1: start.y, x2: cur.x, y2: cur.y });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const end = clientToCanvasPt(ev.clientX, ev.clientY);
      setDraftBox(null);
      const dx = Math.abs(end.x - start.x);
      const dy = Math.abs(end.y - start.y);

      let minX: number;
      let maxX: number;
      let minY: number;
      let maxY: number;
      if (dx < 14 && dy < 14) {
        const cx = clamp(end.x / dims.w, 0.12, 0.88);
        const cy = clamp(end.y / dims.h, 0.12, 0.88);
        minX = cx - 0.14;
        maxX = cx + 0.14;
        minY = cy - 0.11;
        maxY = cy + 0.11;
      } else {
        minX = clamp(Math.min(start.x, end.x) / dims.w, 0.02, 0.94);
        maxX = clamp(Math.max(start.x, end.x) / dims.w, minX + 0.04, 0.98);
        minY = clamp(Math.min(start.y, end.y) / dims.h, 0.02, 0.94);
        maxY = clamp(Math.max(start.y, end.y) / dims.h, minY + 0.04, 0.98);
      }
      commitPendingPlane([
        { x: Number(minX.toFixed(4)), y: Number(minY.toFixed(4)) },
        { x: Number(maxX.toFixed(4)), y: Number(minY.toFixed(4)) },
        { x: Number(maxX.toFixed(4)), y: Number(maxY.toFixed(4)) },
        { x: Number(minX.toFixed(4)), y: Number(maxY.toFixed(4)) },
      ]);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return true;
  };

  const handlePendingPlaneCornerDrag = (
    e: React.PointerEvent<SVGElement>,
    cornerIndex: number,
  ) => {
    if (!pendingTrackSelection?.canvasPlaneCorners) return;
    e.stopPropagation();
    e.preventDefault();
    const baseCorners = pendingTrackSelection.canvasPlaneCorners.map((pt) => ({ ...pt }));

    const onMove = (ev: PointerEvent) => {
      const cur = clientToCanvasPt(ev.clientX, ev.clientY);
      const nextCorners = baseCorners.map((pt, idx) =>
        idx === cornerIndex
          ? {
              x: clamp(Number((cur.x / dims.w).toFixed(4)), 0.01, 0.99),
              y: clamp(Number((cur.y / dims.h).toFixed(4)), 0.01, 0.99),
            }
          : pt,
      );
      commitPendingPlane(nextCorners);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleTrackBoxPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!selectedPreviewEl) return false;
    const start = clientToCanvasPt(e.clientX, e.clientY);
    setDraftBox({ x1: start.x, y1: start.y, x2: start.x, y2: start.y });

    const onMove = (ev: PointerEvent) => {
      const cur = clientToCanvasPt(ev.clientX, ev.clientY);
      setDraftBox({ x1: start.x, y1: start.y, x2: cur.x, y2: cur.y });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const end = clientToCanvasPt(ev.clientX, ev.clientY);
      setDraftBox(null);
      const minX = Math.max(0, Math.min(start.x, end.x));
      const maxX = Math.min(dims.w, Math.max(start.x, end.x));
      const minY = Math.max(0, Math.min(start.y, end.y));
      const maxY = Math.min(dims.h, Math.max(start.y, end.y));
      const bw = maxX - minX;
      const bh = maxY - minY;
      if (bw < 12 || bh < 12) return;

      const canvasRoi: NormBox = {
        cx: clamp((minX + bw * 0.5) / dims.w, 0.02, 0.98),
        cy: clamp((minY + bh * 0.5) / dims.h, 0.02, 0.98),
        w: clamp(bw / dims.w, 0.03, 0.95),
        h: clamp(bh / dims.h, 0.03, 0.95),
      };
      const sourceRoi = resolveCanvasToSourceRoi(canvasRoi);
      useProjectStore.getState().setPendingTrackSelection({
        targetKind: selectedPreviewEl.kind,
        targetId: selectedPreviewEl.id,
        sourceType: 'box',
        roi: sourceRoi,
        canvasRoi,
        anchorTimeSec: playheadSec,
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return true;
  };

  const handleTrackBrushPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!selectedPreviewEl) return false;
    const pts: Array<{ x: number; y: number }> = [];
    const addPt = (cx: number, cy: number) => {
      const p = clientToCanvasPt(cx, cy);
      pts.push({ x: clamp(p.x / dims.w, 0, 1), y: clamp(p.y / dims.h, 0, 1) });
      setLiveBrushStroke([...pts]);
    };
    addPt(e.clientX, e.clientY);

    const onMove = (ev: PointerEvent) => addPt(ev.clientX, ev.clientY);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (pts.length === 0) return;

      const padX = (previewBrushRadiusPx * (dims.w / 1080)) / dims.w;
      const padY = (previewBrushRadiusPx * (dims.w / 1080)) / dims.h;
      let minX = 1;
      let maxX = 0;
      let minY = 1;
      let maxY = 0;
      for (const pt of pts) {
        minX = Math.min(minX, pt.x);
        maxX = Math.max(maxX, pt.x);
        minY = Math.min(minY, pt.y);
        maxY = Math.max(maxY, pt.y);
      }
      minX = clamp(minX - padX, 0.01, 0.98);
      maxX = clamp(maxX + padX, minX + 0.04, 0.99);
      minY = clamp(minY - padY, 0.01, 0.98);
      maxY = clamp(maxY + padY, minY + 0.04, 0.99);

      const canvasRoi: NormBox = {
        cx: clamp((minX + maxX) * 0.5, 0.02, 0.98),
        cy: clamp((minY + maxY) * 0.5, 0.02, 0.98),
        w: clamp(maxX - minX, 0.04, 0.96),
        h: clamp(maxY - minY, 0.04, 0.96),
      };
      const sourceRoi = resolveCanvasToSourceRoi(canvasRoi);
      useProjectStore.getState().setPendingTrackSelection({
        targetKind: selectedPreviewEl.kind,
        targetId: selectedPreviewEl.id,
        sourceType: 'brush',
        roi: sourceRoi,
        canvasRoi,
        anchorTimeSec: playheadSec,
      });
      setLiveBrushStroke([]);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return true;
  };

  const handleManualMaskBrushPointerDown = async (
    e: React.PointerEvent<SVGSVGElement>,
    eraseMode: boolean,
  ) => {
    if (!selectedPreviewEl || !rawSelected) return;
    const maskW = 512;
    const maskH = Math.max(64, Math.round((maskW * dims.h) / Math.max(1, dims.w)));
    const pCanvas = (paintCanvasRef.current =
      paintCanvasRef.current || document.createElement('canvas'));
    pCanvas.width = maskW;
    pCanvas.height = maskH;
    const pCtx = pCanvas.getContext('2d')!;
    pCtx.clearRect(0, 0, maskW, maskH);

    const existingUrl = rawSelected.mask?.brushMaskDataUrl;
    if (existingUrl) {
      const img = await preloadBrushMaskImage(existingUrl);
      if (img) pCtx.drawImage(img, 0, 0, maskW, maskH);
    } else if (eraseMode) {
      // First erase stroke on fresh layer keeps whole layer initially visible
      pCtx.fillStyle = '#ffffff';
      pCtx.fillRect(0, 0, maskW, maskH);
    }

    const rPx = Math.max(3, (previewBrushRadiusPx / 1080) * maskW);
    const drawDot = (nx: number, ny: number, prevNx?: number, prevNy?: number) => {
      pCtx.save();
      pCtx.globalCompositeOperation = eraseMode ? 'destination-out' : 'source-over';
      pCtx.strokeStyle = '#ffffff';
      pCtx.fillStyle = '#ffffff';
      pCtx.lineCap = 'round';
      pCtx.lineJoin = 'round';
      pCtx.lineWidth = rPx * 2;
      pCtx.beginPath();
      if (prevNx !== undefined && prevNy !== undefined) {
        pCtx.moveTo(prevNx * maskW, prevNy * maskH);
        pCtx.lineTo(nx * maskW, ny * maskH);
        pCtx.stroke();
      } else {
        pCtx.arc(nx * maskW, ny * maskH, rPx, 0, Math.PI * 2);
        pCtx.fill();
      }
      pCtx.restore();
    };

    const startPt = clientToCanvasPt(e.clientX, e.clientY);
    let lastNx = clamp(startPt.x / dims.w, 0, 1);
    let lastNy = clamp(startPt.y / dims.h, 0, 1);
    drawDot(lastNx, lastNy);

    const flush = (recHistory: boolean) => {
      const url = pCanvas.toDataURL('image/png');
      const rgba = pCtx.getImageData(0, 0, maskW, maskH).data;
      const anchor = computeMaskCentroidAndBox(rgba, maskW, maskH, 0.2, true) ?? {
        cx: 0.5,
        cy: 0.5,
        w: 0.4,
        h: 0.4,
      };
      const curMode: ClipMaskMode =
        rawSelected.mask?.mode === 'ai-subject-brush' ? 'ai-subject-brush' : 'brush';
      commitMaskPatch(
        {
          enabled: true,
          mode: curMode,
          brushMaskDataUrl: url,
          brushMaskWidth: maskW,
          brushMaskHeight: maskH,
          brushAnchor: anchor,
        },
        recHistory,
      );
      useProjectStore.getState().bumpMaskCacheVersion();
    };
    flush(false);

    const onMove = (ev: PointerEvent) => {
      const cur = clientToCanvasPt(ev.clientX, ev.clientY);
      const nx = clamp(cur.x / dims.w, 0, 1);
      const ny = clamp(cur.y / dims.h, 0, 1);
      drawDot(nx, ny, lastNx, lastNy);
      lastNx = nx;
      lastNy = ny;
      flush(false);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      flush(true);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleAiSubjectBrushPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!selectedPreviewEl || !rawSelected) return;
    const isPositive = !(e.altKey || e.button === 2 || aiBrushIsNegative);
    const pts: Array<{ x: number; y: number }> = [];
    const addPt = (cx: number, cy: number) => {
      const p = clientToCanvasPt(cx, cy);
      pts.push({ x: clamp(p.x / dims.w, 0, 1), y: clamp(p.y / dims.h, 0, 1) });
      setLiveBrushStroke([...pts]);
    };
    addPt(e.clientX, e.clientY);

    const onMove = (ev: PointerEvent) => addPt(ev.clientX, ev.clientY);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setLiveBrushStroke([]);
      if (pts.length === 0) return;

      const nextStrokes = [...aiSubjectStrokes, { isPositive, points: pts }];
      setAiSubjectStrokes(nextStrokes);
      const backend = rawSelected.mask?.aiBackend ?? 'mediapipe';
      void executeAiSubjectBrushMask({
        targetKind: selectedPreviewEl.kind,
        targetId: selectedPreviewEl.id,
        strokes: nextStrokes,
        backend,
        mediaAssets,
        previewCanvasEl: canvasRef.current,
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleMaskShapeDrag = (
    e: React.PointerEvent,
    dragKind: 'move' | 'scale' | 'rotate' | 'vertex',
    vertexIndex?: number,
  ) => {
    if (!selectedPreviewEl || !rawSelected?.mask) return;
    e.stopPropagation();
    e.preventDefault();
    const mask = rawSelected.mask;
    const orig = { ...mask.shape, points: mask.shape.points?.map((p) => ({ ...p })) };
    const start = clientToCanvasPt(e.clientX, e.clientY);
    const cxPx = orig.cx * dims.w;
    const cyPx = orig.cy * dims.h;
    const startDist = Math.max(12, Math.hypot(start.x - cxPx, start.y - cyPx));
    const startAng = (Math.atan2(start.y - cyPx, start.x - cxPx) * 180) / Math.PI;
    let latestShape = orig;

    const onMove = (ev: PointerEvent) => {
      const cur = clientToCanvasPt(ev.clientX, ev.clientY);
      if (dragKind === 'move') {
        const dx = (cur.x - start.x) / dims.w;
        const dy = (cur.y - start.y) / dims.h;
        latestShape = {
          ...orig,
          cx: clamp(Number((orig.cx + dx).toFixed(4)), 0.02, 0.98),
          cy: clamp(Number((orig.cy + dy).toFixed(4)), 0.02, 0.98),
          ...(orig.points
            ? {
                points: orig.points.map((pt) => ({
                  x: clamp(Number((pt.x + dx).toFixed(4)), 0.01, 0.99),
                  y: clamp(Number((pt.y + dy).toFixed(4)), 0.01, 0.99),
                })),
              }
            : {}),
        };
      } else if (dragKind === 'scale') {
        const curDist = Math.max(10, Math.hypot(cur.x - cxPx, cur.y - cyPx));
        const ratio = curDist / startDist;
        latestShape = {
          ...orig,
          w: clamp(Number((orig.w * ratio).toFixed(4)), 0.04, 1.5),
          h: clamp(Number((orig.h * ratio).toFixed(4)), 0.04, 1.5),
        };
      } else if (dragKind === 'rotate') {
        const curAng = (Math.atan2(cur.y - cyPx, cur.x - cxPx) * 180) / Math.PI;
        let nextRot = (orig.rotation ?? 0) + (curAng - startAng);
        if (ev.shiftKey) nextRot = Math.round(nextRot / 15) * 15;
        latestShape = { ...orig, rotation: Number(nextRot.toFixed(1)) };
      } else if (dragKind === 'vertex' && vertexIndex !== undefined && orig.points) {
        const nextPts = orig.points.map((pt, idx) =>
          idx === vertexIndex
            ? {
                x: clamp(Number((cur.x / dims.w).toFixed(4)), 0.01, 0.99),
                y: clamp(Number((cur.y / dims.h).toFixed(4)), 0.01, 0.99),
              }
            : pt,
        );
        latestShape = { ...orig, points: nextPts };
      }
      commitMaskPatch({ shape: latestShape }, false);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      commitMaskPatch({ shape: latestShape }, true);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  /** Keep Person: drag a box around one person (or click on them) to keep only that person. */
  const handlePersonPickPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!selectedPreviewEl || !activeMediaClip) {
      useProjectStore
        .getState()
        .setStatusMessage('Select the video clip on the timeline, then draw a box around the person to keep.');
      return false;
    }
    const clipId = activeMediaClip.id;
    const start = clientToCanvasPt(e.clientX, e.clientY);
    setDraftBox({ x1: start.x, y1: start.y, x2: start.x, y2: start.y });
    const onMove = (ev: PointerEvent) => {
      const cur = clientToCanvasPt(ev.clientX, ev.clientY);
      setDraftBox({ x1: start.x, y1: start.y, x2: cur.x, y2: cur.y });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDraftBox(null);
      const end = clientToCanvasPt(ev.clientX, ev.clientY);
      const minX = clamp(Math.min(start.x, end.x), 0, dims.w);
      const maxX = clamp(Math.max(start.x, end.x), 0, dims.w);
      const minY = clamp(Math.min(start.y, end.y), 0, dims.h);
      const maxY = clamp(Math.max(start.y, end.y), 0, dims.h);
      if (maxX - minX < 10 && maxY - minY < 10) {
        void executeSelectPersonMask({
          mediaClipId: clipId,
          mediaAssets,
          canvasPoint: { x: clamp(end.x / dims.w, 0, 1), y: clamp(end.y / dims.h, 0, 1) },
        });
        return;
      }
      void executeSelectPersonMask({
        mediaClipId: clipId,
        mediaAssets,
        canvasBox: {
          cx: (minX + maxX) / 2 / dims.w,
          cy: (minY + maxY) / 2 / dims.h,
          w: (maxX - minX) / dims.w,
          h: (maxY - minY) / dims.h,
        },
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return true;
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>): boolean => {
    if (previewToolMode === 'transform') return false;
    e.stopPropagation();
    e.preventDefault();
    if (previewToolMode === 'mask-person') return handlePersonPickPointerDown(e);
    if (previewToolMode === 'track-box') return handleTrackBoxPointerDown(e);
    if (previewToolMode === 'track-pixel') return handleTrackPixelPointerDown(e);
    if (previewToolMode === 'track-plane') return handleTrackPlanePointerDown(e);
    if (previewToolMode === 'track-brush') return handleTrackBrushPointerDown(e);
    if (previewToolMode === 'mask-brush') {
      void handleManualMaskBrushPointerDown(e, false);
      return true;
    }
    if (previewToolMode === 'mask-erase') {
      void handleManualMaskBrushPointerDown(e, true);
      return true;
    }
    if (previewToolMode === 'mask-ai-subject') {
      handleAiSubjectBrushPointerDown(e);
      return true;
    }
    return false;
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (
      previewToolMode === 'track-brush' ||
      previewToolMode === 'track-pixel' ||
      previewToolMode === 'mask-brush' ||
      previewToolMode === 'mask-erase' ||
      previewToolMode === 'mask-ai-subject'
    ) {
      setCursorPt(clientToCanvasPt(e.clientX, e.clientY));
    } else if (cursorPt) {
      setCursorPt(null);
    }
  };

  // Compute current frame's recorded motion track overlays (supports multiple tracks + planar quads)
  const trackOverlays = (() => {
    const tracks = getElementMotionTracks(rawSelected);
    if (tracks.length === 0) return [];
    const activeTrk = getActiveMotionTrack(rawSelected);
    const clipStart = selectedPreviewEl?.clipStart ?? 0;
    const localSec = Math.max(0, playheadSec - clipStart);
    const libItem = activeMediaClip
      ? project.mediaLibrary?.find((m) => m.id === activeMediaClip.mediaId)
      : undefined;
    const asset = libItem ? mediaAssets[libItem.blobRef] : undefined;
    const zoom = asset?.kind === 'image' ? 1.03 : 1;

    return tracks
      .filter((t) => t.samples.length > 0)
      .map((trk) => {
        const useCanvasDirect = !activeMediaClip || !asset || trk.coordinateSpace === 'canvas';
        const mappedPts = trk.samples.map((s) => {
          if (!useCanvasDirect && activeMediaClip && asset) {
            const evalTx = evaluateElementTransformAndFx(activeMediaClip, s.time, 1);
            const canvasBox = mapSourceNormToCanvasNorm(
              { cx: s.cx, cy: s.cy, w: s.w, h: s.h },
              asset.width,
              asset.height,
              dims.w,
              dims.h,
              evalTx,
              zoom,
            );
            const corners = s.corners?.map((pt) =>
              mapSourceNormPointToCanvasNorm(
                pt,
                asset.width,
                asset.height,
                dims.w,
                dims.h,
                evalTx,
                zoom,
              ),
            );
            return { time: s.time, ...canvasBox, ...(corners ? { corners } : {}) };
          }
          return s;
        });

        let curBox = mappedPts[0];
        let bestDist = Infinity;
        for (const pt of mappedPts) {
          const d = Math.abs(pt.time - localSec);
          if (d < bestDist) {
            bestDist = d;
            curBox = pt;
          }
        }
        return {
          id: trk.id,
          name: trk.name,
          sourceType: trk.sourceType,
          isActive: trk.id === activeTrk?.id,
          polylinePoints: mappedPts
            .map((p) => `${(p.cx * dims.w).toFixed(1)},${(p.cy * dims.h).toFixed(1)}`)
            .join(' '),
          curBox,
        };
      });
  })();

  const sw = Math.max(2, dims.w * 0.0022);
  const hr = Math.max(9, dims.w * 0.0085);
  const brushVisualRadius = (previewBrushRadiusPx / 1080) * dims.w;

  const maskShapeOverlay = (() => {
    const mask = rawSelected?.mask;
    if (!mask || !mask.enabled || !selectedPreviewEl) return null;
    if (mask.mode !== 'rect' && mask.mode !== 'ellipse' && mask.mode !== 'polygon') return null;
    const localSec = Math.max(0, playheadSec - selectedPreviewEl.clipStart);
    const ev = evaluateMaskShapeAtTime(mask, localSec);
    return { mask, ev };
  })();

  const personBoxOverlay = (() => {
    if (previewToolMode !== 'mask-person' || !activeMediaClip) return null;
    const mask = activeMediaClip.mask;
    if (!mask?.enabled || mask.mode !== 'person') return null;
    const libItem = project.mediaLibrary?.find((m) => m.id === activeMediaClip.mediaId);
    const asset = libItem ? mediaAssets[libItem.blobRef] : undefined;
    if (!asset) return null;
    const localSec = Math.max(0, playheadSec - activeMediaClip.timelineStart);
    const srcTime = getClipSourceTimeAt(activeMediaClip, localSec);
    const srcBox = getPersonBoxAt(mask, srcTime);
    if (!srcBox) return null;
    const nearest = (mask.personTrack ?? []).reduce<{ d: number; lost: boolean }>(
      (acc, s) => {
        const d = Math.abs(s.srcTime - srcTime);
        return d < acc.d ? { d, lost: Boolean(s.lost) } : acc;
      },
      { d: Infinity, lost: false },
    );
    const evalTx = evaluateElementTransformAndFx(activeMediaClip, localSec, 1);
    return {
      box: mapSourceNormToCanvasNorm(
        srcBox,
        asset.width,
        asset.height,
        dims.w,
        dims.h,
        evalTx,
        asset.kind === 'image' ? 1.03 : 1,
      ),
      lost: nearest.lost,
    };
  })();

  const renderSvgLayers = () => (
    <g>
      {/* 1. Recorded Motion Tracks (multi-track trajectories, pixel patches & planar quads) */}
      {trackOverlays.map((trkOverlay) => {
        const strokeColor = trkOverlay.isActive ? '#10B981' : '#64748B';
        const quadPts = trkOverlay.curBox.corners;
        return (
          <g key={trkOverlay.id} pointerEvents="none" opacity={trkOverlay.isActive ? 1 : 0.42}>
            <polyline
              fill="none"
              stroke={strokeColor}
              strokeWidth={sw}
              strokeDasharray={`${sw * 3} ${sw * 2}`}
              opacity={0.78}
              points={trkOverlay.polylinePoints}
            />
            {quadPts && quadPts.length >= 4 ? (
              <polygon
                points={quadPts.map((pt) => `${pt.x * dims.w},${pt.y * dims.h}`).join(' ')}
                fill={trkOverlay.isActive ? 'rgba(16,185,129,0.12)' : 'rgba(100,116,139,0.06)'}
                stroke={strokeColor}
                strokeWidth={sw * 1.25}
              />
            ) : (
              <rect
                x={(trkOverlay.curBox.cx - trkOverlay.curBox.w * 0.5) * dims.w}
                y={(trkOverlay.curBox.cy - trkOverlay.curBox.h * 0.5) * dims.h}
                width={trkOverlay.curBox.w * dims.w}
                height={trkOverlay.curBox.h * dims.h}
                fill={trkOverlay.isActive ? 'rgba(16,185,129,0.08)' : 'none'}
                stroke={strokeColor}
                strokeWidth={sw * 1.15}
                rx={sw * 2}
              />
            )}
            <circle
              cx={trkOverlay.curBox.cx * dims.w}
              cy={trkOverlay.curBox.cy * dims.h}
              r={sw * 2.4}
              fill={strokeColor}
            />
            {trkOverlay.isActive && (
              <text
                x={trkOverlay.curBox.cx * dims.w + sw * 4}
                y={Math.max(sw * 10, (trkOverlay.curBox.cy - trkOverlay.curBox.h * 0.5) * dims.h - sw * 3)}
                fill="#A7F3D0"
                fontSize={Math.max(10, sw * 5.2)}
                fontWeight="700"
              >
                {trkOverlay.name}
              </text>
            )}
          </g>
        );
      })}

      {/* 1b. Pending Track Selection Overlay (Interactive 4-corner Plane Quad or Pixel Patch / Box) */}
      {pendingTrackSelection && pendingTrackSelection.targetId === selectedPreviewEl?.id && (() => {
        const cPts = pendingTrackSelection.canvasPlaneCorners;
        if (pendingTrackSelection.sourceType === 'plane' && cPts && cPts.length >= 4) {
          const labels = ['TL', 'TR', 'BR', 'BL'];
          return (
            <g>
              <polygon
                points={cPts.map((pt) => `${pt.x * dims.w},${pt.y * dims.h}`).join(' ')}
                fill="rgba(255,107,43,0.16)"
                stroke="#FF6B2B"
                strokeWidth={sw * 1.4}
                pointerEvents="none"
              />
              {cPts.map((pt, idx) => (
                <g key={idx}>
                  <circle
                    cx={pt.x * dims.w}
                    cy={pt.y * dims.h}
                    r={hr * 1.05}
                    fill="#FF6B2B"
                    stroke="#FFFFFF"
                    strokeWidth={sw * 0.9}
                    className="cursor-grab active:cursor-grabbing"
                    onPointerDown={(e) => handlePendingPlaneCornerDrag(e, idx)}
                  />
                  <text
                    x={pt.x * dims.w + hr * 1.2}
                    y={pt.y * dims.h - hr * 0.6}
                    fill="#FFD4BD"
                    fontSize={Math.max(10, sw * 4.5)}
                    fontWeight="700"
                    pointerEvents="none"
                  >
                    {labels[idx] ?? `P${idx + 1}`}
                  </text>
                </g>
              ))}
            </g>
          );
        }
        const bx = (pendingTrackSelection.canvasRoi.cx - pendingTrackSelection.canvasRoi.w * 0.5) * dims.w;
        const by = (pendingTrackSelection.canvasRoi.cy - pendingTrackSelection.canvasRoi.h * 0.5) * dims.h;
        const bw = pendingTrackSelection.canvasRoi.w * dims.w;
        const bh = pendingTrackSelection.canvasRoi.h * dims.h;
        return (
          <g pointerEvents="none">
            <rect
              x={bx}
              y={by}
              width={bw}
              height={bh}
              fill="rgba(255,107,43,0.16)"
              stroke="#FF6B2B"
              strokeWidth={sw * 1.3}
              rx={sw}
            />
            {pendingTrackSelection.sourceType === 'pixel-patch' && (
              <>
                <line
                  x1={pendingTrackSelection.canvasRoi.cx * dims.w - hr}
                  y1={pendingTrackSelection.canvasRoi.cy * dims.h}
                  x2={pendingTrackSelection.canvasRoi.cx * dims.w + hr}
                  y2={pendingTrackSelection.canvasRoi.cy * dims.h}
                  stroke="#FFD4BD"
                  strokeWidth={sw}
                />
                <line
                  x1={pendingTrackSelection.canvasRoi.cx * dims.w}
                  y1={pendingTrackSelection.canvasRoi.cy * dims.h - hr}
                  x2={pendingTrackSelection.canvasRoi.cx * dims.w}
                  y2={pendingTrackSelection.canvasRoi.cy * dims.h + hr}
                  stroke="#FFD4BD"
                  strokeWidth={sw}
                />
              </>
            )}
          </g>
        );
      })()}

      {/* 2. AI Detected Person/Object Candidates (clickable boxes!) */}
      {aiDetectedCandidates.map((cand, idx) => {
        const bx = (cand.canvasBox.cx - cand.canvasBox.w * 0.5) * dims.w;
        const by = (cand.canvasBox.cy - cand.canvasBox.h * 0.5) * dims.h;
        const bw = cand.canvasBox.w * dims.w;
        const bh = cand.canvasBox.h * dims.h;
        return (
          <g
            key={`${cand.label}-${idx}`}
            className="cursor-pointer"
            onPointerDown={(e) => {
              e.stopPropagation();
              if (!selectedPreviewEl) return;
              if (previewToolMode === 'mask-person' && activeMediaClip) {
                void executeSelectPersonMask({
                  mediaClipId: activeMediaClip.id,
                  mediaAssets,
                  canvasBox: cand.canvasBox,
                });
                return;
              }
              if (previewToolMode === 'mask-ai-subject') {
                const backend = rawSelected?.mask?.aiBackend ?? 'mediapipe';
                useProjectStore.getState().setAiDetectedCandidates([]);
                void executeAiSubjectBrushMask({
                  targetKind: selectedPreviewEl.kind,
                  targetId: selectedPreviewEl.id,
                  strokes: buildStrokesFromCandidateBox(cand.canvasBox),
                  backend,
                  autoScanClip: true,
                  mediaAssets,
                  previewCanvasEl: undefined,
                });
                return;
              }
              useProjectStore.getState().setPendingTrackSelection({
                targetKind: selectedPreviewEl.kind,
                targetId: selectedPreviewEl.id,
                sourceType: cand.kind === 'human' ? 'ai-person' : 'ai-object',
                roi: cand.box,
                canvasRoi: cand.canvasBox,
                anchorTimeSec: playheadSec,
                label: cand.label,
              });
            }}
          >
            <rect
              x={bx}
              y={by}
              width={bw}
              height={bh}
              fill="rgba(56,189,248,0.10)"
              stroke="#38BDF8"
              strokeWidth={sw * 1.3}
              rx={sw * 2}
            />
            <rect
              x={bx}
              y={Math.max(0, by - sw * 13)}
              width={Math.min(bw, Math.max(sw * 52, cand.label.length * sw * 4.5))}
              height={sw * 12}
              rx={sw * 2}
              fill="#0284C7"
            />
            <text
              x={bx + sw * 4}
              y={Math.max(sw * 9, by - sw * 4)}
              fill="#FFFFFF"
              fontSize={sw * 7.5}
              fontWeight="600"
            >
              {cand.label} ({Math.round(cand.score * 100)}%)
            </text>
          </g>
        );
      })}

      {/* 3. Pending Track ROI Box drawn by user or locked from candidate */}
      {pendingTrackSelection && pendingTrackSelection.targetId === selectedPreviewEl?.id && (
        <g pointerEvents="none">
          <rect
            x={(pendingTrackSelection.canvasRoi.cx - pendingTrackSelection.canvasRoi.w * 0.5) * dims.w}
            y={(pendingTrackSelection.canvasRoi.cy - pendingTrackSelection.canvasRoi.h * 0.5) * dims.h}
            width={pendingTrackSelection.canvasRoi.w * dims.w}
            height={pendingTrackSelection.canvasRoi.h * dims.h}
            fill="rgba(255,107,43,0.12)"
            stroke="#FF6B2B"
            strokeWidth={sw * 1.4}
            strokeDasharray={`${sw * 3.5} ${sw * 2}`}
            rx={sw * 2}
          />
        </g>
      )}

      {/* 4. Interactive Mask Shape / Polygon Editor */}
      {maskShapeOverlay && (() => {
        const { mask, ev } = maskShapeOverlay;
        const interactiveMask = previewToolMode === 'mask-shape';
        const cx = ev.cx * dims.w;
        const cy = ev.cy * dims.h;
        const w = ev.w * dims.w;
        const h = ev.h * dims.h;
        const stem = Math.max(28, dims.h * 0.04);

        if (mask.mode === 'polygon' && ev.points && ev.points.length >= 3) {
          const ptsAttr = ev.points
            .map((p) => `${(p.x * dims.w).toFixed(1)},${(p.y * dims.h).toFixed(1)}`)
            .join(' ');
          return (
            <g>
              <polygon
                points={ptsAttr}
                fill={interactiveMask ? 'rgba(56,189,248,0.10)' : 'none'}
                stroke="#38BDF8"
                strokeWidth={sw * 1.2}
                strokeDasharray={interactiveMask ? undefined : `${sw * 3} ${sw * 2}`}
                className={interactiveMask ? 'cursor-move' : undefined}
                pointerEvents={interactiveMask ? 'all' : 'none'}
                onPointerDown={(e) => interactiveMask && handleMaskShapeDrag(e, 'move')}
              />
              {interactiveMask &&
                ev.points.map((pt, i) => {
                  const nextPt = ev.points![(i + 1) % ev.points!.length];
                  const midX = ((pt.x + nextPt.x) * 0.5) * dims.w;
                  const midY = ((pt.y + nextPt.y) * 0.5) * dims.h;
                  return (
                    <g key={i}>
                      {/* Edge midpoint click inserts vertex */}
                      <circle
                        cx={midX}
                        cy={midY}
                        r={hr * 0.65}
                        fill="rgba(56,189,248,0.45)"
                        stroke="#FFFFFF"
                        strokeWidth={sw * 0.6}
                        className="cursor-copy"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          const nextPts = [...ev.points!];
                          nextPts.splice(i + 1, 0, {
                            x: Number(((pt.x + nextPt.x) * 0.5).toFixed(4)),
                            y: Number(((pt.y + nextPt.y) * 0.5).toFixed(4)),
                          });
                          commitMaskPatch({ shape: { ...mask.shape, points: nextPts } }, true);
                        }}
                      />
                      <circle
                        cx={pt.x * dims.w}
                        cy={pt.y * dims.h}
                        r={hr * 0.95}
                        fill="#38BDF8"
                        stroke="#FFFFFF"
                        strokeWidth={sw * 0.85}
                        className="cursor-grab"
                        onPointerDown={(e) => handleMaskShapeDrag(e, 'vertex', i)}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (ev.points!.length <= 3) return;
                          const nextPts = ev.points!.filter((_, idx) => idx !== i);
                          commitMaskPatch({ shape: { ...mask.shape, points: nextPts } }, true);
                        }}
                      />
                    </g>
                  );
                })}
            </g>
          );
        }

        return (
          <g transform={`translate(${cx} ${cy}) rotate(${ev.rotation})`}>
            {mask.mode === 'ellipse' ? (
              <ellipse
                cx={0}
                cy={0}
                rx={w * 0.5}
                ry={h * 0.5}
                fill={interactiveMask ? 'rgba(56,189,248,0.10)' : 'none'}
                stroke="#38BDF8"
                strokeWidth={sw * 1.2}
                strokeDasharray={interactiveMask ? undefined : `${sw * 3} ${sw * 2}`}
                className={interactiveMask ? 'cursor-move' : undefined}
                pointerEvents={interactiveMask ? 'all' : 'none'}
                onPointerDown={(e) => interactiveMask && handleMaskShapeDrag(e, 'move')}
              />
            ) : (
              <rect
                x={-w * 0.5}
                y={-h * 0.5}
                width={w}
                height={h}
                rx={(ev.cornerRadius ?? 0) * Math.min(w, h)}
                fill={interactiveMask ? 'rgba(56,189,248,0.10)' : 'none'}
                stroke="#38BDF8"
                strokeWidth={sw * 1.2}
                strokeDasharray={interactiveMask ? undefined : `${sw * 3} ${sw * 2}`}
                className={interactiveMask ? 'cursor-move' : undefined}
                pointerEvents={interactiveMask ? 'all' : 'none'}
                onPointerDown={(e) => interactiveMask && handleMaskShapeDrag(e, 'move')}
              />
            )}
            {interactiveMask && (
              <>
                {[
                  [-w / 2, -h / 2],
                  [w / 2, -h / 2],
                  [-w / 2, h / 2],
                  [w / 2, h / 2],
                ].map(([hx, hy], idx) => (
                  <rect
                    key={idx}
                    x={hx - hr * 0.85}
                    y={hy - hr * 0.85}
                    width={hr * 1.7}
                    height={hr * 1.7}
                    rx={hr * 0.25}
                    fill="#38BDF8"
                    stroke="#FFFFFF"
                    strokeWidth={sw * 0.8}
                    className="cursor-nwse-resize"
                    onPointerDown={(e) => handleMaskShapeDrag(e, 'scale')}
                  />
                ))}
                <line x1={0} y1={-h / 2} x2={0} y2={-h / 2 - stem} stroke="#38BDF8" strokeWidth={sw} />
                <circle
                  cx={0}
                  cy={-h / 2 - stem}
                  r={hr}
                  fill="#FF6B2B"
                  stroke="#FFFFFF"
                  strokeWidth={sw * 0.8}
                  className="cursor-grab"
                  onPointerDown={(e) => handleMaskShapeDrag(e, 'rotate')}
                />
              </>
            )}
          </g>
        );
      })()}

      {/* 5. Live Draft Box while dragging track-box */}
      {/* Keep Person: outline of the tracked person while the pick tool is active */}
      {personBoxOverlay && (
        <g pointerEvents="none">
          <rect
            x={(personBoxOverlay.box.cx - personBoxOverlay.box.w / 2) * dims.w}
            y={(personBoxOverlay.box.cy - personBoxOverlay.box.h / 2) * dims.h}
            width={personBoxOverlay.box.w * dims.w}
            height={personBoxOverlay.box.h * dims.h}
            fill="none"
            stroke={personBoxOverlay.lost ? '#F59E0B' : '#38BDF8'}
            strokeWidth={sw * 1.2}
            strokeDasharray={personBoxOverlay.lost ? `${sw * 3} ${sw * 2}` : undefined}
            rx={sw * 2}
          />
          <text
            x={(personBoxOverlay.box.cx - personBoxOverlay.box.w / 2) * dims.w + sw * 3}
            y={Math.max(sw * 9, (personBoxOverlay.box.cy - personBoxOverlay.box.h / 2) * dims.h - sw * 3)}
            fill={personBoxOverlay.lost ? '#FCD34D' : '#BAE6FD'}
            fontSize={Math.max(10, sw * 5.2)}
            fontWeight="600"
          >
            {personBoxOverlay.lost ? 'Kept person (predicted)' : 'Kept person'}
          </text>
        </g>
      )}

      {draftBox && (
        <rect
          pointerEvents="none"
          x={Math.min(draftBox.x1, draftBox.x2)}
          y={Math.min(draftBox.y1, draftBox.y2)}
          width={Math.abs(draftBox.x2 - draftBox.x1)}
          height={Math.abs(draftBox.y2 - draftBox.y1)}
          fill={previewToolMode === 'mask-person' ? 'rgba(56,189,248,0.12)' : 'rgba(255,107,43,0.16)'}
          stroke={previewToolMode === 'mask-person' ? '#38BDF8' : '#FF6B2B'}
          strokeWidth={sw * 1.5}
          strokeDasharray={`${sw * 3} ${sw * 2}`}
        />
      )}

      {/* 6. Active & Previous AI Subject Brush Strokes */}
      {previewToolMode === 'mask-ai-subject' &&
        aiSubjectStrokes.map((st, idx) => (
          <polyline
            key={idx}
            pointerEvents="none"
            fill="none"
            stroke={st.isPositive ? 'rgba(16,185,129,0.75)' : 'rgba(244,63,94,0.8)'}
            strokeWidth={brushVisualRadius}
            strokeLinecap="round"
            strokeLinejoin="round"
            points={st.points.map((p) => `${p.x * dims.w},${p.y * dims.h}`).join(' ')}
          />
        ))}
      {liveBrushStroke.length > 0 && (
        <polyline
          pointerEvents="none"
          fill="none"
          stroke={
            previewToolMode === 'mask-ai-subject' && aiBrushIsNegative
              ? 'rgba(244,63,94,0.78)'
              : previewToolMode === 'track-brush'
                ? 'rgba(255,107,43,0.72)'
                : 'rgba(16,185,129,0.78)'
          }
          strokeWidth={brushVisualRadius * 2}
          strokeLinecap="round"
          strokeLinejoin="round"
          points={liveBrushStroke.map((p) => `${p.x * dims.w},${p.y * dims.h}`).join(' ')}
        />
      )}

      {/* 7. Brush & Pixel-Patch cursor preview reticle */}
      {cursorPt && previewToolMode === 'track-pixel' && (
        <g pointerEvents="none">
          <circle cx={cursorPt.x} cy={cursorPt.y} r={hr * 1.4} fill="none" stroke="#FF6B2B" strokeWidth={sw} />
          <line x1={cursorPt.x - hr * 2} y1={cursorPt.y} x2={cursorPt.x + hr * 2} y2={cursorPt.y} stroke="#FFD4BD" strokeWidth={sw * 0.75} />
          <line x1={cursorPt.x} y1={cursorPt.y - hr * 2} x2={cursorPt.x} y2={cursorPt.y + hr * 2} stroke="#FFD4BD" strokeWidth={sw * 0.75} />
        </g>
      )}
      {cursorPt &&
        (previewToolMode === 'track-brush' ||
          previewToolMode === 'mask-brush' ||
          previewToolMode === 'mask-erase' ||
          previewToolMode === 'mask-ai-subject') && (
          <circle
            pointerEvents="none"
            cx={cursorPt.x}
            cy={cursorPt.y}
            r={brushVisualRadius}
            fill="none"
            stroke={
              previewToolMode === 'mask-erase' || aiBrushIsNegative
                ? '#F43F5E'
                : previewToolMode === 'track-brush'
                  ? '#FF6B2B'
                  : '#38BDF8'
            }
            strokeWidth={sw}
          />
        )}
    </g>
  );

  return {
    previewToolMode,
    handleSvgPointerDown,
    handleSvgPointerMove,
    renderSvgLayers,
  };
}

/**
 * Compact docked toolbar options for Track / Mask modes rendered beside Sync in the bottom Timeline bar
 * so no floating overlay ever obscures what the user is selecting or brushing over on the preview video.
 */
export function VisionToolbarControls() {
  const project = useProjectStore((s) => s.project);
  const mediaObjectUrls = useProjectStore((s) => s.mediaObjectUrls);
  const previewToolMode = useProjectStore((s) => s.previewToolMode);
  const previewBrushRadiusPx = useProjectStore((s) => s.previewBrushRadiusPx);
  const aiBrushIsNegative = useProjectStore((s) => s.aiBrushIsNegative);
  const aiSubjectStrokes = useProjectStore((s) => s.aiSubjectStrokes);
  const pendingTrackSelection = useProjectStore((s) => s.pendingTrackSelection);
  const aiDetectedCandidates = useProjectStore((s) => s.aiDetectedCandidates);
  const visionJobStatus = useProjectStore((s) => s.visionJobStatus);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const selectedMediaClipId = useProjectStore((s) => s.selectedMediaClipId);

  const setPreviewToolMode = useProjectStore((s) => s.setPreviewToolMode);
  const setPreviewBrushRadiusPx = useProjectStore((s) => s.setPreviewBrushRadiusPx);
  const setAiBrushIsNegative = useProjectStore((s) => s.setAiBrushIsNegative);
  const setAiSubjectStrokes = useProjectStore((s) => s.setAiSubjectStrokes);
  const setPendingTrackSelection = useProjectStore((s) => s.setPendingTrackSelection);
  const setAiDetectedCandidates = useProjectStore((s) => s.setAiDetectedCandidates);

  const mediaAssets = useResolvedMediaAssets(project, mediaObjectUrls);

  const showControls =
    previewToolMode !== 'transform' ||
    Boolean(pendingTrackSelection) ||
    aiDetectedCandidates.length > 0 ||
    Boolean(visionJobStatus?.busy);
  if (!showControls) return null;

  const isTrackTool = previewToolMode.startsWith('track-');
  const targetBackendRaw = pendingTrackSelection
    ? pendingTrackSelection.targetKind === 'media'
      ? (project.mediaClips ?? []).find((m) => m.id === pendingTrackSelection.targetId)
      : project.clips.find((c) => c.id === pendingTrackSelection.targetId)
    : selectedMediaClipId
      ? (project.mediaClips ?? []).find((m) => m.id === selectedMediaClipId)
      : project.clips.find((c) => c.id === selectedClipId);

  const pendingEngine =
    pendingTrackSelection?.sourceType === 'ai-person'
      ? 'ai-human'
      : pendingTrackSelection?.sourceType === 'pixel-patch' ||
          pendingTrackSelection?.sourceType === 'plane'
        ? 'optical-flow'
        : 'hybrid-ai';

  return (
    <div
      role="group"
      aria-label="Track and mask tool options"
      className="shrink-0 inline-flex items-center gap-1.5 rounded-full border border-[#FF6B2B]/40 bg-[#0B0B0D] px-2.5 py-0.5 text-[10px] text-zinc-100"
    >
      {visionJobStatus?.busy ? (
        <div className="inline-flex items-center gap-1.5 px-1">
          <Sparkles className="w-3 h-3 text-[#FF6B2B] animate-pulse" aria-hidden="true" />
          <span className="font-medium text-[#FFD4BD] max-w-[200px] truncate">
            {visionJobStatus.message}
          </span>
          <span className="font-mono text-[#FF8C5A]">
            {Math.round(visionJobStatus.progress * 100)}%
          </span>
        </div>
      ) : (
        <>
          {isTrackTool && (
            <div className="inline-flex items-center gap-1 pr-1.5 border-r border-white/15">
              {(
                [
                  ['track-box', 'Box'],
                  ['track-pixel', 'Pixel Patch'],
                  ['track-plane', 'Plane'],
                  ['track-brush', 'Brush'],
                ] as const
              ).map(([mId, mLabel]) => (
                <button
                  key={mId}
                  type="button"
                  onClick={() => setPreviewToolMode(mId)}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                    previewToolMode === mId
                      ? 'bg-[#FF6B2B] text-[#09090B] font-semibold'
                      : 'text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  {mLabel}
                </button>
              ))}
            </div>
          )}

          {previewToolMode === 'track-box' && (
            <span className="inline-flex items-center gap-1 text-[#FF8C5A]">
              <BoxSelect className="w-3 h-3" aria-hidden="true" />
              Drag box
            </span>
          )}
          {previewToolMode === 'track-pixel' && (
            <span className="inline-flex items-center gap-1 text-[#FF8C5A]">
              <Crosshair className="w-3 h-3" aria-hidden="true" />
              Click or drag pixels
            </span>
          )}
          {previewToolMode === 'track-plane' && (
            <span className="inline-flex items-center gap-1 text-[#FF8C5A]">
              <SquareDashedBottom className="w-3 h-3" aria-hidden="true" />
              Drag quad &amp; corners
            </span>
          )}
          {previewToolMode === 'track-brush' && (
            <span className="inline-flex items-center gap-1 text-[#FF8C5A]">
              <Paintbrush className="w-3 h-3" aria-hidden="true" />
              Brush target
            </span>
          )}

          {previewToolMode === 'mask-shape' && (
            <span className="inline-flex items-center gap-1 text-sky-300 font-medium">
              <SquareDashedBottom className="w-3 h-3" aria-hidden="true" />
              Mask handles (dbl-click vertex removes)
            </span>
          )}

          {previewToolMode === 'mask-person' && (
            <div className="inline-flex items-center gap-1">
              <span className="inline-flex items-center gap-1 text-sky-300 font-medium pr-0.5">
                <UserCheck className="w-3 h-3" aria-hidden="true" />
                Drag a box around the person to keep, or click them
              </span>
              {selectedMediaClipId && (
                <button
                  type="button"
                  onClick={() => void detectPeopleForPersonMask(selectedMediaClipId, mediaAssets)}
                  className="rounded-full px-2 py-0.5 border border-white/15 text-zinc-300 hover:bg-white/10"
                >
                  Show people
                </button>
              )}
            </div>
          )}

          {(previewToolMode === 'mask-brush' || previewToolMode === 'mask-erase') && (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPreviewToolMode('mask-brush')}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 border ${
                  previewToolMode === 'mask-brush'
                    ? 'bg-[#FF6B2B] text-[#09090B] border-[#FFD4BD] font-semibold'
                    : 'border-white/15 text-zinc-300'
                }`}
              >
                <Paintbrush className="w-3 h-3" aria-hidden="true" /> + Keep
              </button>
              <button
                type="button"
                onClick={() => setPreviewToolMode('mask-erase')}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 border ${
                  previewToolMode === 'mask-erase'
                    ? 'bg-rose-500 text-white border-rose-300 font-semibold'
                    : 'border-white/15 text-zinc-300'
                }`}
              >
                <Eraser className="w-3 h-3" aria-hidden="true" /> - Erase
              </button>
              <input
                type="range"
                aria-label="Mask brush size"
                min={6}
                max={96}
                value={previewBrushRadiusPx}
                onChange={(e) => setPreviewBrushRadiusPx(Number(e.target.value))}
                className="sc-range w-16"
              />
              <span className="font-mono text-[9px] text-zinc-400">{previewBrushRadiusPx}px</span>
            </div>
          )}

          {previewToolMode === 'mask-ai-subject' && (
            <div className="inline-flex items-center gap-1">
              <span className="inline-flex items-center gap-1 text-emerald-300 font-medium pr-0.5">
                <Sparkles className="w-3 h-3" aria-hidden="true" /> AI Brush
              </span>
              <button
                type="button"
                onClick={() => setAiBrushIsNegative(false)}
                className={`rounded-full px-2 py-0.5 border ${
                  !aiBrushIsNegative
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200 font-semibold'
                    : 'border-white/15 text-zinc-400 hover:text-white'
                }`}
              >
                + Keep
              </button>
              <button
                type="button"
                onClick={() => setAiBrushIsNegative(true)}
                className={`rounded-full px-2 py-0.5 border ${
                  aiBrushIsNegative
                    ? 'bg-rose-500/25 border-rose-400 text-rose-200 font-semibold'
                    : 'border-white/15 text-zinc-400 hover:text-white'
                }`}
              >
                − Exclude
              </button>
              <input
                type="range"
                aria-label="AI Subject brush size"
                min={6}
                max={96}
                value={previewBrushRadiusPx}
                onChange={(e) => setPreviewBrushRadiusPx(Number(e.target.value))}
                className="sc-range w-16"
              />
              <span className="font-mono text-[9px] text-zinc-400">{previewBrushRadiusPx}px</span>
              {aiSubjectStrokes.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setAiSubjectStrokes([]);
                    if (targetBackendRaw?.mask) {
                      const resetMask = {
                        ...targetBackendRaw.mask,
                        brushMaskDataUrl: undefined,
                        brushMaskWidth: undefined,
                        brushMaskHeight: undefined,
                        brushAnchor: undefined,
                        keyframes: undefined,
                        subjectPrompts: undefined,
                      };
                      const st = useProjectStore.getState();
                      if (selectedMediaClipId) {
                        st.updateMediaClip(selectedMediaClipId, { mask: resetMask }, true);
                      } else if (selectedClipId) {
                        st.updateClip(selectedClipId, { mask: resetMask }, true);
                      }
                      st.bumpMaskCacheVersion();
                    }
                  }}
                  className="rounded-full px-2 py-0.5 border border-white/15 text-zinc-300 hover:bg-white/10"
                >
                  Reset
                </button>
              )}
            </div>
          )}

          {aiDetectedCandidates.length > 0 && !pendingTrackSelection && (
            <span className="inline-flex items-center gap-1 text-sky-300">
              <UserCheck className="w-3 h-3" aria-hidden="true" />
              Click box on preview
            </span>
          )}

          {pendingTrackSelection && (
            <div className="inline-flex items-center gap-1 border-l border-white/15 pl-1.5">
              <button
                type="button"
                onClick={() => {
                  void executeClipMotionTracking({
                    targetKind: pendingTrackSelection.targetKind,
                    targetId: pendingTrackSelection.targetId,
                    engine: pendingEngine,
                    sourceType: pendingTrackSelection.sourceType,
                    initialRawBox: pendingTrackSelection.roi,
                    initialCanvasBox: pendingTrackSelection.canvasRoi,
                    planeCorners: pendingTrackSelection.planeCorners,
                    canvasPlaneCorners: pendingTrackSelection.canvasPlaneCorners,
                    label: pendingTrackSelection.label,
                    mediaAssets,
                  });
                }}
                className="inline-flex items-center gap-1 rounded-full bg-[#FF6B2B] hover:bg-[#FF8149] px-2.5 py-0.5 font-semibold text-[#09090B]"
              >
                <Check className="w-3 h-3" aria-hidden="true" />
                Track Full Clip
              </button>
              {(previewToolMode.startsWith('mask-') ||
                pendingTrackSelection.sourceType === 'ai-person' ||
                pendingTrackSelection.sourceType === 'ai-object') && (
                <button
                  type="button"
                  onClick={() => {
                    const box = pendingTrackSelection.canvasRoi;
                    const tKind = pendingTrackSelection.targetKind;
                    const tId = pendingTrackSelection.targetId;
                    setPendingTrackSelection(null);
                    setAiDetectedCandidates([]);
                    void executeAiSubjectBrushMask({
                      targetKind: tKind,
                      targetId: tId,
                      strokes: buildStrokesFromCandidateBox(box),
                      backend: targetBackendRaw?.mask?.aiBackend ?? 'mediapipe',
                      autoScanClip: true,
                      mediaAssets,
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-sky-500/25 hover:bg-sky-500/40 border border-sky-400/50 px-2.5 py-0.5 font-semibold text-sky-100"
                >
                  Mask Whole Clip
                </button>
              )}
              {pendingTrackSelection.targetKind === 'media' &&
                pendingTrackSelection.sourceType !== 'pixel-patch' &&
                pendingTrackSelection.sourceType !== 'plane' && (
                  <button
                    type="button"
                    onClick={() => {
                      void executeClipMotionTracking({
                        targetKind: 'media',
                        targetId: pendingTrackSelection.targetId,
                        engine: pendingEngine,
                        sourceType: pendingTrackSelection.sourceType,
                        direction: 'full',
                        initialRawBox: pendingTrackSelection.roi,
                        initialCanvasBox: pendingTrackSelection.canvasRoi,
                        label: pendingTrackSelection.label,
                        mediaAssets,
                      }).then((trk) => {
                        if (trk) {
                          useProjectStore
                            .getState()
                            .applyTrackAutoReframe(pendingTrackSelection.targetId, '9:16');
                        }
                      });
                    }}
                    className="rounded-full bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/50 px-2 py-0.5 font-semibold text-emerald-200"
                  >
                    Auto-Reframe 9:16
                  </button>
                )}
              <button
                type="button"
                onClick={() => setPendingTrackSelection(null)}
                className="p-0.5 rounded-full hover:bg-white/10 text-zinc-400"
                title="Clear pending selection"
                aria-label="Clear pending selection"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          )}

          {previewToolMode !== 'transform' && (
            <button
              type="button"
              onClick={() => {
                setPreviewToolMode('transform');
                setAiDetectedCandidates([]);
              }}
              className="rounded-full bg-white/10 hover:bg-white/20 px-2 py-0.5 text-zinc-100 font-semibold"
            >
              Done
            </button>
          )}
        </>
      )}
    </div>
  );
}
