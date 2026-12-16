import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

/** Timeline zoom limits, in pixels per second. */
const MIN_PX_PER_SEC = 0.4;
const MAX_PX_PER_SEC = 200;
const clampZoom = (z: number) => Math.max(MIN_PX_PER_SEC, Math.min(MAX_PX_PER_SEC, z));
import {
  AlertTriangle,
  AudioLines,
  BookOpen,
  Brush,
  Captions,
  Wand2,
  CheckCheck,
  Crosshair,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  Layers,
  Link2,
  ListChecks,
  Magnet,
  MousePointerClick,
  Plus,
  Scissors,
  Shapes,
  Sparkles,
  Trash2,
  Type,
  Unlink2,
  UserCheck,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AudioTransitionType,
  Clip,
  SegmentTransitionType,
  TimelineMediaClip,
  TrackType,
} from '../types/project';
import { buildManualCutFromRange } from '../lib/cutHelpers';
import { formatTimecode } from '../lib/timeMap';
import { loadNudgePrefs, nudgeFps, nudgedTime } from '../lib/nudgePrefs';
import { ContextMenu, type ContextMenuState } from './ContextMenu';
import { openBrollPrompt } from './BrollPromptDialog';
import { VisionToolbarControls } from './PreviewVisionOverlay';
import { DND_ELEMENT_MIME, createEditorElementClip } from '../lib/editorElements';
import { createEffectClip, normalizeEffect } from '../lib/effects';
import {
  findTimelineGapsOnTrack,
  getBaseMediaDuration,
  getMediaClipEnd,
  getNormalizedTracks,
} from '../lib/videoTimeline';
import { buildReelTimelineMap } from '../export/reelExporter';
import { TRANSITION_LABELS } from '../render/transitions';
import { AUDIO_TRANSITION_LABELS } from '../render/audioTransitions';
import { useProjectStore } from '../store/useProjectStore';
import { AudioClipWaveform } from './AudioClipWaveform';
import { DND_TRANSITION_MIME } from './TransitionsBrowserPanel';

const TRACK_META: Array<{
  type: TrackType;
  label: string;
  colorClass: string;
  bgClass: string;
  borderClass: string;
  Icon: typeof Type;
}> = [
  {
    type: 'text',
    label: 'Text / 3D Title',
    colorClass: 'text-[#09090B]',
    bgClass: 'bg-amber-400/95',
    borderClass: 'border-amber-200/80',
    Icon: Type,
  },
  {
    type: 'shape',
    label: 'Shape / Element',
    colorClass: 'text-[#09090B]',
    bgClass: 'bg-cyan-400/95',
    borderClass: 'border-cyan-200/80',
    Icon: Shapes,
  },
  {
    type: 'title',
    label: 'Title Card',
    colorClass: 'text-white',
    bgClass: 'bg-[#7C3AED]/90',
    borderClass: 'border-[#A78BFA]/70',
    Icon: Type,
  },
  {
    type: 'nowMinistering',
    label: 'Now Ministering',
    colorClass: 'text-[#09090B]',
    bgClass: 'bg-[#BAE6FD]',
    borderClass: 'border-white/80',
    Icon: UserCheck,
  },
  {
    type: 'points',
    label: 'Points Checklist',
    colorClass: 'text-[#09090B]',
    bgClass: 'bg-[#FDE68A]',
    borderClass: 'border-[#FEF3C7]/85',
    Icon: ListChecks,
  },
  {
    type: 'scripture',
    label: 'Scripture',
    colorClass: 'text-[#09090B]',
    bgClass: 'bg-[#FF6B2B]',
    borderClass: 'border-[#FFD4BD]/85',
    Icon: BookOpen,
  },
  {
    type: 'punchline',
    label: 'Punchline',
    colorClass: 'text-white',
    bgClass: 'bg-[#0EA5E9]/90',
    borderClass: 'border-[#7DD3FC]/75',
    Icon: Sparkles,
  },
  {
    type: 'broll',
    label: 'B-Roll',
    colorClass: 'text-white',
    bgClass: 'bg-[#4F46E5]/90',
    borderClass: 'border-[#818CF8]/75',
    Icon: Film,
  },
  {
    type: 'caption',
    label: 'Caption',
    colorClass: 'text-white',
    bgClass: 'bg-emerald-600/90',
    borderClass: 'border-emerald-300/75',
    Icon: Captions,
  },
  {
    type: 'effect',
    label: 'Effect',
    colorClass: 'text-white',
    bgClass: 'bg-fuchsia-600/85',
    borderClass: 'border-fuchsia-300/75',
    Icon: Wand2,
  },
];

const TRACK_META_MAP = Object.fromEntries(
  TRACK_META.map((tm) => [tm.type, tm]),
) as Record<TrackType, (typeof TRACK_META)[number]>;

function findCompatibleHoverTrack(
  kind: 'visual' | 'audio',
  clientX: number,
  clientY: number,
  fallbackTrackId: string,
): string {
  if (typeof document === 'undefined' || !document.elementsFromPoint) return fallbackTrackId;
  const els = document.elementsFromPoint(clientX, clientY);
  for (const el of els) {
    const attrTrack = (el as HTMLElement).dataset?.trackDropId;
    const attrKind = (el as HTMLElement).dataset?.trackDropKind;
    if (attrTrack && attrKind === kind) {
      return attrTrack;
    }
  }
  return fallbackTrackId;
}

function getClipLabel(clip: Clip): string {
  switch (clip.payload.type) {
    case 'title':
      return clip.payload.data.title;
    case 'nowMinistering':
      return clip.payload.data.speakerName;
    case 'scripture':
      return clip.payload.data.reference;
    case 'punchline':
      return clip.payload.data.displayText;
    case 'broll':
      return clip.payload.data.summary;
    case 'caption':
      return clip.payload.data.text;
    case 'text':
      return clip.payload.data.text || 'Text / 3D Title';
    case 'shape':
      return clip.payload.data.label || clip.payload.data.shapeKind;
    case 'points':
      return clip.payload.data.title || 'Points';
    case 'effect':
      return clip.payload.data.spec.name || 'Effect';
  }
}

interface TimelineProps {
  onSeek: (sourceSec: number) => void;
  onAddManualClip: (track: TrackType, startSec: number, trackId?: string) => void;
  heightPx?: number;
  fillParent?: boolean;
  onReviewCuts?: () => void;
}

const VIDEO_CYCLE_PRESETS: SegmentTransitionType[] = [
  'cut',
  'crossfade',
  'zoom-in',
  'slide-left',
  'wipe',
  'fade-black',
  'fade-orange',
  'light-leak',
  'iris-in',
  'glitch-rgb',
];

