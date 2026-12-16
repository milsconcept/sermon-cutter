import type { Clip, Project, TimelineMediaClip } from '../types/project';
import {
  type EvaluatedElementState,
  evaluateElementTransformAndFx,
} from '../lib/keyframes';
import { getMediaClipEnd, getNormalizedTracks } from '../lib/videoTimeline';

export interface ElementBaseBox {
  baseCx: number;
  baseCy: number;
  baseW: number;
  baseH: number;
}

export interface PreviewElementBox {
  kind: 'media' | 'clip';
  id: string;
  label: string;
  sublabel: string;
  clipStart: number;
  clipEnd: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
  baseCx: number;
  baseCy: number;
  baseW: number;
  baseH: number;
  rotationDeg: number;
  state: EvaluatedElementState;
}

export function getClipBaseBox(
  clip: Clip,
  width: number,
  height: number,
): ElementBaseBox {
  const isVertical = height > width;
  if (clip.payload.type === 'caption') {
    const posY = Math.max(8, Math.min(95, clip.payload.data.positionY ?? 78));
    return {
      baseCx: width * 0.5,
      baseCy: height * (posY / 100),
      baseW: width * 0.8,
      baseH: height * (isVertical ? 0.14 : 0.18),
    };
  }
  if (clip.payload.type === 'nowMinistering') {
    const isLower = clip.payload.data.variant === 'lower-third';
    return isLower
      ? {
          baseCx: width * 0.5,
          baseCy: height * 0.8,
          baseW: width * 0.78,
          baseH: height * 0.18,
        }
      : {
          baseCx: width * 0.5,
          baseCy: height * 0.45,
          baseW: width * 0.72,
          baseH: height * 0.36,
        };
  }
  if (clip.payload.type === 'title') {
    return {
      baseCx: width * 0.5,
      baseCy: height * 0.46,
      baseW: width * 0.82,
      baseH: height * 0.44,
    };
  }
  if (clip.payload.type === 'points') {
    return {
      baseCx: width * 0.5,
      baseCy: height * 0.6,
      baseW: width * 0.84,
      baseH: height * 0.6,
    };
  }
  if (clip.payload.type === 'scripture') {
    return {
      baseCx: width * 0.5,
      baseCy: height * 0.74,
      baseW: width * 0.84,
      baseH: height * 0.28,
    };
  }
  if (clip.payload.type === 'punchline') {
    return {
      baseCx: width * 0.5,
      baseCy: height * 0.52,
      baseW: width * 0.82,
      baseH: height * 0.32,
    };
  }
  if (clip.payload.type === 'text') {
    const posY = clip.payload.data.preset === 'lower-third-clean' ? 0.8 : 0.46;
    const posX = clip.payload.data.preset === 'lower-third-clean' ? 0.36 : 0.5;
    return {
      baseCx: width * posX,
      baseCy: height * posY,
      baseW: width * 0.72,
      baseH: height * 0.28,
    };
  }
  if (clip.payload.type === 'shape') {
    const d = clip.payload.data;
    const bw = width * Math.max(0.06, Math.min(0.95, d.widthRatio ?? 0.34));
    const bh = height * Math.max(0.04, Math.min(0.95, d.heightRatio ?? 0.22));
    let cx = width * 0.5;
    let cy = height * 0.5;
    if (d.shapeKind === 'badge-live') {
      cx = (isVertical ? width * 0.08 : width * 0.075) + bw * 0.55;
      cy = (isVertical ? height * 0.1 : height * 0.085) + bh * 0.6;
    } else if (d.shapeKind === 'lower-third-bar') {
      cy = height - (isVertical ? height * 0.1 : height * 0.085) - bh * 0.65;
    } else if (d.shapeKind === 'progress-bar') {
      cy = height - (isVertical ? height * 0.05 : height * 0.0425);
    }
    return { baseCx: cx, baseCy: cy, baseW: bw, baseH: bh };
  }
  // broll
  return {
    baseCx: width * 0.5,
    baseCy: height * 0.5,
    baseW: width * 0.9,
    baseH: height * 0.82,
  };
}

