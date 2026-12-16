import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Diamond,
  Hand,
  Move,
  Pause,
  Play,
  RotateCcw,
  ScanFace,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AspectRatio, Project, ReelSegment } from '../types/project';
import {
  ASPECT_RATIO_OPTIONS,
  resolveAspectDimensions,
} from '../lib/aspect';
import { computePlaybackGainAndSkipTarget, decodeAudioRangeForExport } from '../lib/audioEngine';
import { upsertKeyframe } from '../lib/keyframes';
import { Mp3PlaybackController } from '../lib/mp3PlaybackEngine';
import { findActiveTranscriptWordIndex } from '../lib/srtParser';
import { buildEffectiveTimelineTranscript } from '../lib/timelineTranscript';
import {
  formatTimecode,
  getEditedDuration,
  sourceToEditedTime,
} from '../lib/timeMap';
import {
  getBaseMediaDuration,
  getNormalizedSourceClips,
  hasCustomMultiTrackMediaClips,
  hasCustomSourceVideoSequence,
  mapSourceClipsToTimeline,
  outputSecToSourceClip,
} from '../lib/videoTimeline';
import { loadMediaBlob } from '../lib/storage';
import { mixTimelineAudioTracksToPcm } from '../export/multiTrackAudio';
import { audioEffectClips } from '../lib/audioEffects';
import {
  findActiveCutAt,
  getTimelinePlaybackEnd,
  getTimelinePlaybackRanges,
} from '../export/timelineCutMap';
import {
  buildReelTimelineMap,
  reelTimeToSourceTime,
  renderReelFrame,
  spliceOrderedSegmentsFromPcm,
} from '../export/reelExporter';
import { ensureFontsLoaded } from '../render/fontLoader';
import {
  syncBackgroundVideoElements,
  syncLiveVideoElement,
  syncMultiTrackVideoElements,
  useResolvedMediaAssets,
} from '../render/mediaCache';
import {
  getActivePreviewElements,
  hitTestPreviewElement,
  type PreviewElementBox,
} from '../render/previewElements';
import { renderFrame } from '../render/renderFrame';
import { renderSegmentTransition } from '../render/transitions';
import { useProjectStore } from '../store/useProjectStore';
import { getMediaClipEnd } from '../lib/videoTimeline';
import { subscribeMaskCacheReady } from '../vision/maskCache';
import { createDefaultMaskConfig } from '../vision/trackingMath';
import { ensurePersonMatteAsync } from '../vision/personSegmentation';
import { ensureHumanSourceMatteAsync } from '../vision/humanSourceMatte';
import { getClipSourceTimeAt } from '../vision/personMatteCache';
import { usePreviewVisionInteraction } from './PreviewVisionOverlay';
import { ContextMenu, type ContextMenuState } from './ContextMenu';

interface PreviewStageProps {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  onSeek: (sourceSec: number) => void;
  onTogglePlay: () => void;
}

function buildMultiTrackAudioSig(p: Project): string {
  const clipsPart = (p.mediaClips ?? [])
    .filter(
      (c) =>
        c.kind === 'audio' ||
        ((c.kind === 'video' || c.kind === 'subproject') && !c.audioDetached),
    )
    .map(
      (c) =>
        `${c.id}:${c.trackId}:${c.mediaId}:${c.timelineStart.toFixed(3)}:${c.sourceStart.toFixed(3)}:${c.sourceEnd.toFixed(3)}:${c.gain ?? 1}:${c.speed ?? 1}:${Boolean(c.muted)}:${Boolean(c.audioDetached)}:${c.audioTransitionIn?.type ?? ''}:${c.audioTransitionIn?.durationSec ?? ''}:${c.audioTransitionOut?.type ?? ''}:${JSON.stringify(c.keyframes?.volume ?? [])}:${JSON.stringify(c.keyframes?.speed ?? [])}`,
    )
    .join('|');
  const tracksPart = (p.tracks ?? [])
    .map((t) => `${t.id}:${Boolean(t.muted)}:${Boolean(t.solo)}:${t.volume ?? 1}`)
    .join('|');
  // Audio effect clips change the mix too
  const effectsPart = audioEffectClips(p)
    .map(({ clip, data }) => `${clip.id}:${clip.start}:${clip.end}:${data.intensity}:${data.fadeInSec}:${data.fadeOutSec}:${JSON.stringify(data.spec.chain)}`)
    .join('|');
  return `${clipsPart}#${tracksPart}#${effectsPart}`;
}

