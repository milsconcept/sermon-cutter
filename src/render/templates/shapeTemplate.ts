import type { ShapeElementPayload } from '../../types/project';
import type { Canvas2DContext, FrameContext, OverlayTemplate } from '../types';
import { clamp, clipEnvelope, easeOutCubic, easeOutQuint, springEvaluate } from '../easing';
import { drawRoundedRectPath, getSafeMetrics } from '../textEffects';

function makeShapeFill(
  ctx: Canvas2DContext,
  props: ShapeElementPayload,
  x: number,
  y: number,
  w: number,
  h: number,
): string | CanvasGradient {
  if (
    props.useGradient &&
    props.fillColor2 &&
    typeof (ctx as unknown as { createLinearGradient?: unknown }).createLinearGradient === 'function'
  ) {
    const grad = ctx.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, props.fillColor);
    grad.addColorStop(1, props.fillColor2);
    return grad;
  }
  return props.fillColor;
}

function traceRegularPolygon(
  ctx: Canvas2DContext,
  sides: number,
  rx: number,
  ry: number,
  startAngleRad = -Math.PI / 2,
): void {
  for (let i = 0; i < sides; i++) {
    const ang = startAngleRad + (i * Math.PI * 2) / sides;
    const px = Math.cos(ang) * rx;
    const py = Math.sin(ang) * ry;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function traceArrowPath(
  ctx: Canvas2DContext,
  x: number,
  y: number,
  w: number,
  h: number,
  direction: 1 | -1,
): void {
  const shaftH = h * 0.42;
  const headW = Math.min(w * 0.45, h * 0.9);
  if (direction === 1) {
    const neckX = x + w - headW;
    ctx.moveTo(x, -shaftH / 2);
    ctx.lineTo(neckX, -shaftH / 2);
    ctx.lineTo(neckX, y);
    ctx.lineTo(x + w, 0);
    ctx.lineTo(neckX, y + h);
    ctx.lineTo(neckX, shaftH / 2);
    ctx.lineTo(x, shaftH / 2);
  } else {
    const neckX = x + headW;
    ctx.moveTo(x + w, -shaftH / 2);
    ctx.lineTo(neckX, -shaftH / 2);
    ctx.lineTo(neckX, y);
    ctx.lineTo(x, 0);
    ctx.lineTo(neckX, y + h);
    ctx.lineTo(neckX, shaftH / 2);
    ctx.lineTo(x + w, shaftH / 2);
  }
  ctx.closePath();
}

export const shapeTemplate: OverlayTemplate<ShapeElementPayload> = {
  id: 'shape-graphic-element',
  type: 'shape',
  name: 'Shape & Graphic Element',
  defaultParams: {
    shapeKind: 'rounded-rect',
    label: '',
    labelColor: '#FFFFFF',
    fillColor: '#FF6B2B',
    fillColor2: '#EA580C',
    useGradient: true,
    fillOpacity: 0.9,
    strokeColor: '#FFD4BD',
    strokeWidth: 3,
    cornerRadius: 24,
    glowColor: '#FF6B2B',
    glowBlur: 18,
    widthRatio: 0.34,
    heightRatio: 0.22,
    animation: 'scale-pop',
    blendMode: 'source-over',
  },
  draw(
    ctx: Canvas2DContext,
    t: number,
    duration: number,
    props: ShapeElementPayload,
    frame: FrameContext,
  ) {
    const safe = getSafeMetrics(frame);
    const { width, height, brand, transparentOnly } = frame;
    const { alpha, inProgress, outProgress } = clipEnvelope(
      t,
      duration,
      props.animInSec ?? 0.4,
      props.animOutSec ?? 0.3,
    );
    if (alpha <= 0.005) return;

    const w = Math.max(24, width * clamp(props.widthRatio ?? 0.34, 0.04, 0.96));
    const h = Math.max(12, height * clamp(props.heightRatio ?? 0.22, 0.02, 0.96));

    // Default centered position; special UI elements default neatly where editors expect
    let baseCx = width * 0.5;
    let baseCy = height * 0.5;
    if (props.shapeKind === 'badge-live') {
      baseCx = safe.padX + w * 0.55;
      baseCy = safe.padY + h * 0.6;
    } else if (props.shapeKind === 'lower-third-bar') {
      baseCx = width * 0.5;
      baseCy = height - safe.padY - h * 0.65;
    } else if (props.shapeKind === 'progress-bar') {
      baseCx = width * 0.5;
      baseCy = height - safe.padY * 0.5;
    }

    const anim = props.animation ?? 'scale-pop';
    const inEase = easeOutQuint(inProgress);
    let animScale = outProgress < 1 ? 0.92 + 0.08 * outProgress : 1;
    let slideOffsetX = 0;
    let animRot = 0;

    if (anim === 'scale-pop') {
      const sp = springEvaluate(t, 180, 14);
      animScale *= 0.5 + 0.5 * clamp(sp, 0, 1.3);
    } else if (anim === 'slide-in') {
      slideOffsetX = (1 - inEase) * -80 * safe.scale;
    } else if (anim === 'pulse') {
      animScale *= 1 + Math.sin(t * 4.2) * 0.035;
    } else if (anim === 'spin-slow') {
      animRot = t * 0.65;
    }

    const x = -w / 2;
    const y = -h / 2;
    const radius = (props.cornerRadius ?? 20) * safe.scale;
    const strokeW = Math.max(0, (props.strokeWidth ?? 0) * safe.scale);

    ctx.save();
    ctx.globalAlpha = alpha;
    if (!transparentOnly && props.blendMode && props.blendMode !== 'source-over') {
      ctx.globalCompositeOperation = props.blendMode;
    }

    ctx.translate(baseCx + slideOffsetX, baseCy);
    if (Math.abs(animRot) > 0.001) ctx.rotate(animRot);
    ctx.scale(animScale, animScale);

    if ((props.glowBlur ?? 0) > 0 && props.glowColor) {
      ctx.shadowColor = props.glowColor;
      ctx.shadowBlur = (props.glowBlur ?? 18) * safe.scale;
    }

    const fillStyle = makeShapeFill(ctx, props, x, y, w, h);

    // Special Progress Bar
    if (props.shapeKind === 'progress-bar') {
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      drawRoundedRectPath(ctx, x, y, w, h, h * 0.5);
      ctx.fill();
      const progFrac = clamp(t / Math.max(0.2, duration), 0.02, 1);
      ctx.fillStyle = fillStyle;
      drawRoundedRectPath(ctx, x, y, Math.max(h, w * progFrac), h, h * 0.5);
      ctx.fill();
      ctx.restore();
      ctx.restore();
      return;
    }

    // Special Corner Viewfinder Brackets
    if (props.shapeKind === 'corner-brackets') {
      const leg = Math.min(w, h) * 0.24;
      ctx.strokeStyle = props.strokeColor || '#38BDF8';
      ctx.lineWidth = Math.max(2, strokeW);
      ctx.lineCap = 'round';
      ctx.beginPath();
      // Top-left
      ctx.moveTo(x, y + leg);
      ctx.lineTo(x, y);
      ctx.lineTo(x + leg, y);
      // Top-right
      ctx.moveTo(x + w - leg, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y + leg);
      // Bottom-right
      ctx.moveTo(x + w, y + h - leg);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x + w - leg, y + h);
      // Bottom-left
      ctx.moveTo(x + leg, y + h);
      ctx.lineTo(x, y + h);
      ctx.lineTo(x, y + h - leg);
      ctx.stroke();
    } else if (props.shapeKind === 'line-divider') {
      const drawLen = anim === 'draw-stroke' ? w * easeOutCubic(inProgress) : w;
      ctx.fillStyle = fillStyle;
      drawRoundedRectPath(ctx, -drawLen * 0.5, -Math.max(2, strokeW * 0.5), drawLen, Math.max(4, strokeW), 99);
      ctx.fill();
    } else {
      // Geometry path helper
      const buildGeometry = () => {
        ctx.beginPath();
        if (props.shapeKind === 'circle') {
          const r = Math.min(w, h) * 0.5;
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.closePath();
        } else if (props.shapeKind === 'oval') {
          if (typeof (ctx as unknown as { ellipse?: unknown }).ellipse === 'function') {
            (ctx as CanvasRenderingContext2D).ellipse(0, 0, w * 0.5, h * 0.5, 0, 0, Math.PI * 2);
          } else {
            ctx.arc(0, 0, Math.min(w, h) * 0.5, 0, Math.PI * 2);
          }
          ctx.closePath();
        } else if (props.shapeKind === 'square') {
          const side = Math.min(w, h);
          drawRoundedRectPath(ctx, -side * 0.5, -side * 0.5, side, side, 0);
        } else if (props.shapeKind === 'triangle') {
          ctx.moveTo(0, y);
          ctx.lineTo(x + w, y + h);
          ctx.lineTo(x, y + h);
          ctx.closePath();
        } else if (props.shapeKind === 'diamond') {
          traceRegularPolygon(ctx, 4, w * 0.5, h * 0.5, -Math.PI / 2);
        } else if (props.shapeKind === 'pentagon') {
          const r = Math.min(w, h) * 0.5;
          traceRegularPolygon(ctx, 5, r, r, -Math.PI / 2);
        } else if (props.shapeKind === 'hexagon') {
          const r = Math.min(w, h) * 0.5;
          traceRegularPolygon(ctx, 6, r, r, -Math.PI / 6);
        } else if (props.shapeKind === 'star') {
          const spikes = 5;
          const outer = Math.min(w, h) * 0.5;
          const inner = outer * 0.46;
          for (let i = 0; i < spikes * 2; i++) {
            const rad = i % 2 === 0 ? outer : inner;
            const ang = (i * Math.PI) / spikes - Math.PI / 2;
            const px = Math.cos(ang) * rad;
            const py = Math.sin(ang) * rad;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
        } else if (props.shapeKind === 'arrow-right') {
          traceArrowPath(ctx, x, y, w, h, 1);
        } else if (props.shapeKind === 'left-arrow') {
          traceArrowPath(ctx, x, y, w, h, -1);
        } else {
          const effRadius =
            props.shapeKind === 'rectangle' || props.shapeKind === 'outline-box'
              ? 0
              : props.shapeKind === 'pill' ||
                  props.shapeKind === 'badge-live' ||
                  props.shapeKind === 'checkmark-badge'
                ? h * 0.5
                : radius;
          drawRoundedRectPath(ctx, x, y, w, h, effRadius);
        }
      };

      if (props.fillOpacity > 0.01) {
        ctx.save();
        ctx.globalAlpha = alpha * clamp(props.fillOpacity, 0, 1);
        ctx.fillStyle = fillStyle;
        buildGeometry();
        ctx.fill();
        ctx.restore();
      }

      if (props.shapeKind === 'lower-third-bar') {
        ctx.save();
        ctx.fillStyle = props.strokeColor || '#FF6B2B';
        drawRoundedRectPath(ctx, x + 10 * safe.scale, y + 10 * safe.scale, 5 * safe.scale, h - 20 * safe.scale, 3);
        ctx.fill();
        ctx.restore();
      }

      if (strokeW > 0.2) {
        ctx.save();
        const dashCtx = ctx as unknown as {
          setLineDash?: (segments: number[]) => void;
        };
        if (anim === 'draw-stroke' && typeof dashCtx.setLineDash === 'function') {
          const perimeter = (w + h) * 2.2;
          dashCtx.setLineDash([perimeter * easeOutCubic(inProgress), perimeter]);
        }
        ctx.strokeStyle = props.strokeColor || '#FFFFFF';
        ctx.lineWidth = strokeW;
        buildGeometry();
        ctx.stroke();
        if (typeof dashCtx.setLineDash === 'function') dashCtx.setLineDash([]);
        ctx.restore();
      }
    }

    // Optional centered label (pills, badges, callouts, lower thirds, cards)
    const label = (props.label || '').trim();
    if (label) {
      ctx.save();
      ctx.shadowBlur = 0;
      const fontPx = Math.max(12, Math.round(Math.min(h * 0.42, 34 * safe.scale)));
      ctx.font = `800 ${fontPx}px "${brand.headingFont || 'DM Sans'}", sans-serif`;
      ctx.fillStyle = props.labelColor || '#FFFFFF';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';

      if (props.shapeKind === 'badge-live') {
        const dotR = Math.max(4, fontPx * 0.22);
        const textW = ctx.measureText(label).width;
        const dotX = -textW * 0.5 - dotR * 1.4;
        ctx.beginPath();
        ctx.arc(dotX, 0, dotR, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillText(label, dotR * 1.2, 0);
      } else {
        ctx.fillText(label, 0, 0);
      }
      ctx.restore();
    }

    ctx.restore();
  },
};
