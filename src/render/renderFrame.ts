import type {
  AspectRatio,
  Clip,
  MediaLibraryItem,
  Project,
  ScripturePayload,
  TimelineMediaClip,
  TrackType,
} from '../types/project';
import {
  getMediaClipEnd,
  getNormalizedTracks,
  hasCustomMultiTrackMediaClips,
} from '../lib/videoTimeline';
import type { Canvas2DContext, FrameContext, ResolvedMediaAsset } from './types';
import { drawBaseLayer } from './templates/baseLayer';
import { DEFAULT_BASE_BACKGROUND, getDesignDefaults, projectHasVideo } from './overlayDesign';
import { brollTemplate } from './templates/brollTemplate';
import { captionTemplate } from './templates/captionTemplate';
import { nowMinisteringTemplate } from './templates/nowMinisteringTemplate';
import { punchlineTemplate } from './templates/punchlineTemplate';
import { scriptureTemplate } from './templates/scriptureTemplate';
import { shapeTemplate } from './templates/shapeTemplate';
import { textTemplate } from './templates/textTemplate';
import { titleTemplate } from './templates/titleTemplate';
import { pointsTemplate } from './templates/pointsTemplate';
import { drawVisualEffect } from './effects/visualEffects';
import { effectEnvelope } from '../lib/effects';
import { drawCoverMedia } from './textEffects';
import { renderSegmentTransition } from './transitions';
import {
  buildCanvasColorFilter,
  evaluateElementTransformAndFx,
} from '../lib/keyframes';
import {
  applyElementTransformAndColor,
  drawElementVignette,
  getClipBaseBox,
  getMediaClipBaseBox,
} from './previewElements';
import { applyClipMaskToCanvas } from '../vision/maskRenderer';
import { getClipSourceTimeAt } from '../vision/personMatteCache';
import { getCoverDrawSize } from '../vision/trackingMath';

export interface RenderOptions {
  width: number;
  height: number;
  aspectRatio: AspectRatio;
  transparentOnly?: boolean;
  includeBrollInTransparent?: boolean;
  trackFilter?: TrackType | 'all';
  includeSuggested?: boolean;
  mediaAssets?: Record<string, ResolvedMediaAsset>;
}

/**
 * Resolves the effective display windows of a Scripture clip:
 * bridges mid-reading pauses < 6s into a continuous hold and holds 0.8s after each readSpan ends.
 */
export function getScriptureDisplayIntervals(
  clip: Clip,
  payload: ScripturePayload,
): Array<{ start: number; end: number }> {
  if (
    !payload.readSpans ||
    payload.readSpans.length === 0 ||
    clip.source === 'manual' ||
    !payload.wordSync
  ) {
    return [{ start: clip.start, end: clip.end }];
  }

  const sorted = payload.readSpans
    .map((rs) => ({ start: rs.startTime, end: rs.endTime }))
    .toSorted((a, b) => a.start - b.start);

  const merged: Array<{ start: number; end: number }> = [];
  for (const span of sorted) {
    const prev = merged.at(-1);
    if (prev && span.start - prev.end < 6) {
      prev.end = Math.max(prev.end, span.end);
    } else {
      merged.push({ ...span });
    }
  }

  // Apply 0.8s tail hold on each continuous block without overlapping the next block
  return merged.map((seg, i) => {
    const nextStart = merged[i + 1]?.start ?? Number.POSITIVE_INFINITY;
    return {
      start: i === 0 ? Math.min(seg.start, clip.start) : seg.start,
      end: Math.min(nextStart - 0.05, Math.max(seg.end + 0.8, i === merged.length - 1 ? clip.end : seg.end + 0.8)),
    };
  });
}

function getActiveClipWindow(
  clip: Clip,
  timeSeconds: number,
): { active: boolean; start: number; end: number } {
  // Always honor the exact timeline span [clip.start, clip.end] continuously so pauses
  // or user-extended tails hold the Scripture/overlay cleanly without going blank.
  if (timeSeconds >= clip.start && timeSeconds <= clip.end) {
    return { active: true, start: clip.start, end: clip.end };
  }
  return { active: false, start: clip.start, end: clip.end };
}

/**
 * Pure deterministic canvas frame renderer shared identically between live preview and export.
 */