export function getMediaClipBaseBox(width: number, height: number): ElementBaseBox {
  return {
    baseCx: width * 0.5,
    baseCy: height * 0.5,
    baseW: width,
    baseH: height,
  };
}

export function computeTransformedBox(
  base: ElementBaseBox,
  state: EvaluatedElementState,
  width: number,
  height: number,
) {
  return {
    cx: base.baseCx + state.posX * width,
    cy: base.baseCy + state.posY * height,
    w: Math.max(24, base.baseW * state.scale),
    h: Math.max(24, base.baseH * state.scale),
    rotationDeg: state.rotation,
  };
}

function getOverlayLabel(clip: Clip): string {
  switch (clip.payload.type) {
    case 'title':
      return clip.payload.data.title || 'Title Card';
    case 'nowMinistering':
      return clip.payload.data.speakerName || 'Now Ministering';
    case 'scripture':
      return clip.payload.data.reference || 'Scripture';
    case 'punchline':
      return clip.payload.data.displayText || 'Punchline';
    case 'broll':
      return clip.payload.data.summary || 'B-Roll';
    case 'caption':
      return clip.payload.data.text || 'Caption';
    case 'text':
      return clip.payload.data.text || 'Text Overlay';
    case 'shape':
      return clip.payload.data.label || clip.payload.data.shapeKind || 'Shape';
    case 'points':
      return clip.payload.data.title || 'Points';
    case 'effect':
      return clip.payload.data.spec.name || 'Effect';
  }
}

/**
 * Returns all visual elements visible at `timeSeconds` ordered back-to-front
 * matching `renderFrame()` layer stacking order.
 */
export function getActivePreviewElements(
  timeSeconds: number,
  project: Project,
  width: number,
  height: number,
): PreviewElementBox[] {
  const result: PreviewElementBox[] = [];
  const tracks = getNormalizedTracks(project);
  const visualTracks = tracks.filter((t) => t.kind === 'visual');
  const hiddenIds = new Set(visualTracks.filter((t) => t.hidden).map((t) => t.id));
  const topVisualTrackId = visualTracks[0]?.id ?? 'v2';
  const vis = project.settings.overlayVisibility;

  const order = ['title', 'nowMinistering', 'punchline', 'broll', 'shape', 'text', 'points', 'scripture', 'caption'] as const;
  const visualTrackIds = new Set(visualTracks.map((t) => t.id));

  const pushOverlayClip = (clip: Project['clips'][number]) => {
    const localSec = Math.max(0, timeSeconds - clip.start);
    const fallbackOp =
      clip.payload.type === 'caption'
        ? clip.payload.data.opacity ?? 1
        : clip.payload.type === 'broll'
          ? clip.payload.data.opacity ?? 1
          : 1;
    const state = evaluateElementTransformAndFx(clip, localSec, fallbackOp);
    const base = getClipBaseBox(clip, width, height);
    const box = computeTransformedBox(base, state, width, height);
    result.push({
      kind: 'clip',
      id: clip.id,
      label: getOverlayLabel(clip),
      sublabel: clip.track.toUpperCase(),
      clipStart: clip.start,
      clipEnd: clip.end,
      ...base,
      ...box,
      state,
    });
  };

  // Unified 1-Track-1-Layer bottom-to-top ordering across Visual tracks
  const bottomToTop = [...visualTracks].reverse();
  for (const tr of bottomToTop) {
    if (tr.hidden) continue;
    const activeMedia = (project.mediaClips ?? []).filter(
      (mc) =>
        (mc.kind === 'video' || mc.kind === 'image' || mc.kind === 'subproject') &&
        mc.trackId === tr.id &&
        timeSeconds >= mc.timelineStart &&
        timeSeconds <= getMediaClipEnd(mc),
    );
    for (const mc of activeMedia) {
      const localSec = Math.max(0, timeSeconds - mc.timelineStart);
      const state = evaluateElementTransformAndFx(mc, localSec, 1);
      const base = getMediaClipBaseBox(width, height);
      const box = computeTransformedBox(base, state, width, height);
      result.push({
        kind: 'media',
        id: mc.id,
        label: mc.name,
        sublabel: `${mc.kind.toUpperCase()} • ${tr.name}`,
        clipStart: mc.timelineStart,
        clipEnd: getMediaClipEnd(mc),
        ...base,
        ...box,
        state,
      });
    }

    for (const trackType of order) {
      for (const clip of project.clips) {
        if (clip.track !== trackType || clip.status === 'rejected') continue;
        if (vis && vis[clip.track] === false) continue;
        const assignedTrack = clip.trackId ?? topVisualTrackId;
        if (assignedTrack !== tr.id) continue;
        if (timeSeconds < clip.start || timeSeconds > clip.end) continue;
        pushOverlayClip(clip);
      }
    }
  }

  // Fallback for overlays assigned to an unknown track id
  for (const trackType of order) {
    for (const clip of project.clips) {
      if (clip.track !== trackType || clip.status === 'rejected') continue;
      if (vis && vis[clip.track] === false) continue;
      const assignedTrack = clip.trackId ?? topVisualTrackId;
      if (visualTrackIds.has(assignedTrack) || hiddenIds.has(assignedTrack)) continue;
      if (timeSeconds < clip.start || timeSeconds > clip.end) continue;
      pushOverlayClip(clip);
    }
  }

  return result;
}

