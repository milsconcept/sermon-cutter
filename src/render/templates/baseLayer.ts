import type { Canvas2DContext, FrameContext } from '../types';
import {
  drawCoverMedia,
  drawRoundedRectPath,
  getSafeMetrics,
} from '../textEffects';
import { DEFAULT_BASE_BACKGROUND, drawOverlayBackground } from '../overlayDesign';

/**
 * Draws the user-chosen backdrop (solid colour by default; gradient/image/video only if picked)
 * + speaker photo/video base layer.
 * Skipped automatically when frame.transparentOnly is true (for overlay-only export).
 */
export function drawBaseLayer(ctx: Canvas2DContext, frame: FrameContext): void {
  const { width, height, brand, currentTimeSec, mediaAssets, speakerMediaRef } = frame;
  const safe = getSafeMetrics(frame);

  // 1. Backdrop: pure black wherever nothing else is on screen, unless the user picked a backdrop
  //    in Settings. (Exports with transparency skip this layer, so empty space is see-through there.)
  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);
  const backdrop = frame.baseBackground ?? DEFAULT_BASE_BACKGROUND;
  if (backdrop.kind !== 'none') {
    drawOverlayBackground(ctx, backdrop, { x: 0, y: 0, w: width, h: height }, frame, {
      fallbackColor: '#000000',
      styleColor: brand.primaryColor,
    });
  }

  // 3. Speaker photo or full sermon video base layer
  const speakerAsset = speakerMediaRef ? mediaAssets[speakerMediaRef] : undefined;
  if (speakerAsset) {
    const isVideo = speakerAsset.kind === 'video';
    const zoom = isVideo ? 1.0 : 1.03 + 0.025 * Math.sin(currentTimeSec * 0.22);
    ctx.save();
    ctx.globalAlpha = isVideo ? 1.0 : 0.88;
    drawCoverMedia(
      ctx,
      speakerAsset.source,
      speakerAsset.width,
      speakerAsset.height,
      0,
      0,
      width,
      height,
      zoom,
    );
    ctx.restore();

    // Subtle bottom vignette for lower-third legibility over sermon video
    const scrim = ctx.createLinearGradient(0, 0, 0, height);
    if (isVideo) {
      scrim.addColorStop(0, 'rgba(0,0,0,0.02)');
      scrim.addColorStop(0.65, 'rgba(0,0,0,0.12)');
      scrim.addColorStop(1, 'rgba(5,6,12,0.65)');
    } else {
      scrim.addColorStop(0, 'rgba(7,8,15,0.45)');
      scrim.addColorStop(0.45, 'rgba(7,8,15,0.25)');
      scrim.addColorStop(1, 'rgba(7,8,15,0.78)');
    }
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, width, height);
  }

  // 4. Subtle top-left church identity watermark pill (toggleable via Overlay Visibility)
  if (brand.churchName.trim() && frame.showChurchWatermark !== false) {
    ctx.save();
    ctx.font = `600 ${Math.round(18 * safe.scale)}px "${brand.bodyFont}", sans-serif`;
    const label = brand.churchName.toUpperCase();
    const textW = ctx.measureText(label).width;
    const pillW = textW + 30 * safe.scale;
    const pillH = 34 * safe.scale;
    ctx.globalAlpha = 0.52;
    ctx.fillStyle = 'rgba(10, 12, 20, 0.55)';
    drawRoundedRectPath(ctx, safe.padX, safe.padY * 0.65, pillW, pillH, 999);
    ctx.fill();
    ctx.strokeStyle = `${brand.primaryColor}45`;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.globalAlpha = 0.82;
    ctx.fillStyle = brand.textColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, safe.padX + 15 * safe.scale, safe.padY * 0.65 + pillH / 2);
    ctx.restore();
  }

  ctx.restore();
}