export function renderFrame(
  ctx: Canvas2DContext,
  timeSeconds: number,
  projectState: Project,
  options: RenderOptions = {
    width: 1920,
    height: 1080,
    aspectRatio: '16:9',
  },
): void {
  const {
    width,
    height,
    aspectRatio,
    transparentOnly = false,
    includeBrollInTransparent = false,
    trackFilter,
    includeSuggested = true,
  } = options;
  const activeTrackFilter = trackFilter && trackFilter !== 'all' ? trackFilter : undefined;

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  const vis = projectState.settings.overlayVisibility;
  const usesMultiTrackVisuals =
    !activeTrackFilter &&
    hasCustomMultiTrackMediaClips(projectState) &&
    (projectState.mediaClips ?? []).some(
      (mc) => mc.kind === 'video' || mc.kind === 'image' || mc.kind === 'subproject',
    );

  const hasVideo = projectHasVideo(projectState);
  const frame: FrameContext = {
    width,
    height,
    aspectRatio,
    transparentOnly,
    includeBrollInTransparent,
    brand: projectState.meta.brand,
    words: projectState.words,
    cuts: projectState.cuts,
    clipRange: projectState.clipRange,
    currentTimeSec: timeSeconds,
    mediaAssets: options.mediaAssets ?? {},
    speakerMediaRef: usesMultiTrackVisuals
      ? null
      : (projectState.meta.speakerMedia?.blobRef ?? null),
    showChurchWatermark: vis?.churchWatermark ?? true,
    speakerName: projectState.meta.speakerName,
    sermonTitle: projectState.meta.title,
    scriptureDesign: getDesignDefaults('scripture', projectState.settings, hasVideo),
    quoteDesign: getDesignDefaults('quote', projectState.settings, hasVideo),
    titleDesign: getDesignDefaults('title', projectState.settings, hasVideo),
    nowMinisteringDesign: getDesignDefaults('nowMinistering', projectState.settings, hasVideo),
    pointsDesign: getDesignDefaults('points', projectState.settings, hasVideo),
    baseBackground: projectState.settings.baseBackground ?? DEFAULT_BASE_BACKGROUND,
    speakerPhotoBlobRef: projectState.settings.speakerPhotoBlobRef,
    hasVideo,
    backdrop: ctx.canvas ?? undefined,
  };

  if (!transparentOnly && !activeTrackFilter) {
    drawBaseLayer(ctx, frame);
  }

  let layerScratch: HTMLCanvasElement | null = null;
  let maskScratch: HTMLCanvasElement | null = null;
  const ensureOffscreenCtx = (
    slot: 'layer' | 'mask',
  ): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null => {
    if (typeof document === 'undefined') return null;
    const el =
      slot === 'layer'
        ? (layerScratch = layerScratch || document.createElement('canvas'))
        : (maskScratch = maskScratch || document.createElement('canvas'));
    if (el.width !== width) el.width = width;
    if (el.height !== height) el.height = height;
    const sCtx = el.getContext('2d');
    if (!sCtx) return null;
    sCtx.setTransform(1, 0, 0, 1, 0, 0);
    sCtx.globalAlpha = 1;
    sCtx.globalCompositeOperation = 'source-over';
    if ('filter' in sCtx) {
      (sCtx as CanvasRenderingContext2D).filter = 'none';
    }
    sCtx.clearRect(0, 0, width, height);
    return { canvas: el, ctx: sCtx };
  };
  const getScratchCtx = (): CanvasRenderingContext2D | null =>
    ensureOffscreenCtx('layer')?.ctx ?? null;

  /**
   * Draws one media clip as a layer: its own transform (position/scale/rotation), colour, opacity
   * and mask are always applied, so the clip covers exactly the same area during transitions as it
   * does otherwise. `applyCompositing` only controls whether the clip's blend mode is applied here
   * (transitions apply it once when compositing their scratch layer).
   */
  const drawSingleMediaClip = (
    targetCtx: Canvas2DContext,
    mc: TimelineMediaClip,
    libItem: MediaLibraryItem | undefined,
    applyCompositing: boolean,
  ) => {
    const asset = libItem ? frame.mediaAssets[libItem.blobRef] : undefined;
    if (!asset) return;
    const localSec = Math.max(0, timeSeconds - mc.timelineStart);
    const evalState = evaluateElementTransformAndFx(mc, localSec, 1);
    const cssFilter = buildCanvasColorFilter(evalState.color);
    const hasMask = Boolean(mc.mask?.enabled && mc.mask.mode !== 'none');
    const zoom = asset.kind === 'image' ? 1.03 : 1.0;

    const paintTransformedMedia = (paintCtx: Canvas2DContext, applyBlend: boolean) => {
      paintCtx.save();
      if (applyCompositing && applyBlend && mc.blendMode && mc.blendMode !== 'source-over') {
        paintCtx.globalCompositeOperation = mc.blendMode;
      }
      applyElementTransformAndColor(
        paintCtx,
        getMediaClipBaseBox(width, height),
        evalState,
        width,
        height,
        cssFilter,
      );

      drawCoverMedia(
        paintCtx,
        asset.source,
        asset.width,
        asset.height,
        0,
        0,
        width,
        height,
        zoom,
      );
      if ('filter' in paintCtx) {
        (paintCtx as CanvasRenderingContext2D).filter = 'none';
      }
      if (evalState.color.vignette > 0.01) {
        drawElementVignette(paintCtx, 0, 0, width, height, evalState.color.vignette);
      }
      paintCtx.restore();
    };

    if (hasMask) {
      const mBuf = ensureOffscreenCtx('mask');
      if (mBuf) {
        paintTransformedMedia(mBuf.ctx, false);
        applyClipMaskToCanvas(mBuf.ctx, width, height, mc.mask, {
          clipId: mc.id,
          localSec,
          timelineSec: timeSeconds,
          aspectRatio,
          sourceTimeSec: getClipSourceTimeAt(mc, localSec),
          sourceAspect: asset.width && asset.height ? asset.width / asset.height : width / height,
          drawSourceAligned: (shapeCtx, image, region) => {
            shapeCtx.save();
            applyElementTransformAndColor(
              shapeCtx,
              getMediaClipBaseBox(width, height),
              { ...evalState, opacity: 1 },
              width,
              height,
              '',
            );
            // Same placement as drawCoverMedia() for the picture, then the region inside it.
            const { drawW, drawH } = getCoverDrawSize(asset.width, asset.height, width, height, zoom);
            const x0 = (width - drawW) / 2;
            const y0 = (height - drawH) / 2;
            const r = region ?? { x: 0, y: 0, w: 1, h: 1 };
            shapeCtx.drawImage(image, x0 + r.x * drawW, y0 + r.y * drawH, r.w * drawW, r.h * drawH);
            shapeCtx.restore();
          },
        });
        targetCtx.save();
        if (applyCompositing && mc.blendMode && mc.blendMode !== 'source-over') {
          targetCtx.globalCompositeOperation = mc.blendMode;
        }
        targetCtx.drawImage(mBuf.canvas, 0, 0, width, height);
        targetCtx.restore();
        return;
      }
    }

    paintTransformedMedia(targetCtx, true);
  };

  // Unified 1-Track-1-Layer Visual Compositor (Visual 1 at bottom up to Visual N on top)
  const visualTracks = getNormalizedTracks(projectState).filter((t) => t.kind === 'visual');
  const libMap = new Map((projectState.mediaLibrary ?? []).map((m) => [m.id, m]));
  const hiddenVisualTrackIds = new Set(
    visualTracks.filter((t) => t.hidden).map((t) => t.id),
  );
  const visualTrackIdSet = new Set(visualTracks.map((t) => t.id));
  const topVisualTrackId = visualTracks[0]?.id ?? 'v2';

  const renderTrackMediaAtTime = (trackId: string) => {
    const trackClips = (projectState.mediaClips ?? [])
      .filter(
        (mc) =>
          (mc.kind === 'video' || mc.kind === 'image' || mc.kind === 'subproject') &&
          mc.trackId === trackId,
      )
      .sort((a, b) => a.timelineStart - b.timelineStart);

    const activeIdx = trackClips.findIndex(
      (mc) => timeSeconds >= mc.timelineStart && timeSeconds <= getMediaClipEnd(mc),
    );
    if (activeIdx === -1) return;

    const mc = trackClips[activeIdx];
    const libItem = libMap.get(mc.mediaId);
    const mcEnd = getMediaClipEnd(mc);
    const dur = Math.max(0.2, mcEnd - mc.timelineStart);
    const elapsed = timeSeconds - mc.timelineStart;
    const remaining = mcEnd - timeSeconds;

    const prevClip = activeIdx > 0 ? trackClips[activeIdx - 1] : null;
    const touchesPrev =
      prevClip !== null && Math.abs(mc.timelineStart - getMediaClipEnd(prevClip)) < 0.1;

    const tIn = mc.transitionIn;
    const tOut = mc.transitionOut;
    const maxEdgeDur =
      tIn && tIn.type !== 'cut' && tOut && tOut.type !== 'cut' ? dur * 0.45 : dur * 0.85;
    const inDur =
      tIn && tIn.type !== 'cut'
        ? touchesPrev && prevClip
          ? Math.min(tIn.durationSec || 0.35, maxEdgeDur, (prevClip.sourceEnd - prevClip.sourceStart) * 0.45)
          : Math.min(tIn.durationSec || 0.4, maxEdgeDur)
        : 0;
    const outDur =
      tOut && tOut.type !== 'cut'
        ? Math.min(tOut.durationSec || 0.4, maxEdgeDur)
        : 0;

    const compositeScratchToCtx = () => {
      if (!layerScratch) return;
      ctx.save();
      if (mc.blendMode && mc.blendMode !== 'source-over') {
        ctx.globalCompositeOperation = mc.blendMode;
      }
      // Opacity is already part of each clip's own layer (drawSingleMediaClip).
      ctx.drawImage(layerScratch, 0, 0, width, height);
      ctx.restore();
    };

    if (tIn && tIn.type !== 'cut' && inDur > 0.04 && elapsed < inDur) {
      const scratchCtx = getScratchCtx();
      if (scratchCtx) {
        const drew = renderSegmentTransition(
          scratchCtx,
          width,
          height,
          tIn.type,
          elapsed / inDur,
          (outCtx) => {
            if (touchesPrev && prevClip) {
              drawSingleMediaClip(outCtx, prevClip, libMap.get(prevClip.mediaId), false);
            }
          },
          (inCtx) => drawSingleMediaClip(inCtx, mc, libItem, false),
        );
        if (drew) {
          compositeScratchToCtx();
          return;
        }
      }
    }

    if (tOut && tOut.type !== 'cut' && outDur > 0.04 && remaining <= outDur) {
      const scratchCtx = getScratchCtx();
      if (scratchCtx) {
        const outProgress = 1 - Math.max(0, remaining) / outDur;
        const drew = renderSegmentTransition(
          scratchCtx,
          width,
          height,
          tOut.type,
          outProgress,
          (outCtx) => drawSingleMediaClip(outCtx, mc, libItem, false),
          () => undefined,
        );
        if (drew) {
          compositeScratchToCtx();
          return;
        }
      }
    }

    drawSingleMediaClip(ctx, mc, libItem, true);
  };

  const visibleClips = projectState.clips.filter((c) => {
    if (c.status === 'rejected') return false;
    if (!includeSuggested && c.status === 'suggested') return false;
    if (activeTrackFilter && c.track !== activeTrackFilter) return false;
    if (vis && vis[c.track] === false) return false;
    const assignedTrack = c.trackId ?? topVisualTrackId;
    if (!activeTrackFilter && hiddenVisualTrackIds.has(assignedTrack)) return false;
    return true;
  });

  // Order within the same layer: TITLE < NOW MINISTERING < PUNCHLINE < B-ROLL < SHAPE < TEXT < SCRIPTURE < CAPTION
  const order: TrackType[] = [
    'title',
    'nowMinistering',
    'punchline',
    'broll',
    'shape',
    'text',
    'points',
    'scripture',
    'caption',
    'effect',
  ];

  const drawOverlayPayload = (targetCtx: Canvas2DContext, clip: Clip, t: number, duration: number) => {
    switch (clip.payload.type) {
      case 'broll':
        if (!clip.payload.data.optional || clip.status === 'accepted') {
          brollTemplate.draw(targetCtx, t, duration, clip.payload.data, frame);
        }
        break;
      case 'scripture':
        scriptureTemplate.draw(targetCtx, t, duration, clip.payload.data, frame);
        break;
      case 'punchline':
        punchlineTemplate.draw(targetCtx, t, duration, clip.payload.data, frame);
        break;
      case 'nowMinistering':
        nowMinisteringTemplate.draw(targetCtx, t, duration, clip.payload.data, frame);
        break;
      case 'title':
        titleTemplate.draw(targetCtx, t, duration, clip.payload.data, frame);
        break;
      case 'text':
        textTemplate.draw(targetCtx, t, duration, clip.payload.data, frame);
        break;
      case 'shape':
        shapeTemplate.draw(targetCtx, t, duration, clip.payload.data, frame);
        break;
      case 'caption':
        captionTemplate.draw(targetCtx, t, duration, clip.payload.data, frame);
        break;
      case 'points':
        pointsTemplate.draw(targetCtx, t, duration, clip.payload.data, frame);
        break;
    }
  };

  /*
   * Back-to-back cards. Each card fades in and out on its own, so when one card ends exactly where
   * a full-screen card begins, both used to be faded at the seam and the backdrop flashed through.
   * Now the outgoing card stays fully visible to its last frame and is held underneath while the
   * incoming card fades in, so nothing shows between them. Real gaps are left alone.
   */
  const SEAM_EPS = 0.12;
  const cardClips = visibleClips.filter(
    (c) =>
      c.payload.type === 'title' ||
      c.payload.type === 'nowMinistering' ||
      c.payload.type === 'scripture' ||
      c.payload.type === 'punchline' ||
      c.payload.type === 'points',
  );
  const isFullscreenCard = (c: Clip): boolean => {
    const p = c.payload;
    switch (p.type) {
      case 'title':
        return p.data.variant === 'intro-full';
      case 'nowMinistering':
        return p.data.variant === 'card';
      case 'punchline':
        return p.data.placement === 'fullscreen';
      case 'scripture':
        return (p.data.layout ?? frame.scriptureDesign?.layout) === 'fullscreen';
      case 'points':
        return (p.data.layout ?? frame.pointsDesign?.layout) === 'fullscreen';
      default:
        return false;
    }
  };
  const hasFullscreenSuccessor = (a: Clip): boolean =>
    cardClips.some(
      (b) => b.id !== a.id && b.start > a.start && Math.abs(b.start - a.end) <= SEAM_EPS && isFullscreenCard(b),
    );
  const findPredecessor = (b: Clip): Clip | undefined =>
    cardClips.find((a) => a.id !== b.id && a.start < b.start && Math.abs(b.start - a.end) <= SEAM_EPS);
  const withoutExitFade = (c: Clip): Clip =>
    ({ ...c, payload: { ...c.payload, data: { ...c.payload.data, animOutSec: 0 } } }) as Clip;
  const cardEntranceSec = (c: Clip): number => {
    const data = c.payload.data as { animInSec?: number };
    return Math.max(0, data.animInSec ?? 0.6);
  };

  const renderOverlayClip = (
    clip: Clip,
    held?: { localT: number },
  ) => {
    if (clip.payload.type === 'effect') {
      // Effects work like an adjustment layer: they change everything drawn beneath them.
      // Audio effects are applied in the audio mix instead.
      const data = clip.payload.data;
      if (data.spec.kind !== 'visual') return;
      const strength = effectEnvelope(clip, data, timeSeconds);
      if (strength <= 0) return;
      drawVisualEffect(ctx, data.spec, strength, timeSeconds - clip.start, clip.end - clip.start, width, height);
      return;
    }
    const win = getActiveClipWindow(clip, timeSeconds);
    if (!held && !win.active) return;

    const t = held ? held.localT : Math.max(0, timeSeconds - win.start);
    const duration = Math.max(0.1, win.end - win.start);

    if (cardClips.includes(clip)) {
      if (!held && isFullscreenCard(clip) && t < cardEntranceSec(clip)) {
        const prev = findPredecessor(clip);
        if (prev) renderOverlayClip(prev, { localT: prev.end - prev.start });
      }
      if (held || hasFullscreenSuccessor(clip)) clip = withoutExitFade(clip);
    }

    const layerBlend =
      clip.blendMode ??
      (clip.payload.type === 'broll' ? clip.payload.data.blendMode : undefined);
    const baseOpacity =
      clip.opacity ??
      (clip.payload.type === 'broll' ? clip.payload.data.opacity : undefined);
    const evalState = evaluateElementTransformAndFx(clip, t, baseOpacity ?? 1);
    const cssFilter = buildCanvasColorFilter(evalState.color);
    const hasTransformFx =
      Math.abs(evalState.posX) > 0.0005 ||
      Math.abs(evalState.posY) > 0.0005 ||
      Math.abs(evalState.scale - 1) > 0.0005 ||
      Math.abs(evalState.rotation) > 0.01 ||
      evalState.flipX ||
      evalState.flipY ||
      Boolean(cssFilter) ||
      evalState.color.vignette > 0.01 ||
      Boolean(clip.keyframes?.opacity && clip.keyframes.opacity.length > 0);

    const hasClipMask = Boolean(clip.mask?.enabled && clip.mask.mode !== 'none');
    const needsLayerComposite =
      (!transparentOnly && layerBlend && layerBlend !== 'source-over' && clip.track !== 'caption') ||
      (evalState.opacity < 0.999 && clip.track !== 'caption') ||
      hasTransformFx ||
      hasClipMask;

    if (needsLayerComposite) {
      if (hasClipMask) {
        const mBuf = ensureOffscreenCtx('mask');
        if (mBuf) {
          mBuf.ctx.save();
          const baseBox = getClipBaseBox(clip, width, height);
          applyElementTransformAndColor(
            mBuf.ctx,
            baseBox,
            evalState,
            width,
            height,
            cssFilter,
          );
          drawOverlayPayload(mBuf.ctx, clip, t, duration);
          if ('filter' in mBuf.ctx) {
            mBuf.ctx.filter = 'none';
          }
          if (evalState.color.vignette > 0.01) {
            drawElementVignette(
              mBuf.ctx,
              baseBox.baseCx - baseBox.baseW * 0.5,
              baseBox.baseCy - baseBox.baseH * 0.5,
              baseBox.baseW,
              baseBox.baseH,
              evalState.color.vignette,
            );
          }
          mBuf.ctx.restore();
          applyClipMaskToCanvas(mBuf.ctx, width, height, clip.mask, {
            clipId: clip.id,
            localSec: t,
            timelineSec: timeSeconds,
            aspectRatio,
          });
          ctx.save();
          if (!transparentOnly && layerBlend && layerBlend !== 'source-over') {
            ctx.globalCompositeOperation = layerBlend;
          }
          ctx.drawImage(mBuf.canvas, 0, 0, width, height);
          ctx.restore();
          return;
        }
      }
      const scratchCtx = getScratchCtx();
      if (scratchCtx && layerScratch) {
        drawOverlayPayload(scratchCtx, clip, t, duration);
        ctx.save();
        if (!transparentOnly && layerBlend && layerBlend !== 'source-over') {
          ctx.globalCompositeOperation = layerBlend;
        }
        const baseBox = getClipBaseBox(clip, width, height);
        applyElementTransformAndColor(
          ctx,
          baseBox,
          evalState,
          width,
          height,
          cssFilter,
        );
        ctx.drawImage(layerScratch, 0, 0, width, height);
        if ('filter' in ctx) {
          (ctx as CanvasRenderingContext2D).filter = 'none';
        }
        if (evalState.color.vignette > 0.01) {
          drawElementVignette(
            ctx,
            baseBox.baseCx - baseBox.baseW * 0.5,
            baseBox.baseCy - baseBox.baseH * 0.5,
            baseBox.baseW,
            baseBox.baseH,
            evalState.color.vignette,
          );
        }
        ctx.restore();
        return;
      }
    }

    if (hasTransformFx) {
      ctx.save();
      applyElementTransformAndColor(
        ctx,
        getClipBaseBox(clip, width, height),
        evalState,
        width,
        height,
        cssFilter,
      );
      drawOverlayPayload(ctx, clip, t, duration);
      if ('filter' in ctx) {
        (ctx as CanvasRenderingContext2D).filter = 'none';
      }
      ctx.restore();
      return;
    }

    drawOverlayPayload(ctx, clip, t, duration);
  };

  if (activeTrackFilter) {
    for (const trackType of order) {
      for (const clip of visibleClips) {
        if (clip.track === trackType) renderOverlayClip(clip);
      }
    }
  } else {
    const bottomToTop = [...visualTracks].reverse();
    const hasMediaClips = !transparentOnly && (projectState.mediaClips ?? []).length > 0;
    for (const track of bottomToTop) {
      if (track.hidden) continue;
      if (hasMediaClips) {
        renderTrackMediaAtTime(track.id);
      }
      for (const trackType of order) {
        for (const clip of visibleClips) {
          if (clip.track === trackType && (clip.trackId ?? topVisualTrackId) === track.id) {
            renderOverlayClip(clip);
          }
        }
      }
    }
    // Safety fallback for overlays pointing at an unlisted track id
    for (const trackType of order) {
      for (const clip of visibleClips) {
        if (
          clip.track === trackType &&
          !visualTrackIdSet.has(clip.trackId ?? topVisualTrackId)
        ) {
          renderOverlayClip(clip);
        }
      }
    }
  }

  ctx.restore();
}
