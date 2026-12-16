import type { TextElementPayload } from '../../types/project';
import type { Canvas2DContext, FrameContext, OverlayTemplate } from '../types';
import { clamp, clipEnvelope, easeOutCubic, easeOutQuint, springEvaluate } from '../easing';
import { drawRoundedRectPath, getSafeMetrics } from '../textEffects';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (!Number.isNaN(r + g + b)) return [r, g, b];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r + g + b)) return [r, g, b];
  }
  return [255, 107, 43];
}

function shadeRgb(rgb: [number, number, number], factor: number, alpha = 1): string {
  const r = Math.max(0, Math.min(255, Math.round(rgb[0] * factor)));
  const g = Math.max(0, Math.min(255, Math.round(rgb[1] * factor)));
  const b = Math.max(0, Math.min(255, Math.round(rgb[2] * factor)));
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}

export const textTemplate: OverlayTemplate<TextElementPayload> = {
  id: 'text-3d-element',
  type: 'text',
  name: 'Text & 3D Animated Title',
  defaultParams: {
    text: 'Your Text Here',
    subtext: '',
    preset: 'plain-clean',
    animation: 'fade-up',
    fontFamily: 'DM Sans',
    fontSize: 64,
    fontWeight: 700,
    letterSpacing: 0,
    textAlign: 'center',
    color: '#FFFFFF',
    accentColor: '#FF6B2B',
    bgColor: '#000000',
    bgOpacity: 0,
    bgRadius: 14,
    strokeColor: '#000000',
    strokeWidth: 0,
    shadowBlur: 18,
    depth3d: 0,
    tiltXDeg: 0,
    tiltYDeg: 0,
    blendMode: 'source-over',
  },
  draw(
    ctx: Canvas2DContext,
    t: number,
    duration: number,
    props: TextElementPayload,
    frame: FrameContext,
  ) {
    const safe = getSafeMetrics(frame);
    const { width, height, brand, transparentOnly } = frame;
    const { alpha, inProgress, outProgress } = clipEnvelope(
      t,
      duration,
      props.animInSec ?? 0.55,
      props.animOutSec ?? 0.35,
    );
    if (alpha <= 0.005) return;

    const anim = props.animation ?? 'fade-up';
    const rawText = (props.text || 'Your Text Here').trim();
    const visibleText =
      anim === 'typewriter'
        ? rawText.slice(0, Math.max(1, Math.ceil(rawText.length * easeOutCubic(clamp(t / Math.max(0.25, props.animInSec ?? 0.75))))))
        : rawText;
    const lines = visibleText.split('\n').filter((l) => l.length > 0);
    if (lines.length === 0) return;

    const scaleFactor = safe.scale;
    const fontSize = Math.round((props.fontSize || 64) * scaleFactor);
    const fontFamily = props.fontFamily || brand.headingFont || 'DM Sans';
    const fontWeight = props.fontWeight || 800;
    const align = props.textAlign ?? 'center';
    const depth3d = Math.max(0, Math.min(32, props.depth3d ?? 0));

    // Animation kinematics + 3D perspective tilt
    const inEase = easeOutQuint(inProgress);
    let offsetX = 0;
    let offsetY = (1 - outProgress) * 14 * scaleFactor;
    let animScaleX = 1;
    let animScaleY = 1;
    let tiltX = props.tiltXDeg ?? 0;
    let tiltY = props.tiltYDeg ?? 0;

    if (anim === 'fade-up') {
      offsetY += (1 - inEase) * 28 * scaleFactor;
    } else if (anim === 'pop-spring') {
      const sp = springEvaluate(t, 165, 13);
      const s = 0.65 + 0.35 * clamp(sp, 0, 1.35);
      animScaleX = s;
      animScaleY = s;
    } else if (anim === 'slide-left') {
      offsetX += (1 - inEase) * -80 * scaleFactor;
    } else if (anim === '3d-tumble-in') {
      const rest = 1 - inEase;
      tiltY += rest * 42;
      tiltX -= rest * 24;
      offsetY += rest * 26 * scaleFactor;
      const s = 0.8 + 0.2 * inEase;
      animScaleX = s;
      animScaleY = s;
    } else if (anim === '3d-flip-x') {
      const flipRad = (1 - inEase) * (Math.PI * 0.48);
      animScaleY = Math.max(0.08, Math.cos(flipRad));
      tiltX += (1 - inEase) * 35;
    } else if (anim === '3d-zoom-swing') {
      const s = 1.55 - 0.55 * inEase;
      animScaleX = s;
      animScaleY = s;
      tiltY += Math.sin(t * 2.1) * 9 * inEase;
      tiltX += Math.cos(t * 1.7) * 4 * inEase;
    } else if (anim === 'pulse-float') {
      offsetY += Math.sin(t * 2.4) * 6 * scaleFactor;
      tiltY += Math.sin(t * 1.6) * 8;
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    if (!transparentOnly && props.blendMode && props.blendMode !== 'source-over') {
      ctx.globalCompositeOperation = props.blendMode;
    }

    ctx.font = `${fontWeight} ${fontSize}px "${fontFamily}", sans-serif`;
    const letterSpacingPx = (props.letterSpacing ?? 0) * scaleFactor;
    const maxLineW = lines.reduce((mx, ln) => {
      const w = ctx.measureText(ln).width + Math.max(0, ln.length - 1) * letterSpacingPx;
      return Math.max(mx, w);
    }, 0);
    const subtext = (props.subtext || '').trim();
    const lineHeight = fontSize * 1.15;
    const blockH = lines.length * lineHeight + (subtext ? 28 * scaleFactor : 0);

    const anchorX =
      props.preset === 'lower-third-clean'
        ? safe.padX + Math.min(maxLineW * 0.5, safe.contentW * 0.4)
        : width * 0.5;
    const anchorY =
      props.preset === 'lower-third-clean'
        ? height - safe.padY - blockH * 0.55
        : height * 0.46;

    ctx.translate(anchorX + offsetX, anchorY + offsetY);
    ctx.scale(animScaleX, animScaleY);

    // Pseudo-3D affine shear & foreshortening from tiltXDeg / tiltYDeg
    if (Math.abs(tiltX) > 0.5 || Math.abs(tiltY) > 0.5) {
      const radX = (tiltX * Math.PI) / 180;
      const radY = (tiltY * Math.PI) / 180;
      const cosX = Math.max(0.45, Math.cos(radX));
      const cosY = Math.max(0.45, Math.cos(radY));
      const skewY = Math.sin(radY) * 0.14;
      const skewX = Math.sin(radX) * 0.1;
      const ctxAny = ctx as unknown as {
        transform?: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
      };
      if (typeof ctxAny.transform === 'function') {
        ctxAny.transform(cosY, skewY, skewX, cosX, 0, 0);
      }
    }

    const padX = 28 * scaleFactor;
    const padY = 18 * scaleFactor;
    const cardW = Math.min(safe.contentW, maxLineW + padX * 2);
    const cardH = blockH + padY * 2;

    if ((props.bgOpacity ?? 0) > 0.01) {
      ctx.save();
      ctx.globalAlpha = alpha * clamp(props.bgOpacity ?? 0, 0, 1);
      ctx.fillStyle = props.bgColor || '#09090B';
      drawRoundedRectPath(
        ctx,
        -cardW * 0.5,
        -cardH * 0.5,
        cardW,
        cardH,
        (props.bgRadius ?? 14) * scaleFactor,
      );
      ctx.fill();
      if (props.preset === 'lower-third-clean') {
        ctx.fillStyle = props.accentColor || '#38BDF8';
        drawRoundedRectPath(
          ctx,
          -cardW * 0.5 + 8 * scaleFactor,
          -cardH * 0.5 + 10 * scaleFactor,
          4 * scaleFactor,
          cardH - 20 * scaleFactor,
          2,
        );
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.textBaseline = 'middle';
    ctx.textAlign = align;
    const textX =
      align === 'left'
        ? -maxLineW * 0.5
        : align === 'right'
          ? maxLineW * 0.5
          : 0;

    if (subtext) {
      ctx.save();
      ctx.font = `700 ${Math.max(11, Math.round(16 * scaleFactor))}px "${brand.monoFont}", monospace`;
      ctx.fillStyle = props.accentColor || '#FF6B2B';
      ctx.fillText(subtext.toUpperCase(), textX, -blockH * 0.5 + 10 * scaleFactor);
      ctx.restore();
    }

    ctx.font = `${fontWeight} ${fontSize}px "${fontFamily}", sans-serif`;
    const firstLineY =
      -blockH * 0.5 +
      (subtext ? 34 * scaleFactor : 0) +
      lineHeight * 0.5;

    const accentRgb = hexToRgb(props.accentColor || '#D97706');
    const dirX = Math.sin(((tiltY || 14) * Math.PI) / 180) >= 0 ? -1 : 1;
    const dirY = 1;
    const extSteps = depth3d > 0 ? Math.min(28, Math.max(4, Math.round(depth3d * 0.85))) : 0;

    lines.forEach((line, lIdx) => {
      const ly = firstLineY + lIdx * lineHeight;

      // Stepped 3D extrusion layers (back-to-front)
      if (extSteps > 0) {
        const pxPerStep = (depth3d * scaleFactor) / extSteps;
        for (let s = extSteps; s >= 1; s--) {
          const frac = 1 - s / (extSteps + 1);
          const shade = props.preset === '3d-neon-cyber'
            ? shadeRgb(accentRgb, 0.45 + frac * 0.55, 0.92)
            : shadeRgb(accentRgb, 0.28 + frac * 0.52, 0.96);
          ctx.fillStyle = shade;
          ctx.fillText(line, textX + dirX * s * pxPerStep, ly + dirY * s * pxPerStep * 0.85);
        }
      }

      // Soft ambient / neon glow
      if ((props.shadowBlur ?? 0) > 0) {
        ctx.save();
        ctx.shadowColor =
          props.preset === '3d-neon-cyber'
            ? props.strokeColor || '#38BDF8'
            : 'rgba(0,0,0,0.65)';
        ctx.shadowBlur = (props.shadowBlur ?? 18) * scaleFactor;
        ctx.shadowOffsetY = (depth3d > 0 ? 8 : 4) * scaleFactor;
        ctx.fillStyle = props.color || '#FFFFFF';
        ctx.fillText(line, textX, ly);
        ctx.restore();
      }

      // Optional stroke outline
      const strokeW = (props.strokeWidth ?? 0) * scaleFactor;
      if (strokeW > 0.2) {
        const ctxStroke = ctx as unknown as {
          strokeText?: (text: string, x: number, y: number) => void;
        };
        if (typeof ctxStroke.strokeText === 'function') {
          ctx.save();
          ctx.strokeStyle = props.strokeColor || '#09090B';
          ctx.lineWidth = strokeW * 2;
          ctx.lineJoin = 'round';
          ctxStroke.strokeText(line, textX, ly);
          ctx.restore();
        }
      }

      // Metallic / Luminous gradient face for 3D titles or clean flat color for 2D text
      if (
        depth3d > 0 &&
        typeof (ctx as unknown as { createLinearGradient?: unknown }).createLinearGradient === 'function'
      ) {
        const faceGrad = ctx.createLinearGradient(0, ly - fontSize * 0.5, 0, ly + fontSize * 0.5);
        if (props.preset === '3d-chrome-bevel') {
          faceGrad.addColorStop(0, '#FFFFFF');
          faceGrad.addColorStop(0.45, props.color || '#E2E8F0');
          faceGrad.addColorStop(0.55, '#94A3B8');
          faceGrad.addColorStop(1, '#F8FAFC');
        } else if (props.preset === '3d-gold-extrude') {
          faceGrad.addColorStop(0, '#FFFBEB');
          faceGrad.addColorStop(0.45, props.color || '#FDE047');
          faceGrad.addColorStop(1, props.accentColor || '#D97706');
        } else {
          faceGrad.addColorStop(0, '#FFFFFF');
          faceGrad.addColorStop(0.7, props.color || '#E0F2FE');
          faceGrad.addColorStop(1, props.accentColor || '#38BDF8');
        }
        ctx.fillStyle = faceGrad;
      } else {
        ctx.fillStyle = props.color || '#FFFFFF';
      }
      ctx.fillText(line, textX, ly);
    });

    ctx.restore();
  },
};