/**
 * Picks the front-most visible element containing `(canvasX, canvasY)`, accounting for rotation.
 */
export function hitTestPreviewElement(
  elements: PreviewElementBox[],
  canvasX: number,
  canvasY: number,
): PreviewElementBox | null {
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];
    const rad = (-el.rotationDeg * Math.PI) / 180;
    const dx = canvasX - el.cx;
    const dy = canvasY - el.cy;
    const localX = dx * Math.cos(rad) - dy * Math.sin(rad);
    const localY = dx * Math.sin(rad) + dy * Math.cos(rad);
    if (Math.abs(localX) <= el.w * 0.5 && Math.abs(localY) <= el.h * 0.5) {
      return el;
    }
  }
  return null;
}

export function drawElementVignette(
  ctx: CanvasRenderingContext2D | { save: () => void; restore: () => void; fillStyle: unknown; fillRect: (x: number, y: number, w: number, h: number) => void; createRadialGradient: (x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) => CanvasGradient },
  x: number,
  y: number,
  w: number,
  h: number,
  vignette: number,
): void {
  if (vignette <= 0.01) return;
  const cx = x + w * 0.5;
  const cy = y + h * 0.5;
  const outerR = Math.hypot(w * 0.5, h * 0.5);
  const innerR = outerR * 0.35;
  const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.88, vignette * 0.85).toFixed(3)})`);
  ctx.save();
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

export function applyElementTransformAndColor(
  ctx: CanvasRenderingContext2D | {
    save: () => void;
    translate: (x: number, y: number) => void;
    rotate: (angle: number) => void;
    scale: (x: number, y: number) => void;
    filter?: string;
    globalAlpha: number;
  },
  base: ElementBaseBox,
  state: EvaluatedElementState,
  frameWidth: number,
  frameHeight: number,
  cssFilter: string,
): void {
  const cx = base.baseCx + state.posX * frameWidth;
  const cy = base.baseCy + state.posY * frameHeight;
  ctx.translate(cx, cy);
  if (Math.abs(state.rotation) > 0.001) {
    ctx.rotate((state.rotation * Math.PI) / 180);
  }
  const sx = state.scale * (state.flipX ? -1 : 1);
  const sy = state.scale * (state.flipY ? -1 : 1);
  if (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001) {
    ctx.scale(sx, sy);
  }
  ctx.translate(-base.baseCx, -base.baseCy);
  if (cssFilter && 'filter' in ctx) {
    (ctx as CanvasRenderingContext2D).filter = cssFilter;
  }
  if (state.opacity < 0.999) {
    ctx.globalAlpha = Math.max(0, Math.min(1, ctx.globalAlpha * state.opacity));
  }
}

export type _UnusedMediaClipRef = TimelineMediaClip;
