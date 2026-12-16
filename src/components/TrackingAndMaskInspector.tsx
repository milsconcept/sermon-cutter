import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BoxSelect,
  Check,
  Crosshair,
  Eraser,
  Layers,
  Link2Off,
  Lock,
  Paintbrush,
  Pencil,
  ScanFace,
  Sparkles,
  SquareDashedBottom,
  Trash2,
  UserCheck,
  Wand2,
  X,
} from 'lucide-react';
import type {
  ClipMaskConfig,
  ClipMaskMode,
  ElementTransformAndFx,
  MotionTrackerEngine,
  MotionTrackSourceType,
} from '../types/project';
import {
  getActiveMotionTrack,
  getElementMotionTracks,
  listAllProjectMotionTracks,
} from '../lib/motionTracks';
import { useProjectStore } from '../store/useProjectStore';
import { useResolvedMediaAssets } from '../render/mediaCache';
import { clearAutoHumanMasksForClip } from '../vision/maskCache';
import { createDefaultMaskConfig } from '../vision/trackingMath';
import {
  detectCandidatesOnCurrentFrame,
  executeBakeAiSubjectMaskTrack,
  executeBakeAutoHumanMask,
  executeClipMotionTracking,
} from '../vision/trackRunner';
import {
  cancelPersonMaskJob,
  detectPeopleForPersonMask,
  executeTrackPersonMask,
} from '../vision/personMaskRunner';

interface TrackingAndMaskInspectorProps {
  kind: 'video' | 'image' | 'visual-overlay' | 'text' | 'shape';
  elementId: string;
  element: ElementTransformAndFx & { opacity?: number };
  onPatch: (patch: Partial<ElementTransformAndFx>, recordHistory?: boolean) => void;
}

const MASK_MODES: Array<{ id: ClipMaskMode; label: string; ai?: boolean }> = [
  { id: 'none', label: 'Off' },
  { id: 'rect', label: 'Rect' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'polygon', label: 'Polygon' },
  { id: 'brush', label: 'Brush' },
  { id: 'person', label: 'Keep Person', ai: true },
  { id: 'auto-human', label: 'Auto Human', ai: true },
  { id: 'ai-subject-brush', label: 'Subject AI', ai: true },
];

const SOURCE_BADGE_LABELS: Record<MotionTrackSourceType, string> = {
  box: 'Box',
  'pixel-patch': 'Pixel Patch',
  plane: 'Plane',
  brush: 'Brush',
  'ai-person': 'AI Person',
  'ai-object': 'AI Object',
};

