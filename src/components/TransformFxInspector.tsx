import { useMemo, useState } from 'react';
import {
  Diamond,
  FlipHorizontal2,
  FlipVertical2,
  Gauge,
  Palette,
  RotateCcw,
  Sliders,
  Volume2,
} from 'lucide-react';
import type {
  ElementColorGrading,
  ElementTransformAndFx,
  KeyframePoint,
  KeyframeTrackProperty,
} from '../types/project';
import {
  COLOR_GRADING_PRESETS,
  evaluateElementTransformAndFx,
  hasKeyframeNear,
  removeKeyframeNear,
  upsertKeyframe,
} from '../lib/keyframes';
import { CurveEditor } from './CurveEditor';
import { TrackingAndMaskInspector } from './TrackingAndMaskInspector';

export type InspectorElementKind =
  | 'video'
  | 'image'
  | 'audio'
  | 'visual-overlay'
  | 'text'
  | 'shape';

export type FxSection = 'transform' | 'audio' | 'color' | 'mask' | 'keyframes';

/** Which FX sections apply to an element kind, in tab order. */
export function getFxSectionsForKind(kind: InspectorElementKind, hasElementId = true): FxSection[] {
  const out: FxSection[] = [];
  if (kind !== 'audio') out.push('transform');
  if (kind === 'audio' || kind === 'video') out.push('audio');
  if (kind === 'video' || kind === 'image' || kind === 'visual-overlay') out.push('color');
  if (kind !== 'audio' && hasElementId) out.push('mask');
  out.push('keyframes');
  return out;
}

interface TransformFxInspectorProps {
  kind: InspectorElementKind;
  /** Only render these sections (used by the Inspector's sub-tabs). Defaults to all of them. */
  sections?: FxSection[];
  elementId?: string;
  audioDetached?: boolean;
  element: ElementTransformAndFx & { opacity?: number; gain?: number };
  clipStart: number;
  clipEnd: number;
  playheadSec: number;
  onSeek: (sec: number) => void;
  onPatch: (
    patch: Partial<ElementTransformAndFx & { opacity?: number; gain?: number }>,
    recordHistory?: boolean,
  ) => void;
}

interface PropMeta {
  prop: KeyframeTrackProperty;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  displayMul?: number;
}

const PROP_META: Record<KeyframeTrackProperty, PropMeta> = {
  posX: { prop: 'posX', label: 'Position X', min: -1.5, max: 1.5, step: 0.01, unit: '%', displayMul: 100 },
  posY: { prop: 'posY', label: 'Position Y', min: -1.5, max: 1.5, step: 0.01, unit: '%', displayMul: 100 },
  scale: { prop: 'scale', label: 'Scale', min: 0.1, max: 3.5, step: 0.02, unit: '%', displayMul: 100 },
  rotation: { prop: 'rotation', label: 'Rotation', min: -180, max: 180, step: 0.5, unit: '°' },
  opacity: { prop: 'opacity', label: 'Opacity', min: 0, max: 1, step: 0.02, unit: '%', displayMul: 100 },
  volume: { prop: 'volume', label: 'Volume', min: 0, max: 2, step: 0.05, unit: '%', displayMul: 100 },
  speed: { prop: 'speed', label: 'Speed', min: 0.25, max: 4, step: 0.05, unit: 'x' },
  brightness: { prop: 'brightness', label: 'Brightness', min: -100, max: 100, step: 1, unit: '' },
  contrast: { prop: 'contrast', label: 'Contrast', min: -100, max: 100, step: 1, unit: '' },
  saturation: { prop: 'saturation', label: 'Saturation', min: -100, max: 100, step: 1, unit: '' },
  temperature: { prop: 'temperature', label: 'Temp', min: -100, max: 100, step: 1, unit: '' },
  hueRotate: { prop: 'hueRotate', label: 'Hue', min: -180, max: 180, step: 1, unit: '°' },
  blur: { prop: 'blur', label: 'Blur', min: 0, max: 20, step: 0.5, unit: 'px' },
  vignette: { prop: 'vignette', label: 'Vignette', min: 0, max: 1, step: 0.02, unit: '%', displayMul: 100 },
};

