import { useEffect, useRef } from 'react';
import type { WaveformPeaksData } from '../types/project';

interface AudioClipWaveformProps {
  peaks: WaveformPeaksData | null | undefined;
  sourceStart: number;
  sourceEnd: number;
  widthPx: number;
  heightPx?: number;
  color?: string;
  /**
   * Part of the clip (in px from its left edge) that is near the screen. Only that part is
   * drawn, so the waveform stays sharp however far the timeline is zoomed in. Defaults to all.
   */
  visibleFromPx?: number;
  visibleToPx?: number;
}

/** Browsers refuse canvases much wider than this; we never need more than a few screens. */
const MAX_CANVAS_CSS_PX = 8192;

export function AudioClipWaveform({
  peaks,
  sourceStart,
  sourceEnd,
  widthPx,
  heightPx = 38,
  color = '#38BDF8',
  visibleFromPx,
  visibleToPx,
}: AudioClipWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const fullW = Math.max(8, Math.round(widthPx));
  const drawFrom = Math.max(0, Math.min(fullW, Math.floor(visibleFromPx ?? 0)));
  const drawTo = Math.max(
    drawFrom,
    Math.min(fullW, Math.ceil(visibleToPx ?? fullW), drawFrom + MAX_CANVAS_CSS_PX),
  );
  const drawW = Math.max(1, drawTo - drawFrom);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    canvas.width = Math.floor(drawW * dpr);
    canvas.height = Math.floor(heightPx * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, drawW, heightPx);

    const midY = heightPx / 2;
    if (!peaks || peaks.min.length === 0) {
      ctx.fillStyle = `${color}55`;
      ctx.fillRect(0, midY - 1, drawW, 2);
      return;
    }

    ctx.fillStyle = color;
    const dur = Math.max(0.1, sourceEnd - sourceStart);
    const pps = peaks.peaksPerSecond;
    for (let i = 0; i < drawW; i++) {
      const px = drawFrom + i;
      const t0 = sourceStart + (px / fullW) * dur;
      const t1 = sourceStart + ((px + 1) / fullW) * dur;
      const b0 = Math.max(0, Math.floor(t0 * pps));
      const b1 = Math.min(peaks.min.length - 1, Math.max(b0, Math.ceil(t1 * pps)));
      let mn = 0;
      let mx = 0;
      for (let b = b0; b <= b1; b++) {
        if ((peaks.min[b] ?? 0) < mn) mn = peaks.min[b] ?? 0;
        if ((peaks.max[b] ?? 0) > mx) mx = peaks.max[b] ?? 0;
      }
      const top = midY - Math.max(0.04, mx) * (midY - 3);
      const bot = midY - Math.min(-0.04, mn) * (midY - 3);
      ctx.fillRect(i, top, 1, Math.max(1.5, bot - top));
    }
  }, [peaks, sourceStart, sourceEnd, fullW, drawFrom, drawW, heightPx, color]);

  return (
    <div
      className="relative pointer-events-none"
      style={{ width: `${fullW}px`, height: `${heightPx}px` }}
    >
      <canvas
        ref={canvasRef}
        style={{ left: `${drawFrom}px`, width: `${drawW}px`, height: `${heightPx}px` }}
        className="absolute top-0 block opacity-85"
      />
    </div>
  );
}