export function PreviewStage({
  audioRef,
  onSeek,
  onTogglePlay,
}: PreviewStageProps) {
  const project = useProjectStore((s) => s.project);
  const mediaObjectUrls = useProjectStore((s) => s.mediaObjectUrls);
  const audioObjectUrl = useProjectStore((s) => s.audioObjectUrl);
  const audioBlob = useProjectStore((s) => s.audioBlob);
  const playheadSec = useProjectStore((s) => s.playheadSec);
  const seekNonce = useProjectStore((s) => s.seekNonce);
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const playbackRate = useProjectStore((s) => s.playbackRate);
  const viewMode = useProjectStore((s) => s.viewMode);
  const editorMode = useProjectStore((s) => s.editorMode);
  const activeReelId = useProjectStore((s) => s.activeReelId);
  const aspectRatio = useProjectStore((s) => s.aspectRatio);
  const customAspectSize = useProjectStore((s) => s.customAspectSize);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const selectedMediaClipId = useProjectStore((s) => s.selectedMediaClipId);
  const maskCacheVersion = useProjectStore((s) => s.maskCacheVersion);
  const setIsPlaying = useProjectStore((s) => s.setIsPlaying);
  const setPlaybackRate = useProjectStore((s) => s.setPlaybackRate);
  const setAspectRatio = useProjectStore((s) => s.setAspectRatio);
  const setCustomAspectSize = useProjectStore((s) => s.setCustomAspectSize);
  const setSelectedClipId = useProjectStore((s) => s.setSelectedClipId);
  const setSelectedMediaClipId = useProjectStore((s) => s.setSelectedMediaClipId);
  const setInspectorTab = useProjectStore((s) => s.setInspectorTab);
  const updateClip = useProjectStore((s) => s.updateClip);
  const updateMediaClip = useProjectStore((s) => s.updateMediaClip);
  const [showGizmos, setShowGizmos] = useState(true);
  const [gizmoTip, setGizmoTip] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const gizmoSvgRef = useRef<SVGSVGElement>(null);

  const activeReel =
    project.reelDrafts?.find((r) => r.id === activeReelId) ??
    project.reelDrafts?.[0] ??
    null;
  const multiTrackActive =
    editorMode !== 'reel' && hasCustomMultiTrackMediaClips(project);
  const customSeqActive =
    editorMode === 'reel' ||
    multiTrackActive ||
    hasCustomSourceVideoSequence(project);

  const sequenceInfo = (() => {
    if (editorMode === 'reel' && activeReel) {
      const m = buildReelTimelineMap(activeReel.segments);
      return { totalDuration: m.totalDuration, segments: activeReel.segments };
    }
    if (hasCustomSourceVideoSequence(project)) {
      const srcClips = getNormalizedSourceClips(project);
      const m = mapSourceClipsToTimeline(srcClips);
      const segs: ReelSegment[] = srcClips.map((c) => ({
        id: c.id,
        role: 'build',
        sourceStart: c.start,
        sourceEnd: c.end,
        quoteText: '',
        transitionIn: c.transitionIn,
      }));
      return { totalDuration: m.totalDuration, segments: segs };
    }
    return null;
  })();

  const seqAudioCtxRef = useRef<AudioContext | null>(null);
  const seqAudioSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const seqClockRef = useRef<{
    startSec: number;
    startWallMs: number;
    ctx?: AudioContext;
    ctxStartTime?: number;
    /** Timeline ranges queued back to back (cuts skipped): when each starts on the audio clock */
    schedule?: Array<{ at: number; start: number; end: number }>;
  } | null>(null);
  const seqWaitingForAudioRef = useRef(false);
  const seqMixCacheRef = useRef<{
    sig: string;
    winStart: number;
    winEnd: number;
    sampleRate: number;
    left: Float32Array;
    right: Float32Array;
  } | null>(null);
  const prevMp3SeekNonceRef = useRef(seekNonce);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageWrapRef = useRef<HTMLDivElement>(null);
  const [stageZoom, setStageZoom] = useState(1);
  const [stagePan, setStagePan] = useState({ x: 0, y: 0 });
  const [isPanningStage, setIsPanningStage] = useState(false);
  const [stagePanMode, setStagePanMode] = useState(false);
  const stageZoomRef = useRef(1);
  stageZoomRef.current = stageZoom;
  const stagePanRef = useRef({ x: 0, y: 0 });
  stagePanRef.current = stagePan;
  const stagePanModeRef = useRef(false);
  stagePanModeRef.current = stagePanMode;
  const panOriginRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    panX: number;
    panY: number;
  } | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeConnectedRef = useRef(false);
  const seekingCutTargetRef = useRef<number | null>(null);
  const cutExitGuardRef = useRef<number | null>(null);
  const mp3CtrlRef = useRef<Mp3PlaybackController | null>(null);
  const mp3ReadyRef = useRef(false);

  const mediaAssets = useResolvedMediaAssets(project, mediaObjectUrls);
  const mediaAssetsRef = useRef(mediaAssets);
  mediaAssetsRef.current = mediaAssets;
  const dims = useMemo(
    () => resolveAspectDimensions(aspectRatio, customAspectSize),
    [aspectRatio, customAspectSize],
  );

  useEffect(() => {
    return subscribeMaskCacheReady(() => {
      useProjectStore.getState().bumpMaskCacheVersion();
    });
  }, []);

  // Initialize frame-indexed WebAudio playback engine for MP3 blobs (0ms seek drift across any length)
  useEffect(() => {
    mp3CtrlRef.current?.dispose();
    mp3CtrlRef.current = null;
    mp3ReadyRef.current = false;
    if (!audioBlob) return;

    let cancelled = false;
    const ctrl = new Mp3PlaybackController(audioBlob);
    mp3CtrlRef.current = ctrl;

    void ctrl.ensureReady().then((ready) => {
      if (cancelled || !ready) return;
      mp3ReadyRef.current = true;
      const store = useProjectStore.getState();
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
      if (store.isPlaying) {
        void ctrl.playFrom(store.playheadSec, {
          cuts: store.project.cuts,
          clipRange: store.project.clipRange,
          viewMode: store.viewMode,
          rate: store.playbackRate,
        });
      } else {
        ctrl.seekWhilePaused(store.playheadSec);
      }
    });

    return () => {
      cancelled = true;
      ctrl.dispose();
      if (mp3CtrlRef.current === ctrl) {
        mp3CtrlRef.current = null;
        mp3ReadyRef.current = false;
      }
    };
  }, [audioBlob, audioRef]);

  // Propagate explicit seeks (scrubber, timeline click, transcript jump, Hear Seam) cleanly
  useEffect(() => {
    seekingCutTargetRef.current = null;
    cutExitGuardRef.current = null;
    const store = useProjectStore.getState();
    const ctrl = mp3CtrlRef.current;
    if (mp3ReadyRef.current && ctrl && !customSeqActive) {
      if (store.isPlaying) {
        prevMp3SeekNonceRef.current = seekNonce;
        void ctrl.seekWhilePlaying(store.playheadSec, {
          cuts: store.project.cuts,
          clipRange: store.project.clipRange,
          viewMode: store.viewMode,
          rate: store.playbackRate,
        });
      } else {
        prevMp3SeekNonceRef.current = -1;
        ctrl.seekWhilePaused(store.playheadSec);
      }
      return;
    }
    const audio = audioRef.current;
    if (audio && audioObjectUrl && Math.abs(audio.currentTime - store.playheadSec) > 0.02) {
      audio.currentTime = store.playheadSec;
    }
  }, [seekNonce, audioObjectUrl, audioRef, customSeqActive]);

  // Pre-warm multi-track mixed audio buffer while paused so Play starts instantaneously (0ms glitch)
  useEffect(() => {
    if (!multiTrackActive || isPlaying) return;
    const timer = setTimeout(() => {
      const liveProj = useProjectStore.getState().project;
      const sig = buildMultiTrackAudioSig(liveProj);
      const totalDur = Math.max(1, getBaseMediaDuration(liveProj));
      const curPos = Math.max(0, useProjectStore.getState().playheadSec);
      const winStart = Math.max(0, Math.floor(curPos / 30) * 30);
      const winEnd = Math.min(totalDur, winStart + 180);
      const cached = seqMixCacheRef.current;
      if (
        cached &&
        cached.sig === sig &&
        cached.winStart <= curPos + 0.01 &&
        cached.winEnd >= Math.min(totalDur, curPos + 1) - 0.01
      ) {
        return;
      }
      void mixTimelineAudioTracksToPcm(
        liveProj,
        winStart,
        winEnd,
        48000,
        async (mediaId) => {
          const item = liveProj.mediaLibrary?.find((m) => m.id === mediaId);
          const ref = item?.audioBlobRef || item?.blobRef;
          if (ref) {
            const rec = await loadMediaBlob(ref);
            if (rec) return rec.blob;
          }
          return audioBlob;
        },
      )
        .then((mixed) => {
          if (!useProjectStore.getState().isPlaying) {
            seqMixCacheRef.current = {
              sig,
              winStart,
              winEnd,
              sampleRate: 48000,
              left: mixed.left,
              right: mixed.right,
            };
          }
        })
        .catch(() => undefined);
    }, 150);
    return () => clearTimeout(timer);
  }, [multiTrackActive, isPlaying, project, playheadSec, audioBlob]);

  // Wire Web Audio GainNode on fallback <audio> playback (WAV/M4A/non-MP3)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !isPlaying || customSeqActive || mp3ReadyRef.current || sourceNodeConnectedRef.current) {
      return;
    }
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      const src = ctx.createMediaElementSource(audio);
      const gain = ctx.createGain();
      src.connect(gain);
      gain.connect(ctx.destination);
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }
      audioCtxRef.current = ctx;
      gainNodeRef.current = gain;
      sourceNodeConnectedRef.current = true;
    } catch {
      // Fallback: native <audio> without WebAudio envelope if already connected
    }
  }, [audioRef, isPlaying, customSeqActive]);

  const stopSequenceAudio = () => {
    seqWaitingForAudioRef.current = false;
    try {
      seqAudioSrcRef.current?.stop();
    } catch {
      // Ignore
    }
    seqAudioSrcRef.current = null;
    void seqAudioCtxRef.current?.close().catch(() => undefined);
    seqAudioCtxRef.current = null;
    seqClockRef.current = null;
  };

  // Sync audio playback rate & play/pause state across WebAudio MP3 engine, Sequence splice playback, and <audio> fallback
  useEffect(() => {
    const ctrl = mp3CtrlRef.current;
    const audio = audioRef.current;

    if (customSeqActive) {
      ctrl?.pause();
      if (audio && !audio.paused) audio.pause();
      stopSequenceAudio();

      if (multiTrackActive && isPlaying) {
        const liveProj = useProjectStore.getState().project;
        const startOffset = Math.max(0, useProjectStore.getState().playheadSec);
        const totalDur = Math.max(startOffset + 1, getBaseMediaDuration(liveProj));
        const sig = buildMultiTrackAudioSig(liveProj);
        let cancelled = false;

        const startMixedAudio = async (
          left: Float32Array,
          right: Float32Array,
          sr: number,
          winStart: number,
          _winEnd: number,
        ) => {
          if (cancelled || !useProjectStore.getState().isPlaying) return;
          const hasAudible = left.some((v) => Math.abs(v) > 1e-6);
          if (left.length === 0 || !hasAudible) {
            seqWaitingForAudioRef.current = false;
            seqClockRef.current = { startSec: startOffset, startWallMs: performance.now() };
            return;
          }
          const ctx = new AudioContext({ sampleRate: sr });
          const buf = ctx.createBuffer(2, left.length, sr);
          buf.getChannelData(0).set(left);
          buf.getChannelData(1).set(right);
          await ctx.resume().catch(() => undefined);
          if (cancelled || !useProjectStore.getState().isPlaying) {
            void ctx.close().catch(() => undefined);
            return;
          }
          // Queue the kept parts of this window back to back so red (cut) areas are skipped
          // without a gap, and stop at the Out point — the same audio the export produces.
          const st = useProjectStore.getState();
          const playEnd = Math.min(winStart + buf.duration, getTimelinePlaybackEnd(st.project, totalDur));
          const ranges = getTimelinePlaybackRanges(
            st.project,
            startOffset,
            playEnd,
            st.viewMode === 'withCuts',
          );
          if (ranges.length === 0) {
            void ctx.close().catch(() => undefined);
            seqWaitingForAudioRef.current = false;
            seqClockRef.current = { startSec: startOffset, startWallMs: performance.now() };
            return;
          }
          const rate = Math.max(0.1, playbackRate);
          const FADE = 0.008;
          const t0 = ctx.currentTime + 0.03;
          let at = t0;
          const schedule: Array<{ at: number; start: number; end: number }> = [];
          let lastSrc: AudioBufferSourceNode | null = null;
          for (let i = 0; i < ranges.length; i++) {
            const r = ranges[i];
            const len = (r.end - r.start) / rate;
            const src = ctx.createBufferSource();
            src.buffer = buf;
            src.playbackRate.value = rate;
            const g = ctx.createGain();
            src.connect(g);
            g.connect(ctx.destination);
            // Short fades only where parts join, so a cut never clicks
            if (i > 0) {
              g.gain.setValueAtTime(0, at);
              g.gain.linearRampToValueAtTime(1, at + FADE);
            }
            if (i < ranges.length - 1) {
              g.gain.setValueAtTime(1, Math.max(at, at + len - FADE));
              g.gain.linearRampToValueAtTime(0, at + len);
            }
            src.start(at, Math.max(0, r.start - winStart), r.end - r.start);
            schedule.push({ at, start: r.start, end: r.end });
            at += len;
            lastSrc = src;
          }
          const lastEnd = ranges[ranges.length - 1].end;
          if (lastSrc) {
            lastSrc.onended = () => {
              // More timeline after this window: carry on from where it stopped
              if (!cancelled && lastEnd < playEnd + 0.01 && playEnd < getTimelinePlaybackEnd(useProjectStore.getState().project, totalDur) - 0.1 && useProjectStore.getState().isPlaying) {
                useProjectStore.getState().seekPlayhead(lastEnd);
              }
            };
          }
          seqAudioCtxRef.current = ctx;
          seqAudioSrcRef.current = lastSrc;
          seqWaitingForAudioRef.current = false;
          seqClockRef.current = {
            startSec: ranges[0].start,
            startWallMs: performance.now(),
            ctx,
            ctxStartTime: t0,
            schedule,
          };
        };

        const cached = seqMixCacheRef.current;
        if (
          cached &&
          cached.sig === sig &&
          cached.winStart <= startOffset + 0.01 &&
          cached.winEnd >= Math.min(totalDur, startOffset + 1) - 0.01
        ) {
          seqWaitingForAudioRef.current = true;
          void startMixedAudio(
            cached.left,
            cached.right,
            cached.sampleRate,
            cached.winStart,
            cached.winEnd,
          );
        } else {
          // Hold playhead cleanly until PCM finishes decoding so video & audio start together without rewinding
          seqWaitingForAudioRef.current = true;
          const sr = 48000;
          const winStart = Math.max(0, Math.floor(startOffset / 30) * 30);
          const winEnd = Math.min(totalDur, winStart + 180);
          void (async () => {
            try {
              const mixed = await mixTimelineAudioTracksToPcm(
                liveProj,
                winStart,
                winEnd,
                sr,
                async (mediaId) => {
                  const item = liveProj.mediaLibrary?.find((m) => m.id === mediaId);
                  const ref = item?.audioBlobRef || item?.blobRef;
                  if (ref) {
                    const rec = await loadMediaBlob(ref);
                    if (rec) return rec.blob;
                  }
                  return audioBlob;
                },
              );
              if (cancelled || !useProjectStore.getState().isPlaying) return;
              seqMixCacheRef.current = {
                sig,
                winStart,
                winEnd,
                sampleRate: sr,
                left: mixed.left,
                right: mixed.right,
              };
              await startMixedAudio(mixed.left, mixed.right, sr, winStart, winEnd);
            } catch {
              if (!cancelled) {
                seqWaitingForAudioRef.current = false;
                seqClockRef.current = { startSec: startOffset, startWallMs: performance.now() };
              }
            }
          })();
        }

        return () => {
          cancelled = true;
          stopSequenceAudio();
        };
      }

      if (isPlaying && sequenceInfo && sequenceInfo.segments.length > 0) {
        const startOffset = Math.max(
          0,
          Math.min(Math.max(0, sequenceInfo.totalDuration - 0.05), useProjectStore.getState().playheadSec),
        );
        if (audioBlob) {
          seqWaitingForAudioRef.current = true;
          let cancelled = false;
          void (async () => {
            try {
              const segs = sequenceInfo.segments;
              const minSrc = Math.min(...segs.map((s) => s.sourceStart));
              const maxSrc = Math.max(...segs.map((s) => s.sourceEnd));
              const sr = 48000;
              const raw = await decodeAudioRangeForExport(audioBlob, minSrc, maxSrc, sr);
              if (cancelled || !useProjectStore.getState().isPlaying) return;
              const spliced = spliceOrderedSegmentsFromPcm(raw.left, raw.right, minSrc, sr, segs);
              if (cancelled || spliced.left.length === 0 || !useProjectStore.getState().isPlaying) {
                if (!cancelled) {
                  seqWaitingForAudioRef.current = false;
                  seqClockRef.current = { startSec: startOffset, startWallMs: performance.now() };
                }
                return;
              }
              const ctx = new AudioContext({ sampleRate: sr });
              const buf = ctx.createBuffer(2, spliced.left.length, sr);
              buf.getChannelData(0).set(spliced.left);
              buf.getChannelData(1).set(spliced.right);
              const src = ctx.createBufferSource();
              src.buffer = buf;
              src.playbackRate.value = playbackRate;
              src.connect(ctx.destination);
              await ctx.resume().catch(() => undefined);
              if (cancelled || !useProjectStore.getState().isPlaying) {
                void ctx.close().catch(() => undefined);
                return;
              }
              const liveOffset = Math.max(0, Math.min(buf.duration - 0.02, startOffset));
              src.start(0, liveOffset);
              seqAudioCtxRef.current = ctx;
              seqAudioSrcRef.current = src;
              seqWaitingForAudioRef.current = false;
              seqClockRef.current = {
                startSec: liveOffset,
                startWallMs: performance.now(),
                ctx,
                ctxStartTime: ctx.currentTime,
              };
            } catch {
              if (!cancelled) {
                seqWaitingForAudioRef.current = false;
                seqClockRef.current = { startSec: startOffset, startWallMs: performance.now() };
              }
            }
          })();
          return () => {
            cancelled = true;
            stopSequenceAudio();
          };
        }
        seqWaitingForAudioRef.current = false;
        seqClockRef.current = { startSec: startOffset, startWallMs: performance.now() };
      }
      return () => {
        stopSequenceAudio();
      };
    }

    stopSequenceAudio();
    if (mp3ReadyRef.current && ctrl) {
      if (audio && !audio.paused) audio.pause();
      if (isPlaying) {
        if (prevMp3SeekNonceRef.current === seekNonce) {
          prevMp3SeekNonceRef.current = -1;
          return;
        }
        prevMp3SeekNonceRef.current = -1;
        const st = useProjectStore.getState();
        void ctrl.playFrom(st.playheadSec, {
          cuts: st.project.cuts,
          clipRange: st.project.clipRange,
          viewMode: st.viewMode,
          rate: playbackRate,
        });
      } else {
        prevMp3SeekNonceRef.current = -1;
        ctrl.pause();
      }
      return;
    }

    if (!audio) return;
    audio.playbackRate = playbackRate;
    if (isPlaying) {
      if (audioCtxRef.current?.state === 'suspended') {
        void audioCtxRef.current.resume();
      }
      if (Math.abs(audio.currentTime - playheadSec) > 0.03) {
        audio.currentTime = playheadSec;
      }
      void audio.play().catch(() => setIsPlaying(false));
    } else {
      seekingCutTargetRef.current = null;
      cutExitGuardRef.current = null;
      audio.pause();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, playbackRate, audioObjectUrl, customSeqActive, multiTrackActive, editorMode, activeReelId, seekNonce]);

  const drawFrameAt = (
    tSec: number,
    liveProject: Project,
    liveAspect: AspectRatio,
    liveDims: { w: number; h: number },
    playing: boolean,
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const liveStore = useProjectStore.getState();
    const rate = liveStore.playbackRate;
    const mode = liveStore.editorMode;
    const liveReel =
      liveProject.reelDrafts?.find((r) => r.id === liveStore.activeReelId) ??
      liveProject.reelDrafts?.[0] ??
      null;

    if (mode === 'reel' && liveReel && liveReel.segments.length > 0) {
      const mapped = reelTimeToSourceTime(tSec, liveReel.segments);
      for (const asset of Object.values(mediaAssetsRef.current)) {
        if (asset.kind === 'video') {
          syncLiveVideoElement(asset.source as HTMLVideoElement, mapped.sourceSec, playing, rate, true);
        }
      }
      renderReelFrame(ctx, tSec, liveReel, liveProject, {
        width: liveDims.w,
        height: liveDims.h,
        aspectRatio: liveAspect,
        mediaAssets: mediaAssetsRef.current,
      });
      return;
    }

    if (hasCustomMultiTrackMediaClips(liveProject)) {
      syncMultiTrackVideoElements(tSec, liveProject, mediaAssetsRef.current, playing, rate);
      // Warm up Auto-Human Selfie Segmenter masks asynchronously without blocking renderFrame
      const libMap = new Map((liveProject.mediaLibrary ?? []).map((m) => [m.id, m]));
      for (const mc of liveProject.mediaClips ?? []) {
        if (
          (mc.kind === 'video' || mc.kind === 'image') &&
          mc.mask?.enabled &&
          mc.mask.mode === 'person' &&
          tSec >= mc.timelineStart &&
          tSec <= getMediaClipEnd(mc)
        ) {
          const item = libMap.get(mc.mediaId);
          const asset = item ? mediaAssetsRef.current[item.blobRef] : undefined;
          if (asset) {
            ensurePersonMatteAsync(
              mc.id,
              mc.mask,
              asset,
              getClipSourceTimeAt(mc, tSec - mc.timelineStart),
            );
          }
          continue;
        }
        if (
          (mc.kind === 'video' || mc.kind === 'image' || mc.kind === 'subproject') &&
          mc.mask?.enabled &&
          mc.mask.mode === 'auto-human' &&
          tSec >= mc.timelineStart &&
          tSec <= getMediaClipEnd(mc)
        ) {
          const item = libMap.get(mc.mediaId);
          const asset = item ? mediaAssetsRef.current[item.blobRef] : undefined;
          if (asset) {
            // Source-space matte for the frame on screen (follows the person, survives transform edits)
            ensureHumanSourceMatteAsync(mc, asset, tSec, liveDims.w, liveDims.h);
          }
        }
      }
      renderFrame(ctx, tSec, liveProject, {
        width: liveDims.w,
        height: liveDims.h,
        aspectRatio: liveAspect,
        mediaAssets: mediaAssetsRef.current,
      });
      return;
    }

    if (hasCustomSourceVideoSequence(liveProject)) {
      const srcClips = getNormalizedSourceClips(liveProject);
      const seq = outputSecToSourceClip(tSec, srcClips);
      const bgRefs = syncBackgroundVideoElements(seq.sourceSec, liveProject, mediaAssetsRef.current, playing, rate);
      for (const [ref, asset] of Object.entries(mediaAssetsRef.current)) {
        if (asset.kind === 'video' && !bgRefs.has(ref)) {
          syncLiveVideoElement(asset.source as HTMLVideoElement, seq.sourceSec, playing, rate, true);
        }
      }
      if (seq.transition && seq.prevEntry) {
        const outSec =
          seq.prevEntry.clip.end - (seq.transition.durationSec - seq.clipElapsed);
        const drew = renderSegmentTransition(
          ctx,
          liveDims.w,
          liveDims.h,
          seq.transition.type,
          seq.transitionProgress,
          (outCtx) =>
            renderFrame(outCtx, Math.max(seq.prevEntry!.clip.start, outSec), liveProject, {
              width: liveDims.w,
              height: liveDims.h,
              aspectRatio: liveAspect,
              mediaAssets: mediaAssetsRef.current,
            }),
          (inCtx) =>
            renderFrame(inCtx, seq.sourceSec, liveProject, {
              width: liveDims.w,
              height: liveDims.h,
              aspectRatio: liveAspect,
              mediaAssets: mediaAssetsRef.current,
            }),
        );
        if (drew) return;
      }
      renderFrame(ctx, seq.sourceSec, liveProject, {
        width: liveDims.w,
        height: liveDims.h,
        aspectRatio: liveAspect,
        mediaAssets: mediaAssetsRef.current,
      });
      return;
    }

    const bgRefs = syncBackgroundVideoElements(tSec, liveProject, mediaAssetsRef.current, playing, rate);
    for (const [ref, asset] of Object.entries(mediaAssetsRef.current)) {
      if (asset.kind === 'video' && !bgRefs.has(ref)) {
        syncLiveVideoElement(asset.source as HTMLVideoElement, tSec, playing, rate, true);
      }
    }

    renderFrame(ctx, tSec, liveProject, {
      width: liveDims.w,
      height: liveDims.h,
      aspectRatio: liveAspect,
      mediaAssets: mediaAssetsRef.current,
    });
  };

  // Redraw immediately on seek or edit when paused (or before playback loop ticks)
  useEffect(() => {
    if (isPlaying) return;
    drawFrameAt(playheadSec, project, aspectRatio, dims, false);
    void ensureFontsLoaded().then(() => {
      if (!useProjectStore.getState().isPlaying) {
        drawFrameAt(
          useProjectStore.getState().playheadSec,
          useProjectStore.getState().project,
          aspectRatio,
          dims,
          false,
        );
      }
    });
  }, [isPlaying, playheadSec, project, aspectRatio, dims, mediaAssets, editorMode, activeReelId, maskCacheVersion]);

  // Continuous uninterrupted RAF clock during active playback with latency compensation & seek-gated cut mutes
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastFallbackTs = performance.now();

    const tick = (now: number) => {
      const store = useProjectStore.getState();
      const ctrl = mp3CtrlRef.current;
      const audio = audioRef.current;
      let t = store.playheadSec;

      if (
        store.editorMode === 'reel' ||
        hasCustomMultiTrackMediaClips(store.project) ||
        hasCustomSourceVideoSequence(store.project)
      ) {
        const maxDur =
          store.editorMode === 'reel'
            ? buildReelTimelineMap(
                (store.project.reelDrafts?.find((r) => r.id === store.activeReelId) ??
                  store.project.reelDrafts?.[0])?.segments ?? [],
              ).totalDuration
            : hasCustomMultiTrackMediaClips(store.project)
              ? getBaseMediaDuration(store.project)
              : mapSourceClipsToTimeline(getNormalizedSourceClips(store.project)).totalDuration;

        if (seqWaitingForAudioRef.current) {
          t = store.playheadSec;
        } else if (seqClockRef.current?.schedule && seqClockRef.current.ctx) {
          // Follow the queued (cut-skipping) audio exactly
          const clk = seqClockRef.current;
          const sched = clk.schedule!;
          const audioNow = clk.ctx!.currentTime;
          let entry = sched[0];
          for (const e of sched) {
            if (e.at <= audioNow) entry = e;
            else break;
          }
          t = Math.min(entry.end, entry.start + Math.max(0, audioNow - entry.at) * store.playbackRate);
        } else if (seqClockRef.current) {
          const clk = seqClockRef.current;
          const elapsed =
            clk.ctx && clk.ctxStartTime !== undefined
              ? Math.max(0, clk.ctx.currentTime - clk.ctxStartTime)
              : Math.max(0, (now - clk.startWallMs) / 1000);
          t = clk.startSec + elapsed * store.playbackRate;
        } else {
          const dt = Math.min(0.1, (now - lastFallbackTs) / 1000);
          t = store.playheadSec + dt * store.playbackRate;
        }
        lastFallbackTs = now;

        if (hasCustomMultiTrackMediaClips(store.project) && store.editorMode !== 'reel') {
          // Red (cut) areas: jump over them even when there's no audio clock to follow
          if (store.viewMode === 'withCuts' && !seqWaitingForAudioRef.current) {
            const cut = findActiveCutAt(store.project, t);
            if (cut) {
              t = cut.end;
              if (seqClockRef.current && !seqClockRef.current.schedule) {
                seqClockRef.current = { startSec: t, startWallMs: now };
              }
            }
          }
          // Stop at the Out point
          const outSec = getTimelinePlaybackEnd(store.project, maxDur);
          if (outSec < maxDur && t >= outSec - 0.01 && store.playheadSec < outSec) {
            store.setIsPlaying(false);
            stopSequenceAudio();
            store.setPlayheadSec(outSec);
            drawFrameAt(outSec, store.project, store.aspectRatio, resolveAspectDimensions(store.aspectRatio, store.customAspectSize), false);
            return;
          }
        }

        if (maxDur > 0 && t >= maxDur) {
          t = 0;
          store.setIsPlaying(false);
          stopSequenceAudio();
        }
      } else if (mp3ReadyRef.current && ctrl) {
        if (audio && !audio.paused) audio.pause();
        ctrl.sync({
          cuts: store.project.cuts,
          clipRange: store.project.clipRange,
          viewMode: store.viewMode,
          rate: store.playbackRate,
        });
        const sample = ctrl.getPlaybackSample();
        if (sample.reachedEnd && store.project.clipRange.end > 0) {
          ctrl.pause();
          store.setIsPlaying(false);
          t = store.project.clipRange.end;
        } else {
          t = sample.sourceTimeSec;
        }
        lastFallbackTs = now;
      } else {
        if (audio && audioObjectUrl) {
          if (seekingCutTargetRef.current !== null) {
            const target = seekingCutTargetRef.current;
            const guardMin = cutExitGuardRef.current ?? target;
            if (!audio.seeking && audio.currentTime >= guardMin - 0.02) {
              seekingCutTargetRef.current = null;
            } else {
              if (gainNodeRef.current && audioCtxRef.current) {
                gainNodeRef.current.gain.setValueAtTime(0, audioCtxRef.current.currentTime);
              }
              rafId = requestAnimationFrame(tick);
              return;
            }
          } else if (audio.seeking) {
            rafId = requestAnimationFrame(tick);
            return;
          }
          const ctx = audioCtxRef.current;
          const hwLatency = ctx ? Math.min(0.35, (ctx.baseLatency || 0) + (ctx.outputLatency || 0)) : 0;
          const rawT = Math.max(0, audio.currentTime - hwLatency);
          if (cutExitGuardRef.current !== null) {
            if (rawT >= cutExitGuardRef.current) {
              cutExitGuardRef.current = null;
              t = rawT;
            } else {
              t = cutExitGuardRef.current;
            }
          } else {
            t = rawT;
          }
        } else {
          const dt = Math.min(0.1, (now - lastFallbackTs) / 1000);
          t = store.playheadSec + dt * store.playbackRate;
        }
        lastFallbackTs = now;

        const env = computePlaybackGainAndSkipTarget(
          t,
          store.project.cuts,
          store.project.clipRange,
          store.viewMode,
        );

        if (env.skipToSec !== null) {
          t = env.skipToSec + 0.03;
          if (audio && audioObjectUrl) {
            seekingCutTargetRef.current = t;
            cutExitGuardRef.current = env.skipToSec;
            if (gainNodeRef.current && audioCtxRef.current) {
              gainNodeRef.current.gain.setValueAtTime(0, audioCtxRef.current.currentTime);
            }
            audio.currentTime = t;
          }
        } else if (gainNodeRef.current && audioCtxRef.current) {
          gainNodeRef.current.gain.setTargetAtTime(
            env.gain,
            audioCtxRef.current.currentTime,
            0.008,
          );
        }

        if (env.reachedEnd && store.project.clipRange.end > 0) {
          store.setIsPlaying(false);
          t = store.project.clipRange.end;
        }
      }

      const activelyRunning = !seqWaitingForAudioRef.current;
      if (activelyRunning) {
        store.setPlayheadSec(t);
      }
      const curDims = resolveAspectDimensions(store.aspectRatio, store.customAspectSize);
      drawFrameAt(t, store.project, store.aspectRatio, curDims, activelyRunning);

      if (useProjectStore.getState().isPlaying) {
        rafId = requestAnimationFrame(tick);
      }
    };

    void ensureFontsLoaded().then(() => {
      if (useProjectStore.getState().isPlaying) {
        rafId = requestAnimationFrame(tick);
      }
    });

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isPlaying, audioObjectUrl, audioRef]);

  const nudgeByWord = (delta: -1 | 1) => {
    const words = buildEffectiveTimelineTranscript(project).words;
    if (words.length === 0) {
      onSeek(Math.max(0, playheadSec + delta * 0.5));
      return;
    }
    const idx = findActiveTranscriptWordIndex(words, playheadSec, project.cuts, viewMode);
    let target = Math.max(0, Math.min(words.length - 1, idx + delta));
    if (viewMode === 'withCuts') {
      const appliedCuts = project.cuts.filter((c) => c.applied);
      while (
        target > 0 &&
        target < words.length - 1 &&
        appliedCuts.some(
          (c) =>
            (c.startWord !== undefined &&
              c.endWord !== undefined &&
              target >= c.startWord &&
              target <= c.endWord) ||
            (words[target].start >= c.start && words[target].end <= c.end),
        )
      ) {
        target += delta;
      }
    }
    onSeek(words[target].start);
  };

  const clampStagePan = (
    panX: number,
    panY: number,
    zoom: number,
    wrapEl: HTMLElement | null,
  ) => {
    if (zoom <= 1.01) return { x: 0, y: 0 };
    const w = wrapEl?.clientWidth ?? 640;
    const h = wrapEl?.clientHeight ?? 360;
    const maxX = Math.max(40, w * (zoom - 1) * 0.85);
    const maxY = Math.max(40, h * (zoom - 1) * 0.85);
    return {
      x: Math.max(-maxX, Math.min(maxX, panX)),
      y: Math.max(-maxY, Math.min(maxY, panY)),
    };
  };

  const applyStageZoom = (
    nextZoomRaw: number,
    anchorClientX?: number,
    anchorClientY?: number,
  ) => {
    const wrap = stageWrapRef.current;
    const oldZoom = stageZoomRef.current;
    const newZoom = Math.max(0.5, Math.min(8, Number(nextZoomRaw.toFixed(3))));
    if (newZoom <= 1.01 && newZoom >= 0.96) {
      stageZoomRef.current = 1;
      stagePanRef.current = { x: 0, y: 0 };
      setStageZoom(1);
      setStagePan({ x: 0, y: 0 });
      setStagePanMode(false);
      return;
    }
    const oldPan = stagePanRef.current;
    let nextPan = { x: 0, y: 0 };
    if (wrap && newZoom > 1.01 && anchorClientX !== undefined && anchorClientY !== undefined) {
      const rect = wrap.getBoundingClientRect();
      const dx = anchorClientX - (rect.left + rect.width / 2);
      const dy = anchorClientY - (rect.top + rect.height / 2);
      const rawX = dx - ((dx - oldPan.x) / oldZoom) * newZoom;
      const rawY = dy - ((dy - oldPan.y) / oldZoom) * newZoom;
      nextPan = clampStagePan(rawX, rawY, newZoom, wrap);
    } else if (newZoom > 1.01) {
      nextPan = clampStagePan(
        (oldPan.x / oldZoom) * newZoom,
        (oldPan.y / oldZoom) * newZoom,
        newZoom,
        wrap,
      );
    }
    stageZoomRef.current = newZoom;
    stagePanRef.current = nextPan;
    setStageZoom(newZoom);
    setStagePan(nextPan);
    if (newZoom <= 1.01) setStagePanMode(false);
  };

  // Pinch/Ctrl/Alt+Wheel zooms up to 800%; wheel-up at Fit also zooms to cursor; wheel when zoomed pans
  useEffect(() => {
    const wrap = stageWrapRef.current;
    if (!wrap) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        e.preventDefault();
        const factor = Math.exp(-e.deltaY * 0.009);
        applyStageZoom(stageZoomRef.current * factor, e.clientX, e.clientY);
        return;
      }
      if (stageZoomRef.current <= 1.01 && Math.abs(e.deltaX) === 0 && e.deltaY !== 0) {
        e.preventDefault();
        const factor = Math.exp(-e.deltaY * 0.0045);
        applyStageZoom(stageZoomRef.current * factor, e.clientX, e.clientY);
        return;
      }
      if (stageZoomRef.current > 1.01) {
        e.preventDefault();
        const next = clampStagePan(
          stagePanRef.current.x - e.deltaX,
          stagePanRef.current.y - e.deltaY,
          stageZoomRef.current,
          wrap,
        );
        stagePanRef.current = next;
        setStagePan(next);
      }
    };

    let gestureBaseZoom = 1;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gestureBaseZoom = stageZoomRef.current;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const ge = e as Event & { scale?: number; clientX?: number; clientY?: number };
      if (typeof ge.scale === 'number') {
        applyStageZoom(gestureBaseZoom * ge.scale, ge.clientX, ge.clientY);
      }
    };

    wrap.addEventListener('wheel', onWheel, { passive: false });
    wrap.addEventListener('gesturestart', onGestureStart);
    wrap.addEventListener('gesturechange', onGestureChange);
    return () => {
      wrap.removeEventListener('wheel', onWheel);
      wrap.removeEventListener('gesturestart', onGestureStart);
      wrap.removeEventListener('gesturechange', onGestureChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const beginStagePan = (e: React.PointerEvent<HTMLDivElement>) => {
    const wrap = stageWrapRef.current;
    if (!wrap) return;
    e.preventDefault();
    panOriginRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      panX: stagePanRef.current.x,
      panY: stagePanRef.current.y,
    };
    wrap.setPointerCapture(e.pointerId);
    setIsPanningStage(true);
  };

  const handleStagePointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stageZoomRef.current <= 1.01) return;
    if (e.button === 1 || (stagePanModeRef.current && e.button === 0)) {
      e.stopPropagation();
      beginStagePan(e);
    }
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || stageZoomRef.current <= 1.01) return;
    beginStagePan(e);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = panOriginRef.current;
    const wrap = stageWrapRef.current;
    if (!origin || origin.pointerId !== e.pointerId || !wrap) return;
    const next = clampStagePan(
      origin.panX + (e.clientX - origin.startX),
      origin.panY + (e.clientY - origin.startY),
      stageZoomRef.current,
      wrap,
    );
    stagePanRef.current = next;
    setStagePan(next);
  };

  const handleStagePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = panOriginRef.current;
    if (!origin || origin.pointerId !== e.pointerId) return;
    const moved = Math.hypot(e.clientX - origin.startX, e.clientY - origin.startY);
    panOriginRef.current = null;
    setIsPanningStage(false);
    if (moved < 5) {
      const store = useProjectStore.getState();
      if (store.selectedClipId || store.selectedCutId || store.selectedMediaClipId) {
        store.setSelectedClipId(null);
        store.setSelectedCutId(null);
        store.setSelectedMediaClipId(null);
      }
    }
  };

  const activePreviewElements = useMemo(
    () =>
      showGizmos && editorMode !== 'reel'
        ? getActivePreviewElements(playheadSec, project, dims.w, dims.h)
        : [],
    [showGizmos, editorMode, playheadSec, project, dims.w, dims.h],
  );

  const selectedPreviewEl = useMemo(
    () =>
      activePreviewElements.find(
        (el) =>
          (el.kind === 'clip' && el.id === selectedClipId) ||
          (el.kind === 'media' && el.id === selectedMediaClipId),
      ) ?? null,
    [activePreviewElements, selectedClipId, selectedMediaClipId],
  );

  const clientToCanvasPt = (clientX: number, clientY: number) => {
    const svg = gizmoSvgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * dims.w,
      y: ((clientY - rect.top) / Math.max(1, rect.height)) * dims.h,
    };
  };

  const visionOverlay = usePreviewVisionInteraction({
    dims,
    playheadSec,
    project,
    mediaAssets,
    selectedPreviewEl,
    clientToCanvasPt,
    canvasRef,
  });

  const buildElementPatchWithAutoKey = (
    el: PreviewElementBox,
    values: Partial<{ posX: number; posY: number; scale: number; rotation: number }>,
  ) => {
    const store = useProjectStore.getState();
    const rawEl =
      el.kind === 'clip'
        ? store.project.clips.find((c) => c.id === el.id)
        : store.project.mediaClips?.find((m) => m.id === el.id);
    const curKfs = { ...(rawEl?.keyframes ?? {}) };
    const localSec = Math.max(0, playheadSec - el.clipStart);
    let touchedKfs = false;
    for (const key of ['posX', 'posY', 'scale', 'rotation'] as const) {
      const nextVal = values[key];
      if (nextVal !== undefined && curKfs[key] && curKfs[key]!.length > 0) {
        curKfs[key] = upsertKeyframe(curKfs[key], localSec, nextVal, 'ease-in-out');
        touchedKfs = true;
      }
    }
    return {
      ...values,
      ...(touchedKfs ? { keyframes: curKfs } : {}),
    };
  };

  const startGizmoDrag = (
    e: React.PointerEvent,
    el: PreviewElementBox,
    mode: 'move' | 'scale' | 'rotate',
  ) => {
    e.stopPropagation();
    e.preventDefault();
    if (el.kind === 'clip') setSelectedClipId(el.id);
    else setSelectedMediaClipId(el.id);
    setInspectorTab('inspector');

    const startPt = clientToCanvasPt(e.clientX, e.clientY);
    const origPosX = el.state.posX;
    const origPosY = el.state.posY;
    const origScale = el.state.scale;
    const origRot = el.state.rotation;
    const startDist = Math.max(12, Math.hypot(startPt.x - el.cx, startPt.y - el.cy));
    const startAngle = (Math.atan2(startPt.y - el.cy, startPt.x - el.cx) * 180) / Math.PI;

    let moved = false;
    let latestPatch: Partial<{ posX: number; posY: number; scale: number; rotation: number }> = {};

    const applyPatch = (
      patch: Partial<{ posX: number; posY: number; scale: number; rotation: number }>,
      recordHistory: boolean,
    ) => {
      const fullPatch = buildElementPatchWithAutoKey(el, patch);
      if (el.kind === 'clip') {
        updateClip(el.id, fullPatch, recordHistory);
      } else {
        updateMediaClip(el.id, fullPatch, recordHistory);
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 2) return;
      moved = true;
      const curPt = clientToCanvasPt(ev.clientX, ev.clientY);
      if (mode === 'move') {
        let nextX = Number((origPosX + (curPt.x - startPt.x) / dims.w).toFixed(4));
        let nextY = Number((origPosY + (curPt.y - startPt.y) / dims.h).toFixed(4));
        if (!ev.shiftKey) {
          if (Math.abs(nextX) < 0.012) nextX = 0;
          if (Math.abs(nextY) < 0.012) nextY = 0;
        }
        latestPatch = { posX: nextX, posY: nextY };
        setGizmoTip(`X ${Math.round(nextX * 100)}% • Y ${Math.round(nextY * 100)}%`);
        applyPatch(latestPatch, false);
      } else if (mode === 'scale') {
        const curDist = Math.max(6, Math.hypot(curPt.x - el.cx, curPt.y - el.cy));
        const nextScale = Number(
          Math.max(0.1, Math.min(4, origScale * (curDist / startDist))).toFixed(3),
        );
        latestPatch = { scale: nextScale };
        setGizmoTip(`Scale ${Math.round(nextScale * 100)}%`);
        applyPatch(latestPatch, false);
      } else {
        const curAngle = (Math.atan2(curPt.y - el.cy, curPt.x - el.cx) * 180) / Math.PI;
        let nextRot = origRot + (curAngle - startAngle);
        if (ev.shiftKey) nextRot = Math.round(nextRot / 15) * 15;
        else if (Math.abs(nextRot) < 2.5) nextRot = 0;
        nextRot = Number(nextRot.toFixed(1));
        latestPatch = { rotation: nextRot };
        setGizmoTip(`Rotate ${nextRot}°`);
        applyPatch(latestPatch, false);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setGizmoTip(null);
      if (moved) {
        applyPatch(
          mode === 'move'
            ? { posX: origPosX, posY: origPosY }
            : mode === 'scale'
              ? { scale: origScale }
              : { rotation: origRot },
          false,
        );
        applyPatch(latestPatch, true);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleSvgBackgroundPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (visionOverlay.handleSvgPointerDown(e)) return;
    if (e.button !== 0 || !showGizmos) return;
    const pt = clientToCanvasPt(e.clientX, e.clientY);
    const hit = hitTestPreviewElement(activePreviewElements, pt.x, pt.y);
    if (hit) {
      startGizmoDrag(e, hit, 'move');
      return;
    }
    if (stageZoomRef.current <= 1.01) {
      setSelectedClipId(null);
      setSelectedMediaClipId(null);
    }
  };

  const editedTime = sourceToEditedTime(playheadSec, project.cuts, project.clipRange);
  const editedDuration = getEditedDuration(project.cuts, project.clipRange);
  const stageMaxSec = sequenceInfo
    ? Math.max(1, sequenceInfo.totalDuration)
    : multiTrackActive
      ? Math.max(1, getBaseMediaDuration(project))
      : Math.max(1, project.audio.duration || project.clipRange.end || 60);

  return (
    <section
      aria-label="Video Preview Stage"
      className="flex flex-col items-center justify-between h-full w-full min-h-0 min-w-0 bg-[#131316] p-2.5 sm:p-3 gap-2 overflow-clip"
    >
      <audio ref={audioRef} src={audioObjectUrl ?? undefined} preload="metadata" />

      {/* Transform, Masking, Zoom & Aspect toolbar */}
      <div className="shrink-0 flex items-center justify-center flex-wrap gap-2 w-full max-w-4xl text-xs">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            aria-pressed={showGizmos && visionOverlay.previewToolMode === 'transform'}
            onClick={() => {
              setStagePanMode(false);
              useProjectStore.getState().setPreviewToolMode('transform');
              setShowGizmos((v) => !v);
            }}
            title="Toggle direct click & drag transform handles inside the preview canvas"
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              showGizmos && visionOverlay.previewToolMode === 'transform'
                ? 'border-[#FF6B2B]/60 bg-[#FF6B2B]/20 text-[#FFD4BD]'
                : 'border-white/[0.07] bg-[#0B0B0D] text-[#A1A1AA] hover:text-white'
            }`}
          >
            <Move className="w-3 h-3" aria-hidden="true" />
            <span className="hidden sm:inline">Transform</span>
          </button>

          {editorMode !== 'reel' && (
            <>
              <button
                type="button"
                aria-pressed={visionOverlay.previewToolMode.startsWith('track-')}
                onClick={() => {
                  setStagePanMode(false);
                  const preferredMedia =
                    selectedPreviewEl?.kind === 'media'
                      ? selectedPreviewEl
                      : activePreviewElements.findLast((el) => el.kind === 'media') ??
                        selectedPreviewEl ??
                        activePreviewElements[activePreviewElements.length - 1] ??
                        null;
                  if (preferredMedia) {
                    if (preferredMedia.kind === 'clip') setSelectedClipId(preferredMedia.id);
                    else setSelectedMediaClipId(preferredMedia.id);
                  }
                  setInspectorTab('inspector');
                  setShowGizmos(true);
                  const curMode = useProjectStore.getState().previewToolMode;
                  useProjectStore
                    .getState()
                    .setPreviewToolMode(curMode.startsWith('track-') ? 'transform' : 'track-box');
                }}
                title="Track a box, tight pixel patch (button/logo), 4-corner plane, or brush region inside preview"
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  visionOverlay.previewToolMode.startsWith('track-')
                    ? 'border-[#FF6B2B] bg-[#FF6B2B]/25 text-[#FFD4BD]'
                    : 'border-white/[0.07] bg-[#0B0B0D] text-[#A1A1AA] hover:text-white'
                }`}
              >
                <Crosshair className="w-3 h-3" aria-hidden="true" />
                <span className="hidden md:inline">Track</span>
              </button>

              <button
                type="button"
                aria-pressed={visionOverlay.previewToolMode.startsWith('mask-')}
                onClick={() => {
                  setStagePanMode(false);
                  const curMode = useProjectStore.getState().previewToolMode;
                  if (curMode.startsWith('mask-')) {
                    useProjectStore.getState().setPreviewToolMode('transform');
                    return;
                  }
                  const target =
                    selectedPreviewEl ??
                    activePreviewElements.findLast((el) => el.kind === 'media') ??
                    activePreviewElements[activePreviewElements.length - 1] ??
                    null;
                  if (target && !selectedPreviewEl) {
                    if (target.kind === 'clip') setSelectedClipId(target.id);
                    else setSelectedMediaClipId(target.id);
                  }
                  setInspectorTab('inspector');
                  setShowGizmos(true);
                  if (target?.kind === 'clip') {
                    const rawClip = project.clips.find((c) => c.id === target.id);
                    if (!rawClip?.mask?.enabled || rawClip.mask.mode === 'none') {
                      updateClip(target.id, { mask: createDefaultMaskConfig('rect') }, true);
                    }
                    useProjectStore
                      .getState()
                      .setPreviewToolMode(
                        rawClip?.mask?.mode === 'brush' ? 'mask-brush' : 'mask-shape',
                      );
                  } else {
                    const rawMedia = (project.mediaClips ?? []).find((m) => m.id === target?.id);
                    const nextMaskMode =
                      rawMedia?.mask?.enabled && rawMedia.mask.mode === 'person'
                        ? 'mask-person'
                        : rawMedia?.mask?.enabled && rawMedia.mask.mode === 'brush'
                        ? 'mask-brush'
                        : rawMedia?.mask?.enabled &&
                            (rawMedia.mask.mode === 'rect' ||
                              rawMedia.mask.mode === 'ellipse' ||
                              rawMedia.mask.mode === 'polygon')
                          ? 'mask-shape'
                          : 'mask-ai-subject';
                    useProjectStore.getState().setPreviewToolMode(nextMaskMode);
                  }
                }}
                title="Mask human automatically or brush over a specific subject inside preview"
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  visionOverlay.previewToolMode.startsWith('mask-')
                    ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                    : 'border-white/[0.07] bg-[#0B0B0D] text-[#A1A1AA] hover:text-white'
                }`}
              >
                <ScanFace className="w-3 h-3" aria-hidden="true" />
                <span className="hidden md:inline">Mask</span>
              </button>
            </>
          )}

          <div
            role="group"
            aria-label="Preview workspace zoom"
            className="inline-flex items-center rounded-full bg-[#0B0B0D] border border-white/[0.07] p-0.5"
          >
            <button
              type="button"
              onClick={() => applyStageZoom(stageZoom * 0.8)}
              aria-label="Zoom out preview workspace"
              title="Zoom out preview workspace (Ctrl/Alt+Wheel or -)"
              className="min-w-7 min-h-7 p-1 rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/10 transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => applyStageZoom(1)}
              aria-label={`Reset preview zoom (currently ${Math.round(stageZoom * 100)}%)`}
              title="Reset preview workspace zoom to Fit (100%)"
              className={`min-h-7 px-2 rounded-full text-[11px] font-mono tabular-nums transition-colors ${
                Math.abs(stageZoom - 1) > 0.02
                  ? 'text-[#FF6B2B] font-semibold hover:bg-white/10'
                  : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              {Math.round(stageZoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => applyStageZoom(stageZoom * 1.25)}
              aria-label="Zoom in preview workspace"
              title="Zoom in preview workspace up to 800% (Ctrl/Alt+Wheel or Scroll up)"
              className="min-w-7 min-h-7 p-1 rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/10 transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            {stageZoom > 1.01 && (
              <button
                type="button"
                aria-pressed={stagePanMode}
                aria-label="Pan zoomed preview"
                title="Drag to pan zoomed preview (or hold Middle Mouse / two-finger scroll)"
                onClick={() => setStagePanMode((v) => !v)}
                className={`min-w-7 min-h-7 p-1 rounded-full transition-colors ${
                  stagePanMode
                    ? 'bg-[#FF6B2B] text-[#09090B]'
                    : 'text-[#A1A1AA] hover:text-white hover:bg-white/10'
                }`}
              >
                <Hand className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Preview aspect ratio"
            className="inline-flex items-center gap-1 rounded-full bg-[#0B0B0D] border border-white/[0.07] px-2 py-0.5 shrink-0"
          >
            <select
              aria-label="Aspect ratio"
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
              className="bg-transparent text-[11px] font-medium text-white outline-none cursor-pointer pr-0.5 py-0.5 [&>option]:bg-[#141418] [&>option]:text-white"
            >
              {ASPECT_RATIO_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.value === 'custom'
                    ? `Custom (${customAspectSize.width}×${customAspectSize.height})`
                    : opt.value}
                </option>
              ))}
            </select>
            {aspectRatio === 'custom' && (
              <div className="flex items-center gap-1 pl-1 border-l border-white/10">
                <input
                  type="number"
                  min={120}
                  max={4096}
                  step={2}
                  aria-label="Custom width"
                  value={customAspectSize.width}
                  onChange={(e) =>
                    setCustomAspectSize({
                      ...customAspectSize,
                      width: Number(e.target.value) || 1920,
                    })
                  }
                  className="w-12 bg-black/60 border border-white/15 rounded px-1 py-0.5 text-[10px] font-mono text-white text-center outline-none focus:border-[#FF6B2B]"
                />
                <span className="text-[10px] text-[#71717A]">×</span>
                <input
                  type="number"
                  min={120}
                  max={4096}
                  step={2}
                  aria-label="Custom height"
                  value={customAspectSize.height}
                  onChange={(e) =>
                    setCustomAspectSize({
                      ...customAspectSize,
                      height: Number(e.target.value) || 1080,
                    })
                  }
                  className="w-12 bg-black/60 border border-white/15 rounded px-1 py-0.5 text-[10px] font-mono text-white text-center outline-none focus:border-[#FF6B2B]"
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Canvas Container (supports direct transform gizmos + pinch zoom & drag pan) */}
      <div
        ref={stageWrapRef}
        data-zoomed={stageZoom > 1.01 ? 'true' : 'false'}
        data-panning={isPanningStage ? 'true' : 'false'}
        onPointerDownCapture={handleStagePointerDownCapture}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerEnd}
        onLostPointerCapture={handleStagePointerEnd}
        onDoubleClick={() => {
          if (visionOverlay.previewToolMode === 'transform') applyStageZoom(1);
        }}
        className={`sc-preview-stage-wrap flex-1 w-full min-h-0 min-w-0 flex items-center justify-center relative overflow-hidden rounded-lg bg-[#09090B] border border-white/[0.04] ${
          stagePanMode && stageZoom > 1.01
            ? isPanningStage
              ? 'cursor-grabbing'
              : 'cursor-grab'
            : ''
        }`}
      >
        <div
          className="relative origin-center will-change-transform rounded-lg border border-white/10 shadow-2xl bg-black overflow-visible"
          style={{
            aspectRatio: `${dims.w} / ${dims.h}`,
            width: `min(100cqw, calc(100cqh * ${dims.w} / ${dims.h}))`,
            transform: `translate3d(${stagePan.x}px, ${stagePan.y}px, 0) scale(${stageZoom})`,
          }}
        >
          <canvas
            ref={canvasRef}
            width={dims.w}
            height={dims.h}
            className="w-full h-full block rounded-lg"
          />

          {showGizmos && editorMode !== 'reel' && (
            <svg
              ref={gizmoSvgRef}
              viewBox={`0 0 ${dims.w} ${dims.h}`}
              onPointerDown={handleSvgBackgroundPointerDown}
              onPointerMove={visionOverlay.handleSvgPointerMove}
              onContextMenu={(e) => {
                e.preventDefault();
                if (visionOverlay.previewToolMode !== 'transform') return;
                const pt = clientToCanvasPt(e.clientX, e.clientY);
                const hit = hitTestPreviewElement(activePreviewElements, pt.x, pt.y) ?? selectedPreviewEl;
                if (hit) {
                  if (hit.kind === 'clip') setSelectedClipId(hit.id);
                  else setSelectedMediaClipId(hit.id);
                  setContextMenu({
                    x: e.clientX,
                    y: e.clientY,
                    title: hit.label || 'Selected Layer',
                    items: [
                      {
                        id: 'inspect-layer',
                        label: 'Inspect in Studio Panel',
                        onSelect: () => {
                          if (hit.kind === 'clip') setSelectedClipId(hit.id);
                          else setSelectedMediaClipId(hit.id);
                          setInspectorTab('inspector');
                        },
                      },
                      {
                        id: 'keyframe-layer',
                        label: 'Keyframe Transform at Playhead',
                        onSelect: () => {
                          const localSec = Math.max(0, playheadSec - hit.clipStart);
                          const st = hit.state;
                          const store = useProjectStore.getState();
                          const curRaw =
                            hit.kind === 'clip'
                              ? store.project.clips.find((c) => c.id === hit.id)
                              : store.project.mediaClips?.find((m) => m.id === hit.id);
                          const kfs = { ...(curRaw?.keyframes ?? {}) };
                          kfs.posX = upsertKeyframe(kfs.posX, localSec, st.posX);
                          kfs.posY = upsertKeyframe(kfs.posY, localSec, st.posY);
                          kfs.scale = upsertKeyframe(kfs.scale, localSec, st.scale);
                          kfs.rotation = upsertKeyframe(kfs.rotation, localSec, st.rotation);
                          if (hit.kind === 'clip') updateClip(hit.id, { keyframes: kfs }, true);
                          else updateMediaClip(hit.id, { keyframes: kfs }, true);
                        },
                      },
                      {
                        id: 'reset-transform',
                        label: 'Reset Position & Scale',
                        onSelect: () => {
                          const patch = { posX: 0, posY: 0, scale: 1, rotation: 0 };
                          if (hit.kind === 'clip') updateClip(hit.id, patch, true);
                          else updateMediaClip(hit.id, patch, true);
                        },
                      },
                      {
                        id: 'delete-element',
                        label: 'Delete Layer',
                        danger: true,
                        separatorBefore: true,
                        onSelect: () => {
                          const store = useProjectStore.getState();
                          if (hit.kind === 'clip') store.deleteClip(hit.id);
                          else store.deleteMediaClip(hit.id);
                        },
                      },
                    ],
                  });
                } else {
                  setContextMenu({
                    x: e.clientX,
                    y: e.clientY,
                    title: 'Canvas Stage',
                    items: [
                      {
                        id: 'toggle-play',
                        label: isPlaying ? 'Pause' : 'Play',
                        shortcut: 'Space',
                        onSelect: onTogglePlay,
                      },
                      {
                        id: 'reset-zoom',
                        label: 'Reset Stage Zoom (100%)',
                        onSelect: () => applyStageZoom(1),
                      },
                      {
                        id: 'toggle-gizmos',
                        label: showGizmos ? 'Hide Transform Gizmos' : 'Show Transform Gizmos',
                        onSelect: () => setShowGizmos((v) => !v),
                      },
                    ],
                  });
                }
              }}
              className={`absolute inset-0 w-full h-full overflow-visible ${
                stagePanMode && stageZoom > 1.01
                  ? isPanningStage
                    ? 'cursor-grabbing'
                    : 'cursor-grab'
                  : visionOverlay.previewToolMode === 'transform'
                    ? 'cursor-default'
                    : 'cursor-crosshair'
              }`}
            >
              {/* Center alignment crosshairs while moving */}
              {gizmoTip && selectedPreviewEl && (
                <>
                  {Math.abs(selectedPreviewEl.state.posX) < 0.005 && (
                    <line
                      x1={dims.w * 0.5}
                      y1={0}
                      x2={dims.w * 0.5}
                      y2={dims.h}
                      stroke="#FF6B2B"
                      strokeWidth={Math.max(2, dims.w * 0.002)}
                      strokeDasharray="10 8"
                      opacity={0.75}
                    />
                  )}
                  {Math.abs(selectedPreviewEl.state.posY) < 0.005 && (
                    <line
                      x1={0}
                      y1={dims.h * 0.5}
                      x2={dims.w}
                      y2={dims.h * 0.5}
                      stroke="#FF6B2B"
                      strokeWidth={Math.max(2, dims.w * 0.002)}
                      strokeDasharray="10 8"
                      opacity={0.75}
                    />
                  )}
                </>
              )}

              {/* Selection & Transform Gizmo Box */}
              {selectedPreviewEl && visionOverlay.previewToolMode === 'transform' && (() => {
                const { cx, cy, w, h, rotationDeg } = selectedPreviewEl;
                const sw = Math.max(2.5, dims.w * 0.0025);
                const hr = Math.max(10, dims.w * 0.009);
                const stem = Math.max(36, dims.h * 0.045);
                const corners: Array<[number, number, string]> = [
                  [-w / 2, -h / 2, 'nwse-resize'],
                  [w / 2, -h / 2, 'nesw-resize'],
                  [-w / 2, h / 2, 'nesw-resize'],
                  [w / 2, h / 2, 'nwse-resize'],
                ];
                return (
                  <g transform={`translate(${cx} ${cy}) rotate(${rotationDeg})`}>
                    {/* Draggable Selection Interior & Border */}
                    <rect
                      x={-w / 2}
                      y={-h / 2}
                      width={w}
                      height={h}
                      fill="rgba(255,107,43,0.04)"
                      stroke="#FF6B2B"
                      strokeWidth={sw}
                      strokeDasharray={`${sw * 3} ${sw * 2}`}
                      className="cursor-move"
                      onPointerDown={(e) => startGizmoDrag(e, selectedPreviewEl, 'move')}
                    />
                    {/* Corner Scale Handles */}
                    {corners.map(([hx, hy, cur], idx) => (
                      <rect
                        key={idx}
                        x={hx - hr}
                        y={hy - hr}
                        width={hr * 2}
                        height={hr * 2}
                        rx={hr * 0.25}
                        fill="#FF6B2B"
                        stroke="#FFFFFF"
                        strokeWidth={sw * 0.85}
                        style={{ cursor: cur }}
                        onPointerDown={(e) => startGizmoDrag(e, selectedPreviewEl, 'scale')}
                      />
                    ))}
                    {/* Top Rotation Stem + Knob */}
                    <line
                      x1={0}
                      y1={-h / 2}
                      x2={0}
                      y2={-h / 2 - stem}
                      stroke="#FF6B2B"
                      strokeWidth={sw}
                    />
                    <circle
                      cx={0}
                      cy={-h / 2 - stem}
                      r={hr * 1.1}
                      fill="#38BDF8"
                      stroke="#FFFFFF"
                      strokeWidth={sw * 0.85}
                      className="cursor-grab active:cursor-grabbing"
                      onPointerDown={(e) => startGizmoDrag(e, selectedPreviewEl, 'rotate')}
                    />
                  </g>
                );
              })()}

              {/* Tracking boxes, AI detected candidates & Mask shapes/strokes */}
              {visionOverlay.renderSvgLayers()}
            </svg>
          )}
        </div>

        {/* Unscaled Live Readout + Keyframe Quick Stamp (hidden during Track/Mask brush/selection so canvas stays clear) */}
        {showGizmos &&
          editorMode !== 'reel' &&
          visionOverlay.previewToolMode === 'transform' &&
          selectedPreviewEl && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="absolute top-2 left-2 z-20 flex items-center gap-1.5 rounded-full bg-[#0B0B0D]/90 border border-[#FF6B2B]/50 px-2.5 py-1 text-[10px] text-[#F4F4F5] shadow-lg backdrop-blur"
            >
              <span className="font-semibold text-[#FF8C5A] max-w-[140px] truncate">
                {selectedPreviewEl.label}
              </span>
              {gizmoTip && (
                <span className="font-mono text-amber-200 border-l border-white/15 pl-1.5">
                  {gizmoTip}
                </span>
              )}
              <button
                type="button"
                title="Keyframe current Position, Scale & Rotation at playhead"
                onClick={() => {
                  const localSec = Math.max(0, playheadSec - selectedPreviewEl.clipStart);
                  const st = selectedPreviewEl.state;
                  const store = useProjectStore.getState();
                  const curRaw =
                    selectedPreviewEl.kind === 'clip'
                      ? store.project.clips.find((c) => c.id === selectedPreviewEl.id)
                      : store.project.mediaClips?.find((m) => m.id === selectedPreviewEl.id);
                  const kfs = { ...(curRaw?.keyframes ?? {}) };
                  kfs.posX = upsertKeyframe(kfs.posX, localSec, st.posX);
                  kfs.posY = upsertKeyframe(kfs.posY, localSec, st.posY);
                  kfs.scale = upsertKeyframe(kfs.scale, localSec, st.scale);
                  kfs.rotation = upsertKeyframe(kfs.rotation, localSec, st.rotation);
                  if (selectedPreviewEl.kind === 'clip') {
                    updateClip(selectedPreviewEl.id, { keyframes: kfs }, true);
                  } else {
                    updateMediaClip(selectedPreviewEl.id, { keyframes: kfs }, true);
                  }
                }}
                className="inline-flex items-center gap-0.5 rounded bg-[#FF6B2B]/25 hover:bg-[#FF6B2B]/45 px-1.5 py-0.5 text-[9px] font-semibold text-[#FFD4BD]"
              >
                <Diamond className="w-2.5 h-2.5" aria-hidden="true" />
                Key
              </button>
              <button
                type="button"
                title="Reset element transform"
                onClick={() => {
                  const patch = { posX: 0, posY: 0, scale: 1, rotation: 0 };
                  if (selectedPreviewEl.kind === 'clip') {
                    updateClip(selectedPreviewEl.id, patch, true);
                  } else {
                    updateMediaClip(selectedPreviewEl.id, patch, true);
                  }
                }}
                className="rounded bg-white/10 hover:bg-white/20 px-1.5 py-0.5 text-[9px] text-zinc-200"
              >
                Reset
              </button>
            </div>
          )}
      </div>

      {/* Floating Frosted Transport + Scrubber Pill Deck */}
      <div className="shrink-0 w-full max-w-4xl flex flex-wrap sm:flex-nowrap items-center gap-2 rounded-2xl bg-[#1B1B1F]/90 backdrop-blur border border-white/[0.08] px-3 py-1.5 shadow-lg">
        <div
          role="toolbar"
          aria-label="Playback transport"
          className="shrink-0 flex items-center gap-1.5"
        >
          <div role="group" aria-label="Seek controls" className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onSeek(sequenceInfo ? 0 : project.clipRange.start)}
              aria-label="Jump to clip start"
              title="Jump to clip start"
              className="min-w-7 min-h-7 p-1.5 rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/10 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => nudgeByWord(-1)}
              aria-label="Previous word"
              title="Previous word (Left Arrow)"
              className="min-w-7 min-h-7 p-1.5 rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/10 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              title="Play / Pause (Space)"
              className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-white text-[#09090B] font-semibold hover:bg-[#E4E4E7] shadow-sm transition-colors"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Play className="w-4 h-4 ml-0.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => nudgeByWord(1)}
              aria-label="Next word"
              title="Next word (Right Arrow)"
              className="min-w-7 min-h-7 p-1.5 rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/10 transition-colors"
            >
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Timecode beside playback controls & slider */}
        <div
          aria-label="Playback timecode"
          className="shrink-0 flex items-center gap-1.5 font-mono tabular-nums text-[11px] rounded-full bg-[#0B0B0D] border border-white/[0.06] px-2.5 py-1 whitespace-nowrap"
        >
          <span className="text-[#F4F4F5] font-semibold">
            {!sequenceInfo && viewMode === 'withCuts' && editedTime !== null
              ? formatTimecode(editedTime, true)
              : formatTimecode(playheadSec, true)}
          </span>
          <span className="text-[#52525B]">/</span>
          <span className="text-[#A1A1AA]">
            {sequenceInfo
              ? formatTimecode(sequenceInfo.totalDuration)
              : viewMode === 'withCuts'
                ? formatTimecode(editedDuration)
                : formatTimecode(project.audio.duration || project.clipRange.end)}
          </span>
          {editorMode === 'reel' ? (
            <span className="text-[9.5px] font-sans font-semibold text-[#FF8C5A] hidden md:inline">
              REEL
            </span>
          ) : (
            viewMode === 'withCuts' && (
              <span className="text-[10px] text-[#71717A] hidden lg:inline">
                (src {formatTimecode(playheadSec)})
              </span>
            )
          )}
        </div>

        <div className="flex-1 min-w-[80px] flex items-center px-1">
          <input
            type="range"
            aria-label="Seek sermon timeline"
            min={0}
            max={stageMaxSec}
            step="any"
            value={Math.min(stageMaxSec, playheadSec)}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="sc-range w-full h-1.5 cursor-pointer"
          />
        </div>

        <label className="shrink-0 flex items-center">
          <span className="sr-only">Playback speed</span>
          <select
            aria-label="Playback speed"
            value={String(playbackRate)}
            onChange={(e) => {
              setPlaybackRate(Number(e.target.value));
              e.currentTarget.blur();
            }}
            title="Playback speed"
            className="h-7 rounded-full bg-[#0B0B0D] border border-white/[0.08] hover:border-white/20 px-2.5 text-[11px] font-mono text-[#F4F4F5] font-semibold focus:outline-none focus:border-[#FF6B2B] cursor-pointer"
          >
            {[0.25, 0.5, 1, 1.25, 1.5, 2, 4].map((r) => (
              <option key={r} value={String(r)} className="bg-[#16161A] text-white">
                {r}x
              </option>
            ))}
          </select>
        </label>
      </div>
      <ContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
    </section>
  );
}