function getAllowedPropsForKind(
  kind: InspectorElementKind,
  audioDetached: boolean,
): Set<KeyframeTrackProperty> {
  if (kind === 'audio') {
    return new Set<KeyframeTrackProperty>(['volume', 'speed']);
  }
  if (kind === 'text' || kind === 'shape') {
    return new Set<KeyframeTrackProperty>(['posX', 'posY', 'scale', 'rotation', 'opacity']);
  }
  if (kind === 'image' || kind === 'visual-overlay') {
    return new Set<KeyframeTrackProperty>([
      'posX',
      'posY',
      'scale',
      'rotation',
      'opacity',
      'brightness',
      'contrast',
      'saturation',
      'temperature',
      'hueRotate',
      'blur',
      'vignette',
    ]);
  }
  // 'video'
  const props: KeyframeTrackProperty[] = [
    'posX',
    'posY',
    'scale',
    'rotation',
    'opacity',
    'speed',
    'brightness',
    'contrast',
    'saturation',
    'temperature',
    'hueRotate',
    'blur',
    'vignette',
  ];
  if (!audioDetached) props.push('volume');
  return new Set<KeyframeTrackProperty>(props);
}

export function TransformFxInspector({
  kind,
  sections,
  elementId,
  audioDetached = false,
  element,
  clipStart,
  clipEnd,
  playheadSec,
  onSeek,
  onPatch,
}: TransformFxInspectorProps) {
  const clipDur = Math.max(0.25, clipEnd - clipStart);
  const localSec = Math.max(0, Math.min(clipDur, playheadSec - clipStart));
  const evalState = evaluateElementTransformAndFx(element, localSec, element.opacity ?? 1);
  const allowedProps = useMemo(
    () => getAllowedPropsForKind(kind, audioDetached),
    [kind, audioDetached],
  );
  const [focusedCurveProp, setFocusedCurveProp] = useState<KeyframeTrackProperty | null>(
    kind === 'audio' ? 'volume' : null,
  );

  const show = (s: FxSection) => !sections || sections.includes(s);
  const hasTransformControls = kind !== 'audio' && show('transform');
  const hasVolumeControl = (kind === 'audio' || (kind === 'video' && !audioDetached)) && show('audio');
  const hasSpeedControl = (kind === 'video' || kind === 'audio') && show('audio');
  const hasColorGrading =
    (kind === 'video' || kind === 'image' || kind === 'visual-overlay') && show('color');
  const onlyKeyframes = Boolean(sections && sections.length === 1 && sections[0] === 'keyframes');

  const keyframedProps = Object.entries(element.keyframes ?? {})
    .filter(
      ([k, pts]) =>
        allowedProps.has(k as KeyframeTrackProperty) && Array.isArray(pts) && pts.length > 0,
    )
    .map(([k]) => k as KeyframeTrackProperty);

  const updateKeyframes = (prop: KeyframeTrackProperty, nextPts: KeyframePoint[]) => {
    const nextMap = { ...(element.keyframes ?? {}) };
    if (nextPts.length === 0) {
      delete nextMap[prop];
    } else {
      nextMap[prop] = nextPts;
    }
    onPatch({ keyframes: nextMap });
  };

  const setPropertyValue = (prop: KeyframeTrackProperty, val: number) => {
    if (!allowedProps.has(prop)) return;
    const existingKfs = element.keyframes?.[prop] ?? [];
    if (existingKfs.length > 0) {
      updateKeyframes(prop, upsertKeyframe(existingKfs, localSec, val, 'ease-in-out'));
      setFocusedCurveProp(prop);
    }
    if (prop === 'posX' || prop === 'posY' || prop === 'scale' || prop === 'rotation' || prop === 'speed') {
      onPatch({ [prop]: val });
    } else if (prop === 'opacity') {
      onPatch({ opacity: val });
    } else if (prop === 'volume') {
      onPatch({ gain: val });
    } else {
      const nextColor: ElementColorGrading = {
        ...(element.color ?? {}),
        preset: undefined,
        [prop]: val,
      };
      onPatch({ color: nextColor });
    }
  };

  const toggleKeyframe = (prop: KeyframeTrackProperty, currentVal: number) => {
    if (!allowedProps.has(prop)) return;
    const pts = element.keyframes?.[prop] ?? [];
    if (hasKeyframeNear(pts, localSec)) {
      const next = removeKeyframeNear(pts, localSec);
      updateKeyframes(prop, next);
      if (next.length === 0 && focusedCurveProp === prop) {
        setFocusedCurveProp(keyframedProps.find((p) => p !== prop) ?? null);
      }
    } else {
      updateKeyframes(prop, upsertKeyframe(pts, localSec, currentVal, 'ease-in-out'));
      setFocusedCurveProp(prop);
    }
  };

  const renderSliderRow = (prop: KeyframeTrackProperty, currentVal: number) => {
    const meta = PROP_META[prop];
    const pts = element.keyframes?.[prop] ?? [];
    const atKf = hasKeyframeNear(pts, localSec);
    const hasKfs = pts.length > 0;
    const mul = meta.displayMul ?? 1;
    const displayNum = (currentVal * mul).toFixed(meta.step * mul >= 1 ? 0 : 1);

    return (
      <div key={prop} className="space-y-0.5">
        <div className="flex items-center justify-between gap-1 text-[10px]">
          <span className="text-[#A1A1AA]">{meta.label}</span>
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[#FF8C5A] tabular-nums">
              {displayNum}
              {meta.unit}
            </span>
            <button
              type="button"
              onClick={() => toggleKeyframe(prop, currentVal)}
              title={
                atKf
                  ? `Remove ${meta.label} keyframe at playhead`
                  : `Add/Toggle ${meta.label} keyframe at playhead`
              }
              className={`p-0.5 rounded transition-colors ${
                atKf
                  ? 'text-[#FF6B2B] bg-[#FF6B2B]/20'
                  : hasKfs
                    ? 'text-amber-300 hover:bg-white/10'
                    : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/10'
              }`}
            >
              <Diamond className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>
        </div>
        <input
          type="range"
          min={meta.min}
          max={meta.max}
          step={meta.step}
          value={currentVal}
          onChange={(e) => setPropertyValue(prop, Number(e.target.value))}
          className="sc-range w-full"
        />
      </div>
    );
  };

  const rawCurveProp =
    focusedCurveProp && allowedProps.has(focusedCurveProp)
      ? focusedCurveProp
      : keyframedProps[0] ?? null;
  const activeCurveProp =
    rawCurveProp && (keyframedProps.includes(rawCurveProp) || kind === 'audio')
      ? rawCurveProp
      : null;

  const activeCurveBase =
    activeCurveProp === 'posX'
      ? element.posX ?? 0
      : activeCurveProp === 'posY'
        ? element.posY ?? 0
        : activeCurveProp === 'scale'
          ? element.scale ?? 1
          : activeCurveProp === 'rotation'
            ? element.rotation ?? 0
            : activeCurveProp === 'opacity'
              ? element.opacity ?? 1
              : activeCurveProp === 'volume'
                ? element.gain ?? 1
                : activeCurveProp === 'speed'
                  ? element.speed ?? 1
                  : activeCurveProp
                    ? Number(element.color?.[activeCurveProp as keyof ElementColorGrading] ?? 0)
                    : 0;

  return (
    <div className="space-y-2.5 text-xs">
      {/* Transform: Position, Scale, Rotation, Opacity (Visual/Text/Image/Video only) */}
      {hasTransformControls && (
        <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[11px] text-[#D4D4D8]">
              <Sliders className="w-3.5 h-3.5 text-[#FF8C5A]" aria-hidden="true" />
              {kind === 'text'
                ? 'Text Transform (Preview Draggable)'
                : kind === 'image'
                  ? 'Image Transform (Preview Draggable)'
                  : 'Transform (Preview Draggable)'}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Flip Horizontal"
                onClick={() => onPatch({ flipX: !element.flipX })}
                className={`p-1 rounded border ${
                  element.flipX
                    ? 'border-[#FF6B2B] bg-[#FF6B2B]/25 text-[#FFD4BD]'
                    : 'border-white/10 bg-[#16161A] text-zinc-400 hover:text-white'
                }`}
              >
                <FlipHorizontal2 className="w-3 h-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                title="Flip Vertical"
                onClick={() => onPatch({ flipY: !element.flipY })}
                className={`p-1 rounded border ${
                  element.flipY
                    ? 'border-[#FF6B2B] bg-[#FF6B2B]/25 text-[#FFD4BD]'
                    : 'border-white/10 bg-[#16161A] text-zinc-400 hover:text-white'
                }`}
              >
                <FlipVertical2 className="w-3 h-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                title="Reset Position, Scale & Rotation"
                onClick={() =>
                  onPatch({
                    posX: 0,
                    posY: 0,
                    scale: 1,
                    rotation: 0,
                    flipX: false,
                    flipY: false,
                  })
                }
                className="p-1 rounded border border-white/10 bg-[#16161A] text-zinc-400 hover:text-white"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-2.5 gap-y-1.5">
            {renderSliderRow('posX', evalState.posX)}
            {renderSliderRow('posY', evalState.posY)}
            {renderSliderRow('scale', evalState.scale)}
            {renderSliderRow('rotation', evalState.rotation)}
          </div>
          {renderSliderRow('opacity', evalState.opacity)}
        </div>
      )}

      {/* Volume & Speed Ramp (Strictly ONLY Video and Audio clips) */}
      {(hasVolumeControl || hasSpeedControl) && (
        <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[11px] text-[#D4D4D8]">
              {kind === 'audio' ? (
                <Volume2 className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
              ) : (
                <Gauge className="w-3.5 h-3.5 text-[#FF8C5A]" aria-hidden="true" />
              )}
              {hasVolumeControl ? 'Volume & Speed Ramp' : 'Video Speed Ramp'}
            </span>
          </div>

          {hasVolumeControl && renderSliderRow('volume', evalState.volume)}
          {kind === 'video' && audioDetached && (
            <p className="text-[10px] text-sky-300/80">
              Embedded audio is detached — control volume on its Audio clip, or reattach it from the Clip tab.
            </p>
          )}
          {hasSpeedControl && (
            <>
              {renderSliderRow('speed', evalState.speed)}
              <div className="space-y-1 pt-0.5">
                <span className="text-[10px] text-[#A1A1AA] block">Quick Speed Ramp Curves</span>
                <div className="flex flex-wrap gap-1">
                  {[
                    {
                      label: '1x Reset',
                      fn: () => {
                        onPatch({ speed: 1 });
                        updateKeyframes('speed', []);
                      },
                    },
                    {
                      label: 'Hero Slow-Mo',
                      fn: () => {
                        const kfs: KeyframePoint[] = [
                          { id: crypto.randomUUID(), time: 0, value: 1.5, easing: 'ease-in-out' },
                          { id: crypto.randomUUID(), time: Number((clipDur * 0.3).toFixed(2)), value: 0.45, easing: 'ease-in-out' },
                          { id: crypto.randomUUID(), time: Number((clipDur * 0.72).toFixed(2)), value: 0.45, easing: 'ease-in-out' },
                          { id: crypto.randomUUID(), time: Number(clipDur.toFixed(2)), value: 1.5, easing: 'ease-in-out' },
                        ];
                        updateKeyframes('speed', kfs);
                        setFocusedCurveProp('speed');
                      },
                    },
                    {
                      label: 'Flash Cut',
                      fn: () => {
                        const kfs: KeyframePoint[] = [
                          { id: crypto.randomUUID(), time: 0, value: 2.5, easing: 'ease-out' },
                          { id: crypto.randomUUID(), time: Number((clipDur * 0.28).toFixed(2)), value: 1.0, easing: 'ease-in-out' },
                          { id: crypto.randomUUID(), time: Number((clipDur * 0.78).toFixed(2)), value: 1.0, easing: 'ease-in' },
                          { id: crypto.randomUUID(), time: Number(clipDur.toFixed(2)), value: 2.5, easing: 'linear' },
                        ];
                        updateKeyframes('speed', kfs);
                        setFocusedCurveProp('speed');
                      },
                    },
                    {
                      label: 'Ramp Out',
                      fn: () => {
                        const kfs: KeyframePoint[] = [
                          { id: crypto.randomUUID(), time: 0, value: 1.0, easing: 'ease-in-out' },
                          { id: crypto.randomUUID(), time: Number(clipDur.toFixed(2)), value: 2.8, easing: 'ease-in' },
                        ];
                        updateKeyframes('speed', kfs);
                        setFocusedCurveProp('speed');
                      },
                    },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={preset.fn}
                      className="px-2 py-0.5 rounded-md bg-[#16161A] hover:bg-[#FF6B2B]/25 border border-white/10 text-[10px] text-zinc-200"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Color Grading (Strictly Video, Image & Visual B-Roll Overlays) */}
      {hasColorGrading && (
        <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[11px] text-[#D4D4D8]">
              <Palette className="w-3.5 h-3.5 text-[#FF8C5A]" aria-hidden="true" />
              Color Grading &amp; Look
            </span>
            <button
              type="button"
              onClick={() => onPatch({ color: COLOR_GRADING_PRESETS[0].color })}
              className="text-[10px] text-zinc-400 hover:text-white"
            >
              Reset
            </button>
          </div>

          <div className="flex flex-wrap gap-1">
            {COLOR_GRADING_PRESETS.map((p) => {
              const isAct = element.color?.preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onPatch({ color: { ...p.color, preset: p.id } })}
                  className={`px-2 py-0.5 rounded-full text-[10px] border transition-colors ${
                    isAct
                      ? 'bg-[#FF6B2B] text-[#09090B] border-[#FFD4BD] font-semibold'
                      : 'bg-[#16161A] text-zinc-300 border-white/10 hover:bg-white/10'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-x-2.5 gap-y-1.5">
            {renderSliderRow('brightness', evalState.color.brightness)}
            {renderSliderRow('contrast', evalState.color.contrast)}
            {renderSliderRow('saturation', evalState.color.saturation)}
            {renderSliderRow('temperature', evalState.color.temperature)}
            {renderSliderRow('blur', evalState.color.blur)}
            {renderSliderRow('vignette', evalState.color.vignette)}
          </div>
        </div>
      )}

      {/* Tracking & Masking Studio (Strictly Visual Layers: Video, Image, Overlay, Text) */}
      {kind !== 'audio' && elementId && show('mask') && (
        <TrackingAndMaskInspector
          kind={kind}
          elementId={elementId}
          element={element}
          onPatch={onPatch}
        />
      )}

      {/* Keyframe Curve Editor */}
      {onlyKeyframes && keyframedProps.length === 0 && !activeCurveProp && (
        <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-3 text-[11px] text-[#A1A1AA] leading-relaxed">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#D4D4D8] mb-1">
            <Diamond className="w-3.5 h-3.5 text-[#FF6B2B]" aria-hidden="true" />
            No keyframes yet
          </span>
          <p>
            Move the playhead, then click the ◆ next to any slider in the{' '}
            {[
              kind !== 'audio' ? 'Transform' : null,
              kind === 'audio' || kind === 'video' ? 'Audio & Speed' : null,
              kind === 'video' || kind === 'image' || kind === 'visual-overlay' ? 'Color' : null,
            ]
              .filter(Boolean)
              .join(' / ')}{' '}
            tab to add one. The curves show up here.
          </p>
        </div>
      )}
      {show('keyframes') && (keyframedProps.length > 0 || activeCurveProp) && (
        <div className="space-y-1.5">
          {keyframedProps.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {keyframedProps.map((prop) => (
                <button
                  key={prop}
                  type="button"
                  onClick={() => setFocusedCurveProp(prop)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] border ${
                    activeCurveProp === prop
                      ? 'bg-[#FF6B2B]/25 border-[#FF6B2B] text-[#FFD4BD] font-semibold'
                      : 'bg-[#16161A] border-white/10 text-zinc-300'
                  }`}
                >
                  <Diamond className="w-2.5 h-2.5 text-[#FF6B2B]" aria-hidden="true" />
                  {PROP_META[prop].label} ({element.keyframes?.[prop]?.length ?? 0})
                </button>
              ))}
            </div>
          )}

          {activeCurveProp && (
            <CurveEditor
              property={activeCurveProp}
              clipDuration={clipDur}
              localPlayheadSec={localSec}
              baseValue={activeCurveBase}
              min={PROP_META[activeCurveProp].min}
              max={PROP_META[activeCurveProp].max}
              step={PROP_META[activeCurveProp].step}
              unit={PROP_META[activeCurveProp].unit}
              keyframes={element.keyframes?.[activeCurveProp] ?? []}
              onSeekLocal={(lSec) => onSeek(clipStart + lSec)}
              onChangeKeyframes={(next) => updateKeyframes(activeCurveProp, next)}
            />
          )}
        </div>
      )}
    </div>
  );
}