export function Timeline({
  onSeek,
  onAddManualClip,
  heightPx,
  fillParent = false,
  onReviewCuts,
}: TimelineProps) {
  const project = useProjectStore((s) => s.project);
  const waveform = useProjectStore((s) => s.waveform);
  const mediaWaveforms = useProjectStore((s) => s.mediaWaveforms);
  const playheadSec = useProjectStore((s) => s.playheadSec);
  const viewMode = useProjectStore((s) => s.viewMode);
  const pointerPlayMode = useProjectStore((s) => s.pointerPlayMode);
  const playheadAnchorSec = useProjectStore((s) => s.playheadAnchorSec);
  /** Where the playhead needle is drawn: it stays put while a P-mode skim previews other frames. */
  const needleSec = playheadAnchorSec ?? playheadSec;
  const setPointerPlayMode = useProjectStore((s) => s.setPointerPlayMode);
  const setSkimHoverSec = useProjectStore((s) => s.setSkimHoverSec);
  const getSkimHoverSec = useProjectStore((s) => s.getSkimHoverSec);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const selectedClipIds = useProjectStore((s) => s.selectedClipIds);
  const selectedCutId = useProjectStore((s) => s.selectedCutId);
  const selectedVideoSegmentId = useProjectStore((s) => s.selectedVideoSegmentId);
  const selectedMediaClipId = useProjectStore((s) => s.selectedMediaClipId);
  const selectedMediaClipIds = useProjectStore((s) => s.selectedMediaClipIds);
  const setSelectedClipId = useProjectStore((s) => s.setSelectedClipId);
  const toggleClipSelection = useProjectStore((s) => s.toggleClipSelection);
  const toggleMediaClipSelection = useProjectStore((s) => s.toggleMediaClipSelection);
  const setMultiSelection = useProjectStore((s) => s.setMultiSelection);
  const clearTimelineSelection = useProjectStore((s) => s.clearTimelineSelection);
  const moveSelectedTimelineItems = useProjectStore((s) => s.moveSelectedTimelineItems);
  const deleteSelectedTimelineItems = useProjectStore((s) => s.deleteSelectedTimelineItems);
  const setSelectedCutId = useProjectStore((s) => s.setSelectedCutId);
  const setSelectedVideoSegmentId = useProjectStore((s) => s.setSelectedVideoSegmentId);
  const setSelectedMediaClipId = useProjectStore((s) => s.setSelectedMediaClipId);
  const editorMode = useProjectStore((s) => s.editorMode);
  const markClipIn = useProjectStore((s) => s.markClipIn);
  const markClipOut = useProjectStore((s) => s.markClipOut);
  const openSubprojectTab = useProjectStore((s) => s.openSubprojectTab);
  const switchToMainTimeline = useProjectStore((s) => s.switchToMainTimeline);
  const activeReelId = useProjectStore((s) => s.activeReelId);
  const setInspectorTab = useProjectStore((s) => s.setInspectorTab);
  const splitSourceVideoAt = useProjectStore((s) => s.splitSourceVideoAt);
  const saveReelDraft = useProjectStore((s) => s.saveReelDraft);
  const setViewMode = useProjectStore((s) => s.setViewMode);
  const addClip = useProjectStore((s) => s.addClip);
  const updateClip = useProjectStore((s) => s.updateClip);
  const deleteClip = useProjectStore((s) => s.deleteClip);
  const splitClipAtTime = useProjectStore((s) => s.splitClipAtTime);
  const addCut = useProjectStore((s) => s.addCut);
  const updateCut = useProjectStore((s) => s.updateCut);
  const nudgeTranscriptSync = useProjectStore((s) => s.nudgeTranscriptSync);
  const setStatusMessage = useProjectStore((s) => s.setStatusMessage);

  const addTimelineTrack = useProjectStore((s) => s.addTimelineTrack);
  const removeTimelineTrack = useProjectStore((s) => s.removeTimelineTrack);
  const updateTimelineTrack = useProjectStore((s) => s.updateTimelineTrack);
  const setLinkVideoAudio = useProjectStore((s) => s.setLinkVideoAudio);
  const setSnappingEnabled = useProjectStore((s) => s.setSnappingEnabled);
  const setMagnetEnabled = useProjectStore((s) => s.setMagnetEnabled);
  const updateMediaClip = useProjectStore((s) => s.updateMediaClip);
  const trimMediaClipEdge = useProjectStore((s) => s.trimMediaClipEdge);
  const moveMediaClip = useProjectStore((s) => s.moveMediaClip);
  const commitMediaClipPosition = useProjectStore((s) => s.commitMediaClipPosition);
  const moveOverlayClip = useProjectStore((s) => s.moveOverlayClip);
  const commitOverlayClipPosition = useProjectStore((s) => s.commitOverlayClipPosition);
  const splitMediaClipAt = useProjectStore((s) => s.splitMediaClipAt);
  const deleteMediaClip = useProjectStore((s) => s.deleteMediaClip);
  const detachAudioFromVideoClip = useProjectStore((s) => s.detachAudioFromVideoClip);
  const reattachAudioToVideoClip = useProjectStore((s) => s.reattachAudioToVideoClip);
  const deleteTimelineGap = useProjectStore((s) => s.deleteTimelineGap);
  const placeMediaOnTimeline = useProjectStore((s) => s.placeMediaOnTimeline);
  const generateCaptionsForMediaClip = useProjectStore(
    (s) => s.generateCaptionsForMediaClip,
  );
  const generateCaptionsFromTranscript = useProjectStore(
    (s) => s.generateCaptionsFromTranscript,
  );
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const snappingEnabled = project.snappingEnabled !== false;
  const magnetEnabled = Boolean(project.magnetEnabled);

  const [pxPerSec, setPxPerSec] = useState(2.2);
  const pxPerSecRef = useRef(pxPerSec);
  pxPerSecRef.current = pxPerSec;
  /** Zoom the wheel is heading to while a frame is pending (see onWheel). */
  const zoomTargetRef = useRef(pxPerSec);
  const zoomRafRef = useRef<number | null>(null);
  const lastSkimSeekAtRef = useRef(0);
  const skimSeekPendingRef = useRef<number | null>(null);
  const skimSeekRafRef = useRef<number | null>(null);
  const [cutBrushActive, setCutBrushActive] = useState(false);
  const [cutDraftSpan, setCutDraftSpan] = useState<{
    startSec: number;
    endSec: number;
  } | null>(null);
  const [draggingCut, setDraggingCut] = useState<{
    id: string;
    start: number;
    end: number;
  } | null>(null);
  const [trimTip, setTrimTip] = useState<string | null>(null);
  const [snapGuideSec, setSnapGuideSec] = useState<number | null>(null);
  const [dragTargetTrackId, setDragTargetTrackId] = useState<string | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  } | null>(null);
  const marqueeMovedRef = useRef(false);
  const [dropTarget, setDropTarget] = useState<{
    trackId: string;
    sec: number;
    kind: 'media' | 'transition';
  } | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const leftHeadersRef = useRef<HTMLDivElement>(null);

  // Only the part of the timeline near the screen is drawn (one screen of margin each side),
  // so zooming or scrolling a long sermon with hundreds of captions stays smooth.
  const [viewWin, setViewWin] = useState<{ start: number; end: number }>({
    start: 0,
    end: Number.POSITIVE_INFINITY,
  });
  const viewWinRef = useRef(viewWin);
  viewWinRef.current = viewWin;
  const recomputeViewWin = useCallback((force = false) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    if (scroller.clientWidth === 0) {
      // Not laid out (hidden, or a test environment): draw everything.
      if (viewWinRef.current.end !== Number.POSITIVE_INFINITY) {
        setViewWin({ start: 0, end: Number.POSITIVE_INFINITY });
      }
      return;
    }
    const headerW = leftHeadersRef.current?.offsetWidth ?? 168;
    const viewportW = Math.max(100, scroller.clientWidth - headerW);
    const pps = pxPerSecRef.current;
    const visStart = scroller.scrollLeft / pps;
    const visEnd = (scroller.scrollLeft + viewportW) / pps;
    const cur = viewWinRef.current;
    if (!force && visStart >= cur.start && visEnd <= cur.end) return;
    const span = visEnd - visStart;
    setViewWin({ start: Math.max(0, visStart - span), end: visEnd + span });
  }, []);
  const tracksCanvasRef = useRef<HTMLDivElement>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement>(null);
  const skimLineRef = useRef<HTMLDivElement>(null);
  const skimBadgeRef = useRef<HTMLSpanElement>(null);
  const cutDragMovedRef = useRef(false);
  const addVisualMenuRef = useRef<HTMLDivElement>(null);
  const [addVisualState, setAddVisualState] = useState<{
    trackId: string;
    left: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
  } | null>(null);
  const [isScrubbingPlayhead, setIsScrubbingPlayhead] = useState(false);
  const [scrubAnnouncement, setScrubAnnouncement] = useState('');
  const scrubStateRef = useRef<{
    pointerId: number;
    lastClientX: number;
    edgeRaf: number | null;
  } | null>(null);

  const tracks = useMemo(() => getNormalizedTracks(project), [project]);
  const visualTracks = useMemo(
    () => tracks.filter((t) => t.kind === 'visual'),
    [tracks],
  );
  const audioTracks = useMemo(
    () => tracks.filter((t) => t.kind === 'audio'),
    [tracks],
  );
  const mediaClips = project.mediaClips ?? [];
  const topVisualTrackId = visualTracks[0]?.id ?? 'v2';
  const linkVideoAudio = project.linkVideoAudio !== false;

  const activeReel = useMemo(
    () =>
      project.reelDrafts?.find((r) => r.id === activeReelId) ??
      project.reelDrafts?.[0] ??
      null,
    [project.reelDrafts, activeReelId],
  );
  const reelTimelineMap = useMemo(
    () => (activeReel ? buildReelTimelineMap(activeReel.segments) : null),
    [activeReel],
  );

  const totalDuration =
    editorMode === 'reel' && reelTimelineMap && reelTimelineMap.totalDuration > 0
      ? Math.max(15, reelTimelineMap.totalDuration)
      : Math.max(60, getBaseMediaDuration(project));
  const timelineWidth = Math.max(900, Math.ceil(totalDuration * pxPerSec));

  const collectSnapTargets = (excludeId?: string): number[] => {
    const pts: number[] = [0, project.clipRange.start, project.clipRange.end, playheadSec];
    for (const c of project.clips) {
      if (c.id === excludeId) continue;
      pts.push(c.start, c.end);
    }
    for (const mc of mediaClips) {
      if (mc.id === excludeId) continue;
      pts.push(mc.timelineStart, getMediaClipEnd(mc));
    }
    for (const cut of project.cuts) {
      if (cut.id === excludeId) continue;
      pts.push(cut.start, cut.end);
    }
    return pts;
  };

  const snapTimeWithGuide = (
    rawSec: number,
    excludeId?: string,
  ): { snapped: number; guideSec: number | null } => {
    const clamped = Math.max(0, Math.min(totalDuration + 120, rawSec));
    if (!snappingEnabled) {
      return { snapped: Number(clamped.toFixed(3)), guideSec: null };
    }
    const snapSec = Math.min(1.5, Math.max(0.08, 10 / pxPerSecRef.current));
    let best = clamped;
    let bestDist = snapSec;
    let snappedHit: number | null = null;

    for (const pt of collectSnapTargets(excludeId)) {
      const dist = Math.abs(rawSec - pt);
      if (dist < bestDist) {
        best = pt;
        bestDist = dist;
        snappedHit = pt;
      }
    }

    const words = project.words;
    if (words.length > 0) {
      let lo = 0;
      let hi = words.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (words[mid].start < rawSec) lo = mid + 1;
        else hi = mid - 1;
      }
      for (const idx of [lo - 1, lo, lo + 1]) {
        const w = words[idx];
        if (!w) continue;
        const dS = Math.abs(rawSec - w.start);
        if (dS < bestDist) {
          best = w.start;
          bestDist = dS;
          snappedHit = w.start;
        }
        const dE = Math.abs(rawSec - w.end);
        if (dE < bestDist) {
          best = w.end;
          bestDist = dE;
          snappedHit = w.end;
        }
      }
    }

    return { snapped: Number(best.toFixed(3)), guideSec: snappedHit };
  };

  const snapTime = (rawSec: number, excludeId?: string): number =>
    snapTimeWithGuide(rawSec, excludeId).snapped;

  const snapMoveRange = (
    rawStart: number,
    durationSec: number,
    excludeId?: string,
  ): { nextStart: number; guideSec: number | null } => {
    const safeStart = Math.max(0, rawStart);
    if (!snappingEnabled) {
      return { nextStart: Number(safeStart.toFixed(3)), guideSec: null };
    }
    const leftHit = snapTimeWithGuide(safeStart, excludeId);
    const rawEnd = safeStart + durationSec;
    const rightHit = snapTimeWithGuide(rawEnd, excludeId);
    const leftDist = leftHit.guideSec !== null ? Math.abs(leftHit.guideSec - safeStart) : Infinity;
    const rightDist = rightHit.guideSec !== null ? Math.abs(rightHit.guideSec - rawEnd) : Infinity;

    if (leftDist <= rightDist && leftHit.guideSec !== null) {
      return { nextStart: leftHit.snapped, guideSec: leftHit.guideSec };
    }
    if (rightHit.guideSec !== null) {
      return {
        nextStart: Number(Math.max(0, rightHit.snapped - durationSec).toFixed(3)),
        guideSec: rightHit.guideSec,
      };
    }
    return { nextStart: Number(safeStart.toFixed(3)), guideSec: null };
  };

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const item = selectedCutId
      ? project.cuts.find((c) => c.id === selectedCutId)
      : selectedClipId
        ? project.clips.find((c) => c.id === selectedClipId)
        : selectedMediaClipId
          ? mediaClips.find((m) => m.id === selectedMediaClipId)
          : null;
    if (!item) return;
    const startVal = 'timelineStart' in item ? item.timelineStart : item.start;
    const x = startVal * pxPerSec;
    const viewLeft = scroller.scrollLeft;
    const viewRight = viewLeft + scroller.clientWidth - 180;
    if (x < viewLeft || x > viewRight) {
      scroller.scrollTo({ left: Math.max(0, x - 120), behavior: 'smooth' });
    }
  }, [selectedCutId, selectedClipId, selectedMediaClipId, pxPerSec, project.cuts, project.clips, mediaClips]);

  // Draw legacy full-bar fallback waveform only when no TimelineMediaClips exist yet
  useEffect(() => {
    const canvas = waveCanvasRef.current;
    if (!canvas || mediaClips.length > 0) return;
    const dpr = window.devicePixelRatio || 1;
    const displayW = Math.min(16384, timelineWidth);
    const displayH = 56;
    canvas.width = Math.floor(displayW * dpr);
    canvas.height = Math.floor(displayH * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, displayW, displayH);

    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let s = 0; s <= totalDuration; s += 60) {
      const x = s * pxPerSec;
      if (x > displayW) break;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, displayH);
      ctx.stroke();
    }

    if (!waveform || waveform.min.length === 0) {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.fillRect(0, displayH / 2 - 1, displayW, 2);
      return;
    }

    const midY = displayH / 2;
    ctx.fillStyle = '#38BDF8';
    const pps = waveform.peaksPerSecond;
    for (let px = 0; px < displayW; px++) {
      const t0 = px / pxPerSec;
      const t1 = (px + 1) / pxPerSec;
      const b0 = Math.max(0, Math.floor(t0 * pps));
      const b1 = Math.min(waveform.min.length - 1, Math.ceil(t1 * pps));
      let mn = 0;
      let mx = 0;
      for (let b = b0; b <= b1; b++) {
        if (waveform.min[b] < mn) mn = waveform.min[b];
        if (waveform.max[b] > mx) mx = waveform.max[b];
      }
      const top = midY - Math.max(0.02, mx) * (midY - 4);
      const bot = midY - Math.min(-0.02, mn) * (midY - 4);
      ctx.fillRect(px, top, 1, Math.max(1.5, bot - top));
    }
  }, [waveform, mediaClips.length, timelineWidth, pxPerSec, totalDuration]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Escape') {
        clearTimelineSelection();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const st = useProjectStore.getState();
        const total = st.selectedClipIds.length + st.selectedMediaClipIds.length;
        if (total > 0) {
          e.preventDefault();
          st.deleteSelectedTimelineItems();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clearTimelineSelection]);

  const handleTracksMarqueePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || cutBrushActive) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest('[data-clip-id]') ||
      target?.closest('[data-mediaclip-id]') ||
      target?.closest('[data-cut-id]') ||
      target?.closest('button') ||
      target?.closest('input') ||
      target?.closest('select')
    ) {
      return;
    }
    const canvasEl = tracksCanvasRef.current;
    if (!canvasEl) return;
    const rect = canvasEl.getBoundingClientRect();
    const startX = Math.max(0, e.clientX - rect.left);
    const startY = Math.max(0, e.clientY - rect.top);
    if (startY < 24) return;

    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    const baseClipIds = additive ? [...useProjectStore.getState().selectedClipIds] : [];
    const baseMediaIds = additive ? [...useProjectStore.getState().selectedMediaClipIds] : [];
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const curX = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
      const curY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
      if (!moved && Math.hypot(curX - startX, curY - startY) < 6) return;
      moved = true;
      setMarqueeBox({ x0: startX, y0: startY, x1: curX, y1: curY });

      const selLeft = rect.left + Math.min(startX, curX);
      const selRight = rect.left + Math.max(startX, curX);
      const selTop = rect.top + Math.min(startY, curY);
      const selBottom = rect.top + Math.max(startY, curY);

      const hitClips = new Set<string>(baseClipIds);
      const hitMedia = new Set<string>(baseMediaIds);
      canvasEl.querySelectorAll<HTMLElement>('[data-clip-id]').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.right >= selLeft && r.left <= selRight && r.bottom >= selTop && r.top <= selBottom) {
          const cid = el.dataset.clipId;
          if (cid) hitClips.add(cid);
        }
      });
      canvasEl.querySelectorAll<HTMLElement>('[data-mediaclip-id]').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.right >= selLeft && r.left <= selRight && r.bottom >= selTop && r.top <= selBottom) {
          const mid = el.dataset.mediaclipId;
          if (mid) hitMedia.add(mid);
        }
      });
      setMultiSelection(Array.from(hitClips), Array.from(hitMedia));
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setMarqueeBox(null);
      if (moved) {
        marqueeMovedRef.current = true;
        setTimeout(() => {
          marqueeMovedRef.current = false;
        }, 50);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startClipDrag = (
    e: React.PointerEvent,
    clip: Clip,
    mode: 'move' | 'trim-start' | 'trim-end',
  ) => {
    e.stopPropagation();
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      toggleClipSelection(clip.id);
      setInspectorTab('inspector');
      return;
    }
    const storeState = useProjectStore.getState();
    const isInGroup =
      mode === 'move' &&
      storeState.selectedClipIds.includes(clip.id) &&
      storeState.selectedClipIds.length + storeState.selectedMediaClipIds.length > 1;
    if (!isInGroup) {
      setSelectedClipId(clip.id);
    }
    setInspectorTab('inspector');
    const startX = e.clientX;
    const startY = e.clientY;
    const origStart = clip.start;
    const origEnd = clip.end;
    const origDur = origEnd - origStart;
    const origTrackId = clip.trackId ?? topVisualTrackId;
    let moved = false;
    let appliedGroupDelta = 0;
    let latestDesiredStart = origStart;
    let latestTargetTrackId = origTrackId;

    const onMove = (ev: PointerEvent) => {
      const dxSec = (ev.clientX - startX) / pxPerSecRef.current;
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 2) moved = true;
      if (!moved) return;
      if (mode === 'move') {
        const res = snapMoveRange(Math.max(0, origStart + dxSec), origDur, clip.id);
        latestDesiredStart = res.nextStart;
        latestTargetTrackId = findCompatibleHoverTrack(
          'visual',
          ev.clientX,
          ev.clientY,
          latestTargetTrackId,
        );
        setDragTargetTrackId(latestTargetTrackId);
        setSnapGuideSec(res.guideSec);
        if (isInGroup) {
          const nextDelta = res.nextStart - origStart;
          moveSelectedTimelineItems(nextDelta - appliedGroupDelta, false);
          appliedGroupDelta = nextDelta;
          setTrimTip(`Moved Group: ${appliedGroupDelta >= 0 ? '+' : ''}${appliedGroupDelta.toFixed(2)}s`);
        } else {
          moveOverlayClip(clip.id, latestDesiredStart, latestTargetTrackId, false);
          setTrimTip(`Pos: ${formatTimecode(latestDesiredStart, true)}`);
        }
      } else if (mode === 'trim-start') {
        const hit = snapTimeWithGuide(Math.max(0, origStart + dxSec), clip.id);
        setSnapGuideSec(hit.guideSec);
        const nextStart = Math.min(origEnd - 0.5, hit.snapped);
        updateClip(clip.id, { start: nextStart }, false);
      } else {
        const hit = snapTimeWithGuide(Math.min(totalDuration, origEnd + dxSec), clip.id);
        setSnapGuideSec(hit.guideSec);
        const nextEnd = Math.max(origStart + 0.5, hit.snapped);
        updateClip(clip.id, { end: nextEnd }, false);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDragTargetTrackId(null);
      setSnapGuideSec(null);
      setTrimTip(null);
      if (moved) {
        if (mode === 'move') {
          if (isInGroup) {
            if (Math.abs(appliedGroupDelta) > 0.001) {
              moveSelectedTimelineItems(-appliedGroupDelta, false);
              moveSelectedTimelineItems(appliedGroupDelta, true);
            }
          } else {
            moveOverlayClip(clip.id, origStart, origTrackId, false);
            commitOverlayClipPosition(clip.id, latestDesiredStart, latestTargetTrackId);
          }
        } else {
          const latest = useProjectStore
            .getState()
            .project.clips.find((c) => c.id === clip.id);
          if (latest) {
            updateClip(clip.id, { start: origStart, end: origEnd }, false);
            updateClip(clip.id, { start: latest.start, end: latest.end }, true);
          }
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Drag-move or non-destructively trim left/right edges of imported Visual/Audio TimelineMediaClips
  const startMediaClipDrag = (
    e: React.PointerEvent,
    clip: TimelineMediaClip,
    mode: 'move' | 'trim-start' | 'trim-end',
  ) => {
    e.stopPropagation();
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      toggleMediaClipSelection(clip.id);
      setInspectorTab('inspector');
      return;
    }
    const storeState = useProjectStore.getState();
    const isInGroup =
      mode === 'move' &&
      storeState.selectedMediaClipIds.includes(clip.id) &&
      storeState.selectedClipIds.length + storeState.selectedMediaClipIds.length > 1;
    if (!isInGroup) {
      setSelectedMediaClipId(clip.id);
    }
    setInspectorTab('inspector');
    const startX = e.clientX;
    const startY = e.clientY;
    const origTimelineStart = clip.timelineStart;
    const origTrackId = clip.trackId;
    const origEnd = getMediaClipEnd(clip);
    const origDur = Math.max(0.25, origEnd - origTimelineStart);
    let moved = false;
    let appliedGroupDelta = 0;
    let latestDesiredStart = origTimelineStart;
    let latestTargetTrackId = clip.trackId;

    const onMove = (ev: PointerEvent) => {
      const dxSec = (ev.clientX - startX) / pxPerSecRef.current;
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 2) moved = true;
      if (!moved) return;

      if (mode === 'move') {
        const rawNextStart = Math.max(0, origTimelineStart + dxSec);
        const snapped = snapMoveRange(rawNextStart, origDur, clip.id);
        latestDesiredStart = snapped.nextStart;
        latestTargetTrackId = findCompatibleHoverTrack(
          clip.kind === 'audio' ? 'audio' : 'visual',
          ev.clientX,
          ev.clientY,
          latestTargetTrackId,
        );
        setDragTargetTrackId(latestTargetTrackId);
        setSnapGuideSec(snapped.guideSec);
        if (isInGroup) {
          const nextDelta = snapped.nextStart - origTimelineStart;
          moveSelectedTimelineItems(nextDelta - appliedGroupDelta, false);
          appliedGroupDelta = nextDelta;
          setTrimTip(`Moved Group: ${appliedGroupDelta >= 0 ? '+' : ''}${appliedGroupDelta.toFixed(2)}s`);
        } else {
          moveMediaClip(clip.id, latestDesiredStart, latestTargetTrackId, false);
          setTrimTip(`Pos: ${formatTimecode(latestDesiredStart, true)}`);
        }
      } else if (mode === 'trim-start') {
        const hit = snapTimeWithGuide(Math.max(0, origTimelineStart + dxSec), clip.id);
        setSnapGuideSec(hit.guideSec);
        trimMediaClipEdge(clip.id, 'start', hit.snapped, false);
        const latest = useProjectStore
          .getState()
          .project.mediaClips?.find((m) => m.id === clip.id);
        if (latest) {
          setTrimTip(
            `In: ${formatTimecode(latest.sourceStart, true)} • Dur: ${formatTimecode(latest.sourceEnd - latest.sourceStart)}`,
          );
        }
      } else {
        const hit = snapTimeWithGuide(Math.max(0.25, origEnd + dxSec), clip.id);
        setSnapGuideSec(hit.guideSec);
        trimMediaClipEdge(clip.id, 'end', hit.snapped, false);
        const latest = useProjectStore
          .getState()
          .project.mediaClips?.find((m) => m.id === clip.id);
        if (latest) {
          setTrimTip(
            `Out: ${formatTimecode(latest.sourceEnd, true)} • Dur: ${formatTimecode(latest.sourceEnd - latest.sourceStart)}`,
          );
        }
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDragTargetTrackId(null);
      setTrimTip(null);
      setSnapGuideSec(null);
      if (moved) {
        if (mode === 'move') {
          if (isInGroup) {
            if (Math.abs(appliedGroupDelta) > 0.001) {
              moveSelectedTimelineItems(-appliedGroupDelta, false);
              moveSelectedTimelineItems(appliedGroupDelta, true);
            }
          } else {
            moveMediaClip(clip.id, origTimelineStart, origTrackId, false);
            commitMediaClipPosition(clip.id, latestDesiredStart, latestTargetTrackId);
          }
        } else {
          const latest = useProjectStore
            .getState()
            .project.mediaClips?.find((m) => m.id === clip.id);
          if (latest) {
            updateMediaClip(clip.id, { ...latest }, true);
          }
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Drag left/right edge of a Reel segment directly on the timeline
  const startReelBeatTrim = (
    e: React.PointerEvent,
    segId: string,
    origStart: number,
    origEnd: number,
    edge: 'start' | 'end',
  ) => {
    e.stopPropagation();
    if (!activeReel) return;
    setSelectedVideoSegmentId(segId);
    const startX = e.clientX;
    const maxAudioDur = Math.max(
      origEnd + 60,
      project.audio.duration || 0,
      project.words.at(-1)?.end ?? 0,
    );

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / pxPerSecRef.current;
      saveReelDraft({
        ...activeReel,
        segments: activeReel.segments.map((s) => {
          if (s.id !== segId) return s;
          if (edge === 'start') {
            const nextStart = Math.max(0, Math.min(origEnd - 0.3, Number((origStart + dx).toFixed(2))));
            setTrimTip(`Beat In: ${formatTimecode(nextStart, true)}`);
            return { ...s, sourceStart: nextStart };
          }
          const nextEnd = Math.max(origStart + 0.3, Math.min(maxAudioDur, Number((origEnd + dx).toFixed(2))));
          setTrimTip(`Beat Out: ${formatTimecode(nextEnd, true)}`);
          return { ...s, sourceEnd: nextEnd };
        }),
      });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setTrimTip(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startCutDrag = (
    e: React.PointerEvent,
    cut: (typeof project.cuts)[number],
    mode: 'move' | 'trim-start' | 'trim-end',
  ) => {
    e.stopPropagation();
    setSelectedCutId(cut.id);
    const startX = e.clientX;
    const origStart = cut.start;
    const origEnd = cut.end;
    const origDur = origEnd - origStart;
    let moved = false;
    let latestStart = origStart;
    let latestEnd = origEnd;

    const onMove = (ev: PointerEvent) => {
      const dxSec = (ev.clientX - startX) / pxPerSecRef.current;
      if (Math.abs(ev.clientX - startX) > 2) moved = true;
      if (!moved) return;

      if (mode === 'move') {
        latestStart = snapTime(Math.max(0, origStart + dxSec));
        latestEnd = Math.min(totalDuration, latestStart + origDur);
      } else if (mode === 'trim-start') {
        latestStart = Math.min(
          origEnd - 0.25,
          snapTime(Math.max(0, origStart + dxSec)),
        );
        latestEnd = origEnd;
      } else {
        latestStart = origStart;
        latestEnd = Math.max(
          origStart + 0.25,
          snapTime(Math.min(totalDuration, origEnd + dxSec)),
        );
      }
      setDraggingCut({ id: cut.id, start: latestStart, end: latestEnd });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDraggingCut(null);
      cutDragMovedRef.current = moved;
      if (moved) {
        const rebuilt = buildManualCutFromRange(
          project.words,
          latestStart,
          latestEnd,
          project.clipRange,
          cut.reason,
        );
        updateCut(cut.id, {
          start: rebuilt.start,
          end: rebuilt.end,
          startWord: rebuilt.startWord,
          endWord: rebuilt.endWord,
          words: rebuilt.words,
          inClipRange: rebuilt.inClipRange,
          applied: cut.applied,
        });
        setStatusMessage(
          `Adjusted cut to ${formatTimecode(rebuilt.start)}–${formatTimecode(rebuilt.end)}: “${rebuilt.words}”`,
        );
      } else {
        onSeek(cut.start);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const pendingZoomAnchorRef = useRef<{ anchorSec: number; mouseOffset?: number } | null>(null);

  useLayoutEffect(() => {
    if (!pendingZoomAnchorRef.current) return;
    const { anchorSec, mouseOffset } = pendingZoomAnchorRef.current;
    pendingZoomAnchorRef.current = null;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const headerW = leftHeadersRef.current?.offsetWidth ?? 168;
    const viewportW = Math.max(100, scroller.clientWidth - headerW);
    const targetScroll =
      mouseOffset !== undefined
        ? Math.max(0, anchorSec * pxPerSec - mouseOffset)
        : Math.max(0, anchorSec * pxPerSec - viewportW / 2);
    scroller.scrollLeft = targetScroll;
  }, [pxPerSec]);

  // Keep the drawn window in step with zoom, scroll and resize (runs after the zoom anchor above).
  useLayoutEffect(() => {
    zoomTargetRef.current = pxPerSec;
    recomputeViewWin(true);
  }, [pxPerSec, recomputeViewWin]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const onScroll = () => recomputeViewWin();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => recomputeViewWin(true)) : null;
    ro?.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      ro?.disconnect();
    };
  }, [recomputeViewWin]);

  const zoomTimeline = (
    nextZoom: number | ((prev: number) => number),
    anchorSecOverride?: number,
  ) => {
    const oldZoom = pxPerSecRef.current;
    const computedNext = typeof nextZoom === 'function' ? nextZoom(oldZoom) : nextZoom;
    const clampedNext = clampZoom(Number(computedNext.toFixed(2)));
    if (clampedNext === oldZoom) return;

    const currentHover = getSkimHoverSec ? getSkimHoverSec() : null;
    const anchorSec =
      anchorSecOverride !== undefined
        ? anchorSecOverride
        : pointerPlayMode && currentHover !== null
          ? currentHover
          : playheadSec;

    pendingZoomAnchorRef.current = { anchorSec };
    setPxPerSec(clampedNext);
  };

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();

      // A wheel/trackpad sends many events per frame. Build them into one target zoom and apply
      // it once per frame; applying each separately (as before) stacked up slow redraws and made
      // the view jump about.
      const renderedZoom = pxPerSecRef.current;
      const base = zoomRafRef.current !== null ? zoomTargetRef.current : renderedZoom;
      const factor = Math.exp(-e.deltaY * 0.008);
      const nextZoom = clampZoom(Number((base * factor).toFixed(3)));
      if (nextZoom === base) return;
      zoomTargetRef.current = nextZoom;

      // Until the next frame is drawn, scroll position and zoom are still the old pair, so the
      // anchor is measured against the rendered zoom.
      const rect = scroller.getBoundingClientRect();
      const headerW = leftHeadersRef.current?.offsetWidth ?? 168;
      const mouseXInTracks = e.clientX - rect.left - headerW;
      const viewportW = Math.max(100, scroller.clientWidth - headerW);
      if (mouseXInTracks >= 0 && mouseXInTracks <= viewportW) {
        const anchorSec = (scroller.scrollLeft + mouseXInTracks) / renderedZoom;
        pendingZoomAnchorRef.current = { anchorSec, mouseOffset: mouseXInTracks };
      } else {
        const liveHover = useProjectStore.getState().getSkimHoverSec();
        const anchor = pointerPlayMode && liveHover !== null ? liveHover : useProjectStore.getState().playheadSec;
        pendingZoomAnchorRef.current = { anchorSec: anchor };
      }

      if (zoomRafRef.current === null) {
        zoomRafRef.current = requestAnimationFrame(() => {
          zoomRafRef.current = null;
          if (zoomTargetRef.current === pxPerSecRef.current) {
            pendingZoomAnchorRef.current = null;
            return;
          }
          setPxPerSec(zoomTargetRef.current);
        });
      }
    };

    scroller.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      scroller.removeEventListener('wheel', onWheel);
      if (zoomRafRef.current !== null) {
        cancelAnimationFrame(zoomRafRef.current);
        zoomRafRef.current = null;
      }
    };
  }, [pointerPlayMode]);

  useEffect(() => {
    if (!pointerPlayMode) {
      if (skimLineRef.current) skimLineRef.current.style.display = 'none';
      setSkimHoverSec(null);
      if (skimSeekRafRef.current !== null) {
        cancelAnimationFrame(skimSeekRafRef.current);
        skimSeekRafRef.current = null;
      }
      skimSeekPendingRef.current = null;
      return;
    }
    const hoverSec = getSkimHoverSec();
    if (hoverSec !== null && skimLineRef.current && skimBadgeRef.current) {
      skimLineRef.current.style.transform = `translateX(${hoverSec * pxPerSec}px)`;
      skimBadgeRef.current.textContent = formatTimecode(hoverSec, true);
    }
  }, [pointerPlayMode, pxPerSec, setSkimHoverSec, getSkimHoverSec]);

  const clientXToTimelineSec = (clientX: number): number => {
    const tracksEl = tracksCanvasRef.current;
    if (!tracksEl) return 0;
    const rect = tracksEl.getBoundingClientRect();
    const x = clientX - rect.left;
    return Math.max(0, Math.min(totalDuration, Number((x / pxPerSecRef.current).toFixed(3))));
  };

  const startPlayheadScrub = (
    e: React.PointerEvent<HTMLElement>,
    opts?: { respectCutBrush?: boolean },
  ) => {
    if (e.button !== 0) return;
    if (opts?.respectCutBrush && (cutBrushActive || e.shiftKey)) return;
    e.preventDefault();
    e.stopPropagation();

    if (selectedClipId || selectedCutId || selectedVideoSegmentId || selectedMediaClipId) {
      setSelectedClipId(null);
      setSelectedCutId(null);
      setSelectedVideoSegmentId(null);
      setSelectedMediaClipId(null);
    }

    if (skimLineRef.current) skimLineRef.current.style.display = 'none';
    // Grabbing the playhead directly drops any pending P-mode skim
    useProjectStore.getState().setPlayheadAnchorSec(null);
    setSkimHoverSec(null);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic
    }

    setIsScrubbingPlayhead(true);
    const wasPlaying = useProjectStore.getState().isPlaying;
    let movedBeyondTap = false;
    const startX = e.clientX;
    onSeek(clientXToTimelineSec(e.clientX));

    const state = {
      pointerId: e.pointerId,
      lastClientX: e.clientX,
      edgeRaf: null as number | null,
    };
    scrubStateRef.current = state;

    const runEdgeScroll = () => {
      const active = scrubStateRef.current;
      const scroller = scrollRef.current;
      if (!active || !scroller) return;
      const vRect = scroller.getBoundingClientRect();
      const leftH = leftHeadersRef.current?.offsetWidth ?? 168;
      const minX = vRect.left + leftH + 28;
      const maxX = vRect.right - 28;
      let delta = 0;
      if (active.lastClientX < minX) {
        delta = -Math.min(18, Math.max(3, Math.ceil((minX - active.lastClientX) * 0.4)));
      } else if (active.lastClientX > maxX) {
        delta = Math.min(18, Math.max(3, Math.ceil((active.lastClientX - maxX) * 0.4)));
      }
      if (delta !== 0) {
        scroller.scrollLeft = Math.max(
          0,
          Math.min(scroller.scrollWidth - scroller.clientWidth, scroller.scrollLeft + delta),
        );
        onSeek(clientXToTimelineSec(active.lastClientX));
      }
      active.edgeRaf = requestAnimationFrame(runEdgeScroll);
    };
    state.edgeRaf = requestAnimationFrame(runEdgeScroll);

    const onMove = (ev: PointerEvent) => {
      if (!scrubStateRef.current || ev.pointerId !== state.pointerId) return;
      if (!movedBeyondTap && Math.abs(ev.clientX - startX) >= 4) {
        movedBeyondTap = true;
        if (wasPlaying) useProjectStore.getState().setIsPlaying(false);
      }
      scrubStateRef.current.lastClientX = ev.clientX;
      onSeek(clientXToTimelineSec(ev.clientX));
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      if (state.edgeRaf !== null) cancelAnimationFrame(state.edgeRaf);
      if (scrubStateRef.current === state) scrubStateRef.current = null;
      setIsScrubbingPlayhead(false);
      if (movedBeyondTap && wasPlaying) useProjectStore.getState().setIsPlaying(true);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  /** Drags the clip range In or Out marker; one undo step per drag, snaps to the playhead. */
  const startRangeMarkerDrag = (e: React.PointerEvent<HTMLElement>, edge: 'in' | 'out') => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic
    }
    const store = useProjectStore.getState();
    let first = true;
    const apply = (clientX: number) => {
      const { clipRange } = useProjectStore.getState().project;
      let sec = clientXToTimelineSec(clientX);
      const head = useProjectStore.getState().playheadSec;
      if (Math.abs(sec - head) * pxPerSecRef.current <= 8) sec = head;
      sec = Number(sec.toFixed(2));
      const next =
        edge === 'in'
          ? { start: Math.min(sec, clipRange.end - 0.5), end: clipRange.end }
          : { start: clipRange.start, end: Math.max(sec, clipRange.start + 0.5) };
      store.setClipRange(next.start, next.end, first);
      first = false;
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId === e.pointerId) apply(ev.clientX);
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      if (!first) {
        const r = useProjectStore.getState().project.clipRange;
        store.setStatusMessage(
          `${edge === 'in' ? 'In' : 'Out'} point moved to ${formatTimecode(edge === 'in' ? r.start : r.end)}.`,
        );
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  const handleWaveformPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!cutBrushActive && !e.shiftKey) {
      startPlayheadScrub(e);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const container = e.currentTarget;
    const rect = container.getBoundingClientRect();
    const clientToSec = (cx: number) =>
      Math.max(0, Math.min(totalDuration, (cx - rect.left) / pxPerSecRef.current));

    const anchorSec = clientToSec(e.clientX);
    setCutDraftSpan({ startSec: anchorSec, endSec: anchorSec });

    const onMove = (ev: PointerEvent) => {
      const curSec = clientToSec(ev.clientX);
      setCutDraftSpan({
        startSec: Math.min(anchorSec, curSec),
        endSec: Math.max(anchorSec, curSec),
      });
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const endSec = clientToSec(ev.clientX);
      const s0 = Math.min(anchorSec, endSec);
      const s1 = Math.max(anchorSec, endSec);
      setCutDraftSpan(null);

      if (s1 - s0 >= 0.25) {
        const cut = buildManualCutFromRange(
          project.words,
          s0,
          s1,
          project.clipRange,
          'Manually dragged cut area on timeline',
        );
        addCut(cut);
        setSelectedCutId(cut.id);
        setStatusMessage(
          `Added custom cut area ${formatTimecode(cut.start)}–${formatTimecode(cut.end)} (−${(cut.end - cut.start).toFixed(1)}s).`,
        );
      } else {
        onSeek(anchorSec);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleTracksPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerPlayMode || scrubStateRef.current || cutDraftSpan || draggingCut || trimTip) return;
    const sec = clientXToTimelineSec(e.clientX);
    setSkimHoverSec(sec);
    if (skimLineRef.current && skimBadgeRef.current) {
      skimLineRef.current.style.display = 'block';
      skimLineRef.current.style.transform = `translateX(${sec * pxPerSecRef.current}px)`;
      skimBadgeRef.current.textContent = formatTimecode(sec, true);
    }

    const st = useProjectStore.getState();
    if (!st.isPlaying) {
      // The playhead needle stays where it is; the preview follows the dashed line until Play / arrows
      if (st.playheadAnchorSec === null) st.setPlayheadAnchorSec(st.playheadSec);
      skimSeekPendingRef.current = sec;
      if (skimSeekRafRef.current === null) {
        skimSeekRafRef.current = requestAnimationFrame(() => {
          skimSeekRafRef.current = null;
          const now = performance.now();
          const pending = skimSeekPendingRef.current;
          const live = useProjectStore.getState();
          // Skim was committed or cancelled (P off, Play, arrows) since this frame was queued
          if (!live.pointerPlayMode || live.isPlaying || live.playheadAnchorSec === null) return;
          if (pending !== null && now - lastSkimSeekAtRef.current >= 32) {
            lastSkimSeekAtRef.current = now;
            onSeek(pending);
          }
        });
      }
    }
  };

  const handleTracksPointerLeave = () => {
    if (skimSeekRafRef.current !== null) {
      cancelAnimationFrame(skimSeekRafRef.current);
      skimSeekRafRef.current = null;
    }
    const pending = skimSeekPendingRef.current;
    skimSeekPendingRef.current = null;
    if (useProjectStore.getState().playheadAnchorSec !== null) {
      // A skim is pending: leave the dashed line where it is so Play / arrows can jump to it
      if (pending !== null) onSeek(pending);
      return;
    }
    setSkimHoverSec(null);
    if (skimLineRef.current) skimLineRef.current.style.display = 'none';
  };

  // Once the skim is committed (Play / arrows / P off) the dashed line no longer marks a pending jump
  useEffect(() => {
    if (playheadAnchorSec !== null || !skimLineRef.current) return;
    if (!tracksCanvasRef.current?.matches(':hover')) {
      skimLineRef.current.style.display = 'none';
      setSkimHoverSec(null);
    }
  }, [playheadAnchorSec, setSkimHoverSec]);

  // Ruler labels roughly every 60–150 px, at any zoom.
  const rulerStepSec =
    pxPerSec >= 120 ? 1
    : pxPerSec >= 60 ? 2
    : pxPerSec >= 30 ? 5
    : pxPerSec >= 15 ? 10
    : pxPerSec >= 5 ? 30
    : 120;
  const ticks: number[] = [];
  {
    const first = Math.max(0, Math.floor(viewWin.start / rulerStepSec) * rulerStepSec);
    const last = Math.min(totalDuration, viewWin.end);
    for (let t = first; t <= last; t += rulerStepSec) ticks.push(t);
  }
  /** True when [start, end] overlaps the drawn window. */
  const inView = (start: number, end: number) => end >= viewWin.start && start <= viewWin.end;

  const pendingCutsCount = project.cuts.filter(
    (c) => c.inClipRange && c.status === 'suggested',
  ).length;
  const hasCuts = project.cuts.length > 0;
  const activeVisualClips = useMemo(
    () => project.clips.filter((c) => c.status !== 'rejected'),
    [project.clips],
  );

  // 1 track = 1 layer: every visual track has a fixed single-layer height
  const visualTrackRowHeight = 52;
  const visualItemHeight = 44;
  const visualTrackLayouts = useMemo(() => {
    return visualTracks.map((tr) => {
      const overlaysForTrack = activeVisualClips
        .filter((c) => (c.trackId ?? topVisualTrackId) === tr.id)
        .sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
      const trackMedia = mediaClips.filter(
        (mc) =>
          mc.trackId === tr.id &&
          (mc.kind === 'video' || mc.kind === 'image' || mc.kind === 'subproject'),
      );
      return {
        track: tr,
        overlaysForTrack,
        trackMedia,
        height: visualTrackRowHeight,
      };
    });
  }, [visualTracks, activeVisualClips, topVisualTrackId, mediaClips]);

  const audioTrackLayouts = useMemo(() => {
    return audioTracks.map((tr, idx) => {
      const trackMedia = mediaClips.filter(
        (mc) => mc.trackId === tr.id && mc.kind === 'audio',
      );
      const showCutsSubrow = idx === 0 && hasCuts;
      const height = showCutsSubrow ? 84 : 56;
      return {
        track: tr,
        trackMedia,
        showCutsSubrow,
        height,
      };
    });
  }, [audioTracks, mediaClips, hasCuts]);

  useEffect(() => {
    if (!addVisualState) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (addVisualMenuRef.current?.contains(target)) return;
      setAddVisualState(null);
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAddVisualState(null);
    };
    const handleScrollClose = () => setAddVisualState(null);
    const scroller = scrollRef.current;
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    window.addEventListener('resize', handleScrollClose);
    scroller?.addEventListener('scroll', handleScrollClose, { passive: true });
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
      window.removeEventListener('resize', handleScrollClose);
      scroller?.removeEventListener('scroll', handleScrollClose);
    };
  }, [addVisualState]);

  const openAddVisualMenuForTrack = (trackId: string, btnEl: HTMLButtonElement) => {
    if (addVisualState?.trackId === trackId) {
      setAddVisualState(null);
      return;
    }
    const rect = btnEl.getBoundingClientRect();
    const menuWidth = 176;
    const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth));
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    if (spaceBelow < 180 && spaceAbove > spaceBelow) {
      setAddVisualState({
        trackId,
        left,
        bottom: window.innerHeight - rect.top + 6,
        maxHeight: Math.min(210, spaceAbove),
      });
    } else {
      setAddVisualState({
        trackId,
        left,
        top: rect.bottom + 6,
        maxHeight: Math.min(210, Math.max(120, spaceBelow)),
      });
    }
  };

  const handleTimelineBackgroundClick = (e: React.MouseEvent) => {
    if (marqueeMovedRef.current) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest('[data-cut-id]') ||
      target?.closest('[data-clip-id]') ||
      target?.closest('[data-mediaclip-id]') ||
      target?.closest('button') ||
      target?.closest('input') ||
      target?.closest('select')
    ) {
      return;
    }
    if (
      selectedClipId ||
      selectedClipIds.length > 0 ||
      selectedCutId ||
      selectedVideoSegmentId ||
      selectedMediaClipId ||
      selectedMediaClipIds.length > 0
    ) {
      clearTimelineSelection();
    }
  };

  const triggerSplitAtPlayhead = () => {
    if (selectedClipId) {
      splitClipAtTime(selectedClipId, playheadSec);
      return;
    }
    if (selectedMediaClipId) {
      splitMediaClipAt(selectedMediaClipId, playheadSec);
      return;
    }
    if (editorMode === 'reel' && activeReel && reelTimelineMap) {
      const hit = reelTimelineMap.mapped.find(
        (m) => playheadSec > m.reelStart + 0.3 && playheadSec < m.reelEnd - 0.3,
      );
      if (hit) {
        const splitSrc = Number(
          (hit.segment.sourceStart + (playheadSec - hit.reelStart)).toFixed(2),
        );
        saveReelDraft({
          ...activeReel,
          segments: activeReel.segments.flatMap((s) =>
            s.id === hit.segment.id
              ? [
                  { ...hit.segment, sourceEnd: splitSrc },
                  {
                    ...hit.segment,
                    id: crypto.randomUUID(),
                    sourceStart: splitSrc,
                    transitionIn: { type: 'cut' as const, durationSec: 0.35 },
                    audioTransitionIn: { type: 'micro-declick' as const, durationSec: 0.12 },
                  },
                ]
              : [s],
          ),
        });
        return;
      }
    }
    // Find any media clip under the playhead and split it (plus its linked audio/video pair)
    const underPlayhead = mediaClips.find(
      (mc) => playheadSec > mc.timelineStart + 0.25 && playheadSec < getMediaClipEnd(mc) - 0.25,
    );
    if (underPlayhead) {
      splitMediaClipAt(underPlayhead.id, playheadSec);
      return;
    }
    splitSourceVideoAt(playheadSec);
  };

  const handleTrackDrop = (
    e: React.DragEvent<HTMLDivElement>,
    trackId: string,
  ) => {
    setDropTarget(null);
    setSnapGuideSec(null);
    const elemJson = e.dataTransfer.getData(DND_ELEMENT_MIME);
    if (elemJson) {
      e.preventDefault();
      e.stopPropagation();
      try {
        const targetTrack = tracks.find((t) => t.id === trackId);
        if (!targetTrack || targetTrack.kind !== 'visual') {
          setStatusMessage('Drop Text, 3D Titles & Shapes onto a Visual track.');
          return;
        }
        const payload = JSON.parse(elemJson) as {
          kind: 'text' | 'shape' | 'effect';
          presetId: string;
          name: string;
          spec?: unknown;
        };
        const hit = snapTimeWithGuide(clientXToTimelineSec(e.clientX));
        if (payload.kind === 'effect') {
          // Dragged from the Effects tab; the recipe is re-checked before it goes on the timeline
          const spec = normalizeEffect(payload.spec);
          if (!spec) return;
          const fx = createEffectClip({ spec, startSec: hit.snapped, trackId });
          addClip(fx);
          setSelectedClipId(fx.id);
          setInspectorTab('inspector');
          setStatusMessage(`Placed effect "${spec.name}" onto ${targetTrack.name}.`);
          return;
        }
        const newClip = createEditorElementClip({
          kind: payload.kind,
          presetId: payload.presetId,
          startSec: hit.snapped,
          trackId,
          project,
        });
        addClip(newClip);
        setSelectedClipId(newClip.id);
        setInspectorTab('inspector');
        setStatusMessage(`Placed "${payload.name}" onto ${targetTrack.name}.`);
      } catch {
        // Ignore invalid element drag payload
      }
      return;
    }
    const transJson = e.dataTransfer.getData(DND_TRANSITION_MIME);
    if (transJson) {
      e.preventDefault();
      e.stopPropagation();
      try {
        const payload = JSON.parse(transJson) as {
          kind: 'video' | 'audio';
          type: string;
          label: string;
          durationSec: number;
        };
        const dropSec = clientXToTimelineSec(e.clientX);
        const targetTrack = tracks.find((t) => t.id === trackId);
        if (!targetTrack) return;
        if (payload.kind === 'video' && targetTrack.kind !== 'visual') {
          setStatusMessage('Drop Video transitions onto a Visual track clip edge or seam.');
          return;
        }
        if (payload.kind === 'audio' && targetTrack.kind !== 'audio') {
          setStatusMessage('Drop Audio transitions onto an Audio track clip edge or seam.');
          return;
        }

        const clipsOnTrack = mediaClips
          .filter((mc) => mc.trackId === trackId)
          .sort((a, b) => a.timelineStart - b.timelineStart);
        if (clipsOnTrack.length === 0) return;

        // Check if drop lands near any cut seam between two clips OR inside the first/second half of a clip
        let bestTarget = clipsOnTrack[0];
        let bestEdge: 'in' | 'out' = 'in';
        let bestDist = Infinity;

        for (let i = 0; i < clipsOnTrack.length; i++) {
          const c = clipsOnTrack[i];
          const cEnd = getMediaClipEnd(c);
          const distStart = Math.abs(dropSec - c.timelineStart);
          const distEnd = Math.abs(dropSec - cEnd);

          if (dropSec >= c.timelineStart && dropSec <= cEnd) {
            bestTarget = c;
            // Inside clip: first 45% -> Transition In (bridging previous if adjacent, else fade-in), right 55% -> Transition Out
            bestEdge = dropSec - c.timelineStart <= (cEnd - c.timelineStart) * 0.45 ? 'in' : 'out';
            bestDist = 0;
            break;
          }
          if (distStart < bestDist) {
            bestDist = distStart;
            bestTarget = c;
            bestEdge = 'in';
          }
          if (distEnd < bestDist) {
            bestDist = distEnd;
            bestTarget = c;
            bestEdge = 'out';
          }
        }

        const durSec = payload.durationSec || 0.45;
        if (payload.kind === 'video') {
          const tObj = { type: payload.type as SegmentTransitionType, durationSec: durSec };
          updateMediaClip(
            bestTarget.id,
            bestEdge === 'in' ? { transitionIn: tObj } : { transitionOut: tObj },
          );
        } else {
          const tObj = { type: payload.type as AudioTransitionType, durationSec: durSec };
          updateMediaClip(
            bestTarget.id,
            bestEdge === 'in' ? { audioTransitionIn: tObj } : { audioTransitionOut: tObj },
          );
        }
        setSelectedMediaClipId(bestTarget.id);
        setStatusMessage(
          `Applied "${payload.label}" to ${bestEdge.toUpperCase()} edge of "${bestTarget.name}".`,
        );
      } catch {
        // Ignore invalid DnD payload
      }
      return;
    }

    const mediaId = e.dataTransfer.getData('application/x-sermoncutter-media');
    if (!mediaId) return;
    e.preventDefault();
    const rawDropSec = clientXToTimelineSec(e.clientX);
    const hit = snapTimeWithGuide(rawDropSec);
    placeMediaOnTimeline(mediaId, {
      trackId,
      timelineStart: hit.snapped,
    });
  };

  return (
    <section
      aria-label="Multi-track timeline"
      style={!fillParent && heightPx ? { height: `${heightPx}px` } : undefined}
      className={
        fillParent
          ? 'flex flex-col flex-1 min-h-0 overflow-clip select-none'
          : 'flex flex-col rounded-xl bg-[#131316] border border-white/[0.06] select-none shrink-0 min-h-0 overflow-clip'
      }
    >
      {/* Timeline Toolbar (Icon-Only + Horizontally Scrollable) */}
      <div
        role="toolbar"
        aria-label="Timeline tools"
        className="shrink-0 flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-white/[0.06] bg-[#16161A] text-xs"
      >
        <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto whitespace-nowrap sc-scroll py-0.5">
          {editorMode === 'reel' && (
            <button
              type="button"
              onClick={() => {
                switchToMainTimeline();
                setInspectorTab('inspector');
              }}
              className="shrink-0 inline-flex items-center gap-1 rounded-full bg-[#FF6B2B] text-[#09090B] hover:bg-[#FF8552] px-2.5 py-1 text-[11px] font-semibold"
              title="Currently viewing Subproject sequence. Click to return to Main Timeline."
            >
              Main Timeline
            </button>
          )}

          <div
            role="group"
            aria-label="Cut preview mode"
            className="shrink-0 inline-flex rounded-full bg-[#0B0B0D] border border-white/[0.07] p-0.5"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'withCuts'}
              onClick={() => setViewMode('withCuts')}
              className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors ${
                viewMode === 'withCuts'
                  ? 'bg-white text-[#09090B] font-semibold'
                  : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              With Cuts
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'original'}
              onClick={() => setViewMode('original')}
              className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors ${
                viewMode === 'original'
                  ? 'bg-white text-[#09090B] font-semibold'
                  : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              Original
            </button>
          </div>

          <button
            type="button"
            onClick={triggerSplitAtPlayhead}
            aria-label="Split clip at playhead (S)"
            title="Split clip at playhead (S)"
            className="shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full border border-white/[0.08] bg-[#1F1F24] hover:bg-[#27272D] text-[#E4E4E7] transition-colors"
          >
            <Scissors className="w-3.5 h-3.5 text-[#FF6B2B]" aria-hidden="true" />
          </button>

          {editorMode !== 'reel' && (
            <div role="group" aria-label="Clip range" className="shrink-0 inline-flex items-center gap-1">
              <button
                type="button"
                onClick={markClipIn}
                aria-label="Set In point at playhead (I)"
                title={`Set In point at playhead (I) — now ${formatTimecode(project.clipRange.start)}`}
                className="shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full border border-white/[0.08] bg-[#1F1F24] hover:bg-[#27272D] text-[#22D3EE] transition-colors"
              >
                <MarkInIcon />
              </button>
              <button
                type="button"
                onClick={markClipOut}
                aria-label="Set Out point at playhead (O)"
                title={`Set Out point at playhead (O) — now ${formatTimecode(project.clipRange.end)}`}
                className="shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full border border-white/[0.08] bg-[#1F1F24] hover:bg-[#27272D] text-[#22D3EE] transition-colors"
              >
                <MarkOutIcon />
              </button>
            </div>
          )}

          <button
            type="button"
            aria-pressed={linkVideoAudio}
            aria-label={`Link Video & Audio: ${linkVideoAudio ? 'ON' : 'OFF'}`}
            onClick={() => setLinkVideoAudio(!linkVideoAudio)}
            title={`Link paired Video & Audio (${linkVideoAudio ? 'ON' : 'OFF'})`}
            className={`shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full border transition-colors ${
              linkVideoAudio
                ? 'border-[#FF6B2B]/55 bg-[#FF6B2B]/20 text-[#FFD4BD]'
                : 'border-white/[0.08] bg-[#1F1F24] text-[#A1A1AA] hover:text-white'
            }`}
          >
            {linkVideoAudio ? (
              <Link2 className="w-3.5 h-3.5 text-[#FF6B2B]" aria-hidden="true" />
            ) : (
              <Unlink2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            aria-pressed={snappingEnabled}
            aria-label={`Edge Snapping & Guides: ${snappingEnabled ? 'ON' : 'OFF'}`}
            onClick={() => setSnappingEnabled(!snappingEnabled)}
            title={`Edge Snapping & Visual Guides (${snappingEnabled ? 'ON' : 'OFF'})`}
            className={`shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full border transition-colors ${
              snappingEnabled
                ? 'border-amber-400/55 bg-amber-500/20 text-amber-200'
                : 'border-white/[0.08] bg-[#1F1F24] text-[#A1A1AA] hover:text-white'
            }`}
          >
            <Crosshair
              className={`w-3.5 h-3.5 ${snappingEnabled ? 'text-amber-300' : ''}`}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            aria-pressed={magnetEnabled}
            aria-label={`Timeline Magnet: ${magnetEnabled ? 'ON' : 'OFF'}`}
            onClick={() => setMagnetEnabled(!magnetEnabled)}
            title={`Timeline Magnet (${magnetEnabled ? 'ON' : 'OFF'}) — ON auto-packs Visual 1 & Audio 1; OFF creates new track on overlap`}
            className={`shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full border transition-colors ${
              magnetEnabled
                ? 'border-[#FF6B2B]/70 bg-[#FF6B2B]/25 text-[#FFD4BD]'
                : 'border-white/[0.08] bg-[#1F1F24] text-[#A1A1AA] hover:text-white'
            }`}
          >
            <Magnet
              className={`w-3.5 h-3.5 ${magnetEnabled ? 'text-[#FF6B2B]' : ''}`}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            aria-label="Add Visual Track"
            onClick={() => addTimelineTrack('visual')}
            title="Add new Visual track above"
            className="relative shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full border border-white/[0.08] bg-[#1F1F24] hover:bg-[#27272D] text-[#E4E4E7] transition-colors"
          >
            <Layers className="w-3.5 h-3.5 text-[#FF6B2B]" aria-hidden="true" />
            <Plus className="w-2 h-2 text-white absolute top-1 right-1" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label="Add Audio Track"
            onClick={() => addTimelineTrack('audio')}
            title="Add new Audio track below"
            className="relative shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full border border-white/[0.08] bg-[#1F1F24] hover:bg-[#27272D] text-[#E4E4E7] transition-colors"
          >
            <AudioLines className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <Plus className="w-2 h-2 text-white absolute top-1 right-1" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={project.words.length === 0}
            aria-label="Auto-generate word-synced Captions"
            onClick={() => generateCaptionsFromTranscript({ trackId: topVisualTrackId })}
            title="Auto-generate word-synced Captions across transcript"
            className="shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full border border-white/[0.08] bg-[#1F1F24] hover:bg-[#27272D] text-emerald-300 disabled:opacity-35 transition-colors"
          >
            <Captions className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          {selectedClipIds.length + selectedMediaClipIds.length > 1 && (
            <div className="shrink-0 inline-flex items-center gap-1 rounded-full border border-[#FF6B2B]/55 bg-[#FF6B2B]/15 px-2 py-0.5 text-[10px] font-semibold text-[#FFD4BD]">
              <span>{selectedClipIds.length + selectedMediaClipIds.length}</span>
              <button
                type="button"
                title="Move all selected clips backward 0.5s"
                onClick={() => moveSelectedTimelineItems(-0.5)}
                className="px-1 py-0.5 rounded bg-black/40 hover:bg-black/70 font-mono"
              >
                -0.5s
              </button>
              <button
                type="button"
                title="Move all selected clips forward 0.5s"
                onClick={() => moveSelectedTimelineItems(0.5)}
                className="px-1 py-0.5 rounded bg-black/40 hover:bg-black/70 font-mono"
              >
                +0.5s
              </button>
              <button
                type="button"
                aria-label="Delete all selected timeline clips"
                title="Delete all selected timeline clips (Delete)"
                onClick={() => deleteSelectedTimelineItems()}
                className="w-5 h-5 inline-flex items-center justify-center rounded-full bg-rose-500/35 hover:bg-rose-500/55 text-rose-100"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          )}

          {(selectedClipId ||
            selectedClipIds.length > 0 ||
            selectedCutId ||
            selectedVideoSegmentId ||
            selectedMediaClipId ||
            selectedMediaClipIds.length > 0) && (
            <button
              type="button"
              aria-label="Deselect active items (Esc)"
              onClick={() => clearTimelineSelection()}
              title="Deselect active items (Esc)"
              className="shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full border border-white/[0.08] bg-[#1F1F24] hover:bg-[#27272D] text-[#A1A1AA] hover:text-white transition-colors"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}

          {onReviewCuts && project.cuts.length > 0 && (
            <button
              type="button"
              aria-label={
                pendingCutsCount > 0
                  ? `Approve Cuts (${pendingCutsCount})`
                  : `Review Cuts (${project.cuts.filter((c) => c.applied).length}/${project.cuts.length})`
              }
              title={
                pendingCutsCount > 0
                  ? `Approve ${pendingCutsCount} Suggested Cuts`
                  : `Review Cuts (${project.cuts.filter((c) => c.applied).length}/${project.cuts.length})`
              }
              onClick={onReviewCuts}
              className={`relative shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full border transition-colors ${
                pendingCutsCount > 0
                  ? 'border-rose-500/50 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                  : 'border-white/[0.08] bg-[#1F1F24] text-[#D4D4D8] hover:bg-[#27272D]'
              }`}
            >
              <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
              {pendingCutsCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-rose-500 text-white text-[8px] font-bold flex items-center justify-center">
                  {pendingCutsCount}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            aria-pressed={cutBrushActive}
            aria-label="Toggle Cut Area Brush"
            onClick={() => setCutBrushActive((v) => !v)}
            title={`Cut Area Brush (${cutBrushActive ? 'ON' : 'OFF'}) — drag across waveform or hold Shift + drag`}
            className={`shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full border transition-colors ${
              cutBrushActive
                ? 'border-rose-400 bg-rose-500/30 text-white'
                : 'border-white/[0.08] bg-[#1F1F24] text-[#D4D4D8] hover:bg-[#27272D]'
            }`}
          >
            <Brush className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-pressed={pointerPlayMode}
            onClick={() => {
              const next = !pointerPlayMode;
              setPointerPlayMode(next);
              setScrubAnnouncement(
                next
                  ? 'Pointer play line enabled. Hover timeline to scrub and press Space to play from pointer.'
                  : 'Pointer play line disabled.',
              );
            }}
            aria-label="Pointer Play line (P)"
            title={`Skim line (P): ${pointerPlayMode ? 'ON' : 'OFF'} — the playhead stays put; Play or ← / → jumps to the dashed line`}
            className="shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-full border transition-colors border-white/[0.08] bg-[#1F1F24] text-[#D4D4D8] hover:bg-[#27272D] aria-[pressed=true]:border-[#FF6B2B] aria-[pressed=true]:bg-[#FF6B2B]/25 aria-[pressed=true]:text-white"
          >
            <MousePointerClick className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <div
            role="group"
            aria-label="Transcript audio sync offset"
            className="shrink-0 inline-flex items-center gap-1 rounded-full border border-white/[0.07] bg-[#0B0B0D] px-2 py-0.5 text-[10px] font-mono text-[#A1A1AA]"
          >
            <button
              type="button"
              onClick={() => void nudgeTranscriptSync(-0.1)}
              className="px-1 rounded-full hover:bg-white/10 text-white"
            >
              −0.1s
            </button>
            <span>
              Sync {(project.settings.audioSyncOffsetSec ?? 0) >= 0 ? '+' : ''}
              {(project.settings.audioSyncOffsetSec ?? 0).toFixed(1)}s
            </span>
            <button
              type="button"
              onClick={() => void nudgeTranscriptSync(0.1)}
              className="px-1 rounded-full hover:bg-white/10 text-white"
            >
              +0.1s
            </button>
          </div>

          <VisionToolbarControls />
        </div>

        <div className="shrink-0 flex items-center gap-1.5">
          {trimTip && (
            <span className="px-2 py-0.5 rounded bg-[#FF6B2B]/20 border border-[#FF6B2B]/60 text-[#FFD4BD] font-mono text-[10px]">
              {trimTip}
            </span>
          )}
          <button
            type="button"
            aria-label="Zoom out timeline"
            onClick={() => zoomTimeline((z) => z * 0.7)}
            className="p-1 rounded-full hover:bg-white/10 text-[#A1A1AA] hover:text-white transition-colors"
          >
            <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          {/* Logarithmic, so each bit of slider travel zooms by the same ratio at any level. */}
          <input
            type="range"
            aria-label="Timeline zoom"
            min={Math.log(MIN_PX_PER_SEC)}
            max={Math.log(MAX_PX_PER_SEC)}
            step={0.01}
            value={Math.log(pxPerSec)}
            onChange={(e) => zoomTimeline(Math.exp(Number(e.target.value)))}
            className="sc-range w-20"
          />
          <button
            type="button"
            aria-label="Zoom in timeline"
            onClick={() => zoomTimeline((z) => z * 1.4)}
            className="p-1 rounded-full hover:bg-white/10 text-[#A1A1AA] hover:text-white transition-colors"
          >
            <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              const scroller = scrollRef.current;
              if (!scroller) return;
              const headerW = leftHeadersRef.current?.offsetWidth ?? 168;
              const viewportW = Math.max(100, scroller.clientWidth - headerW);
              scroller.scrollTo({
                left: Math.max(0, playheadSec * pxPerSec - viewportW / 2),
                behavior: 'smooth',
              });
            }}
            aria-label="Center timeline on playhead"
            title="Center timeline on playhead"
            className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#1F1F24] hover:bg-[#27272D] text-[#FF8C5A] border border-white/[0.08] transition-colors"
          >
            Center
          </button>
        </div>
      </div>

      {(
        <div
          ref={scrollRef}
          onClick={handleTimelineBackgroundClick}
          className="flex-1 min-h-0 overflow-auto sc-scroll relative flex items-start bg-[#0B0B0D]"
        >
        {/* Sticky Left Track Headers */}
        <div
          ref={leftHeadersRef}
          className="w-40 sm:w-44 shrink-0 sticky left-0 z-30 border-r border-white/[0.06] bg-[#131316] flex flex-col"
        >
          <div className="h-6 border-b border-white/[0.06] px-2.5 flex items-center text-[10px] font-mono text-[#71717A] tracking-wider">
            TIMECODE
          </div>

          {visualTrackLayouts.map(({ track, height }) => (
            <div
              key={`hdr-v-${track.id}`}
              style={{ height: `${height}px` }}
              className="relative border-b border-white/[0.06] px-2 flex items-center justify-between gap-1 text-[10px] font-semibold"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate text-[#E4E4E7]">
                <Layers className="w-3 h-3 text-[#FF6B2B] shrink-0" aria-hidden="true" />
                <span className="truncate">{track.name}</span>
              </span>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  title={track.hidden ? 'Show visual track' : 'Hide visual track'}
                  onClick={() => updateTimelineTrack(track.id, { hidden: !track.hidden })}
                  className={`p-1 rounded hover:bg-white/10 ${
                    track.hidden ? 'text-rose-400' : 'text-[#A1A1AA]'
                  }`}
                >
                  {track.hidden ? (
                    <EyeOff className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    <Eye className="w-3 h-3" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  title={`Add overlay element on ${track.name}`}
                  onClick={(e) => openAddVisualMenuForTrack(track.id, e.currentTarget)}
                  className="p-1 rounded hover:bg-white/10 text-[#A1A1AA] hover:text-white"
                >
                  <Plus className="w-3 h-3" aria-hidden="true" />
                </button>
                {visualTracks.length > 1 && (
                  <button
                    type="button"
                    title="Remove visual track"
                    onClick={() => removeTimelineTrack(track.id)}
                    className="p-1 rounded hover:bg-rose-500/20 text-[#71717A] hover:text-rose-300"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          ))}

          {audioTrackLayouts.map(({ track, height, showCutsSubrow }) => (
            <div
              key={`hdr-a-${track.id}`}
              style={{ height: `${height}px` }}
              className="border-b border-white/[0.06] px-2 py-1.5 flex flex-col justify-between text-[10px] font-semibold"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1 min-w-0 truncate text-[#38BDF8]">
                  <AudioLines className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{track.name}</span>
                </span>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    title={track.muted ? 'Unmute track' : 'Mute track'}
                    onClick={() => updateTimelineTrack(track.id, { muted: !track.muted })}
                    className={`px-1 py-0.5 rounded text-[9px] font-mono ${
                      track.muted ? 'bg-rose-500/30 text-rose-200' : 'bg-white/5 text-[#A1A1AA] hover:text-white'
                    }`}
                  >
                    {track.muted ? <VolumeX className="w-2.5 h-2.5 inline" /> : <Volume2 className="w-2.5 h-2.5 inline" />}
                  </button>
                  <button
                    type="button"
                    title="Solo audio track"
                    onClick={() => updateTimelineTrack(track.id, { solo: !track.solo })}
                    className={`px-1 py-0.5 rounded text-[9px] font-mono ${
                      track.solo ? 'bg-[#FF6B2B] text-[#09090B]' : 'bg-white/5 text-[#A1A1AA] hover:text-white'
                    }`}
                  >
                    S
                  </button>
                  {audioTracks.length > 1 && (
                    <button
                      type="button"
                      title="Remove audio track"
                      onClick={() => removeTimelineTrack(track.id)}
                      className="p-0.5 rounded hover:bg-rose-500/20 text-[#71717A] hover:text-rose-300"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
              {showCutsSubrow && (
                <span className="inline-flex items-center gap-1 text-[9px] font-medium text-rose-400">
                  <Scissors className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                  {project.cuts.filter((c) => c.applied).length} cuts
                </span>
              )}
            </div>
          ))}
        </div>

        {/* Add Overlay Floating Popover Menu */}
        {addVisualState && (
          <div
            ref={addVisualMenuRef}
            role="menu"
            aria-label="Add visual element type"
            style={{
              left: `${addVisualState.left}px`,
              ...(addVisualState.top !== undefined
                ? { top: `${addVisualState.top}px` }
                : { bottom: `${addVisualState.bottom}px` }),
              maxHeight: `${addVisualState.maxHeight}px`,
            }}
            className="fixed w-44 rounded-xl bg-[#1B1B1F] border border-white/15 shadow-2xl p-1 z-[100] flex flex-col gap-0.5 overflow-y-auto overscroll-contain sc-scroll"
          >
            {TRACK_META.map((tm) => (
              <button
                key={tm.type}
                type="button"
                role="menuitem"
                onClick={() => {
                  onAddManualClip(tm.type, playheadSec, addVisualState.trackId);
                  setAddVisualState(null);
                }}
                className="shrink-0 w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-[11px] font-medium text-[#E4E4E7] hover:bg-white/10 transition-colors"
              >
                <tm.Icon className="w-3.5 h-3.5 shrink-0 text-[#FF8C5A]" aria-hidden="true" />
                <span>{tm.label}</span>
              </button>
            ))}
          </div>
        )}

        {/* Horizontal Timeline Track Grid */}
        <div
          ref={tracksCanvasRef}
          onPointerDown={handleTracksMarqueePointerDown}
          onPointerMove={handleTracksPointerMove}
          onPointerLeave={handleTracksPointerLeave}
          onClick={handleTimelineBackgroundClick}
          style={{ width: `${timelineWidth}px` }}
          className="relative shrink-0"
        >
          {/* Ruler */}
          <div
            onPointerDown={(e) => {
              e.stopPropagation();
              startPlayheadScrub(e, { respectCutBrush: true });
            }}
            className={`h-6 border-b border-white/[0.06] relative bg-[#111114] ${
              isScrubbingPlayhead ? 'cursor-grabbing' : 'cursor-pointer'
            }`}
          >
            {project.clipRange.end > project.clipRange.start + 0.1 && (
              <div
                aria-hidden="true"
                title={`Clip Range (I / O): ${formatTimecode(project.clipRange.start)} – ${formatTimecode(project.clipRange.end)}`}
                style={{
                  left: `${project.clipRange.start * pxPerSec}px`,
                  width: `${Math.max(4, (project.clipRange.end - project.clipRange.start) * pxPerSec)}px`,
                }}
                className="pointer-events-none absolute top-0 h-1 bg-[#FF6B2B]/65 border-x border-[#FFD4BD]"
              />
            )}
            {ticks.map((t) => (
              <div
                key={t}
                style={{ left: `${t * pxPerSec}px` }}
                className="absolute top-0 bottom-0 border-l border-white/15 pl-1.5 pb-1 text-[10px] font-mono text-[#71717A] flex items-center pointer-events-none"
              >
                {formatTimecode(t)}
              </div>
            ))}
          </div>

          {marqueeBox && (
            <div
              aria-hidden="true"
              style={{
                left: `${Math.min(marqueeBox.x0, marqueeBox.x1)}px`,
                top: `${Math.min(marqueeBox.y0, marqueeBox.y1)}px`,
                width: `${Math.abs(marqueeBox.x1 - marqueeBox.x0)}px`,
                height: `${Math.abs(marqueeBox.y1 - marqueeBox.y0)}px`,
              }}
              className="pointer-events-none absolute z-45 rounded-sm border-2 border-dashed border-[#FF6B2B] bg-[#FF6B2B]/15"
            />
          )}

          {/* All Visual Tracks */}
          {visualTrackLayouts.map(
            ({ track, overlaysForTrack, trackMedia, height }) => (
              <div
                key={`lane-v-${track.id}`}
                data-track-drop-id={track.id}
                data-track-drop-kind="visual"
                style={{ height: `${height}px` }}
                onDragOver={(e) => {
                  const isMedia = e.dataTransfer.types.includes('application/x-sermoncutter-media');
                  const isTrans = e.dataTransfer.types.includes(DND_TRANSITION_MIME);
                  const isElem = e.dataTransfer.types.includes(DND_ELEMENT_MIME);
                  if (isMedia || isTrans || isElem) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'copy';
                    const rawSec = clientXToTimelineSec(e.clientX);
                    const hit =
                      isMedia || isElem
                        ? snapTimeWithGuide(rawSec)
                        : { snapped: rawSec, guideSec: null };
                    setSnapGuideSec(hit.guideSec);
                    setDropTarget({
                      trackId: track.id,
                      sec: hit.snapped,
                      kind: isMedia || isElem ? 'media' : 'transition',
                    });
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setSnapGuideSec(null);
                    setDropTarget((prev) => (prev?.trackId === track.id ? null : prev));
                  }
                }}
                onDrop={(e) => {
                  setSnapGuideSec(null);
                  handleTrackDrop(e, track.id);
                }}
                onClick={handleTimelineBackgroundClick}
                className={`border-b border-white/[0.06] relative cursor-pointer transition-colors ${
                  dropTarget?.trackId === track.id
                    ? 'bg-[#FF6B2B]/15 ring-1 ring-inset ring-[#FF6B2B]'
                    : dragTargetTrackId === track.id
                      ? 'bg-sky-500/12 ring-1 ring-inset ring-sky-400/75'
                      : track.hidden
                        ? 'bg-black/60 opacity-45'
                        : 'bg-[#0E0E12]/70'
                }`}
              >
                {dropTarget?.trackId === track.id && (
                  <div
                    style={{ left: `${dropTarget.sec * pxPerSec}px` }}
                    className="pointer-events-none absolute top-0 bottom-0 z-40 border-l-2 border-[#FF6B2B]"
                  >
                    <span className="ml-1 mt-1 inline-block rounded bg-[#FF6B2B] px-1.5 py-0.5 text-[9px] font-mono font-bold text-[#09090B] shadow">
                      {dropTarget.kind === 'media' ? 'Place' : 'FX'} @ {formatTimecode(dropTarget.sec)}
                    </span>
                  </div>
                )}
                {/* Visual layer elements strictly on this single-layer track */}
                {overlaysForTrack
                  .filter(
                    (clip) =>
                      inView(clip.start, clip.end) ||
                      clip.id === selectedClipId ||
                      selectedClipIds.includes(clip.id),
                  )
                  .map((clip) => {
                  const tm = TRACK_META_MAP[clip.track];
                  const left = clip.start * pxPerSec;
                  const width = Math.max(12, (clip.end - clip.start) * pxPerSec);
                  const isSelected = selectedClipId === clip.id || selectedClipIds.includes(clip.id);
                  const hasWarn = clip.warnings.length > 0 || Boolean(clip.conflictReason);
                  const durText = `${(clip.end - clip.start).toFixed(1)}s`;
                  return (
                    <div
                      key={clip.id}
                      role="button"
                      tabIndex={0}
                      data-clip-id={clip.id}
                      onPointerDown={(e) => startClipDrag(e, clip, 'move')}
                      onDoubleClick={
                        clip.payload.type === 'broll'
                          ? (e) => {
                              e.stopPropagation();
                              openBrollPrompt(clip.id);
                            }
                          : undefined
                      }
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setSelectedClipId(clip.id);
                        const clickSec = clientXToTimelineSec(e.clientX);
                        setContextMenu({
                          x: e.clientX,
                          y: e.clientY,
                          title: getClipLabel(clip),
                          items: [
                            {
                              id: 'inspect-clip',
                              label: 'Inspect & Edit',
                              onSelect: () => {
                                setSelectedClipId(clip.id);
                                setInspectorTab('inspector');
                              },
                            },
                            ...(clip.payload.type === 'broll'
                              ? [
                                  {
                                    id: 'broll-prompt',
                                    label: 'Get AI prompt for footage…',
                                    onSelect: () => openBrollPrompt(clip.id),
                                  },
                                ]
                              : []),
                            {
                              id: 'split-clip',
                              label: 'Split at Cursor',
                              shortcut: 'S',
                              icon: <Scissors className="w-3.5 h-3.5" aria-hidden="true" />,
                              onSelect: () => splitClipAtTime(clip.id, clickSec),
                            },
                            {
                              id: 'duplicate-clip',
                              label: 'Duplicate Overlay',
                              onSelect: () => {
                                const dur = Math.max(0.4, clip.end - clip.start);
                                addClip({
                                  ...clip,
                                  id: `${clip.track}-${crypto.randomUUID().slice(0, 8)}`,
                                  start: Number(clip.end.toFixed(2)),
                                  end: Number((clip.end + dur).toFixed(2)),
                                });
                              },
                            },
                            {
                              id: 'delete-clip',
                              label: 'Delete Clip',
                              shortcut: 'Del',
                              danger: true,
                              separatorBefore: true,
                              icon: <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />,
                              onSelect: () => deleteClip(clip.id),
                            },
                          ],
                        });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedClipId(clip.id);
                        }
                      }}
                      style={{
                        left: `${left}px`,
                        width: `${width}px`,
                        top: '4px',
                        height: `${visualItemHeight}px`,
                      }}
                      title={`${tm.label}: ${getClipLabel(clip)}`}
                      className={`absolute rounded-lg border px-2 flex items-center justify-between gap-1.5 cursor-grab active:cursor-grabbing text-[11px] overflow-hidden shadow-sm transition-shadow ${
                        tm.bgClass
                      } ${tm.borderClass} ${tm.colorClass} ${
                        clip.status === 'suggested' ? 'border-dashed opacity-85' : ''
                      } ${isSelected ? 'ring-2 ring-white shadow-md z-10' : ''}`}
                    >
                      {/* Narrow clips (zoomed out) are a plain block: drawing their handles and labels for
                          hundreds of captions is what made zooming slow. Zoom in to trim them. */}
                      {width >= 28 && (
                      <>
                      <div
                        onPointerDown={(e) => startClipDrag(e, clip, 'trim-start')}
                        title="Drag left edge to trim or extend overlay start"
                        className="absolute inset-y-0 left-0 w-2 cursor-ew-resize flex items-center justify-center hover:bg-black/25"
                      >
                        <span className="w-[2px] h-3 rounded-full bg-current opacity-40" />
                      </div>
                      <span className="inline-flex items-center gap-1.5 min-w-0 pl-1">
                        <tm.Icon className="w-3 h-3 shrink-0 opacity-85" aria-hidden="true" />
                        <span className="truncate font-semibold">{getClipLabel(clip)}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 shrink-0 font-mono text-[9px] opacity-80 pr-1">
                        {hasWarn && (
                          <AlertTriangle className="w-3 h-3 text-[#FFD4BD]" aria-hidden="true" />
                        )}
                        {width > 64 && durText}
                      </span>
                      <div
                        onPointerDown={(e) => startClipDrag(e, clip, 'trim-end')}
                        title="Drag right edge to trim or extend overlay end"
                        className="absolute inset-y-0 right-0 w-2 cursor-ew-resize flex items-center justify-center hover:bg-black/25"
                      >
                        <span className="w-[2px] h-3 rounded-full bg-current opacity-40" />
                      </div>
                      </>
                      )}
                    </div>
                  );
                })}

                {/* Reel Beat Sequence when Reel Mode active */}
                {editorMode === 'reel' && trIdMatchesPrimary(track.id) && reelTimelineMap
                  ? reelTimelineMap.mapped.map((m, idx) => {
                      const left = m.reelStart * pxPerSec;
                      const width = Math.max(22, m.duration * pxPerSec);
                      const isSelected = selectedVideoSegmentId === m.segment.id;
                      const transType = m.segment.transitionIn?.type ?? 'cut';
                      return (
                        <div
                          key={m.segment.id}
                          role="button"
                          tabIndex={0}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedVideoSegmentId(m.segment.id);
                            setInspectorTab('inspector');
                            onSeek(m.reelStart);
                          }}
                          style={{
                            left: `${left}px`,
                            width: `${width}px`,
                            top: '4px',
                            height: `${visualItemHeight}px`,
                          }}
                          className={`absolute rounded-lg border border-[#FF6B2B]/70 bg-[#FF6B2B]/25 text-white px-2.5 flex items-center justify-between gap-1.5 text-[11px] overflow-hidden cursor-pointer ${
                            isSelected ? 'ring-2 ring-white z-10' : ''
                          }`}
                        >
                          <div
                            onPointerDown={(e) =>
                              startReelBeatTrim(
                                e,
                                m.segment.id,
                                m.segment.sourceStart,
                                m.segment.sourceEnd,
                                'start',
                              )
                            }
                            title="Drag left edge to trim/extend Reel beat start"
                            className="absolute inset-y-0 left-0 w-2 cursor-ew-resize hover:bg-white/30"
                          />
                          <span className="truncate font-semibold pl-1">
                            #{idx + 1} {m.segment.role.toUpperCase()}
                          </span>
                          <div className="flex items-center gap-1 shrink-0 pr-1">
                            {idx > 0 && (
                              <button
                                type="button"
                                title="Cycle video transition between Reel beats"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (!activeReel) return;
                                  const nextType =
                                    VIDEO_CYCLE_PRESETS[
                                      (VIDEO_CYCLE_PRESETS.indexOf(transType) + 1) %
                                        VIDEO_CYCLE_PRESETS.length
                                    ];
                                  saveReelDraft({
                                    ...activeReel,
                                    segments: activeReel.segments.map((s) =>
                                      s.id === m.segment.id
                                        ? { ...s, transitionIn: { type: nextType, durationSec: 0.35 } }
                                        : s,
                                    ),
                                  });
                                }}
                                className="px-1.5 py-0.5 rounded bg-black/45 hover:bg-black/75 text-[9px] font-mono text-[#FFD4BD] border border-white/15"
                              >
                                {TRANSITION_LABELS[transType]}
                              </button>
                            )}
                            <span className="font-mono text-[9px] opacity-80">
                              {width > 80 && `${m.duration.toFixed(1)}s`}
                            </span>
                          </div>
                          <div
                            onPointerDown={(e) =>
                              startReelBeatTrim(
                                e,
                                m.segment.id,
                                m.segment.sourceStart,
                                m.segment.sourceEnd,
                                'end',
                              )
                            }
                            title="Drag right edge to trim/extend Reel beat end"
                            className="absolute inset-y-0 right-0 w-2 cursor-ew-resize hover:bg-white/30"
                          />
                        </div>
                      );
                    })
                  : (() => {
                      const sortedMedia = [...trackMedia].sort(
                        (a, b) => a.timelineStart - b.timelineStart,
                      );
                      const gaps = findTimelineGapsOnTrack(trackMedia, track.id, 0.15);
                      return (
                        <>
                          {gaps.map((gap) => {
                            const gapLeft = gap.start * pxPerSec;
                            const gapWidth = Math.max(14, (gap.end - gap.start) * pxPerSec);
                            return (
                              <button
                                key={`vgap-${track.id}-${gap.start}-${gap.end}`}
                                type="button"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteTimelineGap(track.id, gap.start, gap.end);
                                }}
                                style={{
                                  left: `${gapLeft}px`,
                                  width: `${gapWidth}px`,
                                  top: '10px',
                                  height: `${visualItemHeight - 12}px`,
                                }}
                                title={`Empty space (${formatTimecode(gap.duration)}) — Click to close gap & pull trailing clips + transcript forward`}
                                className="group/gap absolute z-[5] rounded border border-dashed border-[#FF8C5A]/35 bg-[#FF6B2B]/[0.05] hover:border-rose-400/80 hover:bg-rose-500/20 flex items-center justify-center text-[9px] font-mono text-[#FFD4BD]/75 hover:text-rose-100 transition-colors cursor-pointer overflow-hidden"
                              >
                                <span className="truncate px-1">
                                  {gapWidth > 76
                                    ? `Close Space (${gap.duration.toFixed(1)}s)`
                                    : gapWidth > 34
                                      ? `−${gap.duration.toFixed(1)}s`
                                      : '×'}
                                </span>
                              </button>
                            );
                          })}
                          {sortedMedia.map((mc, idx) => {
                            const dur = Math.max(0.25, mc.sourceEnd - mc.sourceStart);
                            const left = mc.timelineStart * pxPerSec;
                            const width = Math.max(18, dur * pxPerSec);
                            const isSelected =
                              selectedMediaClipId === mc.id || selectedMediaClipIds.includes(mc.id);
                            const transType = mc.transitionIn?.type ?? 'cut';
                            const Icon =
                              mc.kind === 'image'
                                ? ImageIcon
                                : mc.kind === 'subproject'
                                  ? Layers
                                  : Film;
                            const hasEmbeddedAudio =
                              (mc.kind === 'video' || mc.kind === 'subproject') &&
                              !mc.audioDetached;
                            const peaks =
                              mediaWaveforms[mc.mediaId] ??
                              (project.audio.blobRef ? waveform ?? undefined : undefined);
                            return (
                              <div
                                key={mc.id}
                                role="button"
                                tabIndex={0}
                                data-mediaclip-id={mc.id}
                                onPointerDown={(e) => startMediaClipDrag(e, mc, 'move')}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setSelectedMediaClipId(mc.id);
                                  const clickSec = clientXToTimelineSec(e.clientX);
                                  const libItem = project.mediaLibrary?.find(
                                    (m) => m.id === mc.mediaId,
                                  );
                                  setContextMenu({
                                    x: e.clientX,
                                    y: e.clientY,
                                    title: mc.name,
                                    items: [
                                      {
                                        id: 'inspect-media',
                                        label: 'Inspect Clip',
                                        onSelect: () => {
                                          setSelectedMediaClipId(mc.id);
                                          setInspectorTab('inspector');
                                        },
                                      },
                                      {
                                        id: 'split-media',
                                        label: 'Split at Cursor',
                                        shortcut: 'S',
                                        icon: <Scissors className="w-3.5 h-3.5" aria-hidden="true" />,
                                        onSelect: () => splitMediaClipAt(mc.id, clickSec),
                                      },
                                      ...(hasEmbeddedAudio
                                        ? [
                                            {
                                              id: 'detach-audio',
                                              label: 'Detach Audio Track',
                                              icon: (
                                                <Unlink2
                                                  className="w-3.5 h-3.5"
                                                  aria-hidden="true"
                                                />
                                              ),
                                              onSelect: () => detachAudioFromVideoClip(mc.id),
                                            },
                                          ]
                                        : []),
                                      ...(mc.kind === 'video' && mc.audioDetached
                                        ? [
                                            {
                                              id: 'reattach-audio',
                                              label: 'Reattach Audio',
                                              icon: (
                                                <Link2
                                                  className="w-3.5 h-3.5"
                                                  aria-hidden="true"
                                                />
                                              ),
                                              onSelect: () => reattachAudioToVideoClip(mc.id),
                                            },
                                          ]
                                        : []),
                                      ...(libItem?.transcript
                                        ? [
                                            {
                                              id: 'sync-captions-clip',
                                              label: 'Generate / Sync Captions',
                                              icon: (
                                                <Captions
                                                  className="w-3.5 h-3.5"
                                                  aria-hidden="true"
                                                />
                                              ),
                                              onSelect: () => generateCaptionsForMediaClip(mc.id),
                                            },
                                          ]
                                        : []),
                                      {
                                        id: 'mute-media',
                                        label: mc.muted ? 'Unmute Clip' : 'Mute Clip',
                                        icon: mc.muted ? (
                                          <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                                        ) : (
                                          <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                                        ),
                                        onSelect: () =>
                                          updateMediaClip(mc.id, { muted: !mc.muted }),
                                      },
                                      {
                                        id: 'delete-media-clip',
                                        label: 'Delete Clip',
                                        shortcut: 'Del',
                                        danger: true,
                                        separatorBefore: true,
                                        icon: <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />,
                                        onSelect: () => deleteMediaClip(mc.id),
                                      },
                                    ],
                                  });
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                }}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  if (mc.kind === 'subproject' && mc.subprojectId) {
                                    openSubprojectTab(mc.subprojectId);
                                  }
                                }}
                                style={{
                                  left: `${left}px`,
                                  width: `${width}px`,
                                  top: '4px',
                                  height: `${visualItemHeight}px`,
                                }}
                                title={`${mc.name} (${formatTimecode(dur)}) — Drag edges to cut/extend, drop transitions onto start/end/seam${hasEmbeddedAudio ? ', or Detach embedded audio' : ''}`}
                                className={`absolute rounded-lg border px-2 flex ${
                                  hasEmbeddedAudio
                                    ? 'flex-col justify-between py-1'
                                    : 'items-center justify-between gap-1.5'
                                } text-[11px] overflow-hidden cursor-grab active:cursor-grabbing transition-shadow ${
                                  mc.kind === 'image'
                                    ? 'border-emerald-400/60 bg-emerald-600/30 text-emerald-50'
                                    : mc.kind === 'subproject'
                                      ? 'border-indigo-400/70 bg-indigo-500/25 text-indigo-50'
                                      : 'border-[#FF6B2B]/65 bg-[#FF6B2B]/22 text-[#FFF1EB]'
                                } ${isSelected ? 'ring-2 ring-white z-10' : ''}`}
                              >
                                <div
                                  onPointerDown={(e) => startMediaClipDrag(e, mc, 'trim-start')}
                                  title="Drag left edge right to cut, or left to extend earlier footage"
                                  className="absolute inset-y-0 left-0 w-2.5 cursor-ew-resize flex items-center justify-center hover:bg-white/30 rounded-l z-20"
                                />
                                <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
                                  <span className="inline-flex items-center gap-1.5 min-w-0 pl-1.5">
                                    <Icon className="w-3 h-3 shrink-0 text-[#FF8C5A]" aria-hidden="true" />
                                    <span className="truncate font-semibold">{mc.name}</span>
                                  </span>
                                  <div className="flex items-center gap-1 shrink-0 pr-1.5">
                                    {hasEmbeddedAudio && width > 84 && (
                                      <button
                                        type="button"
                                        title="Detach embedded audio to its own Audio track"
                                        onPointerDown={(e) => e.stopPropagation()}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          detachAudioFromVideoClip(mc.id);
                                        }}
                                        className="px-1.5 py-0.5 rounded bg-sky-500/25 hover:bg-sky-500/45 text-[9px] font-medium text-sky-100 border border-sky-300/35"
                                      >
                                        Detach
                                      </button>
                                    )}
                                    {mc.kind === 'video' && mc.audioDetached && width > 84 && (
                                      <button
                                        type="button"
                                        title="Reattach or recover embedded audio back into this video clip"
                                        onPointerDown={(e) => e.stopPropagation()}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          reattachAudioToVideoClip(mc.id);
                                        }}
                                        className="px-1.5 py-0.5 rounded bg-emerald-500/25 hover:bg-emerald-500/45 text-[9px] font-medium text-emerald-100 border border-emerald-300/40"
                                      >
                                        Reattach
                                      </button>
                                    )}
                                    {idx > 0 && transType === 'cut' && (
                                      <button
                                        type="button"
                                        title="Add cut/seam transition"
                                        onPointerDown={(e) => e.stopPropagation()}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          updateMediaClip(mc.id, {
                                            transitionIn: {
                                              type: 'crossfade',
                                              durationSec: 0.45,
                                            },
                                          });
                                        }}
                                        className="px-1.5 py-0.5 rounded bg-black/45 hover:bg-black/75 text-[9px] font-mono text-[#FFD4BD] border border-white/15"
                                      >
                                        Cut
                                      </button>
                                    )}
                                    <span className="font-mono text-[9px] opacity-80">
                                      {width > 88 && formatTimecode(dur)}
                                    </span>
                                  </div>
                                </div>
                                {hasEmbeddedAudio && (
                                  <div className="w-full h-4 rounded bg-sky-950/50 border border-sky-400/25 overflow-hidden px-0.5 pointer-events-none">
                                    <AudioClipWaveform
                                      peaks={peaks}
                                      sourceStart={mc.sourceStart}
                                      sourceEnd={mc.sourceEnd}
                                      widthPx={Math.max(10, width - 18)}
                                      visibleFromPx={viewWin.start * pxPerSec - left}
                                      visibleToPx={viewWin.end * pxPerSec - left}
                                      heightPx={15}
                                      color={track.hidden ? '#64748B' : '#38BDF8'}
                                    />
                                  </div>
                                )}
                                <div
                                  onPointerDown={(e) => startMediaClipDrag(e, mc, 'trim-end')}
                                  title="Drag right edge left to cut, or right to extend later footage"
                                  className="absolute inset-y-0 right-0 w-2.5 cursor-ew-resize flex items-center justify-center hover:bg-white/30 rounded-r z-20"
                                />
                              </div>
                            );
                          })}

                          {/* Draggable Video Transition Overlay Pills (In / Seam / Out) */}
                          {sortedMedia.map((mc, idx) => {
                            const prev = idx > 0 ? sortedMedia[idx - 1] : null;
                            const touchesPrev =
                              prev !== null &&
                              Math.abs(mc.timelineStart - getMediaClipEnd(prev)) < 0.12;
                            const tIn = mc.transitionIn;
                            const tOut = mc.transitionOut;
                            const mcEnd = getMediaClipEnd(mc);
                            const inPx = tIn
                              ? Math.max(24, (tIn.durationSec || 0.4) * pxPerSec)
                              : 0;
                            const outPx = tOut
                              ? Math.max(24, (tOut.durationSec || 0.4) * pxPerSec)
                              : 0;
                            return (
                              <div key={`vtrans-${mc.id}`}>
                                {tIn && tIn.type !== 'cut' && (
                                  <div
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedMediaClipId(mc.id);
                                      setInspectorTab('inspector');
                                    }}
                                    style={{
                                      left: `${
                                        touchesPrev
                                          ? mc.timelineStart * pxPerSec - inPx / 2
                                          : mc.timelineStart * pxPerSec
                                      }px`,
                                      width: `${inPx}px`,
                                      top: '3px',
                                      height: `${visualItemHeight + 2}px`,
                                    }}
                                    title={`${touchesPrev ? 'Seam' : 'In'} Transition: ${TRANSITION_LABELS[tIn.type]}`}
                                    className="absolute z-20 rounded-md border border-[#FFD4BD] bg-[#FF6B2B]/80 text-[#09090B] px-1 flex items-center justify-between gap-0.5 text-[9px] font-bold shadow cursor-pointer"
                                  >
                                    <span className="truncate">
                                      {touchesPrev ? '⇄' : 'IN:'} {TRANSITION_LABELS[tIn.type]}
                                    </span>
                                    <button
                                      type="button"
                                      aria-label="Remove In transition"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        updateMediaClip(mc.id, { transitionIn: undefined });
                                      }}
                                      className="hover:bg-black/20 rounded px-0.5"
                                    >
                                      ×
                                    </button>
                                  </div>
                                )}
                                {tOut && tOut.type !== 'cut' && (
                                  <div
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedMediaClipId(mc.id);
                                      setInspectorTab('inspector');
                                    }}
                                    style={{
                                      left: `${mcEnd * pxPerSec - outPx}px`,
                                      width: `${outPx}px`,
                                      top: '3px',
                                      height: `${visualItemHeight + 2}px`,
                                    }}
                                    title={`Out Transition: ${TRANSITION_LABELS[tOut.type]}`}
                                    className="absolute z-20 rounded-md border border-[#FFD4BD] bg-[#FF6B2B]/80 text-[#09090B] px-1 flex items-center justify-between gap-0.5 text-[9px] font-bold shadow cursor-pointer"
                                  >
                                    <span className="truncate">
                                      OUT: {TRANSITION_LABELS[tOut.type]}
                                    </span>
                                    <button
                                      type="button"
                                      aria-label="Remove Out transition"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        updateMediaClip(mc.id, { transitionOut: undefined });
                                      }}
                                      className="hover:bg-black/20 rounded px-0.5"
                                    >
                                      ×
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </>
                      );
                    })()}
              </div>
            ),
          )}

          {/* All Audio Tracks */}
          {audioTrackLayouts.map(({ track, trackMedia, showCutsSubrow }, aIdx) => (
            <div
              key={`lane-a-${track.id}`}
              data-track-drop-id={track.id}
              data-track-drop-kind="audio"
              onDragOver={(e) => {
                const isMedia = e.dataTransfer.types.includes('application/x-sermoncutter-media');
                const isTrans = e.dataTransfer.types.includes(DND_TRANSITION_MIME);
                if (isMedia || isTrans) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                  const rawSec = clientXToTimelineSec(e.clientX);
                  const hit = isMedia ? snapTimeWithGuide(rawSec) : { snapped: rawSec, guideSec: null };
                  setSnapGuideSec(hit.guideSec);
                  setDropTarget({
                    trackId: track.id,
                    sec: hit.snapped,
                    kind: isMedia ? 'media' : 'transition',
                  });
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  setSnapGuideSec(null);
                  setDropTarget((prev) => (prev?.trackId === track.id ? null : prev));
                }
              }}
              onDrop={(e) => {
                setSnapGuideSec(null);
                handleTrackDrop(e, track.id);
              }}
              className={`border-b border-white/[0.06] relative transition-colors ${
                dropTarget?.trackId === track.id
                  ? 'bg-[#FF6B2B]/15 ring-1 ring-inset ring-[#FF6B2B]'
                  : dragTargetTrackId === track.id
                    ? 'bg-sky-500/12 ring-1 ring-inset ring-sky-400/75'
                    : track.muted
                      ? 'opacity-45'
                      : ''
              }`}
            >
              {dropTarget?.trackId === track.id && (
                <div
                  style={{ left: `${dropTarget.sec * pxPerSec}px` }}
                  className="pointer-events-none absolute top-0 bottom-0 z-40 border-l-2 border-[#FF6B2B]"
                >
                  <span className="ml-1 mt-1 inline-block rounded bg-[#FF6B2B] px-1.5 py-0.5 text-[9px] font-mono font-bold text-[#09090B] shadow">
                    {dropTarget.kind === 'media' ? 'Place' : 'FX'} @ {formatTimecode(dropTarget.sec)}
                  </span>
                </div>
              )}
              <div
                onPointerDown={aIdx === 0 ? handleWaveformPointerDown : (e) => startPlayheadScrub(e)}
                className={`h-14 relative overflow-hidden ${
                  cutBrushActive && aIdx === 0
                    ? 'cursor-crosshair'
                    : isScrubbingPlayhead
                      ? 'cursor-grabbing'
                      : 'cursor-pointer'
                }`}
              >
                {mediaClips.length === 0 && aIdx === 0 && (
                  <canvas
                    ref={waveCanvasRef}
                    style={{ width: `${Math.min(16384, timelineWidth)}px`, height: '56px' }}
                    className="block"
                  />
                )}

                {(() => {
                  const sortedAudio = [...trackMedia].sort(
                    (a, b) => a.timelineStart - b.timelineStart,
                  );
                  const audioGaps = findTimelineGapsOnTrack(trackMedia, track.id, 0.15);
                  return (
                    <>
                      {audioGaps.map((gap) => {
                        const gapLeft = gap.start * pxPerSec;
                        const gapWidth = Math.max(14, (gap.end - gap.start) * pxPerSec);
                        return (
                          <button
                            key={`agap-${track.id}-${gap.start}-${gap.end}`}
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteTimelineGap(track.id, gap.start, gap.end);
                            }}
                            style={{ left: `${gapLeft}px`, width: `${gapWidth}px` }}
                            title={`Empty space (${formatTimecode(gap.duration)}) — Click to close gap & sync transcript`}
                            className="group/gap absolute top-3 bottom-3 z-[5] rounded border border-dashed border-sky-300/30 bg-sky-400/[0.04] hover:border-rose-400/80 hover:bg-rose-500/20 flex items-center justify-center text-[9px] font-mono text-sky-200/75 hover:text-rose-100 transition-colors cursor-pointer overflow-hidden"
                          >
                            <span className="truncate px-1">
                              {gapWidth > 72
                                ? `Close Space (${gap.duration.toFixed(1)}s)`
                                : gapWidth > 32
                                  ? `−${gap.duration.toFixed(1)}s`
                                  : '×'}
                            </span>
                          </button>
                        );
                      })}
                      {sortedAudio.map((mc, mIdx) => {
                        const dur = Math.max(0.25, mc.sourceEnd - mc.sourceStart);
                        const left = mc.timelineStart * pxPerSec;
                        const width = Math.max(16, dur * pxPerSec);
                        const isSelected =
                          selectedMediaClipId === mc.id || selectedMediaClipIds.includes(mc.id);
                        const peaks = mediaWaveforms[mc.mediaId] ?? (mIdx === 0 ? waveform : undefined);
                        return (
                          <div
                            key={mc.id}
                            role="button"
                            tabIndex={0}
                            data-mediaclip-id={mc.id}
                            onPointerDown={(e) => {
                              if (cutBrushActive && aIdx === 0) return;
                              startMediaClipDrag(e, mc, 'move');
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setSelectedMediaClipId(mc.id);
                              const clickSec = clientXToTimelineSec(e.clientX);
                              const libItem = project.mediaLibrary?.find(
                                (m) => m.id === mc.mediaId,
                              );
                              setContextMenu({
                                x: e.clientX,
                                y: e.clientY,
                                title: mc.name,
                                items: [
                                  {
                                    id: 'inspect-audio',
                                    label: 'Inspect Audio Clip',
                                    onSelect: () => {
                                      setSelectedMediaClipId(mc.id);
                                      setInspectorTab('inspector');
                                    },
                                  },
                                  {
                                    id: 'split-audio',
                                    label: 'Split at Cursor',
                                    shortcut: 'S',
                                    icon: <Scissors className="w-3.5 h-3.5" aria-hidden="true" />,
                                    onSelect: () => splitMediaClipAt(mc.id, clickSec),
                                  },
                                  ...(libItem?.transcript
                                    ? [
                                        {
                                          id: 'captions-audio',
                                          label: 'Generate / Sync Captions',
                                          icon: (
                                            <Captions
                                              className="w-3.5 h-3.5"
                                              aria-hidden="true"
                                            />
                                          ),
                                          onSelect: () => generateCaptionsForMediaClip(mc.id),
                                        },
                                      ]
                                    : []),
                                  {
                                    id: 'mute-audio',
                                    label: mc.muted ? 'Unmute Audio' : 'Mute Audio',
                                    icon: mc.muted ? (
                                      <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    ) : (
                                      <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                                    ),
                                    onSelect: () => updateMediaClip(mc.id, { muted: !mc.muted }),
                                  },
                                  {
                                    id: 'delete-audio',
                                    label: 'Delete Audio Clip',
                                    shortcut: 'Del',
                                    danger: true,
                                    separatorBefore: true,
                                    icon: <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />,
                                    onSelect: () => deleteMediaClip(mc.id),
                                  },
                                ],
                              });
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                            }}
                            style={{ left: `${left}px`, width: `${width}px` }}
                            title={`${mc.name} (${formatTimecode(dur)}) — Drag edges to cut/extend, or drop Audio transitions onto start/end/seam`}
                            className={`absolute top-1 bottom-1 rounded-lg border overflow-hidden cursor-grab active:cursor-grabbing ${
                              isSelected
                                ? 'border-[#FF6B2B] bg-sky-950/55 ring-2 ring-[#FF6B2B] z-10'
                                : 'border-sky-400/45 bg-sky-950/35 hover:border-sky-300/70'
                            }`}
                          >
                            <AudioClipWaveform
                              peaks={peaks}
                              sourceStart={mc.sourceStart}
                              sourceEnd={mc.sourceEnd}
                              widthPx={width}
                              visibleFromPx={viewWin.start * pxPerSec - left}
                              visibleToPx={viewWin.end * pxPerSec - left}
                              heightPx={44}
                              color={track.muted ? '#64748B' : '#38BDF8'}
                            />
                            <div className="absolute top-0.5 left-2.5 right-2.5 flex items-center justify-between gap-1 text-[9px] font-mono text-sky-100">
                              <span className="truncate drop-shadow pointer-events-none">{mc.name}</span>
                              {mediaClips.some(
                                (v) =>
                                  v.kind === 'video' &&
                                  v.audioDetached &&
                                  (v.id === mc.detachedFromClipId ||
                                    (v.mediaId === mc.mediaId &&
                                      Math.abs(v.sourceStart - mc.sourceStart) < 0.25 &&
                                      Math.abs(v.sourceEnd - mc.sourceEnd) < 0.25)),
                              ) && (
                                <button
                                  type="button"
                                  title="Reattach this audio back into its video clip"
                                  onPointerDown={(e) => e.stopPropagation()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    reattachAudioToVideoClip(mc.id);
                                  }}
                                  className="shrink-0 px-1.5 py-0.5 rounded bg-sky-500/35 hover:bg-sky-400/55 text-[8.5px] font-sans font-semibold text-white border border-sky-200/40 cursor-pointer"
                                >
                                  Reattach
                                </button>
                              )}
                            </div>
                            <div
                              onPointerDown={(e) => {
                                if (cutBrushActive && aIdx === 0) return;
                                startMediaClipDrag(e, mc, 'trim-start');
                              }}
                              title="Drag left edge right to cut, or left to extend earlier audio"
                              className="absolute inset-y-0 left-0 w-2.5 cursor-ew-resize hover:bg-[#FF6B2B]/45 flex items-center justify-center"
                            >
                              <span className="w-[2px] h-4 rounded-full bg-white/60" />
                            </div>
                            <div
                              onPointerDown={(e) => {
                                if (cutBrushActive && aIdx === 0) return;
                                startMediaClipDrag(e, mc, 'trim-end');
                              }}
                              title="Drag right edge left to cut, or right to extend later audio"
                              className="absolute inset-y-0 right-0 w-2.5 cursor-ew-resize hover:bg-[#FF6B2B]/45 flex items-center justify-center"
                            >
                              <span className="w-[2px] h-4 rounded-full bg-white/60" />
                            </div>
                          </div>
                        );
                      })}

                      {/* Draggable Audio Transition Overlay Pills (In / Seam / Out) */}
                      {sortedAudio.map((mc, mIdx) => {
                        const prev = mIdx > 0 ? sortedAudio[mIdx - 1] : null;
                        const touchesPrev =
                          prev !== null &&
                          Math.abs(mc.timelineStart - getMediaClipEnd(prev)) < 0.12;
                        const aIn = mc.audioTransitionIn;
                        const aOut = mc.audioTransitionOut;
                        const mcEnd = getMediaClipEnd(mc);
                        const inPx = aIn
                          ? Math.max(24, (aIn.durationSec || 0.35) * pxPerSec)
                          : 0;
                        const outPx = aOut
                          ? Math.max(24, (aOut.durationSec || 0.35) * pxPerSec)
                          : 0;
                        return (
                          <div key={`atrans-${mc.id}`}>
                            {aIn && aIn.type !== 'none' && (
                              <div
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedMediaClipId(mc.id);
                                  setInspectorTab('inspector');
                                }}
                                style={{
                                  left: `${
                                    touchesPrev
                                      ? mc.timelineStart * pxPerSec - inPx / 2
                                      : mc.timelineStart * pxPerSec
                                  }px`,
                                  width: `${inPx}px`,
                                }}
                                title={`${touchesPrev ? 'Audio Seam' : 'Audio In'}: ${AUDIO_TRANSITION_LABELS[aIn.type]}`}
                                className="absolute top-1 bottom-1 z-20 rounded-md border border-sky-200 bg-sky-400/85 text-[#09090B] px-1 flex items-center justify-between gap-0.5 text-[9px] font-bold shadow cursor-pointer"
                              >
                                <span className="truncate">
                                  {touchesPrev ? '⇄' : 'IN:'} {AUDIO_TRANSITION_LABELS[aIn.type]}
                                </span>
                                <button
                                  type="button"
                                  aria-label="Remove Audio In transition"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    updateMediaClip(mc.id, { audioTransitionIn: undefined });
                                  }}
                                  className="hover:bg-black/20 rounded px-0.5"
                                >
                                  ×
                                </button>
                              </div>
                            )}
                            {aOut && aOut.type !== 'none' && (
                              <div
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedMediaClipId(mc.id);
                                  setInspectorTab('inspector');
                                }}
                                style={{
                                  left: `${mcEnd * pxPerSec - outPx}px`,
                                  width: `${outPx}px`,
                                }}
                                title={`Audio Out: ${AUDIO_TRANSITION_LABELS[aOut.type]}`}
                                className="absolute top-1 bottom-1 z-20 rounded-md border border-sky-200 bg-sky-400/85 text-[#09090B] px-1 flex items-center justify-between gap-0.5 text-[9px] font-bold shadow cursor-pointer"
                              >
                                <span className="truncate">
                                  OUT: {AUDIO_TRANSITION_LABELS[aOut.type]}
                                </span>
                                <button
                                  type="button"
                                  aria-label="Remove Audio Out transition"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    updateMediaClip(mc.id, { audioTransitionOut: undefined });
                                  }}
                                  className="hover:bg-black/20 rounded px-0.5"
                                >
                                  ×
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </>
                  );
                })()}

                {aIdx === 0 && cutDraftSpan && (
                  <div
                    style={{
                      left: `${cutDraftSpan.startSec * pxPerSec}px`,
                      width: `${Math.max(4, (cutDraftSpan.endSec - cutDraftSpan.startSec) * pxPerSec)}px`,
                    }}
                    className="absolute inset-y-0 bg-rose-500/45 border-x-2 border-rose-300 pointer-events-none z-20 flex items-center justify-center"
                  >
                    <span className="rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] text-rose-100 whitespace-nowrap">
                      −{(cutDraftSpan.endSec - cutDraftSpan.startSec).toFixed(1)}s
                    </span>
                  </div>
                )}

                {aIdx === 0 && project.clipRange.start > 0 && (
                  <div
                    style={{ width: `${project.clipRange.start * pxPerSec}px` }}
                    className="absolute inset-y-0 left-0 bg-black/60 pointer-events-none border-r-2 border-teal-400/70"
                  />
                )}
                {aIdx === 0 && project.clipRange.end > 0 && project.clipRange.end < totalDuration && (
                  <div
                    style={{
                      left: `${project.clipRange.end * pxPerSec}px`,
                      right: 0,
                    }}
                    className="absolute inset-y-0 bg-black/60 pointer-events-none border-l-2 border-teal-400/70"
                  />
                )}

                {aIdx === 0 &&
                  project.cuts
                    .filter((c) => c.applied || c.status === 'suggested')
                    .map((cut) => (
                      <div
                        key={`wf-cut-${cut.id}`}
                        style={{
                          left: `${cut.start * pxPerSec}px`,
                          width: `${Math.max(3, (cut.end - cut.start) * pxPerSec)}px`,
                        }}
                        className={`absolute inset-y-0 pointer-events-none ${
                          cut.applied
                            ? 'bg-rose-500/40 border-x border-rose-400'
                            : 'bg-[#FF6B2B]/18 border-x border-dashed border-[#FF6B2B]/65'
                        }`}
                      />
                    ))}
              </div>

              {showCutsSubrow && (
                <div
                  onClick={handleTimelineBackgroundClick}
                  className="h-7 border-t border-white/[0.04] relative bg-rose-950/10 cursor-pointer"
                >
                  {project.cuts
                    .filter(
                      (cut) =>
                        inView(cut.start, cut.end) ||
                        cut.id === selectedCutId ||
                        draggingCut?.id === cut.id,
                    )
                    .map((cut) => {
                    const liveStart =
                      draggingCut?.id === cut.id ? draggingCut.start : cut.start;
                    const liveEnd =
                      draggingCut?.id === cut.id ? draggingCut.end : cut.end;
                    const left = liveStart * pxPerSec;
                    const width = Math.max(12, (liveEnd - liveStart) * pxPerSec);
                    const selected = selectedCutId === cut.id;
                    return (
                      <div
                        key={cut.id}
                        role="button"
                        tabIndex={0}
                        data-cut-id={cut.id}
                        onPointerDown={(e) => startCutDrag(e, cut, 'move')}
                        onClick={() => {
                          if (cutDragMovedRef.current) {
                            cutDragMovedRef.current = false;
                            return;
                          }
                          setSelectedCutId(cut.id);
                          onSeek(cut.start);
                        }}
                        style={{ left: `${left}px`, width: `${width}px` }}
                        title={`${cut.risk.toUpperCase()}: ${cut.words}`}
                        className={`absolute top-1 bottom-1 rounded text-[9px] font-medium px-2 flex items-center cursor-grab active:cursor-grabbing truncate text-left ${
                          cut.applied
                            ? 'bg-rose-500/60 border border-rose-400 text-white'
                            : cut.status === 'rejected'
                              ? 'bg-white/5 border border-white/10 text-white/30 line-through'
                              : 'bg-rose-500/25 border border-dashed border-rose-400/70 text-rose-100'
                        } ${selected ? 'ring-2 ring-white z-10' : ''}`}
                      >
                        <div
                          onPointerDown={(e) => startCutDrag(e, cut, 'trim-start')}
                          className="absolute inset-y-0 left-0 w-2 cursor-ew-resize hover:bg-white/60 rounded-l"
                        />
                        <span className="truncate pointer-events-none">{cut.words}</span>
                        <div
                          onPointerDown={(e) => startCutDrag(e, cut, 'trim-end')}
                          className="absolute inset-y-0 right-0 w-2 cursor-ew-resize hover:bg-white/60 rounded-r"
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))}

          {/* Snap Vertical Guide Line */}
          {snapGuideSec !== null && snappingEnabled && (
            <div
              aria-hidden="true"
              style={{ left: `${snapGuideSec * pxPerSec}px` }}
              className="pointer-events-none absolute top-0 bottom-0 left-0 w-0 border-l-2 border-dashed border-amber-300/95 z-35 shadow-[0_0_8px_rgba(252,211,77,0.65)]"
            >
              <span className="absolute top-6 left-1.5 rounded bg-amber-300 px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#09090B] shadow whitespace-nowrap">
                SNAP {formatTimecode(snapGuideSec, true)}
              </span>
            </div>
          )}

          {/* Clip range In / Out markers; everything outside the range is greyed out */}
          {editorMode !== 'reel' && project.clipRange.end > project.clipRange.start + 0.1 && (() => {
            const inPx = project.clipRange.start * pxPerSec;
            const outPx = Math.min(timelineWidth, project.clipRange.end * pxPerSec);
            const shade =
              'pointer-events-none absolute top-0 bottom-0 z-20 bg-[#09090B]/60 backdrop-grayscale';
            return (
              <>
                {inPx > 0.5 && (
                  <div aria-hidden="true" data-testid="range-shade-in" className={`${shade} left-0`} style={{ width: `${inPx}px` }} />
                )}
                {outPx < timelineWidth - 0.5 && (
                  <div aria-hidden="true" data-testid="range-shade-out" className={`${shade} right-0`} style={{ left: `${outPx}px` }} />
                )}
                <div
                  data-range-marker="in"
                  style={{ left: `${inPx}px` }}
                  className="pointer-events-none absolute top-0 bottom-0 z-[32] w-0 border-l-2 border-[#22D3EE]"
                >
                  <span
                    role="slider"
                    tabIndex={-1}
                    aria-label="In point (drag to move)"
                    aria-valuetext={formatTimecode(project.clipRange.start)}
                    aria-valuenow={project.clipRange.start}
                    title="Drag to move the In point"
                    onPointerDown={(e) => startRangeMarkerDrag(e, 'in')}
                    onClick={(e) => e.stopPropagation()}
                    className="pointer-events-auto cursor-ew-resize absolute top-0 left-0 inline-flex items-center gap-0.5 rounded-r-md bg-[#22D3EE] hover:bg-[#67E8F9] pl-1 pr-1.5 h-[18px] font-mono text-[9.5px] font-bold text-[#06232A] whitespace-nowrap shadow touch-none"
                  >
                    IN {formatTimecode(project.clipRange.start)}
                  </span>
                </div>
                <div
                  data-range-marker="out"
                  style={{ left: `${outPx}px` }}
                  className="pointer-events-none absolute top-0 bottom-0 z-[32] w-0 border-l-2 border-[#22D3EE] -ml-[2px]"
                >
                  <span
                    role="slider"
                    tabIndex={-1}
                    aria-label="Out point (drag to move)"
                    aria-valuetext={formatTimecode(project.clipRange.end)}
                    aria-valuenow={project.clipRange.end}
                    title="Drag to move the Out point"
                    onPointerDown={(e) => startRangeMarkerDrag(e, 'out')}
                    onClick={(e) => e.stopPropagation()}
                    className="pointer-events-auto cursor-ew-resize absolute top-0 right-0 inline-flex items-center gap-0.5 rounded-l-md bg-[#22D3EE] hover:bg-[#67E8F9] pl-1.5 pr-1 h-[18px] font-mono text-[9.5px] font-bold text-[#06232A] whitespace-nowrap shadow touch-none"
                  >
                    OUT {formatTimecode(project.clipRange.end)}
                  </span>
                </div>
              </>
            );
          })()}

          {/* Dashed Pointer Skim Line (P) */}
          <div
            ref={skimLineRef}
            aria-hidden="true"
            style={{ display: 'none' }}
            className="absolute top-0 bottom-0 left-0 w-0 border-l-2 border-dashed border-[#FF8C5A]/95 pointer-events-none z-25"
          >
            <span
              ref={skimBadgeRef}
              className="absolute top-0.5 left-1.5 rounded bg-[#FF6B2B] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#09090B] shadow whitespace-nowrap"
            />
          </div>

          {/* Draggable Orange Playhead Needle */}
          <div
            style={{ transform: `translateX(${needleSec * pxPerSec}px)` }}
            className="absolute top-0 bottom-0 left-0 w-0 z-30"
          >
            <button
              type="button"
              aria-label="Playhead handle"
              data-dragging={isScrubbingPlayhead ? 'true' : 'false'}
              onPointerDown={(e) => startPlayheadScrub(e)}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  e.stopPropagation();
                  // Same steps as the global arrows: one frame, Shift = frames set in Settings
                  const next = nudgedTime(
                    useProjectStore.getState().playheadSec,
                    e.key === 'ArrowRight' ? 1 : -1,
                    e.shiftKey ? loadNudgePrefs().shiftFrames : 1,
                    nudgeFps(),
                    totalDuration,
                  );
                  onSeek(next);
                  setScrubAnnouncement(`Playhead at ${formatTimecode(next, true)}`);
                }
              }}
              className="sc-playhead-handle group absolute -top-0.5 -left-3.5 w-7 h-7 flex items-start justify-center focus-visible:outline-2 focus-visible:outline-[#FF6B2B]"
            >
              <span className="mt-0.5 w-3 h-4 rounded-full bg-[#FF6B2B] border border-[#FFD4BD] shadow-[0_0_8px_rgba(255,107,43,0.75)] group-hover:scale-110 transition-transform" />
            </button>
            <div
              aria-hidden="true"
              data-dragging={isScrubbingPlayhead ? 'true' : 'false'}
              onPointerDown={(e) => startPlayheadScrub(e)}
              className="sc-playhead-handle absolute top-6 bottom-0 -left-1.5 w-3 flex justify-center"
            >
              <span className="w-[2px] h-full bg-[#FF6B2B] shadow-[0_0_8px_rgba(255,107,43,0.75)]" />
            </div>
          </div>
        </div>
      </div>
      )}

      <span className="sr-only" role="status" aria-live="polite">
        {scrubAnnouncement}
      </span>
      <ContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
    </section>
  );
}

/** Mark In: an opening bracket with an arrow pointing into the range. */
function MarkInIcon() {
  return (
    <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 2.5H3.5v11H6" />
      <path d="M7.5 8h6M11 5.5 13.5 8 11 10.5" />
    </svg>
  );
}

/** Mark Out: a closing bracket with an arrow arriving at it. */
function MarkOutIcon() {
  return (
    <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 2.5h2.5v11H10" />
      <path d="M2.5 8h6M6 5.5 8.5 8 6 10.5" />
    </svg>
  );
}

function trIdMatchesPrimary(trackId: string): boolean {
  return trackId === 'v1';
}