export function TrackingAndMaskInspector({
  kind,
  elementId,
  element,
  onPatch,
}: TrackingAndMaskInspectorProps) {
  const project = useProjectStore((s) => s.project);
  const mediaObjectUrls = useProjectStore((s) => s.mediaObjectUrls);
  const previewToolMode = useProjectStore((s) => s.previewToolMode);
  const previewBrushRadiusPx = useProjectStore((s) => s.previewBrushRadiusPx);
  const pendingTrackSelection = useProjectStore((s) => s.pendingTrackSelection);
  const visionJobStatus = useProjectStore((s) => s.visionJobStatus);

  const setPreviewToolMode = useProjectStore((s) => s.setPreviewToolMode);
  const setPreviewBrushRadiusPx = useProjectStore((s) => s.setPreviewBrushRadiusPx);
  const setPendingTrackSelection = useProjectStore((s) => s.setPendingTrackSelection);
  const selectActiveMotionTrack = useProjectStore((s) => s.selectActiveMotionTrack);
  const renameMotionTrack = useProjectStore((s) => s.renameMotionTrack);
  const deleteMotionTrack = useProjectStore((s) => s.deleteMotionTrack);
  const clearTrackBinding = useProjectStore((s) => s.clearTrackBinding);
  const applyTrackPinToTarget = useProjectStore((s) => s.applyTrackPinToTarget);
  const applyTrackAutoReframe = useProjectStore((s) => s.applyTrackAutoReframe);
  const applyTrackMaskLock = useProjectStore((s) => s.applyTrackMaskLock);
  const createPinnedCalloutFromTrack = useProjectStore((s) => s.createPinnedCalloutFromTrack);
  const createTrackedBlurRegionClip = useProjectStore((s) => s.createTrackedBlurRegionClip);
  const bumpMaskCacheVersion = useProjectStore((s) => s.bumpMaskCacheVersion);

  const mediaAssets = useResolvedMediaAssets(project, mediaObjectUrls);

  const isMedia = kind === 'video' || kind === 'image';
  const targetKind: 'media' | 'clip' = isMedia ? 'media' : 'clip';

  const [studioChoice, setStudioFilter] = useState<'tracking' | 'masking' | null>(null);
  const [trackerEngine, setTrackerEngine] = useState<MotionTrackerEngine>('hybrid-ai');
  const [newTrackName, setNewTrackName] = useState('');
  const [renamingTrackId, setRenamingTrackId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const [calloutLabel, setCalloutLabel] = useState('Speaker');
  const [pinTargetKey, setPinTargetKey] = useState<string>('');
  const [followSpeed, setFollowSpeed] = useState<number>(element.trackBinding?.followSpeed ?? 1);
  const [smoothingWindow, setSmoothingWindow] = useState<number>(
    element.trackBinding?.smoothingWindow ?? 1,
  );
  const [mapPosition, setMapPosition] = useState<boolean>(
    element.trackBinding?.trackPosition ?? true,
  );
  const [mapScale, setMapScale] = useState<boolean>(element.trackBinding?.trackScale ?? false);
  const [mapRotation, setMapRotation] = useState<boolean>(
    element.trackBinding?.trackRotation ?? false,
  );
  const [reframeVerticalFollow, setReframeVerticalFollow] = useState(false);

  const [externalTrackKey, setExternalTrackKey] = useState<string>('');
  const [maskLockTrackKey, setMaskLockTrackKey] = useState<string>('');

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setRenamingTrackId(null);
    setFollowSpeed(element.trackBinding?.followSpeed ?? 1);
    setSmoothingWindow(element.trackBinding?.smoothingWindow ?? 1);
    setMapPosition(element.trackBinding?.trackPosition ?? true);
    setMapScale(element.trackBinding?.trackScale ?? false);
    setMapRotation(element.trackBinding?.trackRotation ?? false);
  }, [elementId, element.trackBinding]);

  const curMask = element.mask;
  const maskEnabled = Boolean(curMask?.enabled && curMask.mode !== 'none');
  const curMaskMode: ClipMaskMode = maskEnabled ? curMask!.mode : 'none';
  const elementTracks = useMemo(() => getElementMotionTracks(element), [element]);
  const curTrack = useMemo(() => getActiveMotionTrack(element), [element]);

  const hasPendingForThis =
    pendingTrackSelection && pendingTrackSelection.targetId === elementId;

  // All valid targets on the timeline that can be pinned to this clip's motion track
  const availablePinTargets = useMemo(() => {
    const items: Array<{ key: string; targetKind: 'clip' | 'media'; id: string; label: string }> = [];
    for (const c of project.clips) {
      if (c.status === 'rejected' || c.id === elementId) continue;
      const lbl =
        c.payload.type === 'caption'
          ? `Caption: ${c.payload.data.text.slice(0, 22)}`
          : c.payload.type === 'title'
            ? `Title: ${c.payload.data.title.slice(0, 22)}`
            : c.payload.type === 'text'
              ? `Text/3D: ${c.payload.data.text.slice(0, 22)}`
              : c.payload.type === 'shape'
                ? `Shape: ${c.payload.data.label || c.payload.data.shapeKind}`
                : c.payload.type === 'broll'
                  ? `B-Roll: ${c.payload.data.summary.slice(0, 22)}`
                  : c.payload.type === 'scripture'
                    ? `Scripture: ${c.payload.data.reference}`
                    : `${c.track}: ${c.id.slice(0, 8)}`;
      items.push({ key: `clip:${c.id}`, targetKind: 'clip', id: c.id, label: lbl });
    }
    for (const m of project.mediaClips ?? []) {
      if (m.kind === 'audio' || m.id === elementId) continue;
      items.push({
        key: `media:${m.id}`,
        targetKind: 'media',
        id: m.id,
        label: `${m.kind.toUpperCase()}: ${m.name}`,
      });
    }
    return items;
  }, [project.clips, project.mediaClips, elementId]);

  // All named tracks across ALL clips (excluding current element when picking a source track to follow)
  const externalProjectTracks = useMemo(
    () => listAllProjectMotionTracks(project, elementId),
    [project, elementId],
  );
  // All named tracks including own tracks (for locking a mask onto any track)
  const allProjectTracks = useMemo(() => listAllProjectMotionTracks(project), [project]);

  const effectiveExternalTrackKey =
    externalTrackKey &&
    externalProjectTracks.some((t) => `${t.sourceClipId}:${t.track.id}` === externalTrackKey)
      ? externalTrackKey
      : element.trackBinding
        ? `${element.trackBinding.sourceClipId}:${element.trackBinding.trackId}`
        : externalProjectTracks[0]
          ? `${externalProjectTracks[0].sourceClipId}:${externalProjectTracks[0].track.id}`
          : '';

  const effectiveMaskLockKey =
    maskLockTrackKey &&
    allProjectTracks.some((t) => `${t.sourceClipId}:${t.track.id}` === maskLockTrackKey)
      ? maskLockTrackKey
      : curTrack
        ? `${elementId}:${curTrack.id}`
        : allProjectTracks[0]
          ? `${allProjectTracks[0].sourceClipId}:${allProjectTracks[0].track.id}`
          : '';

  const updateMask = (patch: Partial<ClipMaskConfig>, recordHistory = true) => {
    const base = curMask ?? createDefaultMaskConfig('rect');
    onPatch({ mask: { ...base, ...patch } }, recordHistory);
  };

  const selectMaskMode = (mode: ClipMaskMode) => {
    if (mode === 'none') {
      updateMask({ enabled: false, mode: 'none' }, true);
      if (previewToolMode.startsWith('mask-')) {
        setPreviewToolMode('transform');
      }
      return;
    }

    const base =
      curMask && curMask.mode !== 'none' ? curMask : createDefaultMaskConfig(mode);
    const defaults = createDefaultMaskConfig(mode);
    const nextMask: ClipMaskConfig = {
      ...defaults,
      ...base,
      enabled: true,
      mode,
      shape: {
        ...defaults.shape,
        ...base.shape,
        points:
          mode === 'polygon'
            ? base.shape.points ?? defaults.shape.points
            : base.shape.points,
      },
    };
    onPatch({ mask: nextMask }, true);

    if (mode === 'rect' || mode === 'ellipse' || mode === 'polygon') {
      setPreviewToolMode('mask-shape');
    } else if (mode === 'brush') {
      setPreviewToolMode('mask-brush');
    } else if (mode === 'ai-subject-brush') {
      setPreviewToolMode('mask-ai-subject');
    } else if (mode === 'person') {
      setPreviewToolMode('mask-person');
    } else {
      setPreviewToolMode('transform');
      if (mode === 'auto-human' && isMedia) {
        abortRef.current?.abort();
        const ac = new AbortController();
        abortRef.current = ac;
        void executeBakeAutoHumanMask(elementId, mediaAssets);
      }
    }
  };

  const runTracking = (direction: 'full' | 'forward' | 'backward') => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    const roi = hasPendingForThis ? pendingTrackSelection.roi : undefined;
    const canvasRoi = hasPendingForThis ? pendingTrackSelection.canvasRoi : undefined;
    const srcType: MotionTrackSourceType = hasPendingForThis
      ? pendingTrackSelection.sourceType
      : trackerEngine === 'ai-human'
        ? 'ai-person'
        : trackerEngine === 'ai-object'
          ? 'ai-object'
          : 'box';

    const effectiveEngine: MotionTrackerEngine =
      srcType === 'pixel-patch' || srcType === 'plane' ? 'optical-flow' : trackerEngine;

    void executeClipMotionTracking({
      targetKind,
      targetId: elementId,
      engine: effectiveEngine,
      sourceType: srcType,
      direction,
      initialRawBox: roi,
      initialCanvasBox: canvasRoi,
      planeCorners: hasPendingForThis ? pendingTrackSelection.planeCorners : undefined,
      canvasPlaneCorners: hasPendingForThis ? pendingTrackSelection.canvasPlaneCorners : undefined,
      customName: newTrackName.trim() || undefined,
      followSpeed,
      label: hasPendingForThis ? pendingTrackSelection.label : undefined,
      mediaAssets,
      signal: ac.signal,
    }).then((created) => {
      if (created) setNewTrackName('');
    });
  };

  const effectivePinTargetKey = pinTargetKey || availablePinTargets[0]?.key || '';
  // Two separate studios. Track Studio exists for video/images, or for any element once the project
  // has motion tracks it can follow; otherwise only Mask Studio is shown.
  const hasTrackStudio = isMedia || externalProjectTracks.length > 0;
  // Until the user picks one, open the studio the element already uses: a clip with a mask and no
  // motion track opens in Mask Studio
  const studioFilter: 'tracking' | 'masking' = !hasTrackStudio
    ? 'masking'
    : (studioChoice ?? (maskEnabled && !curTrack ? 'masking' : 'tracking'));
  const showTrackingStudio = isMedia && studioFilter === 'tracking';
  const showMaskStudio = studioFilter === 'masking';

  const renderFollowControls = (compact = false) => (
    <div className="space-y-1.5 text-[10px]">
      <div className={compact ? 'grid grid-cols-2 gap-2' : 'space-y-1.5'}>
        <label className="space-y-0.5 block">
          <div className="flex justify-between">
            <span className="text-[#A1A1AA]">Follow Speed</span>
            <span className="font-mono text-[#FF8C5A]">{followSpeed.toFixed(2)}×</span>
          </div>
          <input
            type="range"
            aria-label="Track follow speed"
            min={0.1}
            max={2.0}
            step={0.05}
            value={followSpeed}
            onChange={(e) => setFollowSpeed(Number(e.target.value))}
            className="sc-range w-full"
          />
        </label>
        <label className="space-y-0.5 block">
          <div className="flex justify-between">
            <span className="text-[#A1A1AA]">Smoothing</span>
            <span className="font-mono text-zinc-300">{smoothingWindow}</span>
          </div>
          <input
            type="range"
            aria-label="Track smoothing"
            min={0}
            max={5}
            step={1}
            value={smoothingWindow}
            onChange={(e) => setSmoothingWindow(Number(e.target.value))}
            className="sc-range w-full"
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-[10px] text-zinc-300">
        <label className="inline-flex items-center gap-1 cursor-pointer">
          <input
            type="checkbox"
            checked={mapPosition}
            onChange={(e) => setMapPosition(e.target.checked)}
            className="rounded border-white/20"
          />
          Position X/Y
        </label>
        <label className="inline-flex items-center gap-1 cursor-pointer">
          <input
            type="checkbox"
            checked={mapScale}
            onChange={(e) => setMapScale(e.target.checked)}
            className="rounded border-white/20"
          />
          Scale
        </label>
        <label className="inline-flex items-center gap-1 cursor-pointer">
          <input
            type="checkbox"
            checked={mapRotation}
            onChange={(e) => setMapRotation(e.target.checked)}
            className="rounded border-white/20"
          />
          Rotation / Tilt
        </label>
      </div>
    </div>
  );

  return (
    <div className="space-y-2.5">
      {/* Workspace switcher: Track Studio and Mask Studio, kept separate */}
      {hasTrackStudio && (
      <div
        role="group"
        aria-label="Vision studio view"
        className="flex items-center gap-1 rounded-xl bg-[#0B0B0D] border border-white/10 p-1"
      >
        {(
          [
            ['tracking', 'Track Studio'],
            ['masking', 'Mask Studio'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setStudioFilter(id)}
            className={`flex-1 rounded-lg py-1 px-2 text-[10px] font-semibold transition-colors ${
              studioFilter === id
                ? id === 'masking'
                  ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                  : 'bg-[#FF6B2B]/25 text-[#FFD4BD] border border-[#FF6B2B]/50'
                : 'text-zinc-400 hover:text-white border border-transparent'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      )}

      {/* 1. Motion Tracking Studio (Box, Tight Pixel Patch, Planar Quad, Brush, AI Human & Object) */}
      {showTrackingStudio && (
        <div className="rounded-xl bg-[#0B0B0D] border border-[#FF6B2B]/25 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[11px] text-[#D4D4D8]">
              <Crosshair className="w-3.5 h-3.5 text-[#FF8C5A]" aria-hidden="true" />
              Motion Tracking (Pixels, Planes &amp; AI)
            </span>
            {elementTracks.length > 0 && (
              <span className="rounded-full bg-[#FF6B2B]/20 px-1.5 py-0.5 font-mono text-[9px] text-[#FFD4BD]">
                {elementTracks.length} {elementTracks.length === 1 ? 'track' : 'tracks'}
              </span>
            )}
          </div>

          {/* Step 1: Pick Tracking Target Tool */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() =>
                setPreviewToolMode(previewToolMode === 'track-box' ? 'transform' : 'track-box')
              }
              className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 px-2 text-[10px] font-medium transition-colors ${
                previewToolMode === 'track-box'
                  ? 'border-[#FF6B2B] bg-[#FF6B2B]/25 text-[#FFD4BD]'
                  : 'border-white/10 bg-[#16161A] text-zinc-200 hover:bg-white/10'
              }`}
            >
              <BoxSelect className="w-3 h-3" aria-hidden="true" />
              Draw Box on Preview
            </button>
            <button
              type="button"
              onClick={() => {
                setTrackerEngine('optical-flow');
                setPreviewToolMode(previewToolMode === 'track-pixel' ? 'transform' : 'track-pixel');
              }}
              title="Click or drag a small region like a shirt button, badge, ring, or logo"
              className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 px-2 text-[10px] font-medium transition-colors ${
                previewToolMode === 'track-pixel'
                  ? 'border-[#FF6B2B] bg-[#FF6B2B]/25 text-[#FFD4BD]'
                  : 'border-white/10 bg-[#16161A] text-zinc-200 hover:bg-white/10'
              }`}
            >
              <Crosshair className="w-3 h-3" aria-hidden="true" />
              Pixel Patch (Button)
            </button>
            <button
              type="button"
              onClick={() => {
                setTrackerEngine('optical-flow');
                setPreviewToolMode(previewToolMode === 'track-plane' ? 'transform' : 'track-plane');
              }}
              title="Place a 4-corner planar quad on a wall, pulpit, screen, or tilted surface inside an image or video"
              className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 px-2 text-[10px] font-medium transition-colors ${
                previewToolMode === 'track-plane'
                  ? 'border-[#FF6B2B] bg-[#FF6B2B]/25 text-[#FFD4BD]'
                  : 'border-white/10 bg-[#16161A] text-zinc-200 hover:bg-white/10'
              }`}
            >
              <SquareDashedBottom className="w-3 h-3" aria-hidden="true" />
              Planar Quad (Plane)
            </button>
            <button
              type="button"
              onClick={() =>
                setPreviewToolMode(previewToolMode === 'track-brush' ? 'transform' : 'track-brush')
              }
              className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 px-2 text-[10px] font-medium transition-colors ${
                previewToolMode === 'track-brush'
                  ? 'border-[#FF6B2B] bg-[#FF6B2B]/25 text-[#FFD4BD]'
                  : 'border-white/10 bg-[#16161A] text-zinc-200 hover:bg-white/10'
              }`}
            >
              <Paintbrush className="w-3 h-3" aria-hidden="true" />
              Brush Subject
            </button>
            <button
              type="button"
              onClick={() => {
                setTrackerEngine('ai-human');
                void detectCandidatesOnCurrentFrame('media', elementId, 'human', mediaAssets);
              }}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/10 hover:bg-sky-500/20 py-1.5 px-2 text-[10px] font-medium text-sky-200"
            >
              <UserCheck className="w-3 h-3" aria-hidden="true" />
              AI Detect People
            </button>
            <button
              type="button"
              onClick={() => {
                setTrackerEngine('ai-object');
                void detectCandidatesOnCurrentFrame('media', elementId, 'object', mediaAssets);
              }}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/10 hover:bg-sky-500/20 py-1.5 px-2 text-[10px] font-medium text-sky-200"
            >
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              AI Detect Objects
            </button>
          </div>

          {hasPendingForThis && (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-[#FF6B2B]/15 border border-[#FF6B2B]/40 px-2 py-1 text-[10px] text-[#FFD4BD]">
              <span>
                Target ready:{' '}
                <strong>{pendingTrackSelection.label || pendingTrackSelection.sourceType}</strong>
              </span>
              <button
                type="button"
                onClick={() => setPendingTrackSelection(null)}
                className="text-[10px] underline hover:text-white"
              >
                Clear
              </button>
            </div>
          )}

          {/* Track Name + Engine */}
          <div className="grid grid-cols-1 gap-1.5">
            <input
              type="text"
              aria-label="New track name"
              value={newTrackName}
              onChange={(e) => setNewTrackName(e.target.value)}
              placeholder="Name this track (e.g. Shirt Button, Pulpit Plane)…"
              className="w-full rounded bg-[#16161A] border border-white/15 px-2 py-1 text-[10px] text-white placeholder:text-zinc-500"
            />
            <label className="flex items-center justify-between gap-2 text-[10px]">
              <span className="text-[#A1A1AA]">Tracker Engine</span>
              <select
                aria-label="Motion tracker engine"
                value={trackerEngine}
                onChange={(e) => setTrackerEngine(e.target.value as MotionTrackerEngine)}
                className="rounded bg-[#16161A] border border-white/15 px-2 py-1 text-[10px] text-white"
              >
                <option value="hybrid-ai">Hybrid AI + Flow (Recommended)</option>
                <option value="ai-human">AI Human (BlazeFace + Pose)</option>
                <option value="ai-object">AI Object (EfficientDet)</option>
                <option value="optical-flow">Optical Flow (Planes &amp; Pixels)</option>
              </select>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={Boolean(visionJobStatus?.busy)}
              onClick={() => runTracking('full')}
              className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-[#FF6B2B] hover:bg-[#FF8149] disabled:opacity-50 py-1.5 text-[10px] font-semibold text-[#09090B]"
            >
              <Check className="w-3 h-3" aria-hidden="true" />
              Track Full Clip
            </button>
            <button
              type="button"
              disabled={Boolean(visionJobStatus?.busy)}
              onClick={() => runTracking('forward')}
              className="rounded-lg border border-white/15 bg-[#16161A] hover:bg-white/10 disabled:opacity-50 px-2 py-1.5 text-[10px] text-zinc-200"
              title="Track forward from current playhead"
            >
              Fwd &rarr;
            </button>
            <button
              type="button"
              disabled={Boolean(visionJobStatus?.busy)}
              onClick={() => runTracking('backward')}
              className="rounded-lg border border-white/15 bg-[#16161A] hover:bg-white/10 disabled:opacity-50 px-2 py-1.5 text-[10px] text-zinc-200"
              title="Track backward from current playhead"
            >
              &larr; Back
            </button>
          </div>

          {visionJobStatus?.busy && (
            <div className="space-y-1 rounded-lg bg-[#16161A] border border-[#FF6B2B]/40 p-2">
              <div className="flex items-center justify-between text-[10px]">
                <span className="text-[#FFD4BD] truncate">{visionJobStatus.message}</span>
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="text-rose-300 hover:underline ml-2"
                >
                  Stop
                </button>
              </div>
              <div className="h-1.5 w-full rounded-full bg-black/50 overflow-hidden">
                <div
                  className="h-full bg-[#FF6B2B] transition-all"
                  style={{ width: `${Math.round(visionJobStatus.progress * 100)}%` }}
                />
              </div>
            </div>
          )}

          {/* Recorded Multi-Track Manager (Select / Name / Rename / Delete) */}
          {elementTracks.length > 0 && (
            <div className="pt-1.5 border-t border-white/10 space-y-1.5">
              <div className="flex items-center justify-between text-[10px] text-[#A1A1AA]">
                <span className="font-semibold text-zinc-200">Saved Tracks on This Clip</span>
                <span>Click to select</span>
              </div>
              <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
                {elementTracks.map((trk) => {
                  const isActive = trk.id === curTrack?.id;
                  const isRenaming = renamingTrackId === trk.id;
                  return (
                    <div
                      key={trk.id}
                      className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10px] ${
                        isActive
                          ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-100'
                          : 'border-white/10 bg-[#16161A] text-zinc-300 hover:border-white/25'
                      }`}
                    >
                      {isRenaming ? (
                        <div className="flex-1 flex items-center gap-1 min-w-0">
                          <input
                            type="text"
                            aria-label={`Rename track ${trk.name}`}
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                renameMotionTrack(targetKind, elementId, trk.id, renameDraft);
                                setRenamingTrackId(null);
                              } else if (e.key === 'Escape') {
                                setRenamingTrackId(null);
                              }
                            }}
                            autoFocus
                            className="flex-1 min-w-0 rounded bg-black/60 border border-emerald-400/50 px-1.5 py-0.5 text-[10px] text-white"
                          />
                          <button
                            type="button"
                            aria-label="Save track name"
                            onClick={() => {
                              renameMotionTrack(targetKind, elementId, trk.id, renameDraft);
                              setRenamingTrackId(null);
                            }}
                            className="p-0.5 rounded bg-emerald-500/25 text-emerald-200 hover:bg-emerald-500/40"
                          >
                            <Check className="w-3 h-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label="Cancel rename"
                            onClick={() => setRenamingTrackId(null)}
                            className="p-0.5 rounded hover:bg-white/10 text-zinc-400"
                          >
                            <X className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => selectActiveMotionTrack(targetKind, elementId, trk.id)}
                            className="flex-1 flex items-center justify-between gap-1 text-left min-w-0"
                          >
                            <span className="truncate font-semibold">{trk.name}</span>
                            <span className="shrink-0 rounded bg-black/40 px-1 py-0.5 text-[9px] text-zinc-400">
                              {SOURCE_BADGE_LABELS[trk.sourceType] ?? trk.sourceType} ·{' '}
                              {trk.samples.length}
                            </span>
                          </button>
                          <button
                            type="button"
                            title="Rename track"
                            aria-label={`Edit track name ${trk.name}`}
                            onClick={() => {
                              setRenamingTrackId(trk.id);
                              setRenameDraft(trk.name);
                            }}
                            className="p-0.5 rounded text-zinc-400 hover:text-white hover:bg-white/10"
                          >
                            <Pencil className="w-3 h-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            title="Delete track"
                            aria-label={`Delete track ${trk.name}`}
                            onClick={() => deleteMotionTrack(targetKind, elementId, trk.id)}
                            className="p-0.5 rounded text-zinc-400 hover:text-rose-300 hover:bg-rose-500/15"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step 2: Map Active Track Attributes + Follow Speed onto Layers / Reframe */}
          {curTrack && curTrack.samples.length > 0 && (
            <div className="pt-1.5 border-t border-white/10 space-y-2">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-semibold text-emerald-300 truncate">
                  Active: {curTrack.name} ({curTrack.samples.length} pts)
                </span>
                <span className="font-mono text-zinc-400">{curTrack.engine}</span>
              </div>

              {/* Follow Speed & Mapped Attribute Checkboxes */}
              <div className="rounded-lg bg-[#16161A] border border-white/10 p-2">
                {renderFollowControls(true)}
              </div>

              {/* A. Pin New Callout Text */}
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={calloutLabel}
                  onChange={(e) => setCalloutLabel(e.target.value)}
                  placeholder="Callout text…"
                  aria-label="Tracked callout label"
                  className="flex-1 min-w-0 rounded bg-[#16161A] border border-white/15 px-2 py-1 text-[10px] text-white"
                />
                <button
                  type="button"
                  onClick={() =>
                    createPinnedCalloutFromTrack(elementId, {
                      trackId: curTrack.id,
                      labelText: calloutLabel,
                      followSpeed,
                      trackScale: mapScale,
                      trackRotation: mapRotation,
                    })
                  }
                  className="shrink-0 rounded-lg bg-[#FF6B2B]/20 hover:bg-[#FF6B2B]/35 border border-[#FF6B2B]/45 px-2 py-1 text-[10px] font-semibold text-[#FFD4BD]"
                >
                  + Pin Callout
                </button>
              </div>

              {/* B. Map Attributes to Any Existing Timeline Element */}
              {availablePinTargets.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Target overlay or layer to pin"
                    value={effectivePinTargetKey}
                    onChange={(e) => setPinTargetKey(e.target.value)}
                    className="flex-1 min-w-0 rounded bg-[#16161A] border border-white/15 px-2 py-1 text-[10px] text-white"
                  >
                    {availablePinTargets.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const hit = availablePinTargets.find(
                        (item) => item.key === effectivePinTargetKey,
                      );
                      if (!hit) return;
                      applyTrackPinToTarget(elementId, hit.targetKind, hit.id, {
                        trackId: curTrack.id,
                        trackPosition: mapPosition,
                        trackScale: mapScale,
                        trackRotation: mapRotation,
                        followSpeed,
                        smoothingWindow,
                      });
                    }}
                    className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/45 px-2 py-1 text-[10px] font-semibold text-sky-200"
                  >
                    <Layers className="w-3 h-3" aria-hidden="true" />
                    Pin Layer
                  </button>
                </div>
              )}

              {/* C. Tracked Blur Spot */}
              <button
                type="button"
                onClick={() => createTrackedBlurRegionClip(elementId, 16, curTrack.id)}
                className="w-full rounded-lg border border-white/15 bg-[#16161A] hover:bg-white/10 py-1 px-2 text-[10px] text-zinc-200"
              >
                + Tracked Blur Spot ({curTrack.name})
              </button>

              {/* D. Auto-Reframe 9:16 / 1:1 Centering */}
              <div className="rounded-lg bg-emerald-500/10 border border-emerald-400/25 p-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="font-semibold text-emerald-200">
                    Auto-Reframe (Center Subject)
                  </span>
                  <label className="inline-flex items-center gap-1 text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reframeVerticalFollow}
                      onChange={(e) => setReframeVerticalFollow(e.target.checked)}
                      className="rounded"
                    />
                    Follow Y
                  </label>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      applyTrackAutoReframe(elementId, '9:16', {
                        trackId: curTrack.id,
                        verticalFollow: reframeVerticalFollow,
                        followSpeed,
                        smoothingWindow: Math.max(1, smoothingWindow),
                      })
                    }
                    className="flex-1 rounded bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/50 py-1 text-[10px] font-semibold text-emerald-100"
                  >
                    Center in 9:16
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      applyTrackAutoReframe(elementId, '1:1', {
                        trackId: curTrack.id,
                        verticalFollow: reframeVerticalFollow,
                        followSpeed,
                        smoothingWindow: Math.max(1, smoothingWindow),
                      })
                    }
                    className="flex-1 rounded bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/40 py-1 text-[10px] font-semibold text-emerald-100"
                  >
                    Center in 1:1
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 1b. Universal Track Follower / Mapper on ANY Timeline Element (Text, Shape, B-Roll, Overlay, Image, Video) */}
      {studioFilter === 'tracking' &&
        externalProjectTracks.length > 0 && (
          <div className="rounded-xl bg-[#0B0B0D] border border-emerald-400/25 p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[11px] text-emerald-200">
                <Crosshair className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                Follow Motion Track (Attribute Mapper)
              </span>
              {element.trackBinding && (
                <button
                  type="button"
                  onClick={() => clearTrackBinding(targetKind, elementId, true)}
                  className="inline-flex items-center gap-1 text-[10px] text-zinc-400 hover:text-rose-300"
                >
                  <Link2Off className="w-3 h-3" aria-hidden="true" />
                  Unlink
                </button>
              )}
            </div>

            <label className="block space-y-1 text-[10px]">
              <span className="text-[#A1A1AA]">Map attributes from named track</span>
              <select
                aria-label="Source motion track to follow"
                value={effectiveExternalTrackKey}
                onChange={(e) => setExternalTrackKey(e.target.value)}
                className="w-full rounded bg-[#16161A] border border-white/15 px-2 py-1 text-[10px] text-white"
              >
                {externalProjectTracks.map((item) => {
                  const k = `${item.sourceClipId}:${item.track.id}`;
                  return (
                    <option key={k} value={k}>
                      {item.track.name} — {item.sourceName} (
                      {SOURCE_BADGE_LABELS[item.track.sourceType] ?? item.track.sourceType})
                    </option>
                  );
                })}
              </select>
            </label>

            <div className="rounded-lg bg-[#16161A] border border-white/10 p-2">
              {renderFollowControls(true)}
            </div>

            <button
              type="button"
              onClick={() => {
                const chosen = externalProjectTracks.find(
                  (item) => `${item.sourceClipId}:${item.track.id}` === effectiveExternalTrackKey,
                );
                if (!chosen) return;
                applyTrackPinToTarget(chosen.sourceClipId, targetKind, elementId, {
                  trackId: chosen.track.id,
                  trackPosition: mapPosition,
                  trackScale: mapScale,
                  trackRotation: mapRotation,
                  followSpeed,
                  smoothingWindow,
                });
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/50 py-1.5 text-[10px] font-semibold text-emerald-100"
            >
              <Check className="w-3 h-3" aria-hidden="true" />
              {element.trackBinding ? 'Update Followed Track' : 'Apply Selected Track to Element'}
            </button>
          </div>
        )}

      {/* 2. Dedicated Masking & AI Cutout Studio */}
      {showMaskStudio && (
        <div className="rounded-xl bg-[#0B0B0D] border border-sky-400/25 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[11px] text-[#D4D4D8]">
              <ScanFace className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
              Masking &amp; AI Subject Cutout
            </span>
            {maskEnabled && (
              <button
                type="button"
                onClick={() => selectMaskMode('none')}
                className="inline-flex items-center gap-1 text-[10px] text-zinc-400 hover:text-rose-300"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                Remove Mask
              </button>
            )}
          </div>

          {/* Mode Selector Pills */}
          <div className="flex flex-wrap gap-1">
            {MASK_MODES.map((m) => {
              if (
                !isMedia &&
                (m.id === 'auto-human' || m.id === 'ai-subject-brush' || m.id === 'person')
              ) {
                return null;
              }
              const active = curMaskMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => selectMaskMode(m.id)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] border transition-colors ${
                    active
                      ? m.ai
                        ? 'bg-sky-500 text-[#09090B] border-sky-300 font-semibold'
                        : 'bg-[#FF6B2B] text-[#09090B] border-[#FFD4BD] font-semibold'
                      : 'bg-[#16161A] text-zinc-300 border-white/10 hover:bg-white/10'
                  }`}
                >
                  {m.ai && <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />}
                  {m.label}
                </button>
              );
            })}
          </div>

          {/* Dedicated Mask -> Track Lock Control (works even if multiple named tracks exist) */}
          {allProjectTracks.length > 0 && (
            <div className="flex items-center gap-1.5 pt-1 border-t border-white/10">
              <select
                aria-label="Lock mask to motion track"
                value={effectiveMaskLockKey}
                onChange={(e) => setMaskLockTrackKey(e.target.value)}
                className="flex-1 min-w-0 rounded bg-[#16161A] border border-white/15 px-2 py-1 text-[10px] text-white"
              >
                {allProjectTracks.map((item) => {
                  const k = `${item.sourceClipId}:${item.track.id}`;
                  return (
                    <option key={k} value={k}>
                      {item.track.name} ({item.sourceName})
                    </option>
                  );
                })}
              </select>
              <button
                type="button"
                onClick={() => {
                  const chosen = allProjectTracks.find(
                    (item) => `${item.sourceClipId}:${item.track.id}` === effectiveMaskLockKey,
                  );
                  if (!chosen) return;
                  applyTrackMaskLock(targetKind, elementId, chosen.sourceClipId, chosen.track.id);
                }}
                className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 hover:bg-sky-500/30 py-1 px-2 text-[10px] font-semibold text-sky-200"
              >
                <Lock className="w-3 h-3" aria-hidden="true" />
                Lock Mask to Track
              </button>
            </div>
          )}

          {maskEnabled && curMask && (
            <div className="space-y-2 pt-1 border-t border-white/10">
              {/* Shape/Polygon Edit Toggle */}
              {(curMask.mode === 'rect' ||
                curMask.mode === 'ellipse' ||
                curMask.mode === 'polygon') && (
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewToolMode(
                        previewToolMode === 'mask-shape' ? 'transform' : 'mask-shape',
                      )
                    }
                    className={`flex-1 inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[10px] font-medium ${
                      previewToolMode === 'mask-shape'
                        ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                        : 'border-white/15 bg-[#16161A] text-zinc-200 hover:bg-white/10'
                    }`}
                  >
                    <SquareDashedBottom className="w-3 h-3" aria-hidden="true" />
                    {previewToolMode === 'mask-shape'
                      ? 'Editing Mask Handles on Preview'
                      : 'Edit Mask Shape on Preview'}
                  </button>
                </div>
              )}

              {/* Manual Brush Controls */}
              {curMask.mode === 'brush' && (
                <div className="space-y-1.5 rounded-lg bg-[#16161A] border border-white/10 p-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPreviewToolMode('mask-brush')}
                      className={`flex-1 inline-flex items-center justify-center gap-1 rounded py-1 text-[10px] border ${
                        previewToolMode === 'mask-brush'
                          ? 'bg-[#FF6B2B] text-[#09090B] border-[#FFD4BD] font-semibold'
                          : 'border-white/10 text-zinc-200'
                      }`}
                    >
                      <Paintbrush className="w-3 h-3" aria-hidden="true" /> Paint Keep
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewToolMode('mask-erase')}
                      className={`flex-1 inline-flex items-center justify-center gap-1 rounded py-1 text-[10px] border ${
                        previewToolMode === 'mask-erase'
                          ? 'bg-rose-500 text-white border-rose-300 font-semibold'
                          : 'border-white/10 text-zinc-200'
                      }`}
                    >
                      <Eraser className="w-3 h-3" aria-hidden="true" /> Eraser
                    </button>
                  </div>
                  <div className="flex items-center gap-2 text-[10px]">
                    <span className="text-zinc-400">Brush Size</span>
                    <input
                      type="range"
                      min={8}
                      max={96}
                      value={previewBrushRadiusPx}
                      onChange={(e) => setPreviewBrushRadiusPx(Number(e.target.value))}
                      className="sc-range flex-1"
                    />
                    <span className="font-mono text-[#FF8C5A]">{previewBrushRadiusPx}px</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      updateMask({ brushMaskDataUrl: undefined }, true);
                      bumpMaskCacheVersion();
                    }}
                    className="text-[10px] text-zinc-400 hover:text-white underline"
                  >
                    Clear Painted Mask
                  </button>
                </div>
              )}

              {/* Specific Subject AI Brush Segmentation (MagicTouch / SlimSAM) */}
              {curMask.mode === 'ai-subject-brush' && (
                <div className="space-y-2 rounded-lg bg-sky-500/10 border border-sky-400/25 p-2">
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="font-semibold text-sky-200 inline-flex items-center gap-1">
                      <Wand2 className="w-3 h-3" aria-hidden="true" />
                      Specific Subject Brush
                    </span>
                    <select
                      aria-label="AI Subject segmentation engine"
                      value={curMask.aiBackend ?? 'mediapipe'}
                      onChange={(e) =>
                        updateMask({ aiBackend: e.target.value as 'mediapipe' | 'sam' }, true)
                      }
                      className="rounded bg-[#16161A] border border-white/15 px-1.5 py-0.5 text-[10px] text-white"
                    >
                      <option value="mediapipe">MagicTouch (Fast ~4 MB)</option>
                      <option value="sam">SlimSAM (WebGPU SAM)</option>
                    </select>
                  </div>
                  <p className="text-[10px] text-zinc-300 leading-relaxed">
                    Brush over any human or object on preview (or detect below &amp; click a box) — the mask automatically scans &amp; follows turns across the whole clip. Hold Alt to exclude.
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPreviewToolMode('mask-ai-subject')}
                      className={`flex-1 rounded py-1 text-[10px] font-semibold border ${
                        previewToolMode === 'mask-ai-subject'
                          ? 'bg-sky-500 text-[#09090B] border-sky-200'
                          : 'bg-[#16161A] text-sky-200 border-sky-400/40'
                      }`}
                    >
                      Brush Subject on Preview
                    </button>
                    {isMedia && (curMask.brushAnchor || curMask.brushMaskDataUrl) && (
                      <button
                        type="button"
                        disabled={Boolean(visionJobStatus?.busy)}
                        onClick={() => {
                          abortRef.current?.abort();
                          const ac = new AbortController();
                          abortRef.current = ac;
                          void executeBakeAiSubjectMaskTrack(elementId, mediaAssets, {
                            signal: ac.signal,
                          });
                        }}
                        className="rounded bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/50 px-2 py-1 text-[10px] font-semibold text-emerald-100 disabled:opacity-40"
                        title="Scan the entire clip forward and backward so the mask follows turns, limbs, and object movement"
                      >
                        Scan &amp; Follow Whole Clip
                      </button>
                    )}
                  </div>
                  {isMedia && (
                    <div className="grid grid-cols-2 gap-1 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewToolMode('mask-ai-subject');
                          void detectCandidatesOnCurrentFrame('media', elementId, 'human', mediaAssets);
                        }}
                        className="inline-flex items-center justify-center gap-1 rounded bg-[#16161A] hover:bg-white/10 border border-white/15 py-1 text-[10px] text-sky-200"
                      >
                        <UserCheck className="w-3 h-3" aria-hidden="true" />
                        Detect Human to Mask
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewToolMode('mask-ai-subject');
                          void detectCandidatesOnCurrentFrame('media', elementId, 'object', mediaAssets);
                        }}
                        className="inline-flex items-center justify-center gap-1 rounded bg-[#16161A] hover:bg-white/10 border border-white/15 py-1 text-[10px] text-sky-200"
                      >
                        <Sparkles className="w-3 h-3" aria-hidden="true" />
                        Detect Object to Mask
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Keep one person, remove everything else (incl. other people) */}
              {curMask.mode === 'person' && (
                <div className="space-y-2 rounded-lg bg-[#16161A] border border-white/10 p-2">
                  <p className="text-[10px] text-zinc-300 leading-relaxed">
                    Drag a box around the person you want to keep (or click them) on the preview.
                    Everyone and everything else becomes transparent, so lower tracks show through.
                  </p>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewToolMode(previewToolMode === 'mask-person' ? 'transform' : 'mask-person')
                      }
                      className={`flex-1 inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[10px] font-semibold ${
                        previewToolMode === 'mask-person'
                          ? 'border-sky-400 bg-sky-500/20 text-sky-100'
                          : 'border-white/15 bg-[#0B0B0D] text-zinc-200 hover:bg-white/10'
                      }`}
                    >
                      <BoxSelect className="w-3 h-3" aria-hidden="true" />
                      {curMask.personBox ? 'Pick a different person' : 'Pick person on preview'}
                    </button>
                    {isMedia && (
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewToolMode('mask-person');
                          void detectPeopleForPersonMask(elementId, mediaAssets);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#0B0B0D] hover:bg-white/10 px-2 py-1.5 text-[10px] text-zinc-200"
                      >
                        <UserCheck className="w-3 h-3" aria-hidden="true" />
                        Show people
                      </button>
                    )}
                  </div>
                  {curMask.personBox && kind === 'video' && (
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="text-zinc-400">
                        {(curMask.personTrack?.length ?? 0) > 1
                          ? `Tracked on ${curMask.personTrack!.length} frames${
                              curMask.personTrack!.some((s) => s.lost)
                                ? ` · ${curMask.personTrack!.filter((s) => s.lost).length} predicted`
                                : ''
                            }`
                          : 'Not tracked through the clip yet'}
                      </span>
                      <button
                        type="button"
                        disabled={Boolean(visionJobStatus?.busy)}
                        onClick={() => void executeTrackPersonMask(elementId, mediaAssets)}
                        className="rounded-lg border border-sky-400/40 bg-sky-500/15 hover:bg-sky-500/30 px-2 py-1 font-semibold text-sky-100 disabled:opacity-40"
                      >
                        Re-track clip
                      </button>
                    </div>
                  )}
                  {visionJobStatus?.busy && (
                    <button
                      type="button"
                      onClick={() => cancelPersonMaskJob()}
                      className="text-[10px] text-zinc-400 hover:text-white underline"
                    >
                      Stop
                    </button>
                  )}
                </div>
              )}

              {/* Automatic Human Masking AI */}
              {curMask.mode === 'auto-human' && (
                <div className="space-y-2 rounded-lg bg-sky-500/10 border border-sky-400/25 p-2">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="font-semibold text-sky-200">Human Edge Sensitivity</span>
                    <span className="font-mono text-sky-300">
                      {Math.round((curMask.humanThreshold ?? 0.5) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={0.85}
                    step={0.05}
                    value={curMask.humanThreshold ?? 0.5}
                    onChange={(e) => {
                      clearAutoHumanMasksForClip(elementId);
                      updateMask({ humanThreshold: Number(e.target.value) }, false);
                      bumpMaskCacheVersion();
                    }}
                    className="sc-range w-full"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={Boolean(visionJobStatus?.busy)}
                      onClick={() => void executeBakeAutoHumanMask(elementId, mediaAssets)}
                      className="flex-1 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 py-1 text-[10px] font-semibold text-[#09090B]"
                    >
                      Bake Full Clip Human Mask
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearAutoHumanMasksForClip(elementId);
                        bumpMaskCacheVersion();
                      }}
                      className="rounded-lg border border-white/15 bg-[#16161A] px-2 py-1 text-[10px] text-zinc-300"
                    >
                      Refresh
                    </button>
                  </div>
                  <p className="text-[9.5px] text-zinc-400">
                    Tip: Place a duplicate clean background video or lower track beneath this clip so titles/B-roll appear cleanly behind the preacher.
                  </p>
                </div>
              )}

              {/* Shared Mask Refinements */}
              <div className="grid grid-cols-2 gap-x-2.5 gap-y-1.5 text-[10px]">
                <label className="space-y-0.5">
                  <div className="flex justify-between">
                    <span className="text-[#A1A1AA]">Feather Blur</span>
                    <span className="font-mono text-sky-300">{curMask.featherPx}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={60}
                    step={1}
                    value={curMask.featherPx}
                    onChange={(e) => updateMask({ featherPx: Number(e.target.value) }, false)}
                    onMouseUp={() => updateMask({ featherPx: curMask.featherPx }, true)}
                    className="sc-range w-full"
                  />
                </label>

                <label className="space-y-0.5">
                  <div className="flex justify-between">
                    <span className="text-[#A1A1AA]">Mask Opacity</span>
                    <span className="font-mono text-sky-300">
                      {Math.round((curMask.opacity ?? 1) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={curMask.opacity ?? 1}
                    onChange={(e) => updateMask({ opacity: Number(e.target.value) }, false)}
                    className="sc-range w-full"
                  />
                </label>

                {(curMask.mode === 'rect' || curMask.mode === 'ellipse') && (
                  <label className="space-y-0.5">
                    <div className="flex justify-between">
                      <span className="text-[#A1A1AA]">Expand / Choke</span>
                      <span className="font-mono text-sky-300">{curMask.expansionPx ?? 0}px</span>
                    </div>
                    <input
                      type="range"
                      min={-40}
                      max={40}
                      step={1}
                      value={curMask.expansionPx ?? 0}
                      onChange={(e) => updateMask({ expansionPx: Number(e.target.value) }, false)}
                      className="sc-range w-full"
                    />
                  </label>
                )}

                {curMask.mode === 'rect' && (
                  <label className="space-y-0.5">
                    <div className="flex justify-between">
                      <span className="text-[#A1A1AA]">Corner Radius</span>
                      <span className="font-mono text-sky-300">
                        {Math.round((curMask.shape.cornerRadius ?? 0) * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.5}
                      step={0.01}
                      value={curMask.shape.cornerRadius ?? 0}
                      onChange={(e) =>
                        updateMask(
                          {
                            shape: {
                              ...curMask.shape,
                              cornerRadius: Number(e.target.value),
                            },
                          },
                          false,
                        )
                      }
                      className="sc-range w-full"
                    />
                  </label>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <label className="inline-flex items-center gap-1.5 text-[10px] text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={curMask.invert}
                    onChange={(e) => updateMask({ invert: e.target.checked }, true)}
                    className="rounded border-white/20"
                  />
                  Invert Mask (Punch Cutout Hole)
                </label>

                {curMask.keyframes && curMask.keyframes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => updateMask({ keyframes: undefined }, true)}
                    className="text-[10px] text-emerald-300 hover:underline"
                  >
                    Clear Track Lock ({curMask.keyframes.length})
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
