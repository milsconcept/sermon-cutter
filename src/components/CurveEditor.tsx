import { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Diamond, Trash2 } from 'lucide-react';
import type { KeyframeEasingPreset, KeyframePoint, KeyframeTrackProperty } from '../types/project';
import {
  DEFAULT_BEZIER_HANDLES,
  KEYFRAME_PROP_LABELS,
  evaluateKeyframes,
  upsertKeyframe,
} from '../lib/keyframes';

interface CurveEditorProps {
  property: KeyframeTrackProperty;
  clipDuration: number;
  localPlayheadSec: number;
  baseValue: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  keyframes: KeyframePoint[];
  onSeekLocal: (localSec: number) => void;
  onChangeKeyframes: (next: KeyframePoint[]) => void;
}

const EASING_OPTIONS: Array<{ value: KeyframeEasingPreset; label: string }> = [
  { value: 'linear', label: 'Linear' },
  { value: 'ease-in', label: 'Ease In' },
  { value: 'ease-out', label: 'Ease Out' },
  { value: 'ease-in-out', label: 'Smooth' },
  { value: 'hold', label: 'Hold' },
  { value: 'bezier', label: 'Bezier' },
];

export function CurveEditor({
  property,
  clipDuration,
  localPlayheadSec,
  baseValue,
  min,
  max,
  step = 0.05,
  unit = '',
  keyframes,
  onSeekLocal,
  onChangeKeyframes,
}: CurveEditorProps) {
  const sorted = useMemo(
    () => [...keyframes].sort((a, b) => a.time - b.time),
    [keyframes],
  );
  const [selectedKfId, setSelectedKfId] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const activeKf = useMemo(() => {
    if (sorted.length === 0) return null;
    if (selectedKfId) {
      const match = sorted.find((k) => k.id === selectedKfId);
      if (match) return match;
    }
    const near = sorted.find((k) => Math.abs(k.time - localPlayheadSec) <= 0.12);
    if (near) return near;
    let prev = sorted[0];
    for (const k of sorted) {
      if (k.time <= localPlayheadSec) prev = k;
    }
    return prev;
  }, [sorted, selectedKfId, localPlayheadSec]);

  const activeIndex = activeKf ? sorted.findIndex((k) => k.id === activeKf.id) : -1;
  const currentValueAtPlayhead = evaluateKeyframes(baseValue, sorted, localPlayheadSec);

  const handles: [number, number, number, number] = activeKf
    ? activeKf.easing === 'bezier' && activeKf.bezier
      ? activeKf.bezier
      : DEFAULT_BEZIER_HANDLES[activeKf.easing] ?? [0.42, 0, 0.58, 1]
    : [0.42, 0, 0.58, 1];

  const pad = 16;
  const size = 120;
  const inner = size - pad * 2;
  const toSvgX = (nx: number) => pad + nx * inner;
  const toSvgY = (ny: number) => size - pad - ny * inner;

  const p0 = { x: toSvgX(0), y: toSvgY(0) };
  const p1 = { x: toSvgX(handles[0]), y: toSvgY(handles[1]) };
  const p2 = { x: toSvgX(handles[2]), y: toSvgY(handles[3]) };
  const p3 = { x: toSvgX(1), y: toSvgY(1) };

  const startHandleDrag = (which: 1 | 2, e: React.PointerEvent<SVGCircleElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (!activeKf) return;
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();

    const onMove = (ev: PointerEvent) => {
      const nx = Math.max(0, Math.min(1, ((ev.clientX - rect.left) / rect.width * size - pad) / inner));
      const ny = Math.max(-0.35, Math.min(1.35, ((size - (ev.clientY - rect.top) / rect.height * size) - pad) / inner));
      const nextHandles: [number, number, number, number] =
        which === 1
          ? [Number(nx.toFixed(3)), Number(ny.toFixed(3)), handles[2], handles[3]]
          : [handles[0], handles[1], Number(nx.toFixed(3)), Number(ny.toFixed(3))];

      onChangeKeyframes(
        sorted.map((k) =>
          k.id === activeKf.id
            ? { ...k, easing: 'bezier', bezier: nextHandles }
            : k,
        ),
      );
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const safeDur = Math.max(0.2, clipDuration);
  const playPct = Math.max(0, Math.min(100, (localPlayheadSec / safeDur) * 100));

  return (
    <div className="rounded-xl border border-[#FF6B2B]/30 bg-[#090A0F] p-2.5 space-y-2 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-[#FFD4BD] flex items-center gap-1.5">
          <Diamond className="w-3 h-3 text-[#FF6B2B]" aria-hidden="true" />
          Keyframe Curve · {KEYFRAME_PROP_LABELS[property]}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={sorted.length === 0}
            title="Previous keyframe"
            onClick={() => {
              const prev = [...sorted].reverse().find((k) => k.time < localPlayheadSec - 0.05) ?? sorted[0];
              if (prev) {
                setSelectedKfId(prev.id);
                onSeekLocal(prev.time);
              }
            }}
            className="p-1 rounded bg-white/5 hover:bg-white/15 disabled:opacity-30"
          >
            <ChevronLeft className="w-3 h-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            title="Add keyframe at playhead"
            onClick={() => {
              const next = upsertKeyframe(sorted, localPlayheadSec, currentValueAtPlayhead, 'ease-in-out');
              onChangeKeyframes(next);
              const created = next.find((k) => Math.abs(k.time - localPlayheadSec) <= 0.09);
              if (created) setSelectedKfId(created.id);
            }}
            className="px-2 py-0.5 rounded bg-[#FF6B2B]/25 hover:bg-[#FF6B2B]/40 text-[#FFD4BD] font-semibold"
          >
            + Key
          </button>
          <button
            type="button"
            disabled={sorted.length === 0}
            title="Next keyframe"
            onClick={() => {
              const nxt = sorted.find((k) => k.time > localPlayheadSec + 0.05) ?? sorted.at(-1);
              if (nxt) {
                setSelectedKfId(nxt.id);
                onSeekLocal(nxt.time);
              }
            }}
            className="p-1 rounded bg-white/5 hover:bg-white/15 disabled:opacity-30"
          >
            <ChevronRight className="w-3 h-3" aria-hidden="true" />
          </button>
          {sorted.length > 0 && (
            <button
              type="button"
              title="Clear all keyframes for this property"
              onClick={() => onChangeKeyframes([])}
              className="p-1 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-300"
            >
              <Trash2 className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Mini Keyframe Timeline Strip */}
      <div
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          onSeekLocal(Number((frac * safeDur).toFixed(2)));
        }}
        title="Click strip to scrub clip time or select keyframe diamonds"
        className="relative h-6 rounded-lg bg-[#14141A] border border-white/10 cursor-pointer select-none"
      >
        <div
          style={{ left: `${playPct}%` }}
          className="absolute top-0 bottom-0 w-[2px] bg-[#FF6B2B] pointer-events-none"
        />
        {sorted.map((k) => {
          const leftPct = Math.max(2, Math.min(98, (k.time / safeDur) * 100));
          const isSel = activeKf?.id === k.id;
          return (
            <button
              key={k.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedKfId(k.id);
                onSeekLocal(k.time);
              }}
              style={{ left: `${leftPct}%` }}
              title={`${k.time.toFixed(2)}s → ${k.value}${unit} (${k.easing})`}
              className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rotate-45 border transition-transform ${
                isSel
                  ? 'bg-[#FF6B2B] border-white scale-125 z-10'
                  : 'bg-amber-300/85 border-[#09090B] hover:scale-125'
              }`}
            />
          );
        })}
      </div>

      {activeKf ? (
        <div className="grid grid-cols-[120px_1fr] gap-2.5 items-start pt-0.5">
          {/* Interactive Cubic Bezier Graph */}
          <div className="space-y-1">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${size} ${size}`}
              className="w-[120px] h-[120px] rounded-lg bg-[#121218] border border-white/10 touch-none select-none"
            >
              {/* Grid lines */}
              <line x1={p0.x} y1={p0.y} x2={p3.x} y2={p0.y} stroke="rgba(255,255,255,0.08)" />
              <line x1={p0.x} y1={p3.y} x2={p3.x} y2={p3.y} stroke="rgba(255,255,255,0.08)" />
              <line x1={p0.x} y1={p0.y} x2={p0.x} y2={p3.y} stroke="rgba(255,255,255,0.08)" />
              <line x1={p3.x} y1={p0.y} x2={p3.x} y2={p3.y} stroke="rgba(255,255,255,0.08)" />
              <line
                x1={p0.x}
                y1={p0.y}
                x2={p3.x}
                y2={p3.y}
                stroke="rgba(255,255,255,0.14)"
                strokeDasharray="3 3"
              />

              {/* Control tangent stems */}
              <line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke="#FF6B2B" strokeWidth="1.2" opacity="0.7" />
              <line x1={p3.x} y1={p3.y} x2={p2.x} y2={p2.y} stroke="#38BDF8" strokeWidth="1.2" opacity="0.7" />

              {/* Easing Curve Path */}
              <path
                d={
                  activeKf.easing === 'hold'
                    ? `M ${p0.x} ${p0.y} L ${p3.x} ${p0.y} L ${p3.x} ${p3.y}`
                    : `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`
                }
                fill="none"
                stroke="#FFD4BD"
                strokeWidth="2.2"
              />

              {/* Endpoints */}
              <circle cx={p0.x} cy={p0.y} r="3" fill="#E4E4E7" />
              <circle cx={p3.x} cy={p3.y} r="3" fill="#E4E4E7" />

              {/* Draggable P1 and P2 Handles */}
              <circle
                cx={p1.x}
                cy={p1.y}
                r="5.5"
                fill="#FF6B2B"
                stroke="#FFFFFF"
                strokeWidth="1.2"
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => startHandleDrag(1, e)}
              />
              <circle
                cx={p2.x}
                cy={p2.y}
                r="5.5"
                fill="#38BDF8"
                stroke="#FFFFFF"
                strokeWidth="1.2"
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => startHandleDrag(2, e)}
              />
            </svg>
            <div className="text-[9px] font-mono text-zinc-400 text-center">
              ({handles.map((n) => n.toFixed(2)).join(', ')})
            </div>
          </div>

          {/* Active Keyframe Properties & Easing Picker */}
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center justify-between text-[10px] text-zinc-400">
              <span>
                Key #{activeIndex + 1}/{sorted.length} @{' '}
                <strong className="text-zinc-200 font-mono">{activeKf.time.toFixed(2)}s</strong>
              </span>
              <button
                type="button"
                onClick={() =>
                  onChangeKeyframes(sorted.filter((k) => k.id !== activeKf.id))
                }
                className="text-rose-300 hover:underline"
              >
                Delete Key
              </button>
            </div>

            <label className="block space-y-0.5">
              <div className="flex justify-between text-[10px] text-zinc-400">
                <span>Value</span>
                <span className="font-mono text-[#FF8C5A]">
                  {activeKf.value.toFixed(step >= 1 ? 0 : 2)}
                  {unit}
                </span>
              </div>
              <input
                type="range"
                min={min}
                max={max}
                step={step}
                value={activeKf.value}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  onChangeKeyframes(
                    sorted.map((k) => (k.id === activeKf.id ? { ...k, value: val } : k)),
                  );
                }}
                className="sc-range w-full"
              />
            </label>

            <div className="space-y-1">
              <span className="text-[10px] text-zinc-400 block">Segment Easing Curve</span>
              <div className="grid grid-cols-3 gap-1">
                {EASING_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      onChangeKeyframes(
                        sorted.map((k) =>
                          k.id === activeKf.id
                            ? {
                                ...k,
                                easing: opt.value,
                                bezier:
                                  opt.value === 'bezier'
                                    ? k.bezier ?? [0.25, 0.1, 0.25, 1]
                                    : DEFAULT_BEZIER_HANDLES[opt.value],
                              }
                            : k,
                        ),
                      )
                    }
                    className={`rounded px-1.5 py-1 text-[9px] font-medium border transition-colors ${
                      activeKf.easing === opt.value
                        ? 'bg-[#FF6B2B] text-[#09090B] border-[#FFD4BD] font-bold'
                        : 'bg-[#16161A] text-zinc-300 border-white/10 hover:bg-white/10'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <p className="text-[10px] text-zinc-400">
          Click <strong className="text-[#FFD4BD]">+ Key</strong> (or any ◇ icon above) to keyframe this property and drag its easing curve.
        </p>
      )}
    </div>
  );
}
