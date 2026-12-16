import { create } from 'zustand';
import type {
  AnalysisRun,
  ApiKeysState,
  AspectRatio,
  BlendMode,
  CaptionPayload,
  ChatEditorAction,
  Clip,
  ClipStatus,
  ClipWarning,
  CustomAspectSize,
  Cut,
  EndCandidate,
  InstalledBibleVersion,
  MediaItemTranscript,
  MediaLibraryItem,
  MotionTrackBinding,
  MotionTrackData,
  MotionTrackSample,
  MotionTrackSourceType,
  OverlayVisibilitySettings,
  PlanarQuadPoint,
  Project,
  ProjectMeta,
  ProjectSettings,
  ProjectTranscriptAsset,
  ReelDraft,
  SourceVideoClip,
  StartCandidate,
  SubprojectDef,
  TimelineMediaClip,
  TimelineTrackDef,
  TrackType,
  WaveformPeaksData,
  WordToken,
} from '../types/project';
import {
  clampCustomAspectSize,
  DEFAULT_CUSTOM_ASPECT_SIZE,
  resolveAspectDimensions,
} from '../lib/aspect';
import { createDefaultProject } from '../lib/defaults';
import {
  deleteMediaBlob,
  deleteProject,
  deleteWaveformPeaks,
  listProjects,
  getStreamableMediaUrl,
  loadApiKeys,
  loadGlobalDeepgramEnabled,
  loadInstalledBibles,
  loadLastProjectId,
  loadMediaBlob,
  loadProject,
  loadWaveformPeaks,
  resolveMediaBlobRecord,
  saveApiKeys,
  saveGlobalDeepgramEnabled,
  saveBibleVersion,
  deleteBibleVersion,
  extractAudioViaDesktop,
  saveLastProjectId,
  saveMediaBlob,
  saveProject,
  saveWaveformPeaks,
} from '../lib/storage';
import { mediaOnlyUsedBy } from '../lib/projectMedia';
import { buildManualCutFromRange, cutMatchesItsWords, snapCutToPhrase } from '../lib/cutHelpers';
import { syncCardsWithProjectDetails } from '../lib/projectDetailsSync';
import {
  buildSubprojectTranscript,
  findSubproject,
  resolveSubprojectMediaSources,
} from '../lib/subprojects';
import {
  applyOverlayClipPlacementOrMove,
  applyTimelinePlacementOrMove,
  attachCaptionMediaLinks,
  deleteGapOnTrackAndSyncTranscript,
  findOrCreateFreeVisualTrackAbove,
  getBaseMediaDuration,
  getMainAudioTrackId,
  getMainVisualTrackId,
  getMediaClipEnd,
  getNormalizedSourceClips,
  getNormalizedTracks,
  getTopVisualTrackId,
  hasCustomSourceVideoSequence,
  mapSourceClipsToTimeline,
  packTrackMagnetically,
  removeCaptionsForDeletedMedia,
  resolveVisualTrackOverlaps,
  shiftCaptionClipTiming,
  splitSourceClipAtOutputSec,
  splitTimelineMediaClipAt,
  syncLinkedCaptionsWithMediaMove,
  syncLinkedCaptionsWithMediaTrim,
  trimTimelineMediaClip,
  updateCaptionLinksAfterMediaSplit,
} from '../lib/videoTimeline';
import { formatTimecode } from '../lib/timeMap';
import {
  computeWaveformPeaks,
  decodeAudioRangeForExport,
} from '../lib/audioEngine';
import { spliceOrderedSegmentsFromPcm } from '../export/reelExporter';
import { mixTimelineAudioTracksToPcm } from '../export/multiTrackAudio';
import { transcribeAudioWithDeepgram } from '../lib/deepgram';
import { parseSrtTranscript } from '../lib/srtParser';
import {
  DEFAULT_CAPTION_PAYLOAD,
  extractAllWordsFromCaptionsOrTranscript,
  generateCaptionClipsFromWords,
  getEffectiveCaptionWords,
  type CaptionGenerationOptions,
} from '../lib/captionGenerator';
import { createStackLayoutFromPreset } from '../lib/captionLayouts';
import type { CaptionBlendMode, CaptionStackLayout, CaptionStackPresetId, OverlayDesignStyle } from '../types/project';
import { runAutoFillSectionF } from '../analysis/autoFill';
import { resolveScriptureVerses } from '../analysis/bibleLibrary';
import { loadKjvIndex } from '../analysis/kjvIndex';
import { resolvePunchlineConflictsAndDensity } from '../llm/orchestrator';
import { evaluateElementTransformAndFx } from '../lib/keyframes';
import {
  deleteMotionTrackFromElement,
  getActiveMotionTrack,
  renameMotionTrackOnElement,
} from '../lib/motionTracks';
import { getClipBaseBox, getMediaClipBaseBox } from '../render/previewElements';
import { FAMILY_LABELS, styleMeta, getDesignDefaults, projectHasVideo, themeOf } from '../render/overlayDesign';
import { applyOverlayDesignToAll, applyThemePackToProject, overlayFamilyOf, syncProjectTheme } from '../lib/applyOverlayDesign';
import { registerProjectThemes } from '../lib/customThemes';
import {
  buildAutoReframeKeyframes,
  buildMaskKeyframesFromTrack,
  buildOverlayPinKeyframes,
  createDefaultMaskConfig,
  mapSourceNormPointToCanvasNorm,
  mapSourceNormToCanvasNorm,
  type NormBox,
} from '../vision/trackingMath';
import {
  isVideoFile,
  extractAudioFromMediaFile,
  encodeStereoPcmToMonoWavBlob,
} from '../lib/videoAudioExtractor';

/**
 * Gets a video's audio as a 48 kHz stereo WAV. The desktop app uses ffmpeg on the stored copy
 * (`videoRef`) and saves the result as `audioRef` itself (`stored: true`); otherwise the whole
 * file is decoded in the page, which needs several times the video's size in memory.
 */
async function extractVideoAudio(
  file: File,
  videoRef: string,
  audioRef: string,
  onProgress: (progress: number, message: string) => void,
): Promise<{ audioBlob: Blob; duration: number; stored: boolean }> {
  onProgress(0.15, `Extracting audio from ${file.name}…`);
  const viaDesktop = await extractAudioViaDesktop(videoRef, audioRef, `${file.name}.wav`);
  if (viaDesktop) return { ...viaDesktop, stored: true };
  const extracted = await extractAudioFromMediaFile(file, onProgress, {
    targetSampleRate: 48000,
    targetChannels: 2,
    label: file.name,
  });
  return { audioBlob: extracted.audioBlob, duration: extracted.duration, stored: false };
}

export type PreviewToolMode =
  | 'transform'
  | 'track-box'
  | 'track-pixel'
  | 'track-plane'
  | 'track-brush'
  | 'mask-shape'
  | 'mask-brush'
  | 'mask-erase'
  | 'mask-ai-subject'
  /** Drag a box (or click) on one person to keep only them. */
  | 'mask-person';

export interface AiBrushStroke {
  isPositive: boolean;
  points: Array<{ x: number; y: number }>;
}

export interface PendingTrackSelection {
  targetKind: 'media' | 'clip';
  targetId: string;
  sourceType: MotionTrackSourceType;
  /** Raw source-media normalized coordinates `[0..1]`. */
  roi: NormBox;
  /** Preview canvas normalized coordinates `[0..1]`. */
  canvasRoi: NormBox;
  /** Optional 4-corner planar quad in raw source space `[TL, TR, BR, BL]`. */
  planeCorners?: PlanarQuadPoint[];
  /** Optional 4-corner planar quad in preview canvas space `[TL, TR, BR, BL]`. */
  canvasPlaneCorners?: PlanarQuadPoint[];
  anchorTimeSec: number;
  label?: string;
}

export interface DetectedAiPreviewCandidate {
  box: NormBox;
  canvasBox: NormBox;
  label: string;
  score: number;
  kind: 'human' | 'object';
}

export interface VisionJobStatus {
  busy: boolean;
  progress: number;
  message: string;
  activeModel?: string;
}

function resolveMappedTrackForAction(
  proj: Project,
  sourceClipId: string,
  dims: { w: number; h: number },
  trackId?: string,
): {
  track: MotionTrackData;
  srcMedia?: TimelineMediaClip;
  srcClip?: Clip;
  srcStart: number;
  mappedSamples: MotionTrackSample[];
} | null {
  const srcMedia = (proj.mediaClips ?? []).find((m) => m.id === sourceClipId);
  const srcClip = srcMedia ? undefined : proj.clips.find((c) => c.id === sourceClipId);
  const track = getActiveMotionTrack(srcMedia ?? srcClip, trackId);
  if (!track || track.samples.length === 0) return null;

  const srcStart = srcMedia ? srcMedia.timelineStart : srcClip?.start ?? 0;
  if (!srcMedia || track.coordinateSpace === 'canvas') {
    return { track, srcMedia, srcClip, srcStart, mappedSamples: track.samples };
  }

  const libItem = proj.mediaLibrary?.find((l) => l.id === srcMedia.mediaId);
  const srcW = libItem?.width || dims.w;
  const srcH = libItem?.height || dims.h;
  const zoom = libItem?.kind === 'image' ? 1.03 : 1;

  const mappedSamples = track.samples.map((s) => {
    const evalSrcTx = evaluateElementTransformAndFx(srcMedia, s.time, 1);
    const canvasBox = mapSourceNormToCanvasNorm(
      { cx: s.cx, cy: s.cy, w: s.w, h: s.h },
      srcW,
      srcH,
      dims.w,
      dims.h,
      evalSrcTx,
      zoom,
    );
    const corners = s.corners?.map((pt) =>
      mapSourceNormPointToCanvasNorm(pt, srcW, srcH, dims.w, dims.h, evalSrcTx, zoom),
    );
    const combinedRot =
      s.rotationDeg !== undefined || evalSrcTx.rotation
        ? (s.rotationDeg ?? 0) + (evalSrcTx.rotation ?? 0)
        : undefined;
    return {
      ...s,
      ...canvasBox,
      ...(corners ? { corners } : {}),
      ...(combinedRot !== undefined ? { rotationDeg: Number(combinedRot.toFixed(2)) } : {}),
    };
  });

  return { track, srcMedia, srcClip, srcStart, mappedSamples };
}

function withGlobalDeepgramFlag(
  p: Project,
  keys: ApiKeysState,
  globalEnabled: boolean,
): Project {
  const shouldEnable =
    Boolean(p.settings.flags?.enableDeepgramV2) ||
    globalEnabled ||
    keys.deepgramKey.trim().length > 0;
  if (shouldEnable === Boolean(p.settings.flags?.enableDeepgramV2)) return p;
  return {
    ...p,
    settings: {
      ...p.settings,
      flags: { ...p.settings.flags, enableDeepgramV2: shouldEnable },
    },
  };
}

/**
 * One track = one layer: overlays that land on top of each other (e.g. analysis graphics over the
 * caption track) move to a free track above. Reloading a project applies the same rule, so doing it
 * here keeps the timeline from rearranging itself after a restart.
 */
function withResolvedVisualTracks(p: Project): Project {
  const resolved = resolveVisualTrackOverlaps(getNormalizedTracks(p), p.mediaClips ?? [], p.clips);
  return { ...p, tracks: resolved.tracks, clips: resolved.clips };
}

function resyncProjectAfterCutChange(project: Project, nextCuts: Cut[]): Project {
  const withPunchlines = resolvePunchlineConflictsAndDensity(
    project.clips,
    project.settings.punchlineDensity,
    nextCuts,
  );
  const withAutoFill = runAutoFillSectionF({
    ...project,
    cuts: nextCuts,
    clips: withPunchlines,
  });
  return withResolvedVisualTracks({
    ...project,
    cuts: nextCuts,
    clips: withAutoFill,
  });
}

type UndoableProjectSlice = Pick<
  Project,
  | 'meta'
  | 'clipRange'
  | 'settings'
  | 'clips'
  | 'cuts'
  | 'tracks'
  | 'mediaClips'
  | 'sourceVideoClips'
  | 'reelDrafts'
  | 'startCandidate'
  | 'endCandidates'
>;

const ASPECT_RATIOS: readonly AspectRatio[] = ['16:9', '9:16', '1:1', '4:3', 'custom'];

/** The frame shape saved with a project (16:9 for projects saved before it was remembered). */
export function projectAspectRatio(p: Project): AspectRatio {
  const saved = p.settings?.aspectRatio;
  return saved && ASPECT_RATIOS.includes(saved) ? saved : '16:9';
}

/** Undo/redo restores settings, but the frame shape is a view choice: keep the current one. */
function keepAspect(restored: Project, current: Project): Project {
  return { ...restored, settings: { ...restored.settings, aspectRatio: current.settings?.aspectRatio } };
}

function snapshotUndoable(p: Project): UndoableProjectSlice {
  return structuredClone({
    meta: p.meta,
    clipRange: p.clipRange,
    settings: p.settings,
    clips: p.clips,
    cuts: p.cuts,
    tracks: p.tracks,
    mediaClips: p.mediaClips,
    sourceVideoClips: p.sourceVideoClips,
    reelDrafts: p.reelDrafts,
    startCandidate: p.startCandidate,
    endCandidates: p.endCandidates,
  });
}

function getInheritedCaptionStyle(clips: Clip[]): Partial<CaptionPayload> | undefined {
  const firstCap = clips.find(
    (c) => c.track === 'caption' && c.payload.type === 'caption',
  );
  if (!firstCap || firstCap.payload.type !== 'caption') return undefined;
  return {
    ...firstCap.payload.data,
    text: DEFAULT_CAPTION_PAYLOAD.text,
    words: undefined,
    wordItems: undefined,
    stackLayout: null,
  };
}

function buildLinkedCaptionsForMediaClip(
  p: Project,
  mediaClip: TimelineMediaClip,
  currentTracks: TimelineTrackDef[],
  existingMediaClips: TimelineMediaClip[],
  existingOverlays: Clip[],
): { tracks: TimelineTrackDef[]; clips: Clip[]; createdCount: number } {
  if (mediaClip.kind !== 'video' && mediaClip.kind !== 'audio' && mediaClip.kind !== 'subproject') {
    return { tracks: currentTracks, clips: existingOverlays, createdCount: 0 };
  }
  const mediaItem = p.mediaLibrary?.find((m) => m.id === mediaClip.mediaId);
  const linkedAsset = mediaItem
    ? p.transcripts?.find((t) => t.linkedMediaId === mediaItem.id)
    : undefined;
  const rawWords = mediaItem?.transcript?.words?.length
    ? mediaItem.transcript.words
    : (linkedAsset?.words ?? []);
  if (rawWords.length === 0) {
    return { tracks: currentTracks, clips: existingOverlays, createdCount: 0 };
  }

  const speed = mediaClip.speed && mediaClip.speed > 0 ? mediaClip.speed : 1;
  const clipDur = Math.max(0.25, (mediaClip.sourceEnd - mediaClip.sourceStart) / speed);
  const clipEnd = mediaClip.timelineStart + clipDur;

  const mappedWords: WordToken[] = rawWords
    .filter((w) => w.end >= mediaClip.sourceStart - 0.05 && w.start <= mediaClip.sourceEnd + 0.05)
    .map((w, idx) => {
      const start = Number(
        Math.max(
          mediaClip.timelineStart,
          mediaClip.timelineStart + (w.start - mediaClip.sourceStart) / speed,
        ).toFixed(3),
      );
      const end = Number(
        Math.min(
          clipEnd,
          Math.max(start + 0.06, mediaClip.timelineStart + (w.end - mediaClip.sourceStart) / speed),
        ).toFixed(3),
      );
      return { ...w, index: idx, start, end };
    });

  if (mappedWords.length === 0) {
    return { tracks: currentTracks, clips: existingOverlays, createdCount: 0 };
  }

  const generated = generateCaptionClipsFromWords(
    mappedWords,
    { start: mediaClip.timelineStart, end: clipEnd },
    { styleTemplate: getInheritedCaptionStyle(existingOverlays) },
  );
  if (generated.length === 0) {
    return { tracks: currentTracks, clips: existingOverlays, createdCount: 0 };
  }

  const cleanedOverlays = existingOverlays.filter((c) => c.linkedMediaClipId !== mediaClip.id);
  const aboveRefTrack =
    mediaClip.kind === 'audio' ? getMainVisualTrackId(currentTracks) : mediaClip.trackId;
  const spans = generated.map((c) => ({ start: c.start, end: c.end }));
  const targetTrack = findOrCreateFreeVisualTrackAbove(
    currentTracks,
    existingMediaClips,
    cleanedOverlays,
    aboveRefTrack,
    spans,
  );
  const tagged = generated.map((c) => ({
    ...c,
    trackId: targetTrack.trackId,
    linkedMediaClipId: mediaClip.id,
  }));

  return {
    tracks: targetTrack.tracks,
    clips: [...cleanedOverlays, ...tagged],
    createdCount: tagged.length,
  };
}

function applyMediaClipMoveUpdate(
  p: Project,
  clipId: string,
  nextTimelineStart: number,
  targetTrackId: string | undefined,
  allowCreateTrackOnOverlap: boolean,
): Project {
  const all = p.mediaClips ?? [];
  const target = all.find((c) => c.id === clipId);
  if (!target) return p;
  const tracks = getNormalizedTracks(p);
  const placed = applyTimelinePlacementOrMove({
    clips: all,
    tracks,
    movingClip: target,
    desiredStart: nextTimelineStart,
    targetTrackId: targetTrackId ?? target.trackId,
    magnetEnabled: Boolean(p.magnetEnabled),
    allowCreateTrackOnOverlap,
    overlayClips: p.clips,
  });

  let nextClips = placed.clips;
  const delta = placed.placedClip.timelineStart - target.timelineStart;
  if (p.linkVideoAudio !== false && target.linkGroupId && Math.abs(delta) > 0.001) {
    nextClips = nextClips.map((c) =>
      c.id !== clipId && c.linkGroupId === target.linkGroupId
        ? {
            ...c,
            timelineStart: Math.max(0, Number((c.timelineStart + delta).toFixed(3))),
          }
        : c,
    );
  }

  const syncedOverlays = syncLinkedCaptionsWithMediaMove(
    p.clips,
    all,
    nextClips,
    p.linkVideoAudio !== false,
  );
  const finalState = allowCreateTrackOnOverlap
    ? resolveVisualTrackOverlaps(placed.tracks, nextClips, syncedOverlays)
    : { tracks: placed.tracks, clips: syncedOverlays };

  return {
    ...p,
    tracks: finalState.tracks,
    mediaClips: nextClips,
    clips: finalState.clips,
  };
}

function applyOverlayClipMoveUpdate(
  p: Project,
  clipId: string,
  nextStart: number,
  targetTrackId: string | undefined,
  allowCreateTrackOnOverlap: boolean,
): Project {
  const target = p.clips.find((c) => c.id === clipId);
  if (!target) return p;
  const tracks = getNormalizedTracks(p);
  const topV = getTopVisualTrackId(tracks);
  const dur = Math.max(0.25, target.end - target.start);
  const res = applyOverlayClipPlacementOrMove({
    overlayClips: p.clips,
    mediaClips: p.mediaClips ?? [],
    tracks,
    movingClip: target,
    desiredStart: nextStart,
    desiredEnd: nextStart + dur,
    targetTrackId: targetTrackId ?? target.trackId ?? topV,
    allowCreateTrackOnOverlap,
  });

  const delta = Number((res.placedClip.start - target.start).toFixed(3));
  let finalPlaced = res.placedClip;
  if (Math.abs(delta) > 0.0005 && target.payload.type === 'caption') {
    const shifted = shiftCaptionClipTiming(target, delta);
    finalPlaced = {
      ...shifted,
      trackId: res.placedClip.trackId,
      start: res.placedClip.start,
      end: res.placedClip.end,
    };
  }

  return {
    ...p,
    tracks: res.tracks,
    clips: res.clips.map((c) => (c.id === clipId ? finalPlaced : c)),
  };
}

function hydrateLegacyProjectStructure(p: Project): Project {
  // Themes saved with the project draw even if they are not in this computer's library
  registerProjectThemes(p);
  const tracks = getNormalizedTracks(p);
  const lib: MediaLibraryItem[] = [...(p.mediaLibrary ?? [])];
  const transcripts: ProjectTranscriptAsset[] = [...(p.transcripts ?? [])];
  const mediaClips: TimelineMediaClip[] = [...(p.mediaClips ?? [])];
  let changed = !p.tracks || p.tracks.length === 0;

  // Migrate legacy primary audio / speaker video into Media Library & Track v1/a1 if empty
  const dur = Math.max(
    0.5,
    p.audio.duration || 0,
    p.words.at(-1)?.end ?? 0,
    p.clipRange.end || 0,
  );
  const sp = p.meta.speakerMedia;

  let primaryVideoLibId: string | undefined;
  let primaryAudioLibId: string | undefined;

  if (sp?.blobRef) {
    const existingVid = lib.find((m) => m.blobRef === sp.blobRef);
    if (existingVid) {
      primaryVideoLibId = existingVid.id;
    } else {
      primaryVideoLibId = `lib-vid-${p.id}`;
      lib.push({
        id: primaryVideoLibId,
        kind: sp.mediaType,
        name: sp.name,
        blobRef: sp.blobRef,
        mimeType: sp.mediaType === 'video' ? 'video/mp4' : 'image/png',
        fileSize: p.audio.fileSize || 0,
        durationSec: sp.mediaType === 'image' ? 10 : dur,
        audioBlobRef: p.audio.blobRef ?? undefined,
        addedAt: p.createdAt,
      });
      changed = true;
    }
  }

  if (p.audio.blobRef) {
    const existingAud = lib.find(
      (m) => m.blobRef === p.audio.blobRef || m.audioBlobRef === p.audio.blobRef,
    );
    if (existingAud) {
      primaryAudioLibId = existingAud.id;
    } else {
      primaryAudioLibId = `lib-aud-${p.id}`;
      lib.push({
        id: primaryAudioLibId,
        kind: 'audio',
        name: p.audio.fileName || 'Sermon Audio',
        blobRef: p.audio.blobRef,
        mimeType: p.audio.mimeType || 'audio/mpeg',
        fileSize: p.audio.fileSize || 0,
        durationSec: p.audio.duration || dur,
        addedAt: p.createdAt,
      });
      changed = true;
    }
  }

  if (mediaClips.length === 0 && (primaryVideoLibId || primaryAudioLibId)) {
    const baseSlices = p.sourceVideoClips && p.sourceVideoClips.length > 0 ? p.sourceVideoClips : null;
    if (baseSlices) {
      let cursor = 0;
      for (const s of baseSlices) {
        const d = Math.max(0.2, s.end - s.start);
        const linkId = primaryVideoLibId && primaryAudioLibId ? `link-${s.id}` : undefined;
        if (primaryVideoLibId) {
          mediaClips.push({
            id: `mc-v-${s.id}`,
            trackId: 'v1',
            kind: sp?.mediaType === 'image' ? 'image' : 'video',
            mediaId: primaryVideoLibId,
            name: sp?.name || 'Main Video',
            timelineStart: cursor,
            sourceStart: s.start,
            sourceEnd: s.end,
            mediaDurationSec: dur,
            linkGroupId: linkId,
            transitionIn: s.transitionIn,
          });
        }
        if (primaryAudioLibId) {
          mediaClips.push({
            id: `mc-a-${s.id}`,
            trackId: 'a1',
            kind: 'audio',
            mediaId: primaryAudioLibId,
            name: p.audio.fileName || 'Main Audio',
            timelineStart: cursor,
            sourceStart: s.start,
            sourceEnd: s.end,
            mediaDurationSec: p.audio.duration || dur,
            linkGroupId: linkId,
            audioTransitionIn: s.audioTransitionIn,
          });
        }
        cursor += d;
      }
      changed = true;
    } else {
      const linkId = primaryVideoLibId && primaryAudioLibId ? `link-main-${p.id}` : undefined;
      if (primaryVideoLibId && sp) {
        mediaClips.push({
          id: `mc-v-main-${p.id}`,
          trackId: 'v1',
          kind: sp.mediaType,
          mediaId: primaryVideoLibId,
          name: sp.name,
          timelineStart: 0,
          sourceStart: 0,
          sourceEnd: sp.mediaType === 'image' ? dur : dur,
          mediaDurationSec: dur,
          linkGroupId: linkId,
        });
      }
      if (primaryAudioLibId) {
        mediaClips.push({
          id: `mc-a-main-${p.id}`,
          trackId: 'a1',
          kind: 'audio',
          mediaId: primaryAudioLibId,
          name: p.audio.fileName || 'Main Audio',
          timelineStart: 0,
          sourceStart: 0,
          sourceEnd: p.audio.duration || dur,
          mediaDurationSec: p.audio.duration || dur,
          linkGroupId: linkId,
        });
      }
      if (mediaClips.length > 0) changed = true;
    }
  }

  let activeTranscriptId = p.activeTranscriptId ?? null;
  if (transcripts.length === 0 && p.words.length > 0) {
    const trId = `tr-main-${p.id}`;
    transcripts.push({
      id: trId,
      name: 'Primary Transcript',
      wordCount: p.words.length,
      durationSec: p.words.at(-1)?.end ?? 0,
      words: p.words,
      lines: p.lines,
      linkedMediaId: primaryAudioLibId ?? primaryVideoLibId,
      addedAt: p.createdAt,
    });
    activeTranscriptId = trId;
    changed = true;
  }

  const resolvedVisuals = resolveVisualTrackOverlaps(tracks, mediaClips, p.clips);
  const topV = getTopVisualTrackId(tracks);
  const visualLayoutChanged =
    resolvedVisuals.tracks.length !== tracks.length ||
    resolvedVisuals.clips.some((c, i) => c.trackId !== (p.clips[i]?.trackId ?? topV));
  if (visualLayoutChanged) {
    changed = true;
  }

  // Older AI cuts only covered the dated words ("the last month in the year,"). Widen the ones
  // nobody has hand-adjusted to their whole phrase so the removal isn't noticeable.
  let cuts = p.cuts;
  if ((p.words?.length ?? 0) > 0 && (p.cuts?.length ?? 0) > 0) {
    let cutsChanged = false;
    const snapped = p.cuts.map((c) => {
      if (c.category === 'manual' || c.suggestion !== 'cut' || !cutMatchesItsWords(c, p.words)) return c;
      const next = snapCutToPhrase(c, p.words, p.clipRange);
      if (next !== c) cutsChanged = true;
      return next;
    });
    if (cutsChanged) {
      cuts = snapped;
      changed = true;
    }
  }

  if (!changed) return p;
  return {
    ...p,
    cuts,
    tracks: visualLayoutChanged ? resolvedVisuals.tracks : tracks,
    clips: visualLayoutChanged ? resolvedVisuals.clips : p.clips,
    mediaLibrary: lib,
    transcripts,
    activeTranscriptId,
    mediaClips,
    linkVideoAudio: p.linkVideoAudio ?? true,
  };
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function schedulePersist(project: Project): void {
  if (typeof indexedDB === 'undefined') return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void saveProject(project);
    void saveLastProjectId(project.id);
  }, 280);
}

export interface EditorStoreState {
  project: Project;
  projectsList: Array<{ id: string; name: string; updatedAt: number }>;
  apiKeys: ApiKeysState;
  bibleVersions: InstalledBibleVersion[];
  waveform: WaveformPeaksData | null;
  waveformProgress: number | null;
  audioObjectUrl: string | null;
  audioBlob: Blob | null;
  mediaObjectUrls: Record<string, string>;
  /** Blob refs whose file couldn't be found in any store after reload (shown as "Relink" in the library) */
  missingMediaRefs: string[];
  mediaWaveforms: Record<string, WaveformPeaksData>;
  playheadSec: number;
  seekNonce: number;
  isPlaying: boolean;
  playbackRate: number;
  viewMode: 'withCuts' | 'original';
  editorMode: 'sermon' | 'reel';
  inspectorTab: 'inspector' | 'captions' | 'review' | 'chat';
  openSubprojectIds: string[];
  activeSubprojectId: string | null;
  activeReelId: string | null;
  selectedVideoSegmentId: string | null;
  selectedMediaClipId: string | null;
  selectedMediaClipIds: string[];
  aspectRatio: AspectRatio;
  customAspectSize: CustomAspectSize;
  selectedClipId: string | null;
  selectedClipIds: string[];
  selectedCutId: string | null;
  reviewMode: boolean;
  reviewIndex: number;
  pointerPlayMode: boolean;
  /**
   * P-mode skim: where the playhead needle stays while the dashed skim line previews other frames
   * (null when nothing is pending). Play / arrow keys commit the skim position.
   */
  playheadAnchorSec: number | null;
  previewToolMode: PreviewToolMode;
  previewBrushRadiusPx: number;
  aiBrushIsNegative: boolean;
  aiSubjectStrokes: AiBrushStroke[];
  pendingTrackSelection: PendingTrackSelection | null;
  aiDetectedCandidates: DetectedAiPreviewCandidate[];
  visionJobStatus: VisionJobStatus | null;
  maskCacheVersion: number;
  statusMessage: string;
  past: UndoableProjectSlice[];
  future: UndoableProjectSlice[];
  initialized: boolean;

  initStore: () => Promise<void>;
  forceInitializeFallback: () => void;
  createNewProject: (name?: string) => Promise<void>;
  switchProject: (id: string) => Promise<void>;
  removeProject: (id: string) => Promise<void>;
  setApiKeys: (keys: Partial<ApiKeysState>) => Promise<void>;
  setStatusMessage: (msg: string) => void;

  importAudioFile: (file: File) => Promise<void>;
  clearProjectAudio: () => Promise<void>;
  importSrtText: (content: string, fileName?: string) => Promise<void>;
  clearProjectTranscript: () => Promise<void>;
  importSpeakerMedia: (file: File) => Promise<void>;
  clearSpeakerMedia: () => Promise<void>;
  attachBrollMedia: (clipId: string, file: File, shotId?: string) => Promise<void>;
  /** Uses an image or video already in the Media Library as a B-roll clip's (or beat's) footage. */
  setBrollFromLibrary: (clipId: string, mediaId: string, shotId?: string) => void;
  /** Takes the footage off a B-roll clip (or one beat), back to "B-roll needed". */
  clearBrollMedia: (clipId: string, shotId?: string) => void;
  resolveMediaUrl: (blobRef: string) => Promise<string | null>;

  importMediaToLibrary: (
    files: FileList | File[],
    opts?: { placeOnTimeline?: boolean },
  ) => Promise<MediaLibraryItem[]>;
  removeMediaFromLibrary: (mediaId: string) => Promise<void>;
  /** Re-attach the original file to a library item whose stored copy is missing (keeps all timeline edits) */
  relinkMediaItem: (mediaId: string, file: File) => Promise<void>;
  placeMediaOnTimeline: (
    mediaId: string,
    opts?: { trackId?: string; timelineStart?: number; includeAudio?: boolean },
  ) => void;
  activateTranscriptAsset: (
    transcriptId: string,
    mode?: 'replace' | 'append',
  ) => Promise<void>;
  removeTranscriptAsset: (transcriptId: string) => Promise<void>;

  addTimelineTrack: (kind: 'visual' | 'audio') => void;
  removeTimelineTrack: (trackId: string) => void;
  updateTimelineTrack: (trackId: string, patch: Partial<TimelineTrackDef>) => void;
  setLinkVideoAudio: (linked: boolean) => void;
  setSnappingEnabled: (enabled: boolean) => void;
  setMagnetEnabled: (enabled: boolean) => void;
  setSelectedMediaClipId: (id: string | null) => void;
  updateMediaClip: (
    clipId: string,
    patch: Partial<TimelineMediaClip>,
    recordHistory?: boolean,
  ) => void;
  trimMediaClipEdge: (
    clipId: string,
    edge: 'start' | 'end',
    targetTimelineSec: number,
    recordHistory?: boolean,
  ) => void;
  moveMediaClip: (
    clipId: string,
    nextTimelineStart: number,
    targetTrackId?: string,
    recordHistory?: boolean,
  ) => void;
  commitMediaClipPosition: (
    clipId: string,
    nextTimelineStart: number,
    targetTrackId?: string,
  ) => void;
  moveOverlayClip: (
    clipId: string,
    nextStart: number,
    targetTrackId?: string,
    recordHistory?: boolean,
  ) => void;
  commitOverlayClipPosition: (
    clipId: string,
    nextStart: number,
    targetTrackId?: string,
  ) => void;
  splitMediaClipAt: (clipId: string, timelineSec: number) => void;
  deleteMediaClip: (clipId: string) => void;
  detachAudioFromVideoClip: (clipId: string) => void;
  reattachAudioToVideoClip: (clipId: string) => void;
  deleteTimelineGap: (trackId: string, gapStart: number, gapEnd: number) => void;
  transcribeMediaLibraryItem: (
    mediaId: string,
    opts?: {
      onProgress?: (progress: number, message: string) => void;
    },
  ) => Promise<number>;
  generateCaptionsForMediaClip: (mediaClipId: string) => number;
  transcribeTimelineEdit: (opts?: {
    onProgress?: (progress: number, message: string) => void;
  }) => Promise<number>;

  generateCaptionsFromTranscript: (opts?: CaptionGenerationOptions) => number;
  rechunkCaptionsFromCurrent: (
    maxWordsPerClip: number,
    styleOverride?: Partial<CaptionPayload>,
  ) => number;
  applyStyleToAllCaptions: (
    style: Partial<CaptionPayload> & {
      opacity?: number;
      blendMode?: CaptionBlendMode;
      posX?: number;
      posY?: number;
      scale?: number;
      rotation?: number;
      flipX?: boolean;
      flipY?: boolean;
      keyframes?: Clip['keyframes'];
      trackId?: string;
    },
  ) => void;
  nudgeAllCaptions: (deltaSec: number) => void;
  splitCaptionClipAtWord: (clipId: string, wordIdx: number) => void;
  mergeCaptionWordWithNext: (clipId: string, wordIdx: number) => void;
  deleteCaptionWord: (clipId: string, wordIdx: number) => void;
  applyStackLayoutToAllCaptions: (
    presetOrLayout: CaptionStackPresetId | CaptionStackLayout,
  ) => void;
  clearAllCaptions: () => void;

  installBibleVersion: (bible: InstalledBibleVersion) => Promise<void>;
  removeBibleVersion: (id: string) => Promise<void>;
  /** Re-fills verse text on every scripture clip set to this version. Returns clips updated. */
  refillScriptureVersion: (versionId: string) => Promise<number>;

  setPlayheadSec: (sec: number) => void;
  seekPlayhead: (sec: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  setViewMode: (mode: 'withCuts' | 'original') => void;
  setEditorMode: (mode: 'sermon' | 'reel') => void;
  setInspectorTab: (tab: 'inspector' | 'captions' | 'review' | 'chat') => void;
  openSubprojectTab: (subprojectId: string) => void;
  closeSubprojectTab: (subprojectId: string) => void;
  switchToMainTimeline: () => void;
  saveReelsAsSubprojects: (reels: ReelDraft[]) => SubprojectDef[];
  setActiveReelId: (id: string | null) => void;
  setSelectedVideoSegmentId: (id: string | null) => void;
  setAspectRatio: (ratio: AspectRatio) => void;
  setCustomAspectSize: (size: CustomAspectSize) => void;
  setSelectedClipId: (id: string | null) => void;
  toggleClipSelection: (clipId: string) => void;
  toggleMediaClipSelection: (mediaClipId: string) => void;
  setMultiSelection: (clipIds: string[], mediaClipIds: string[]) => void;
  clearTimelineSelection: () => void;
  moveSelectedTimelineItems: (deltaSec: number, recordHistory?: boolean) => void;
  deleteSelectedTimelineItems: () => void;
  setSelectedCutId: (id: string | null) => void;
  setReviewMode: (enabled: boolean) => void;
  setReviewIndex: (index: number) => void;
  setPointerPlayMode: (enabled: boolean) => void;
  setPreviewToolMode: (mode: PreviewToolMode) => void;
  setPreviewBrushRadiusPx: (radius: number) => void;
  setAiBrushIsNegative: (neg: boolean) => void;
  setAiSubjectStrokes: (strokes: AiBrushStroke[]) => void;
  setPendingTrackSelection: (sel: PendingTrackSelection | null) => void;
  setAiDetectedCandidates: (candidates: DetectedAiPreviewCandidate[]) => void;
  setVisionJobStatus: (status: VisionJobStatus | null) => void;
  bumpMaskCacheVersion: () => void;
  selectActiveMotionTrack: (targetKind: 'media' | 'clip', targetId: string, trackId: string) => void;
  renameMotionTrack: (targetKind: 'media' | 'clip', targetId: string, trackId: string, name: string) => void;
  deleteMotionTrack: (targetKind: 'media' | 'clip', targetId: string, trackId: string) => void;
  clearTrackBinding: (targetKind: 'media' | 'clip', targetId: string, clearKeyframes?: boolean) => void;
  applyTrackPinToTarget: (
    sourceClipId: string,
    targetKind: 'media' | 'clip',
    targetId: string,
    opts?: {
      trackId?: string;
      offsetX?: number;
      offsetY?: number;
      trackPosition?: boolean;
      trackScale?: boolean;
      trackRotation?: boolean;
      followSpeed?: number;
      smoothingWindow?: number;
    },
  ) => void;
  applyTrackAutoReframe: (
    sourceMediaClipId: string,
    targetAspect?: AspectRatio,
    opts?: {
      trackId?: string;
      verticalFollow?: boolean;
      deadZoneNorm?: number;
      followSpeed?: number;
      smoothingWindow?: number;
    },
  ) => void;
  applyTrackMaskLock: (
    targetKind: 'media' | 'clip',
    targetId: string,
    sourceClipId?: string,
    sourceTrackId?: string,
  ) => void;
  createPinnedCalloutFromTrack: (
    sourceClipId: string,
    opts?: {
      trackId?: string;
      labelText?: string;
      bgColor?: string;
      textColor?: string;
      followSpeed?: number;
      trackScale?: boolean;
      trackRotation?: boolean;
    },
  ) => void;
  createTrackedBlurRegionClip: (sourceMediaClipId: string, blurStrength?: number, trackId?: string) => void;
  setSkimHoverSec: (sec: number | null) => void;
  getSkimHoverSec: () => number | null;
  setPlayheadAnchorSec: (sec: number | null) => void;
  /** Moves the playhead to the pending skim position; returns it, or null if no skim was pending. */
  commitSkim: () => number | null;

  updateMeta: (patch: Partial<ProjectMeta>) => void;
  updateBrand: (patch: Partial<ProjectMeta['brand']>) => void;
  /** Brings every title / Now Ministering card in line with the project details. */
  syncCardsToProjectDetails: () => void;
  /** Uploads a speaker photo used by every Now Ministering card (unless a card picks its own). */
  setSpeakerPhotoFile: (file: File) => Promise<void>;
  setSpeakerPhotoRef: (blobRef: string | undefined) => void;
  updateSettings: (patch: Partial<ProjectSettings>) => void;
  setOverlayVisibility: (patch: Partial<OverlayVisibilitySettings>) => void;
  /** `recordHistory: false` while dragging an In/Out marker (only the first move is an undo step). */
  setClipRange: (start: number, end: number, recordHistory?: boolean) => void;
  /** Sets the clip range In (I) / Out (O) point at the playhead. */
  markClipIn: () => void;
  markClipOut: () => void;
  setProjectName: (name: string) => void;

  splitSourceVideoAt: (outputSec: number) => void;
  updateSourceVideoClip: (
    id: string,
    patch: Partial<SourceVideoClip>,
    pushHistory?: boolean,
  ) => void;
  deleteSourceVideoClip: (id: string) => void;
  moveSourceVideoClip: (id: string, dir: -1 | 1) => void;

  addClip: (clip: Clip) => void;
  updateClip: (id: string, patch: Partial<Clip>, pushHistory?: boolean) => void;
  /** Copy a scripture/quote clip's look to all others of its kind (skipping locked ones); returns how many changed. */
  applyOverlayDesignToAll: (clipId: string) => number;
  /** Apply one theme pack to every overlay family (locked clips keep their look); returns clips changed. */
  applyThemePack: (style: OverlayDesignStyle) => number;
  /** Theme colour shared by every overlay family (undefined = the theme style's own colour). */
  setThemeColor: (color: string | undefined) => void;
  deleteClip: (id: string) => void;
  splitClipAtTime: (id: string, sourceSec: number) => void;
  setClipStatus: (id: string, status: ClipStatus) => void;
  acceptHighConfidenceClips: (threshold?: number) => void;
  replaceTrackClips: (track: TrackType, newClips: Clip[], preserveManual?: boolean) => void;
  setAllClips: (clips: Clip[]) => void;

  setCuts: (cuts: Cut[]) => void;
  updateCut: (id: string, patch: Partial<Cut>) => void;
  addCut: (cut: Cut) => void;
  deleteCut: (id: string) => void;
  acceptHighMediumCuts: () => void;
  applyCutVerdicts: (verdicts: Record<string, boolean>) => void;
  applyAiChatActions: (actions: ChatEditorAction[]) => string[];

  setStartAndEndCandidates: (
    startCandidate: StartCandidate | null,
    endCandidates: EndCandidate[],
  ) => void;
  recordAnalysisRun: (run: AnalysisRun) => void;
  nudgeTranscriptSync: (deltaSec: number) => Promise<void>;
  setReelDrafts: (reels: ReelDraft[]) => void;
  saveReelDraft: (reel: ReelDraft) => void;
  deleteReelDraft: (reelId: string) => void;

  undo: () => void;
  redo: () => void;
}

export const useProjectStore = create<EditorStoreState>((set, get) => {
  const mutateUndoable = (
    updater: (project: Project) => Project,
    recordHistory = true,
  ) => {
    const { project, past } = get();
    const nextPast = recordHistory
      ? [...past.slice(-49), snapshotUndoable(project)]
      : past;
    const updated = { ...updater(project), updatedAt: Date.now() };
    set({
      project: updated,
      past: nextPast,
      future: recordHistory ? [] : get().future,
    });
    schedulePersist(updated);
  };

  const refreshProjectsList = async () => {
    const all = await listProjects();
    set({
      projectsList: all.map((p) => ({
        id: p.id,
        name: p.name,
        updatedAt: p.updatedAt,
      })),
    });
  };

  let hydrationGeneration = 0;

  const hydrateProjectBlobs = async (project: Project) => {
    const myGen = ++hydrationGeneration;

    // Revoke previous project's blob URLs cleanly when switching/reloading
    const prevAudioUrl = get().audioObjectUrl;
    if (prevAudioUrl) {
      try {
        URL.revokeObjectURL(prevAudioUrl);
      } catch {
        // Ignore
      }
    }
    for (const url of Object.values(get().mediaObjectUrls)) {
      if (url.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore
        }
      }
    }

    set({
      audioObjectUrl: null,
      audioBlob: null,
      mediaObjectUrls: {},
      missingMediaRefs: [],
      mediaWaveforms: {},
      waveform: null,
    });

    const visualRefs = new Set<string>();
    const audioRefs = new Set<string>();

    if (project.meta.speakerMedia?.blobRef) {
      visualRefs.add(project.meta.speakerMedia.blobRef);
    }
    if (project.settings.speakerPhotoBlobRef) {
      visualRefs.add(project.settings.speakerPhotoBlobRef);
    }
    for (const item of project.mediaLibrary ?? []) {
      if (item.blobRef) {
        if (item.kind === 'audio') audioRefs.add(item.blobRef);
        else visualRefs.add(item.blobRef);
      }
      if (item.audioBlobRef) audioRefs.add(item.audioBlobRef);
    }
    for (const clip of project.clips) {
      if (clip.payload.type === 'broll') {
        if (clip.payload.data.mediaBlobRef) visualRefs.add(clip.payload.data.mediaBlobRef);
        for (const shot of clip.payload.data.shots) {
          if (shot.mediaBlobRef) visualRefs.add(shot.mediaBlobRef);
        }
      }
    }

    const hydrateVisualRef = async (ref: string) => {
      try {
        // Stream from the disk store when it has the file (multi-GB videos never load into memory);
        // otherwise fall back to IndexedDB / in-memory copies.
        let url = await getStreamableMediaUrl(ref);
        if (!url) {
          const rec = await loadMediaBlob(ref);
          if (myGen !== hydrationGeneration) return;
          if (!rec) {
            const name =
              project.mediaLibrary?.find((m) => m.blobRef === ref)?.name ??
              (project.meta.speakerMedia?.blobRef === ref ? project.meta.speakerMedia.name : undefined);
            set((s) =>
              s.missingMediaRefs.includes(ref)
                ? s
                : {
                    missingMediaRefs: [...s.missingMediaRefs, ref],
                    statusMessage: `Couldn't find the saved copy of ${name ?? 'a media file'}. Open the Media Library and click "Relink file" to reattach it. Your edits are kept.`,
                  },
            );
            return;
          }
          url = URL.createObjectURL(rec.blob);
        }
        if (myGen !== hydrationGeneration) return;
        set((s) =>
          myGen === hydrationGeneration
            ? { mediaObjectUrls: { ...s.mediaObjectUrls, [ref]: url } }
            : s,
        );
      } catch {
        // Keep other assets hydrating even if one file fails
      }
    };

    const hydratePrimaryAudio = async () => {
      const primaryAudioRef = project.audio.blobRef;
      if (!primaryAudioRef) return;
      try {
        const rec = await loadMediaBlob(primaryAudioRef);
        if (!rec || myGen !== hydrationGeneration) return;
        const url = URL.createObjectURL(rec.blob);
        set((s) =>
          myGen === hydrationGeneration
            ? {
                audioBlob: rec.blob,
                audioObjectUrl: url,
                ...(audioRefs.has(primaryAudioRef)
                  ? { mediaObjectUrls: { ...s.mediaObjectUrls, [primaryAudioRef]: url } }
                  : {}),
              }
            : s,
        );
      } catch {
        // Ignore audio hydration failure
      }
    };

    const hydrateAudioRef = async (ref: string) => {
      if (ref === project.audio.blobRef) return;
      try {
        const rec = await loadMediaBlob(ref);
        if (!rec || myGen !== hydrationGeneration) return;
        const url = URL.createObjectURL(rec.blob);
        set((s) =>
          myGen === hydrationGeneration
            ? { mediaObjectUrls: { ...s.mediaObjectUrls, [ref]: url } }
            : s,
        );
      } catch {
        // Ignore
      }
    };

    const hydrateWaveforms = async () => {
      try {
        const mainWf = (await loadWaveformPeaks(project.id)) ?? null;
        if (myGen === hydrationGeneration && mainWf) {
          set({ waveform: mainWf });
        }
      } catch {
        // Ignore
      }
      await Promise.allSettled(
        (project.mediaLibrary ?? [])
          .filter((item) => item.kind === 'audio' || item.audioBlobRef)
          .map(async (item) => {
            try {
              const w = await loadWaveformPeaks(`media-${item.id}`);
              if (w && myGen === hydrationGeneration) {
                set((s) => ({
                  mediaWaveforms: { ...s.mediaWaveforms, [item.id]: w },
                }));
              }
            } catch {
              // Ignore
            }
          }),
      );
    };

    // Prioritize visual thumbnails & preview videos in parallel first, then audio & waveforms
    await Promise.allSettled(Array.from(visualRefs, hydrateVisualRef));
    if (myGen !== hydrationGeneration) return;
    await Promise.allSettled([
      hydratePrimaryAudio(),
      ...Array.from(audioRefs, hydrateAudioRef),
      hydrateWaveforms(),
    ]);
  };

  let liveSkimHoverSec: number | null = null;
  let initInflightPromise: Promise<void> | null = null;

  const markInitializedWithFallback = (reason?: string) => {
    if (get().initialized) return;
    const fallback = hydrateLegacyProjectStructure(createDefaultProject());
    set({
      project: fallback,
      initialized: true,
      past: [],
      future: [],
      ...(reason ? { statusMessage: reason } : {}),
    });
  };

  return {
    project: createDefaultProject(),
    projectsList: [],
    apiKeys: { geminiKey: '', claudeKey: '', deepgramKey: '' },
    bibleVersions: [],
    waveform: null,
    waveformProgress: null,
    audioObjectUrl: null,
    audioBlob: null,
    mediaObjectUrls: {},
    missingMediaRefs: [],
    mediaWaveforms: {},
    playheadSec: 0,
    seekNonce: 0,
    isPlaying: false,
    playbackRate: 1,
    viewMode: 'withCuts',
    editorMode: 'sermon',
    inspectorTab: 'inspector',
    openSubprojectIds: [],
    activeSubprojectId: null,
    activeReelId: null,
    selectedVideoSegmentId: null,
    selectedMediaClipId: null,
    selectedMediaClipIds: [],
    aspectRatio: '16:9',
    customAspectSize: { ...DEFAULT_CUSTOM_ASPECT_SIZE },
    selectedClipId: null,
    selectedClipIds: [],
    selectedCutId: null,
    reviewMode: false,
    reviewIndex: 0,
    pointerPlayMode: false,
    previewToolMode: 'transform',
    playheadAnchorSec: null,
    previewBrushRadiusPx: 28,
    aiBrushIsNegative: false,
    aiSubjectStrokes: [],
    pendingTrackSelection: null,
    aiDetectedCandidates: [],
    visionJobStatus: null,
    maskCacheVersion: 0,
    statusMessage: '',
    past: [],
    future: [],
    initialized: false,

    initStore: async () => {
      if (get().initialized) return;
      if (initInflightPromise) return initInflightPromise;

      const watchdog = setTimeout(() => {
        if (!get().initialized) {
          console.warn('[SermonCutter] initStore watchdog unblocked slow storage load.');
          markInitializedWithFallback('Storage took too long; opened default workspace.');
        }
      }, 5000);

      initInflightPromise = (async () => {
        try {
          const [keys, lastId, all, bibles, dgGlobal] = await Promise.all([
            loadApiKeys().catch(() => ({ geminiKey: '', claudeKey: '', deepgramKey: '' })),
            loadLastProjectId().catch(() => undefined),
            listProjects().catch(() => []),
            loadInstalledBibles().catch(() => []),
            loadGlobalDeepgramEnabled().catch(() => false),
          ]);

          let active: Project | undefined = lastId
            ? await loadProject(lastId).catch(() => undefined)
            : undefined;
          if (!active && all.length > 0) active = all[0];
          if (!active) {
            active = createDefaultProject();
            active = withGlobalDeepgramFlag(active, keys, dgGlobal);
            await saveProject(active).catch(() => undefined);
            await saveLastProjectId(active.id).catch(() => undefined);
          } else {
            active = withGlobalDeepgramFlag(active, keys, dgGlobal);
          }
          active = hydrateLegacyProjectStructure(active);

          set({
            project: active,
            customAspectSize: clampCustomAspectSize(active.settings.customAspectSize),
            aspectRatio: projectAspectRatio(active),
            editorMode: 'sermon',
            apiKeys: keys,
            bibleVersions: bibles,
            playheadSec: active.clipRange.start || 0,
            seekNonce: get().seekNonce + 1,
            isPlaying: false,
            initialized: true,
            past: [],
            future: [],
          });
          void hydrateProjectBlobs(active).catch((err) =>
            console.warn('[SermonCutter] Blob hydration warning:', err),
          );
          void refreshProjectsList().catch((err) =>
            console.warn('[SermonCutter] Refresh projects list warning:', err),
          );
        } catch (err) {
          console.warn('[SermonCutter] initStore failed; opening fallback project:', err);
          markInitializedWithFallback('Recovered into clean workspace after storage error.');
        } finally {
          clearTimeout(watchdog);
          initInflightPromise = null;
        }
      })();

      return initInflightPromise;
    },

    forceInitializeFallback: () => {
      markInitializedWithFallback('Opened workspace directly.');
    },

    createNewProject: async (name) => {
      const { apiKeys } = get();
      const dgGlobal = await loadGlobalDeepgramEnabled();
      const next = hydrateLegacyProjectStructure(
        withGlobalDeepgramFlag(
          createDefaultProject(name || `Sermon ${get().projectsList.length + 1}`),
          apiKeys,
          dgGlobal,
        ),
      );
      await saveProject(next);
      await saveLastProjectId(next.id);
      set({
        project: next,
        customAspectSize: clampCustomAspectSize(next.settings.customAspectSize),
        aspectRatio: projectAspectRatio(next),
        editorMode: 'sermon',
        openSubprojectIds: [],
        activeSubprojectId: null,
        selectedClipId: null,
        selectedClipIds: [],
        selectedCutId: null,
        selectedMediaClipId: null,
        selectedMediaClipIds: [],
        past: [],
        future: [],
      });
      await hydrateProjectBlobs(next);
      await refreshProjectsList();
    },

    switchProject: async (id) => {
      const loaded = await loadProject(id);
      if (!loaded) return;
      const dgGlobal = await loadGlobalDeepgramEnabled();
      const synced = hydrateLegacyProjectStructure(
        withGlobalDeepgramFlag(loaded, get().apiKeys, dgGlobal),
      );
      await saveLastProjectId(synced.id);
      set({
        project: synced,
        customAspectSize: clampCustomAspectSize(synced.settings.customAspectSize),
        aspectRatio: projectAspectRatio(synced),
        editorMode: 'sermon',
        openSubprojectIds: [],
        activeSubprojectId: null,
        selectedClipId: null,
        selectedClipIds: [],
        selectedCutId: null,
        selectedMediaClipId: null,
        selectedMediaClipIds: [],
        playheadSec: synced.clipRange.start || 0,
        seekNonce: get().seekNonce + 1,
        isPlaying: false,
        past: [],
        future: [],
      });
      await hydrateProjectBlobs(synced);
    },

    removeProject: async (id) => {
      // Note which stored files this project uses before it's gone, then remove the ones no other
      // project shares, so deleting a project actually frees its disk space.
      const doomed = get().project.id === id ? get().project : await loadProject(id);
      await deleteProject(id);
      const remaining = await listProjects();
      if (doomed) {
        const { blobRefs, waveformIds } = mediaOnlyUsedBy(doomed, remaining);
        for (const ref of blobRefs) {
          const url = get().mediaObjectUrls[ref];
          if (url) URL.revokeObjectURL(url);
          await deleteMediaBlob(ref).catch(() => undefined);
        }
        for (const wid of waveformIds) await deleteWaveformPeaks(wid).catch(() => undefined);
      }
      if (remaining.length === 0) {
        await get().createNewProject('Untitled Sermon');
      } else if (get().project.id === id) {
        await get().switchProject(remaining[0].id);
      }
      await refreshProjectsList();
    },

    setApiKeys: async (keys) => {
      const merged = { ...get().apiKeys, ...keys };
      const hasDg = merged.deepgramKey.trim().length > 0;
      set({ apiKeys: merged });
      if (hasDg && !get().project.settings.flags.enableDeepgramV2) {
        mutateUndoable((p) => ({
          ...p,
          settings: {
            ...p.settings,
            flags: { ...p.settings.flags, enableDeepgramV2: true },
          },
        }), false);
      }
      await saveApiKeys(merged);
      if (hasDg) {
        await saveGlobalDeepgramEnabled(true);
      }
    },

    setStatusMessage: (statusMessage) => set({ statusMessage }),

    importAudioFile: async (file) => {
      const { project, audioObjectUrl } = get();
      if (audioObjectUrl) URL.revokeObjectURL(audioObjectUrl);

      let targetAudioBlob: Blob = file;
      let targetMimeType = file.type || 'audio/mpeg';
      const isVideo = isVideoFile(file);
      const blobRef = `audio-${project.id}`;
      let audioAlreadyStored = false;

      if (isVideo) {
        set({
          waveformProgress: 0.05,
          statusMessage: `Extracting audio track from ${file.name}…`,
        });

        // 1. Save video file to IndexedDB and register object URL for preview and base layer
        const videoBlobRef = `speaker-${project.id}`;
        await saveMediaBlob(videoBlobRef, file, file.name);
        const videoUrl = URL.createObjectURL(file);
        const nextMediaUrls = { ...get().mediaObjectUrls, [videoBlobRef]: videoUrl };

        // 2. Decode audio at native full fidelity (44.1/48kHz) so preview & Reels stay crisp
        const extracted = await extractVideoAudio(file, videoBlobRef, blobRef, (p, msg) => {
          set({ waveformProgress: Math.min(0.48, p * 0.48), statusMessage: msg });
        });

        targetAudioBlob = extracted.audioBlob;
        targetMimeType = 'audio/wav';
        audioAlreadyStored = extracted.stored;

        // Update speakerMedia in project metadata
        get().updateMeta({
          speakerMedia: {
            blobRef: videoBlobRef,
            mediaType: 'video',
            name: file.name,
          },
        });
        set({ mediaObjectUrls: nextMediaUrls });
      }

      if (!audioAlreadyStored) {
        await saveMediaBlob(blobRef, targetAudioBlob, isVideo ? `${file.name}.wav` : file.name);
      }
      const url = URL.createObjectURL(targetAudioBlob);

      set({
        audioObjectUrl: url,
        audioBlob: targetAudioBlob,
        waveformProgress: isVideo ? 0.5 : 0,
        statusMessage: `Decoding peaks for ${file.name}…`,
      });

      const { peaks, duration, sampleRate, channels } = await computeWaveformPeaks(
        targetAudioBlob,
        project.id,
        80,
        (p) => set({ waveformProgress: isVideo ? 0.5 + p * 0.5 : p }),
      );
      await saveWaveformPeaks(peaks);

      const current = get().project;
      const effectiveDuration = Math.max(duration, current.audio.duration || 0);
      const nextPrimaryUpdated: Project = hydrateLegacyProjectStructure({
        ...current,
        updatedAt: Date.now(),
        audio: {
          blobRef,
          fileName: file.name,
          mimeType: targetMimeType,
          fileSize: file.size,
          duration,
          sampleRate,
          channels,
          peaksReady: true,
        },
        // Replace old base mediaClips referencing previous primary asset cleanly
        mediaClips: (current.mediaClips ?? []).filter(
          (mc) => mc.mediaId !== `lib-vid-${current.id}` && mc.mediaId !== `lib-aud-${current.id}`,
        ),
        mediaLibrary: (current.mediaLibrary ?? []).filter(
          (m) => m.id !== `lib-vid-${current.id}` && m.id !== `lib-aud-${current.id}`,
        ),
        clipRange:
          current.clipRange.end <= 0 ||
          (current.audio.duration > 0 &&
            Math.abs(current.clipRange.end - current.audio.duration) < 2)
            ? { start: 0, end: effectiveDuration }
            : {
                start: Math.min(current.clipRange.start, effectiveDuration),
                end: Math.min(current.clipRange.end, effectiveDuration),
              },
      });
      const updated = hydrateLegacyProjectStructure(nextPrimaryUpdated);

      set({
        project: updated,
        waveform: peaks,
        waveformProgress: null,
        statusMessage: isVideo
          ? `Extracted audio from video ${file.name} (${Math.round(duration)}s). Ready to transcribe with Deepgram or edit.`
          : `Loaded ${file.name} (${Math.round(duration)}s)`,
      });
      await saveProject(updated);
      await refreshProjectsList();
    },

    clearProjectAudio: async () => {
      const { project, audioObjectUrl } = get();
      if (audioObjectUrl) URL.revokeObjectURL(audioObjectUrl);
      if (typeof indexedDB !== 'undefined') {
        if (project.audio.blobRef) await deleteMediaBlob(project.audio.blobRef);
        await deleteWaveformPeaks(project.id);
      }
      const wordsEnd = project.words.at(-1)?.end ?? 0;
      const updated: Project = {
        ...project,
        updatedAt: Date.now(),
        audio: {
          blobRef: null,
          fileName: '',
          mimeType: '',
          fileSize: 0,
          duration: 0,
          sampleRate: 48000,
          channels: 1,
          peaksReady: false,
        },
        clipRange:
          wordsEnd > 0
            ? {
                start: Math.min(project.clipRange.start, wordsEnd),
                end: project.clipRange.end > 0 ? Math.min(project.clipRange.end, wordsEnd) : wordsEnd,
              }
            : { start: 0, end: 0 },
      };
      set({
        project: updated,
        audioObjectUrl: null,
        audioBlob: null,
        waveform: null,
        waveformProgress: null,
        isPlaying: false,
        statusMessage: 'Removed audio track. Drop a new audio file to replace.',
      });
      if (typeof indexedDB !== 'undefined') {
        await saveProject(updated);
        await refreshProjectsList();
      }
    },

    importSrtText: async (content, fileName) => {
      const parsed = parseSrtTranscript(content);
      const current = get().project;
      const prevTranscriptEnd = current.words.at(-1)?.end ?? 0;
      const maxDur = Math.max(current.audio.duration || 0, parsed.duration);
      const trId = `tr-${crypto.randomUUID()}`;
      const newAsset: ProjectTranscriptAsset = {
        id: trId,
        name: fileName || `Transcript ${(current.transcripts?.length ?? 0) + 1}`,
        wordCount: parsed.words.length,
        durationSec: parsed.duration,
        words: parsed.words,
        lines: parsed.lines,
        addedAt: Date.now(),
      };
      const updated: Project = {
        ...current,
        updatedAt: Date.now(),
        words: parsed.words,
        lines: parsed.lines,
        transcripts: [...(current.transcripts ?? []), newAsset],
        activeTranscriptId: trId,
        clipRange:
          current.clipRange.end <= 0 ||
          (prevTranscriptEnd > 0 && Math.abs(current.clipRange.end - prevTranscriptEnd) < 2)
            ? { start: 0, end: maxDur }
            : current.clipRange,
      };
      set({
        project: updated,
        statusMessage: `Imported ${parsed.words.length.toLocaleString()} words (${fileName ?? 'transcript'})`,
      });
      if (typeof indexedDB !== 'undefined') {
        await saveProject(updated);
        await refreshProjectsList();
      }
    },

    clearProjectTranscript: async () => {
      const current = get().project;
      const dur = current.audio.duration || 0;
      const updated: Project = {
        ...current,
        updatedAt: Date.now(),
        words: [],
        lines: [],
        clipRange: { start: 0, end: dur },
      };
      set({
        project: updated,
        statusMessage: 'Cleared transcript. Drop a new .srt/.vtt file to replace.',
      });
      if (typeof indexedDB !== 'undefined') {
        await saveProject(updated);
        await refreshProjectsList();
      }
    },

    importSpeakerMedia: async (file) => {
      const current = get().project;
      const oldRef = current.meta.speakerMedia?.blobRef;
      // Keep the file if it's also the speaker photo
      if (oldRef && oldRef !== current.settings.speakerPhotoBlobRef) {
        const prevUrl = get().mediaObjectUrls[oldRef];
        if (prevUrl) URL.revokeObjectURL(prevUrl);
        await deleteMediaBlob(oldRef);
      }

      const blobRef = `speaker-${current.id}-${Date.now()}`;
      await saveMediaBlob(blobRef, file, file.name);
      const url = URL.createObjectURL(file);
      const mediaType = file.type.startsWith('video/') ? 'video' : 'image';

      mutateUndoable((p) => ({
        ...p,
        meta: {
          ...p.meta,
          speakerMedia: { blobRef, mediaType, name: file.name },
        },
      }));
      set((s) => ({
        mediaObjectUrls: { ...s.mediaObjectUrls, [blobRef]: url },
      }));
    },

    clearSpeakerMedia: async () => {
      const ref = get().project.meta.speakerMedia?.blobRef;
      if (ref && ref !== get().project.settings.speakerPhotoBlobRef) {
        const url = get().mediaObjectUrls[ref];
        if (url) URL.revokeObjectURL(url);
        await deleteMediaBlob(ref);
      }
      mutateUndoable((p) => ({
        ...p,
        meta: { ...p.meta, speakerMedia: null },
      }));
    },

    attachBrollMedia: async (clipId, file, shotId) => {
      const blobRef = `broll-${clipId}-${shotId ?? 'main'}-${Date.now()}`;
      await saveMediaBlob(blobRef, file, file.name);
      const url = URL.createObjectURL(file);
      const mediaType = file.type.startsWith('video/') ? 'video' : 'image';

      mutateUndoable((p) => ({
        ...p,
        clips: p.clips.map((c) => {
          if (c.id !== clipId || c.payload.type !== 'broll') return c;
          const data = { ...c.payload.data };
          if (shotId) {
            data.shots = data.shots.map((sh) =>
              sh.id === shotId
                ? { ...sh, mediaBlobRef: blobRef, mediaType, mediaName: file.name }
                : sh,
            );
          } else {
            data.mediaBlobRef = blobRef;
            data.mediaType = mediaType;
            data.mediaName = file.name;
          }
          return { ...c, payload: { type: 'broll', data } };
        }),
      }));

      set((s) => ({
        mediaObjectUrls: { ...s.mediaObjectUrls, [blobRef]: url },
      }));
    },

    setBrollFromLibrary: (clipId, mediaId, shotId) => {
      const item = get().project.mediaLibrary?.find((m) => m.id === mediaId);
      if (!item || (item.kind !== 'image' && item.kind !== 'video')) return;
      const media = { mediaBlobRef: item.blobRef, mediaType: item.kind, mediaName: item.name };
      mutateUndoable((p) => ({
        ...p,
        clips: p.clips.map((c) => {
          if (c.id !== clipId || c.payload.type !== 'broll') return c;
          const data = { ...c.payload.data };
          if (shotId) data.shots = data.shots.map((sh) => (sh.id === shotId ? { ...sh, ...media } : sh));
          else Object.assign(data, media);
          return { ...c, payload: { type: 'broll', data } };
        }),
      }));
      void get().resolveMediaUrl(item.blobRef);
    },

    clearBrollMedia: (clipId, shotId) => {
      const cleared = { mediaBlobRef: undefined, mediaType: undefined, mediaName: undefined };
      mutateUndoable((p) => ({
        ...p,
        clips: p.clips.map((c) => {
          if (c.id !== clipId || c.payload.type !== 'broll') return c;
          const data = { ...c.payload.data };
          if (shotId) data.shots = data.shots.map((sh) => (sh.id === shotId ? { ...sh, ...cleared } : sh));
          else Object.assign(data, cleared);
          return { ...c, payload: { type: 'broll', data } };
        }),
      }));
    },

    resolveMediaUrl: async (blobRef) => {
      const existing = get().mediaObjectUrls[blobRef];
      if (existing) return existing;
      const rec = await loadMediaBlob(blobRef);
      if (!rec) return null;
      const url = URL.createObjectURL(rec.blob);
      set((s) => ({
        mediaObjectUrls: { ...s.mediaObjectUrls, [blobRef]: url },
      }));
      return url;
    },

    importMediaToLibrary: async (files, opts) => {
      const arr = Array.from(files);
      const placeOnTimeline = opts?.placeOnTimeline ?? true;
      const addedItems: MediaLibraryItem[] = [];

      for (const file of arr) {
        const lower = file.name.toLowerCase();
        const isTranscript =
          /\.(srt|vtt|txt)$/i.test(lower) ||
          (file.type.startsWith('text/') && !lower.endsWith('.json'));
        if (isTranscript) {
          const text = await file.text();
          const parsed = parseSrtTranscript(text);
          const cur = get().project;
          const trId = `tr-${crypto.randomUUID()}`;
          const asset: ProjectTranscriptAsset = {
            id: trId,
            name: file.name,
            wordCount: parsed.words.length,
            durationSec: parsed.duration,
            words: parsed.words,
            lines: parsed.lines,
            addedAt: Date.now(),
          };
          const shouldSetActive = cur.words.length === 0;
          const nextProj: Project = {
            ...cur,
            updatedAt: Date.now(),
            transcripts: [...(cur.transcripts ?? []), asset],
            activeTranscriptId: shouldSetActive ? trId : (cur.activeTranscriptId ?? trId),
            words: shouldSetActive ? parsed.words : cur.words,
            lines: shouldSetActive ? parsed.lines : cur.lines,
          };
          set({
            project: nextProj,
            statusMessage: `Added transcript "${file.name}" (${parsed.words.length.toLocaleString()} words) to Media Library.`,
          });
          await saveProject(nextProj);
          continue;
        }

        const isVideo = isVideoFile(file);
        const isImage = !isVideo && (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(lower));
        const kind: 'video' | 'audio' | 'image' = isVideo ? 'video' : isImage ? 'image' : 'audio';

        const curProj = get().project;
        const mediaId = `lib-${crypto.randomUUID().slice(0, 8)}`;
        const blobRef = `libblob-${curProj.id}-${mediaId}`;
        // Shown again once the import finishes so later progress messages don't hide it
        let saveWarning: string | null = null;
        await saveMediaBlob(blobRef, file, file.name, {
          onDiskSaveFailed: (reason) => {
            saveWarning = `Warning: couldn't save ${file.name} to disk${reason ? ` (${reason})` : ''}, so it will show as missing after a restart. Use "Relink file" in the Media Library if it does.`;
            set({ statusMessage: saveWarning });
          },
        });
        const objUrl = URL.createObjectURL(file);
        set((s) => ({
          mediaObjectUrls: { ...s.mediaObjectUrls, [blobRef]: objUrl },
        }));

        let durationSec = isImage ? 6 : 0;
        let width: number | undefined;
        let height: number | undefined;
        let audioBlobRef: string | undefined;

        if (kind === 'image' && typeof Image !== 'undefined') {
          await new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => {
              width = img.naturalWidth || undefined;
              height = img.naturalHeight || undefined;
              resolve();
            };
            img.onerror = () => resolve();
            img.src = objUrl;
          });
        } else if (kind === 'video') {
          set({ statusMessage: `Importing video & extracting audio: ${file.name}…` });
          try {
            const audRef = `libaud-${curProj.id}-${mediaId}`;
            const extracted = await extractVideoAudio(file, blobRef, audRef, (p, msg) =>
              set({ waveformProgress: p, statusMessage: msg }),
            );
            durationSec = extracted.duration;
            audioBlobRef = audRef;
            if (!extracted.stored) {
              await saveMediaBlob(audioBlobRef, extracted.audioBlob, `${file.name}.wav`);
            }
            const audUrl = URL.createObjectURL(extracted.audioBlob);
            const { peaks } = await computeWaveformPeaks(
              extracted.audioBlob,
              `media-${mediaId}`,
              40,
            );
            await saveWaveformPeaks(peaks);
            set((s) => ({
              waveformProgress: null,
              mediaObjectUrls: { ...s.mediaObjectUrls, [audioBlobRef!]: audUrl },
              mediaWaveforms: { ...s.mediaWaveforms, [mediaId]: peaks },
            }));
          } catch {
            // Try fallback direct waveform peak extraction from raw video container if possible
            try {
              const fb = await computeWaveformPeaks(file, `media-${mediaId}`, 40);
              durationSec = fb.duration;
              await saveWaveformPeaks(fb.peaks);
              set((s) => ({
                waveformProgress: null,
                mediaWaveforms: { ...s.mediaWaveforms, [mediaId]: fb.peaks },
              }));
            } catch {
              // Video might be silent or codec-restricted; measure metadata duration cleanly
            }
            if (durationSec <= 0 && typeof document !== 'undefined') {
              await new Promise<void>((resolve) => {
                const v = document.createElement('video');
                v.preload = 'metadata';
                v.onloadedmetadata = () => {
                  durationSec = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 10;
                  width = v.videoWidth || undefined;
                  height = v.videoHeight || undefined;
                  resolve();
                };
                v.onerror = () => {
                  durationSec = 10;
                  resolve();
                };
                v.src = objUrl;
              });
            }
            set({ waveformProgress: null });
          }
          if (durationSec <= 0) durationSec = 10;
        } else {
          // Pure Audio import
          set({ statusMessage: `Analyzing audio ${file.name}…` });
          const { peaks, duration } = await computeWaveformPeaks(
            file,
            `media-${mediaId}`,
            40,
          );
          durationSec = duration;
          await saveWaveformPeaks(peaks);
          set((s) => ({
            mediaWaveforms: { ...s.mediaWaveforms, [mediaId]: peaks },
          }));
        }

        const libItem: MediaLibraryItem = {
          id: mediaId,
          kind,
          name: file.name,
          blobRef,
          mimeType: file.type || (kind === 'video' ? 'video/mp4' : kind === 'image' ? 'image/png' : 'audio/mpeg'),
          fileSize: file.size,
          durationSec: Math.max(0.5, Number(durationSec.toFixed(3))),
          width,
          height,
          audioBlobRef,
          addedAt: Date.now(),
        };

        // If project had no primary audio/speakerMedia yet, hydrate it cleanly too so sermon tools stay active
        mutateUndoable((p) => {
          const nextLib = [...(p.mediaLibrary ?? []), libItem];
          const tracks = getNormalizedTracks(p);
          let nextProj: Project = { ...p, tracks, mediaLibrary: nextLib };
          if (!p.meta.speakerMedia && (kind === 'video' || kind === 'image')) {
            nextProj = {
              ...nextProj,
              meta: {
                ...nextProj.meta,
                speakerMedia: { blobRef, mediaType: kind, name: file.name },
              },
            };
          }
          if (!p.audio.blobRef && (kind === 'audio' || audioBlobRef)) {
            nextProj = {
              ...nextProj,
              audio: {
                blobRef: audioBlobRef ?? blobRef,
                fileName: file.name,
                mimeType: libItem.mimeType,
                fileSize: file.size,
                duration: libItem.durationSec,
                sampleRate: 48000,
                channels: 2,
                peaksReady: true,
              },
              clipRange:
                nextProj.clipRange.end <= 0
                  ? { start: 0, end: libItem.durationSec }
                  : nextProj.clipRange,
            };
          }
          return nextProj;
        }, false);

        // If first primary audio wasn't set before, set audioBlob + waveform in top-level store state
        if (!curProj.audio.blobRef && (kind === 'audio' || audioBlobRef)) {
          const aRef = audioBlobRef ?? blobRef;
          const aRec = await loadMediaBlob(aRef);
          const wf = get().mediaWaveforms[mediaId] ?? null;
          if (aRec) {
            set({
              audioBlob: aRec.blob,
              audioObjectUrl: URL.createObjectURL(aRec.blob),
              waveform: wf,
            });
          }
        }

        if (placeOnTimeline) {
          get().placeMediaOnTimeline(mediaId);
        }
        if (saveWarning) set({ statusMessage: saveWarning });
        addedItems.push(libItem);
      }

      await refreshProjectsList();
      return addedItems;
    },

    relinkMediaItem: async (mediaId, file) => {
      const item = get().project.mediaLibrary?.find((m) => m.id === mediaId);
      if (!item?.blobRef) return;
      const ref = item.blobRef;
      set({ statusMessage: `Relinking ${file.name}…` });
      let diskFailed = false;
      let failReason: string | undefined;
      await saveMediaBlob(ref, file, file.name, {
        onDiskSaveFailed: (reason) => {
          diskFailed = true;
          failReason = reason;
        },
      });
      const url = URL.createObjectURL(file);
      set((s) => ({
        mediaObjectUrls: { ...s.mediaObjectUrls, [ref]: url },
        missingMediaRefs: s.missingMediaRefs.filter((r) => r !== ref),
        statusMessage: diskFailed
          ? `Relinked ${file.name} for this session, but saving it failed${failReason ? ` (${failReason})` : ''}, so it will go missing again after a restart.`
          : `Relinked ${file.name}.`,
      }));
    },

    removeMediaFromLibrary: async (mediaId) => {
      const item = get().project.mediaLibrary?.find((m) => m.id === mediaId);
      if (item) {
        const u1 = get().mediaObjectUrls[item.blobRef];
        if (u1) URL.revokeObjectURL(u1);
        await deleteMediaBlob(item.blobRef);
        if (item.audioBlobRef) {
          const u2 = get().mediaObjectUrls[item.audioBlobRef];
          if (u2) URL.revokeObjectURL(u2);
          await deleteMediaBlob(item.audioBlobRef);
        }
        await deleteWaveformPeaks(`media-${mediaId}`);
      }
      mutateUndoable((p) => {
        const clearsAudio =
          Boolean(item) &&
          (p.audio.blobRef === item!.blobRef || p.audio.blobRef === item!.audioBlobRef);
        const clearsSpeaker =
          Boolean(item) && p.meta.speakerMedia?.blobRef === item!.blobRef;
        return {
          ...p,
          mediaLibrary: (p.mediaLibrary ?? []).filter((m) => m.id !== mediaId),
          mediaClips: (p.mediaClips ?? []).filter((c) => c.mediaId !== mediaId),
          ...(clearsAudio
            ? {
                audio: {
                  ...p.audio,
                  blobRef: '',
                  fileName: '',
                  fileSize: 0,
                  duration: 0,
                  peaksReady: false,
                },
              }
            : {}),
          ...(clearsSpeaker
            ? {
                meta: {
                  ...p.meta,
                  speakerMedia: null,
                },
              }
            : {}),
        };
      });
    },

    placeMediaOnTimeline: (mediaId, opts) => {
      const st = get();
      const item = st.project.mediaLibrary?.find((m) => m.id === mediaId);
      if (!item) return;

      let placedPrimaryId: string | null = null;
      let createdCaptionCount = 0;
      mutateUndoable((p) => {
        const tracks = getNormalizedTracks(p);
        const existingClips = [...(p.mediaClips ?? [])];
        const mainV = getMainVisualTrackId(tracks);
        const mainA = getMainAudioTrackId(tracks);

        const dur = item.kind === 'image' ? 6 : Math.max(0.5, item.durationSec);
        const desiredStart = Math.max(0, opts?.timelineStart ?? st.playheadSec ?? 0);
        const targetTrack =
          opts?.trackId ?? (item.kind === 'audio' ? mainA : mainV);

        placedPrimaryId = crypto.randomUUID();
        // Keep video + its audio unified inside ONE clip until user explicitly chooses Detach Audio
        const newClip: TimelineMediaClip = {
          id: placedPrimaryId,
          trackId: targetTrack,
          kind: item.kind,
          mediaId: item.id,
          ...(item.kind === 'subproject' && item.subprojectId
            ? { subprojectId: item.subprojectId }
            : {}),
          name: item.name,
          timelineStart: desiredStart,
          sourceStart: 0,
          sourceEnd: dur,
          mediaDurationSec: item.kind === 'image' ? 3600 : item.durationSec,
          ...(item.kind === 'audio'
            ? { gain: 1 }
            : {
                audioDetached: false,
                gain: 1,
                transitionIn: { type: 'cut', durationSec: 0.35 },
              }),
        };

        const placed = applyTimelinePlacementOrMove({
          clips: existingClips,
          tracks,
          movingClip: newClip,
          desiredStart,
          targetTrackId: targetTrack,
          magnetEnabled: Boolean(p.magnetEnabled),
          allowCreateTrackOnOverlap: true,
          overlayClips: p.clips,
        });

        const syncedOverlays = syncLinkedCaptionsWithMediaMove(
          p.clips,
          existingClips,
          placed.clips,
          p.linkVideoAudio !== false,
        );
        const autoCap = buildLinkedCaptionsForMediaClip(
          p,
          placed.placedClip,
          placed.tracks,
          placed.clips,
          syncedOverlays,
        );
        createdCaptionCount = autoCap.createdCount;

        const maxTimelineEnd = placed.clips.reduce(
          (mx, c) => Math.max(mx, getMediaClipEnd(c)),
          getBaseMediaDuration(p),
        );
        return {
          ...p,
          tracks: autoCap.tracks,
          mediaClips: placed.clips,
          clips: autoCap.clips,
          clipRange:
            p.clipRange.end <= 0
              ? { start: 0, end: maxTimelineEnd }
              : { start: p.clipRange.start, end: Math.max(p.clipRange.end, maxTimelineEnd) },
        };
      });

      if (placedPrimaryId) {
        set({
          selectedMediaClipId: placedPrimaryId,
          selectedMediaClipIds: [placedPrimaryId],
          selectedClipId: null,
          selectedClipIds: [],
          selectedCutId: null,
          statusMessage:
            createdCaptionCount > 0
              ? `Placed "${item.name}" onto timeline with ${createdCaptionCount} auto-captions.`
              : `Placed "${item.name}" onto timeline.`,
        });
      }
    },

    activateTranscriptAsset: async (transcriptId, mode = 'replace') => {
      const cur = get().project;
      const asset = cur.transcripts?.find((t) => t.id === transcriptId);
      if (!asset) return;

      let nextWords = asset.words;
      let nextLines = asset.lines;
      if (mode === 'append' && cur.words.length > 0) {
        const timeShift = Number(((cur.words.at(-1)?.end ?? 0) + 1).toFixed(3));
        const wordOffset = cur.words.length;
        const shiftedWords = asset.words.map((w, idx) => ({
          ...w,
          index: wordOffset + idx,
          start: Number((w.start + timeShift).toFixed(3)),
          end: Number((w.end + timeShift).toFixed(3)),
        }));
        const shiftedLines = asset.lines.map((l) => ({
          ...l,
          id: `${l.id}-app-${wordOffset}`,
          startWord: l.startWord + wordOffset,
          endWord: l.endWord + wordOffset,
          startTime: Number((l.startTime + timeShift).toFixed(3)),
          endTime: Number((l.endTime + timeShift).toFixed(3)),
        }));
        nextWords = [...cur.words, ...shiftedWords];
        nextLines = [...cur.lines, ...shiftedLines];
      }

      const updated: Project = {
        ...cur,
        updatedAt: Date.now(),
        words: nextWords,
        lines: nextLines,
        activeTranscriptId: mode === 'append' ? cur.activeTranscriptId : asset.id,
      };
      set({
        project: updated,
        statusMessage:
          mode === 'append'
            ? `Appended transcript "${asset.name}" (${nextWords.length.toLocaleString()} total words).`
            : `Loaded transcript "${asset.name}" (${asset.wordCount.toLocaleString()} words).`,
      });
      await saveProject(updated);
    },

    removeTranscriptAsset: async (transcriptId) => {
      const cur = get().project;
      const remaining = (cur.transcripts ?? []).filter((t) => t.id !== transcriptId);
      const nextActive =
        cur.activeTranscriptId === transcriptId ? remaining[0] ?? null : null;
      const updated: Project = {
        ...cur,
        updatedAt: Date.now(),
        transcripts: remaining,
        activeTranscriptId:
          cur.activeTranscriptId === transcriptId
            ? (nextActive?.id ?? null)
            : cur.activeTranscriptId,
        words: cur.activeTranscriptId === transcriptId ? (nextActive?.words ?? []) : cur.words,
        lines: cur.activeTranscriptId === transcriptId ? (nextActive?.lines ?? []) : cur.lines,
      };
      set({ project: updated });
      await saveProject(updated);
    },

    addTimelineTrack: (kind) =>
      mutateUndoable((p) => {
        const tracks = getNormalizedTracks(p);
        const count = tracks.filter((t) => t.kind === kind).length + 1;
        const id = `${kind === 'visual' ? 'v' : 'a'}-${Date.now().toString(36).slice(-4)}`;
        const newTrack: TimelineTrackDef = {
          id,
          kind,
          name: kind === 'visual' ? `Visual ${count}` : `Audio ${count}`,
          ...(kind === 'audio' ? { volume: 1 } : {}),
        };
        const visualTracks = tracks.filter((t) => t.kind === 'visual');
        const audioTracks = tracks.filter((t) => t.kind === 'audio');
        // New visual track goes on top; new audio track appends below
        const nextTracks =
          kind === 'visual'
            ? [newTrack, ...visualTracks, ...audioTracks]
            : [...visualTracks, ...audioTracks, newTrack];
        return { ...p, tracks: nextTracks };
      }),

    removeTimelineTrack: (trackId) =>
      mutateUndoable((p) => {
        const tracks = getNormalizedTracks(p);
        const target = tracks.find((t) => t.id === trackId);
        if (!target) return p;
        const sameKind = tracks.filter((t) => t.kind === target.kind);
        if (sameKind.length <= 1) return p;
        return {
          ...p,
          tracks: tracks.filter((t) => t.id !== trackId),
          mediaClips: (p.mediaClips ?? []).filter((c) => c.trackId !== trackId),
          clips: p.clips.map((c) => (c.trackId === trackId ? { ...c, trackId: undefined } : c)),
        };
      }),

    updateTimelineTrack: (trackId, patch) =>
      mutateUndoable(
        (p) => ({
          ...p,
          tracks: getNormalizedTracks(p).map((t) =>
            t.id === trackId ? { ...t, ...patch } : t,
          ),
        }),
        false,
      ),

    setLinkVideoAudio: (linked) =>
      mutateUndoable((p) => ({ ...p, linkVideoAudio: linked }), false),

    setSnappingEnabled: (enabled) => {
      mutateUndoable((p) => ({ ...p, snappingEnabled: enabled }), false);
      set({ statusMessage: enabled ? 'Snapping ON (guides enabled).' : 'Snapping OFF.' });
    },

    setMagnetEnabled: (enabled) => {
      mutateUndoable((p) => {
        if (!enabled) return { ...p, magnetEnabled: false };
        const tracks = getNormalizedTracks(p);
        const mainV = getMainVisualTrackId(tracks);
        const mainA = getMainAudioTrackId(tracks);
        let nextClips = p.mediaClips ?? [];
        const prevClips = nextClips;
        nextClips = packTrackMagnetically(nextClips, mainV);
        nextClips = packTrackMagnetically(nextClips, mainA);
        return {
          ...p,
          magnetEnabled: true,
          mediaClips: nextClips,
          clips: syncLinkedCaptionsWithMediaMove(
            p.clips,
            prevClips,
            nextClips,
            p.linkVideoAudio !== false,
          ),
        };
      }, enabled);
      set({
        statusMessage: enabled
          ? 'Timeline Magnet ON (Visual 1 & Audio 1 packed seamlessly).'
          : 'Timeline Magnet OFF (drop on occupied spot creates a new track).',
      });
    },

    setSelectedMediaClipId: (selectedMediaClipId) =>
      set({
        selectedMediaClipId,
        selectedMediaClipIds: selectedMediaClipId ? [selectedMediaClipId] : [],
        selectedClipId: null,
        selectedClipIds: [],
        selectedCutId: null,
        selectedVideoSegmentId: null,
      }),

    updateMediaClip: (clipId, patch, recordHistory = true) =>
      mutateUndoable(
        (p) => ({
          ...p,
          mediaClips: (p.mediaClips ?? []).map((c) =>
            c.id === clipId ? { ...c, ...patch } : c,
          ),
        }),
        recordHistory,
      ),

    trimMediaClipEdge: (clipId, edge, targetTimelineSec, recordHistory = false) =>
      mutateUndoable((p) => {
        const all = p.mediaClips ?? [];
        const target = all.find((c) => c.id === clipId);
        if (!target) return p;
        const linkedEnabled = p.linkVideoAudio !== false;

        const trimmedPrimary = trimTimelineMediaClip(
          target,
          edge,
          targetTimelineSec,
          all.filter((c) => c.trackId === target.trackId),
        );

        let nextAll = all.map((c) => {
          if (c.id === clipId) return trimmedPrimary;
          if (
            linkedEnabled &&
            target.linkGroupId &&
            c.linkGroupId === target.linkGroupId
          ) {
            return trimTimelineMediaClip(
              c,
              edge,
              edge === 'start'
                ? trimmedPrimary.timelineStart
                : getMediaClipEnd(trimmedPrimary),
              all.filter((o) => o.trackId === c.trackId),
            );
          }
          return c;
        });

        if (p.magnetEnabled) {
          const tracks = getNormalizedTracks(p);
          const mainV = getMainVisualTrackId(tracks);
          const mainA = getMainAudioTrackId(tracks);
          if (target.trackId === mainV) nextAll = packTrackMagnetically(nextAll, mainV);
          if (target.trackId === mainA) nextAll = packTrackMagnetically(nextAll, mainA);
        }

        const trimmedSet = new Set<string>([clipId]);
        for (const c of nextAll) {
          if (linkedEnabled && target.linkGroupId && c.linkGroupId === target.linkGroupId) {
            trimmedSet.add(c.id);
          }
        }
        const trimmedClips = syncLinkedCaptionsWithMediaTrim(
          syncLinkedCaptionsWithMediaMove(p.clips, all, nextAll, linkedEnabled),
          nextAll,
          trimmedSet,
        );
        return {
          ...p,
          mediaClips: nextAll,
          clips: trimmedClips,
        };
      }, recordHistory),

    moveMediaClip: (clipId, nextTimelineStart, targetTrackId, recordHistory = false) =>
      mutateUndoable(
        (p) => applyMediaClipMoveUpdate(p, clipId, nextTimelineStart, targetTrackId, false),
        recordHistory,
      ),

    commitMediaClipPosition: (clipId, nextTimelineStart, targetTrackId) =>
      mutateUndoable((p) =>
        applyMediaClipMoveUpdate(p, clipId, nextTimelineStart, targetTrackId, true),
      ),

    moveOverlayClip: (clipId, nextStart, targetTrackId, recordHistory = false) =>
      mutateUndoable(
        (p) => applyOverlayClipMoveUpdate(p, clipId, nextStart, targetTrackId, false),
        recordHistory,
      ),

    commitOverlayClipPosition: (clipId, nextStart, targetTrackId) =>
      mutateUndoable((p) =>
        applyOverlayClipMoveUpdate(p, clipId, nextStart, targetTrackId, true),
      ),

    splitMediaClipAt: (clipId, timelineSec) =>
      mutateUndoable((p) => {
        const all = p.mediaClips ?? [];
        const { nextClips, rightIds } = splitTimelineMediaClipAt(
          all,
          clipId,
          timelineSec,
          p.linkVideoAudio !== false,
        );
        if (nextClips === all) return p;
        return {
          ...p,
          mediaClips: nextClips,
          clips: updateCaptionLinksAfterMediaSplit(
            p.clips,
            clipId,
            rightIds,
            nextClips,
            timelineSec,
          ),
        };
      }),

    deleteMediaClip: (clipId) => {
      mutateUndoable((p) => {
        const all = p.mediaClips ?? [];
        const target = all.find((c) => c.id === clipId);
        if (!target) return p;
        const linkedEnabled = p.linkVideoAudio !== false;
        let nextClips = all.filter((c) =>
          c.id === clipId
            ? false
            : linkedEnabled && target.linkGroupId
              ? c.linkGroupId !== target.linkGroupId
              : true,
        );
        if (p.magnetEnabled) {
          const tracks = getNormalizedTracks(p);
          const mainV = getMainVisualTrackId(tracks);
          const mainA = getMainAudioTrackId(tracks);
          if (target.trackId === mainV) nextClips = packTrackMagnetically(nextClips, mainV);
          if (target.trackId === mainA) nextClips = packTrackMagnetically(nextClips, mainA);
        }
        const deletedIds = new Set<string>([clipId]);
        for (const c of all) {
          if (linkedEnabled && target.linkGroupId && c.linkGroupId === target.linkGroupId) {
            deletedIds.add(c.id);
          }
        }
        const remainingOverlays = removeCaptionsForDeletedMedia(p.clips, deletedIds);
        return {
          ...p,
          mediaClips: nextClips,
          clips: syncLinkedCaptionsWithMediaMove(remainingOverlays, all, nextClips, linkedEnabled),
        };
      });
      const curSel = get().selectedMediaClipIds.filter((id) => id !== clipId);
      set({
        selectedMediaClipIds: curSel,
        selectedMediaClipId: get().selectedMediaClipId === clipId ? (curSel[0] ?? null) : get().selectedMediaClipId,
      });
    },

    detachAudioFromVideoClip: (clipId) => {
      let detachedName = '';
      mutateUndoable((p) => {
        const all = p.mediaClips ?? [];
        const videoClip = all.find((c) => c.id === clipId && c.kind === 'video');
        if (!videoClip || videoClip.audioDetached) return p;
        detachedName = videoClip.name;
        const tracks = getNormalizedTracks(p);
        const mainA = getMainAudioTrackId(tracks);

        const detachedVideo: TimelineMediaClip = {
          ...videoClip,
          audioDetached: true,
          linkGroupId: undefined,
        };
        const detachedAudioClip: TimelineMediaClip = {
          id: crypto.randomUUID(),
          trackId: mainA,
          kind: 'audio',
          mediaId: videoClip.mediaId,
          name: `${videoClip.name} (Audio)`,
          detachedFromClipId: videoClip.id,
          timelineStart: videoClip.timelineStart,
          sourceStart: videoClip.sourceStart,
          sourceEnd: videoClip.sourceEnd,
          mediaDurationSec: videoClip.mediaDurationSec,
          gain: videoClip.gain ?? 1,
          muted: videoClip.muted,
          audioTransitionIn: videoClip.audioTransitionIn,
          audioTransitionOut: videoClip.audioTransitionOut,
        };

        const baseClips = all.map((c) => (c.id === clipId ? detachedVideo : c));
        const placed = applyTimelinePlacementOrMove({
          clips: baseClips,
          tracks,
          movingClip: detachedAudioClip,
          desiredStart: videoClip.timelineStart,
          targetTrackId: mainA,
          magnetEnabled: false,
          allowCreateTrackOnOverlap: true,
        });

        return {
          ...p,
          tracks: placed.tracks,
          mediaClips: placed.clips,
        };
      });
      if (detachedName) {
        set({ statusMessage: `Detached audio from "${detachedName}" onto Audio track.` });
      }
    },

    reattachAudioToVideoClip: (clipId) => {
      let recoveredName = '';
      let hadDetachedAudioClip = false;
      mutateUndoable((p) => {
        const all = p.mediaClips ?? [];
        const clicked = all.find((c) => c.id === clipId);
        if (!clicked) return p;

        let videoClip: TimelineMediaClip | undefined;
        let audioClip: TimelineMediaClip | undefined;

        if (clicked.kind === 'video') {
          videoClip = clicked;
          audioClip =
            all.find((c) => c.kind === 'audio' && c.detachedFromClipId === videoClip!.id) ??
            all.find(
              (c) =>
                c.kind === 'audio' &&
                c.mediaId === videoClip!.mediaId &&
                Math.abs(c.sourceStart - videoClip!.sourceStart) < 0.25 &&
                Math.abs(c.sourceEnd - videoClip!.sourceEnd) < 0.25,
            );
        } else if (clicked.kind === 'audio') {
          audioClip = clicked;
          videoClip = clicked.detachedFromClipId
            ? all.find((c) => c.id === clicked.detachedFromClipId && c.kind === 'video')
            : all.find(
                (c) =>
                  c.kind === 'video' &&
                  c.audioDetached &&
                  c.mediaId === clicked.mediaId &&
                  Math.abs(c.sourceStart - clicked.sourceStart) < 0.25 &&
                  Math.abs(c.sourceEnd - clicked.sourceEnd) < 0.25,
              );
        }

        if (!videoClip) return p;
        recoveredName = videoClip.name;
        hadDetachedAudioClip = Boolean(audioClip);

        const reattachedVideo: TimelineMediaClip = {
          ...videoClip,
          audioDetached: false,
          ...(audioClip
            ? {
                gain: audioClip.gain ?? videoClip.gain ?? 1,
                muted: audioClip.muted ?? videoClip.muted,
                audioTransitionIn: audioClip.audioTransitionIn ?? videoClip.audioTransitionIn,
                audioTransitionOut: audioClip.audioTransitionOut ?? videoClip.audioTransitionOut,
              }
            : {}),
        };

        let nextClips = all
          .filter((c) => c.id !== audioClip?.id)
          .map((c) => (c.id === videoClip!.id ? reattachedVideo : c));

        let nextOverlayClips = p.clips;
        if (audioClip && p.linkVideoAudio !== false) {
          const reattachDelta = Number((videoClip.timelineStart - audioClip.timelineStart).toFixed(3));
          nextOverlayClips = nextOverlayClips.map((c) => {
            if (c.track !== 'caption') return c;
            const belongs =
              c.linkedMediaClipId === videoClip!.id || c.linkedMediaClipId === audioClip!.id;
            if (!belongs) return c;
            const updated = Math.abs(reattachDelta) > 0.001 ? shiftCaptionClipTiming(c, reattachDelta) : c;
            return { ...updated, linkedMediaClipId: videoClip!.id };
          });
        }

        if (p.magnetEnabled && audioClip) {
          const tracks = getNormalizedTracks(p);
          const mainA = getMainAudioTrackId(tracks);
          if (audioClip.trackId === mainA) {
            const beforePack = nextClips;
            nextClips = packTrackMagnetically(nextClips, mainA);
            nextOverlayClips = syncLinkedCaptionsWithMediaMove(
              nextOverlayClips,
              beforePack,
              nextClips,
              p.linkVideoAudio !== false,
            );
          }
        }

        return {
          ...p,
          mediaClips: nextClips,
          clips: nextOverlayClips,
        };
      });

      if (recoveredName) {
        if (get().selectedMediaClipId === clipId && hadDetachedAudioClip) {
          const stillHas = get().project.mediaClips?.some((m) => m.id === clipId);
          if (!stillHas) {
            set({ selectedMediaClipId: null, selectedMediaClipIds: [] });
          }
        }
        set({
          statusMessage: hadDetachedAudioClip
            ? `Reattached audio back into "${recoveredName}".`
            : `Recovered embedded audio onto "${recoveredName}".`,
        });
      }
    },

    deleteTimelineGap: (trackId, gapStart, gapEnd) => {
      mutateUndoable((p) => deleteGapOnTrackAndSyncTranscript(p, trackId, gapStart, gapEnd));
      set({
        statusMessage: `Closed ${(gapEnd - gapStart).toFixed(1)}s space & synced transcript.`,
      });
    },

    transcribeMediaLibraryItem: async (mediaId, opts) => {
      const st = get();
      const apiKey = st.apiKeys.deepgramKey.trim();
      if (!apiKey) {
        throw new Error('Paste your Deepgram API key first (in Media Library or Settings).');
      }
      const p = st.project;
      const item = p.mediaLibrary?.find((m) => m.id === mediaId);
      if (!item || (item.kind !== 'video' && item.kind !== 'audio')) {
        throw new Error('Select a video or audio item in Media Library to transcribe.');
      }

      const resolved = await resolveMediaBlobRecord(
        [item.audioBlobRef, item.blobRef],
        {
          objectUrls: st.mediaObjectUrls,
          fallbackName: item.name,
          loadFn: loadMediaBlob,
          saveFn: saveMediaBlob,
        },
      );
      if (!resolved) {
        throw new Error(
          `Media file "${item.name}" is unavailable in IndexedDB, disk cache, and active session — please re-import this file.`,
        );
      }

      let uploadBlob: Blob = resolved.record.blob;
      let durationSec = Math.max(0.5, item.durationSec || 1);
      const needsAudioExtraction =
        item.kind === 'video' && (!item.audioBlobRef || resolved.usedRef !== item.audioBlobRef);
      if (needsAudioExtraction) {
        opts?.onProgress?.(0.06, `Extracting 16kHz speech track from "${item.name}"…`);
        const extracted = await extractAudioFromMediaFile(
          resolved.record.blob,
          (prog, msg) => opts?.onProgress?.(0.06 + prog * 0.24, msg),
          { targetSampleRate: 16000, targetChannels: 1, label: item.name },
        );
        uploadBlob = extracted.audioBlob;
        if (extracted.duration > 0) durationSec = extracted.duration;
      }

      const srtText = await transcribeAudioWithDeepgram({
        blob: uploadBlob,
        apiKey,
        durationSec,
        onProgress: (prog, msg) =>
          opts?.onProgress?.(0.3 + prog * 0.65, msg),
      });

      const parsed = parseSrtTranscript(srtText);
      const itemTranscript: MediaItemTranscript = {
        words: parsed.words,
        lines: parsed.lines,
        wordCount: parsed.words.length,
        durationSec,
        transcribedAt: Date.now(),
      };

      let autoCaptionCount = 0;
      mutateUndoable((cur) => {
        const nextLib = (cur.mediaLibrary ?? []).map((m) =>
          m.id === mediaId ? { ...m, transcript: itemTranscript } : m,
        );
        const trAssetId = `tr-media-${mediaId}`;
        const existingAssets = cur.transcripts ?? [];
        const assetPayload: ProjectTranscriptAsset = {
          id: trAssetId,
          name: `${item.name} (Transcript)`,
          wordCount: parsed.words.length,
          durationSec,
          words: parsed.words,
          lines: parsed.lines,
          linkedMediaId: mediaId,
          addedAt: Date.now(),
        };
        const hasAsset = existingAssets.some(
          (t) => t.id === trAssetId || t.linkedMediaId === mediaId,
        );
        const nextAssets = hasAsset
          ? existingAssets.map((t) =>
              t.id === trAssetId || t.linkedMediaId === mediaId ? assetPayload : t,
            )
          : [assetPayload, ...existingAssets];

        const shouldPopulateGlobal = cur.words.length === 0 && parsed.words.length > 0;
        let nextTracks = getNormalizedTracks(cur);
        let nextOverlays = [...cur.clips];
        const placedInstances = (cur.mediaClips ?? []).filter((mc) => mc.mediaId === mediaId);
        for (const mc of placedInstances) {
          if (nextOverlays.some((c) => c.linkedMediaClipId === mc.id)) continue;
          const capRes = buildLinkedCaptionsForMediaClip(
            { ...cur, mediaLibrary: nextLib, transcripts: nextAssets },
            mc,
            nextTracks,
            cur.mediaClips ?? [],
            nextOverlays,
          );
          nextTracks = capRes.tracks;
          nextOverlays = capRes.clips;
          autoCaptionCount += capRes.createdCount;
        }

        return {
          ...cur,
          tracks: nextTracks,
          clips: nextOverlays,
          mediaLibrary: nextLib,
          transcripts: nextAssets,
          ...(shouldPopulateGlobal
            ? {
                words: parsed.words,
                lines: parsed.lines,
                activeTranscriptId: trAssetId,
              }
            : {}),
        };
      });

      const status =
        autoCaptionCount > 0
          ? `Transcribed "${item.name}" (${parsed.words.length} words) & added ${autoCaptionCount} captions to timeline.`
          : `Transcribed "${item.name}" (${parsed.words.length} words) — drag onto timeline to appear as captions.`;
      set({ statusMessage: status });
      opts?.onProgress?.(1, status);
      return parsed.words.length;
    },

    generateCaptionsForMediaClip: (mediaClipId) => {
      const st = get();
      const target = (st.project.mediaClips ?? []).find((mc) => mc.id === mediaClipId);
      if (!target) return 0;
      let createdCount = 0;
      mutateUndoable((cur) => {
        const res = buildLinkedCaptionsForMediaClip(
          cur,
          target,
          getNormalizedTracks(cur),
          cur.mediaClips ?? [],
          cur.clips,
        );
        createdCount = res.createdCount;
        if (createdCount === 0) return cur;
        return {
          ...cur,
          tracks: res.tracks,
          clips: res.clips,
        };
      });
      if (createdCount > 0) {
        set({
          statusMessage: `Generated ${createdCount} timed captions for "${target.name}".`,
        });
      }
      return createdCount;
    },

    transcribeTimelineEdit: async (opts) => {
      const st = get();
      const apiKey = st.apiKeys.deepgramKey.trim();
      if (!apiKey) {
        throw new Error('Paste your Deepgram API key first (in Media Library or Settings).');
      }

      const p = st.project;
      const sampleRate = 16000;
      const mediaClips = p.mediaClips ?? [];
      let wavBlob: Blob;
      let durationSec = 0;

      if (mediaClips.length > 0) {
        durationSec = Math.max(
          1,
          mediaClips.reduce((mx, c) => Math.max(mx, getMediaClipEnd(c)), 0),
        );
        opts?.onProgress?.(0.05, 'Mixing edited timeline tracks (16kHz)…');
        const pcm = await mixTimelineAudioTracksToPcm(
          p,
          0,
          durationSec,
          sampleRate,
          async (mediaId) => {
            const item = p.mediaLibrary?.find((m) => m.id === mediaId);
            if (item) {
              const resolved = await resolveMediaBlobRecord(
                [item.audioBlobRef, item.blobRef],
                {
                  objectUrls: st.mediaObjectUrls,
                  fallbackName: item.name,
                  loadFn: loadMediaBlob,
                  saveFn: saveMediaBlob,
                },
              );
              if (resolved) return resolved.record.blob;
            }
            return st.audioBlob;
          },
        );
        opts?.onProgress?.(0.22, 'Encoding timeline edit audio to WAV…');
        wavBlob = encodeStereoPcmToMonoWavBlob(pcm.left, pcm.right, sampleRate);
      } else if (hasCustomSourceVideoSequence(p) && st.audioBlob) {
        const segs = getNormalizedSourceClips(p);
        const mapped = mapSourceClipsToTimeline(segs);
        durationSec = Math.max(1, mapped.totalDuration);
        const minSrc = Math.min(...segs.map((s) => s.start));
        const maxSrc = Math.max(...segs.map((s) => s.end));
        opts?.onProgress?.(0.08, 'Exporting spliced timeline audio for Deepgram…');
        const raw = await decodeAudioRangeForExport(st.audioBlob, minSrc, maxSrc, sampleRate);
        const spliced = spliceOrderedSegmentsFromPcm(
          raw.left,
          raw.right,
          minSrc,
          sampleRate,
          segs.map((s) => ({
            id: s.id,
            role: 'build' as const,
            sourceStart: s.start,
            sourceEnd: s.end,
            quoteText: '',
          })),
        );
        wavBlob = encodeStereoPcmToMonoWavBlob(spliced.left, spliced.right, sampleRate);
      } else if (p.audio.blobRef) {
        const resolved = await resolveMediaBlobRecord([p.audio.blobRef], {
          objectUrls: st.audioObjectUrl ? { [p.audio.blobRef]: st.audioObjectUrl } : st.mediaObjectUrls,
          fallbackName: p.audio.fileName || 'sermon-audio.wav',
          loadFn: loadMediaBlob,
          saveFn: saveMediaBlob,
        });
        if (!resolved && !st.audioBlob) {
          throw new Error('Audio file is unavailable in IndexedDB, disk cache, and active session.');
        }
        durationSec = Math.max(1, p.audio.duration || 0);
        wavBlob = resolved ? resolved.record.blob : st.audioBlob!;
      } else {
        throw new Error('Drag a video or audio file onto the timeline before transcribing.');
      }

      const srtText = await transcribeAudioWithDeepgram({
        blob: wavBlob,
        apiKey,
        durationSec,
        onProgress: (prog, msg) =>
          opts?.onProgress?.(0.25 + prog * 0.75, msg),
      });
      await get().importSrtText(srtText, 'timeline-edit-deepgram.srt');
      const wordCount = get().project.words.length;
      set({
        statusMessage: `Transcribed timeline edit (${wordCount.toLocaleString()} words synced to edit).`,
      });
      return wordCount;
    },

    generateCaptionsFromTranscript: (opts) => {
      const p = get().project;
      const range =
        p.clipRange.end > p.clipRange.start
          ? p.clipRange
          : { start: 0, end: getBaseMediaDuration(p) };
      const generated = generateCaptionClipsFromWords(p.words, range, {
        ...opts,
        styleTemplate: opts?.styleTemplate ?? getInheritedCaptionStyle(p.clips),
      });
      if (generated.length === 0) return 0;
      mutateUndoable((cur) => {
        const linked = attachCaptionMediaLinks(generated, cur.mediaClips ?? []);
        const combined = [
          ...cur.clips.filter((c) => !(c.track === 'caption' && c.source === 'auto')),
          ...linked,
        ];
        const resolved = resolveVisualTrackOverlaps(
          getNormalizedTracks(cur),
          cur.mediaClips ?? [],
          combined,
        );
        return {
          ...cur,
          tracks: resolved.tracks,
          clips: resolved.clips,
        };
      });
      set({
        statusMessage: `Generated ${generated.length} word-synced captions from transcript.`,
      });
      return generated.length;
    },

    rechunkCaptionsFromCurrent: (maxWordsPerClip, styleOverride) => {
      const p = get().project;
      const allWords = extractAllWordsFromCaptionsOrTranscript(p.clips, p.words);
      if (allWords.length === 0) return 0;

      const baseStyle = styleOverride ?? getInheritedCaptionStyle(p.clips) ?? DEFAULT_CAPTION_PAYLOAD;

      const range = {
        start: Math.max(0, allWords[0].start - 0.1),
        end: Math.max(getBaseMediaDuration(p), allWords[allWords.length - 1].end + 0.1),
      };
      const generated = generateCaptionClipsFromWords(allWords, range, {
        maxWordsPerClip,
        styleTemplate: baseStyle,
      });
      if (generated.length === 0) return 0;

      mutateUndoable((cur) => {
        const linked = attachCaptionMediaLinks(generated, cur.mediaClips ?? []);
        const combined = [
          ...cur.clips.filter((c) => c.track !== 'caption'),
          ...linked,
        ];
        const resolved = resolveVisualTrackOverlaps(
          getNormalizedTracks(cur),
          cur.mediaClips ?? [],
          combined,
        );
        return {
          ...cur,
          tracks: resolved.tracks,
          clips: resolved.clips,
        };
      });
      set({
        statusMessage: `Grouped captions into ${generated.length} screens (max ${maxWordsPerClip} words each).`,
      });
      return generated.length;
    },

    applyStyleToAllCaptions: (style) =>
      mutateUndoable((p) => ({
        ...p,
        clips: p.clips.map((c) => {
          if (c.track !== 'caption' || c.payload.type !== 'caption') return c;
          const {
            opacity,
            blendMode,
            posX,
            posY,
            scale,
            rotation,
            flipX,
            flipY,
            keyframes,
            trackId,
            ...dataStyle
          } = style;
          const normalizedClipBlend: BlendMode | undefined =
            blendMode === undefined
              ? undefined
              : blendMode === 'color' || blendMode === 'lighter'
                ? 'source-over'
                : blendMode;
          return {
            ...c,
            ...(opacity !== undefined ? { opacity } : {}),
            ...(normalizedClipBlend !== undefined ? { blendMode: normalizedClipBlend } : {}),
            ...(posX !== undefined ? { posX } : {}),
            ...(posY !== undefined ? { posY } : {}),
            ...(scale !== undefined ? { scale } : {}),
            ...(rotation !== undefined ? { rotation } : {}),
            ...(flipX !== undefined ? { flipX } : {}),
            ...(flipY !== undefined ? { flipY } : {}),
            ...(keyframes !== undefined ? { keyframes: structuredClone(keyframes) } : {}),
            ...(trackId !== undefined ? { trackId } : {}),
            payload: {
              type: 'caption',
              data: {
                ...c.payload.data,
                ...dataStyle,
                ...(opacity !== undefined ? { opacity } : {}),
                ...(blendMode !== undefined ? { blendMode } : {}),
              },
            },
          };
        }),
      })),

    nudgeAllCaptions: (deltaSec) =>
      mutateUndoable((p) => ({
        ...p,
        clips: p.clips.map((c) => {
          if (c.track !== 'caption' || c.payload.type !== 'caption') return c;
          const nextStart = Number(Math.max(0, c.start + deltaSec).toFixed(3));
          const dur = Math.max(0.2, c.end - c.start);
          const nextEnd = Number(Math.max(nextStart + 0.2, c.end + deltaSec).toFixed(3));
          const data = c.payload.data;
          return {
            ...c,
            start: nextStart,
            end: Math.max(nextStart + dur, nextEnd),
            payload: {
              type: 'caption',
              data: {
                ...data,
                words: data.words?.map((w) => ({
                  ...w,
                  start: Number(Math.max(0, w.start + deltaSec).toFixed(3)),
                  end: Number(Math.max(0.05, w.end + deltaSec).toFixed(3)),
                })),
                wordItems: data.wordItems?.map((w) => ({
                  ...w,
                  start: Number(Math.max(0, w.start + deltaSec).toFixed(3)),
                  end: Number(Math.max(0.05, w.end + deltaSec).toFixed(3)),
                })),
              },
            },
          };
        }),
      })),

    splitCaptionClipAtWord: (clipId, wordIdx) =>
      mutateUndoable((p) => {
        const hit = p.clips.find((c) => c.id === clipId);
        if (!hit || hit.payload.type !== 'caption') return p;
        const wordItems = getEffectiveCaptionWords(hit.payload.data, hit.start, hit.end);
        if (wordIdx <= 0 || wordIdx >= wordItems.length) return p;

        const part1 = wordItems.slice(0, wordIdx);
        const part2 = wordItems.slice(wordIdx);

        const c1End = Number(Math.max(hit.start + 0.2, part1[part1.length - 1].end).toFixed(3));
        const c2Start = Number(Math.max(c1End, part2[0].start).toFixed(3));
        const c2End = Number(Math.max(c2Start + 0.25, part2[part2.length - 1].end).toFixed(3));

        const updatedFirst: Clip = {
          ...hit,
          end: c1End,
          payload: {
            type: 'caption',
            data: {
              ...hit.payload.data,
              text: part1.map((w) => w.word).join(' '),
              wordItems: part1,
              words: part1.map((w, i) => ({
                index: i,
                start: w.start,
                end: w.end,
                text: w.word,
                clean: w.word.toLowerCase(),
              })),
              stackLayout: null,
            },
          },
        };

        const splitSecond: Clip = {
          ...hit,
          id: `cap-${crypto.randomUUID().slice(0, 8)}`,
          start: c2Start,
          end: c2End,
          payload: {
            type: 'caption',
            data: {
              ...hit.payload.data,
              text: part2.map((w) => w.word).join(' '),
              wordItems: part2,
              words: part2.map((w, i) => ({
                index: i,
                start: w.start,
                end: w.end,
                text: w.word,
                clean: w.word.toLowerCase(),
              })),
              stackLayout: null,
            },
          },
        };

        return {
          ...p,
          clips: p.clips.flatMap((c) => (c.id === clipId ? [updatedFirst, splitSecond] : [c])),
        };
      }),

    mergeCaptionWordWithNext: (clipId, wordIdx) =>
      mutateUndoable((p) => ({
        ...p,
        clips: p.clips.map((c) => {
          if (c.id !== clipId || c.payload.type !== 'caption') return c;
          const items = [...getEffectiveCaptionWords(c.payload.data, c.start, c.end)];
          if (wordIdx < 0 || wordIdx >= items.length - 1) return c;
          const curr = items[wordIdx];
          const next = items[wordIdx + 1];
          items[wordIdx] = {
            ...curr,
            word: `${curr.word} ${next.word}`,
            end: Math.max(curr.end, next.end),
          };
          items.splice(wordIdx + 1, 1);
          return {
            ...c,
            payload: {
              type: 'caption',
              data: {
                ...c.payload.data,
                text: items.map((w) => w.word).join(' '),
                wordItems: items,
                words: items.map((w, i) => ({
                  index: i,
                  start: w.start,
                  end: w.end,
                  text: w.word,
                  clean: w.word.toLowerCase(),
                })),
                stackLayout: null,
              },
            },
          };
        }),
      })),

    deleteCaptionWord: (clipId, wordIdx) =>
      mutateUndoable((p) => {
        const hit = p.clips.find((c) => c.id === clipId);
        if (!hit || hit.payload.type !== 'caption') return p;
        const items = [...getEffectiveCaptionWords(hit.payload.data, hit.start, hit.end)];
        if (wordIdx < 0 || wordIdx >= items.length) return p;
        if (items.length <= 1) {
          return { ...p, clips: p.clips.filter((c) => c.id !== clipId) };
        }
        items.splice(wordIdx, 1);
        return {
          ...p,
          clips: p.clips.map((c) =>
            c.id !== clipId || c.payload.type !== 'caption'
              ? c
              : {
                  ...c,
                  payload: {
                    type: 'caption',
                    data: {
                      ...c.payload.data,
                      text: items.map((w) => w.word).join(' '),
                      wordItems: items,
                      words: items.map((w, i) => ({
                        index: i,
                        start: w.start,
                        end: w.end,
                        text: w.word,
                        clean: w.word.toLowerCase(),
                      })),
                      stackLayout: c.payload.data.stackLayout?.preset
                        ? createStackLayoutFromPreset(items, c.payload.data.stackLayout.preset)
                        : null,
                    },
                  },
                },
          ),
        };
      }),

    applyStackLayoutToAllCaptions: (presetOrLayout) =>
      mutateUndoable((p) => ({
        ...p,
        clips: p.clips.map((c) => {
          if (c.track !== 'caption' || c.payload.type !== 'caption') return c;
          const items = getEffectiveCaptionWords(c.payload.data, c.start, c.end);
          let nextLayout: CaptionStackLayout;
          if (typeof presetOrLayout === 'string') {
            nextLayout = createStackLayoutFromPreset(items, presetOrLayout);
          } else {
            const totalW = Math.max(
              1,
              presetOrLayout.wordsTotal ||
                presetOrLayout.stacks.reduce((acc, s) => acc + s.wordIndices.length, 0),
            );
            const syntheticPreset = {
              id: presetOrLayout.preset || 'custom',
              name: 'Custom Stack',
              lineGap: presetOrLayout.lineGap ?? 10,
              textAlign: presetOrLayout.textAlign ?? 'center',
              globalBg: presetOrLayout.globalBg
                ? JSON.parse(JSON.stringify(presetOrLayout.globalBg))
                : null,
              stacks: presetOrLayout.stacks.map((s) => ({
                label: s.label,
                zIndex: s.zIndex,
                ratio: s.wordIndices.length / totalW,
                style: { ...s.style },
              })),
            };
            nextLayout = createStackLayoutFromPreset(
              items,
              presetOrLayout.preset || 'custom',
              syntheticPreset,
            );
          }
          return {
            ...c,
            payload: {
              type: 'caption',
              data: {
                ...c.payload.data,
                wordItems: items,
                stackLayout: nextLayout,
              },
            },
          };
        }),
      })),

    clearAllCaptions: () =>
      mutateUndoable((p) => ({
        ...p,
        clips: p.clips.filter((c) => c.track !== 'caption'),
      })),

    setPlayheadSec: (playheadSec) => set({ playheadSec: Math.max(0, playheadSec) }),
    seekPlayhead: (sec) =>
      set((s) => ({
        playheadSec: Math.max(0, sec),
        seekNonce: s.seekNonce + 1,
      })),
    setIsPlaying: (isPlaying) =>
      set((s) => {
        // Playing while a P-mode skim is pending: the playhead jumps to the dashed skim line first
        if (isPlaying && s.playheadAnchorSec !== null) {
          const sec = liveSkimHoverSec ?? s.playheadSec;
          return { isPlaying, playheadAnchorSec: null, playheadSec: sec, seekNonce: s.seekNonce + 1 };
        }
        return { isPlaying };
      }),
    setPlayheadAnchorSec: (playheadAnchorSec) => set({ playheadAnchorSec }),
    commitSkim: () => {
      const s = get();
      if (s.playheadAnchorSec === null) return null;
      const sec = Math.max(0, liveSkimHoverSec ?? s.playheadSec);
      set({ playheadAnchorSec: null, playheadSec: sec, seekNonce: s.seekNonce + 1 });
      return sec;
    },
    setPlaybackRate: (playbackRate) => set({ playbackRate }),
    setViewMode: (viewMode) => set({ viewMode }),
    setEditorMode: (editorMode) =>
      set((s) => ({
        editorMode,
        isPlaying: false,
        playheadSec: 0,
        playheadAnchorSec: null,
        seekNonce: s.seekNonce + 1,
        aspectRatio: editorMode === 'reel' ? '9:16' : projectAspectRatio(s.project),
        activeReelId:
          editorMode === 'reel'
            ? s.activeReelId ?? s.project.reelDrafts?.[0]?.id ?? null
            : s.activeReelId,
      })),
    setInspectorTab: (inspectorTab) => set({ inspectorTab }),
    openSubprojectTab: (subprojectId) => {
      const st = get();
      const sub = findSubproject(st.project, subprojectId);
      if (!sub) return;
      const openIds = st.openSubprojectIds.includes(sub.id)
        ? st.openSubprojectIds
        : [...st.openSubprojectIds, sub.id];
      set({
        openSubprojectIds: openIds,
        activeSubprojectId: sub.id,
        editorMode: 'reel',
        activeReelId: sub.reelDraftId,
        isPlaying: false,
        playheadSec: 0,
        seekNonce: st.seekNonce + 1,
      });
    },
    closeSubprojectTab: (subprojectId) =>
      set((s) => {
        const nextOpen = s.openSubprojectIds.filter((id) => id !== subprojectId);
        const closingActive = s.activeSubprojectId === subprojectId;
        const fallbackId = closingActive ? nextOpen[nextOpen.length - 1] ?? null : s.activeSubprojectId;
        const fallbackSub = fallbackId ? findSubproject(s.project, fallbackId) : undefined;
        return {
          openSubprojectIds: nextOpen,
          activeSubprojectId: fallbackSub ? fallbackSub.id : null,
          editorMode: fallbackSub ? 'reel' : 'sermon',
          ...(fallbackSub ? {} : { aspectRatio: projectAspectRatio(s.project) }),
          activeReelId: fallbackSub ? fallbackSub.reelDraftId : s.activeReelId,
          isPlaying: false,
          ...(closingActive ? { playheadSec: 0, seekNonce: s.seekNonce + 1 } : {}),
        };
      }),
    switchToMainTimeline: () =>
      set((s) => ({
        activeSubprojectId: null,
        editorMode: 'sermon',
        aspectRatio: projectAspectRatio(s.project),
        isPlaying: false,
        playheadSec: 0,
        seekNonce: s.seekNonce + 1,
      })),
    saveReelsAsSubprojects: (reels) => {
      const createdSubs: SubprojectDef[] = [];
      mutateUndoable((p) => {
        const sources = resolveSubprojectMediaSources(p);
        const sourceWords =
          p.words.length > 0
            ? p.words
            : (p.mediaLibrary?.find((m) => m.kind === 'video' && m.transcript?.words.length)
                ?.transcript?.words ?? []);
        const nextSubs = [...(p.subprojects ?? [])];
        const nextLib = [...(p.mediaLibrary ?? [])];
        const existingDrafts = [...(p.reelDrafts ?? [])];

        for (const reel of reels) {
          const subId = `sub-${reel.id}`;
          const mediaId = `media-${subId}`;
          const dur = Math.max(
            0.5,
            reel.segments.reduce((sum, seg) => sum + Math.max(0.2, seg.sourceEnd - seg.sourceStart), 0),
          );
          const subDef: SubprojectDef = {
            id: subId,
            name: reel.title || 'Untitled Reel',
            durationSec: Number(dur.toFixed(2)),
            reelDraftId: reel.id,
            segments: reel.segments,
            title: reel.title,
            caption: reel.caption,
            ctaOverlay: reel.ctaOverlay,
            showCta: reel.showCta,
            showContextBridge: reel.showContextBridge,
            updatedAt: Date.now(),
          };
          createdSubs.push(subDef);

          const sIdx = nextSubs.findIndex((s) => s.id === subId || s.reelDraftId === reel.id);
          if (sIdx >= 0) nextSubs[sIdx] = subDef;
          else nextSubs.unshift(subDef);

          const dIdx = existingDrafts.findIndex((d) => d.id === reel.id);
          if (dIdx >= 0) existingDrafts[dIdx] = reel;
          else existingDrafts.unshift(reel);

          const subTranscript = buildSubprojectTranscript(reel.segments, sourceWords);
          const libEntry: MediaLibraryItem = {
            id: mediaId,
            kind: 'subproject',
            name: reel.title || 'Untitled Reel Subproject',
            blobRef: sources.videoBlobRef,
            audioBlobRef: sources.audioBlobRef,
            subprojectId: subId,
            mimeType: sources.mimeType,
            fileSize: 0,
            durationSec: Number(dur.toFixed(2)),
            width: sources.width,
            height: sources.height,
            ...(subTranscript ? { transcript: subTranscript } : {}),
            addedAt: Date.now(),
          };
          const lIdx = nextLib.findIndex((m) => m.id === mediaId || m.subprojectId === subId);
          if (lIdx >= 0) nextLib[lIdx] = libEntry;
          else nextLib.unshift(libEntry);
        }

        return {
          ...p,
          reelDrafts: existingDrafts,
          subprojects: nextSubs,
          mediaLibrary: nextLib,
        };
      });
      return createdSubs;
    },
    setActiveReelId: (activeReelId) =>
      set((s) => ({
        activeReelId,
        isPlaying: false,
        playheadSec: 0,
        seekNonce: s.seekNonce + 1,
      })),
    setSelectedVideoSegmentId: (selectedVideoSegmentId) =>
      set({
        selectedVideoSegmentId,
        selectedClipId: null,
        selectedClipIds: [],
        selectedCutId: null,
        selectedMediaClipId: null,
        selectedMediaClipIds: [],
      }),
    setAspectRatio: (aspectRatio) => {
      set({ aspectRatio });
      // Remember it with the project (a reel/subproject tab's 9:16 view is not the project's shape)
      if (get().editorMode !== 'reel' && get().project.settings.aspectRatio !== aspectRatio) {
        mutateUndoable((p) => ({ ...p, settings: { ...p.settings, aspectRatio } }), false);
      }
    },
    setCustomAspectSize: (size) => {
      const clean = clampCustomAspectSize(size);
      set({ customAspectSize: clean });
      mutateUndoable(
        (p) => ({
          ...p,
          settings: {
            ...p.settings,
            customAspectSize: clean,
          },
        }),
        false,
      );
    },
    setSelectedClipId: (selectedClipId) =>
      set({
        selectedClipId,
        selectedClipIds: selectedClipId ? [selectedClipId] : [],
        selectedCutId: null,
        selectedVideoSegmentId: null,
        selectedMediaClipId: null,
        selectedMediaClipIds: [],
      }),
    toggleClipSelection: (clipId) =>
      set((s) => {
        const has = s.selectedClipIds.includes(clipId);
        const nextClipIds = has
          ? s.selectedClipIds.filter((id) => id !== clipId)
          : [...s.selectedClipIds, clipId];
        return {
          selectedClipIds: nextClipIds,
          selectedClipId: nextClipIds[0] ?? null,
          selectedCutId: null,
          selectedVideoSegmentId: null,
        };
      }),
    toggleMediaClipSelection: (mediaClipId) =>
      set((s) => {
        const has = s.selectedMediaClipIds.includes(mediaClipId);
        const nextMediaIds = has
          ? s.selectedMediaClipIds.filter((id) => id !== mediaClipId)
          : [...s.selectedMediaClipIds, mediaClipId];
        return {
          selectedMediaClipIds: nextMediaIds,
          selectedMediaClipId: nextMediaIds[0] ?? null,
          selectedCutId: null,
          selectedVideoSegmentId: null,
        };
      }),
    setMultiSelection: (clipIds, mediaClipIds) =>
      set({
        selectedClipIds: clipIds,
        selectedClipId: clipIds[0] ?? null,
        selectedMediaClipIds: mediaClipIds,
        selectedMediaClipId: mediaClipIds[0] ?? null,
        selectedCutId: null,
        selectedVideoSegmentId: null,
      }),
    clearTimelineSelection: () =>
      set({
        selectedClipId: null,
        selectedClipIds: [],
        selectedMediaClipId: null,
        selectedMediaClipIds: [],
        selectedCutId: null,
        selectedVideoSegmentId: null,
      }),
    moveSelectedTimelineItems: (deltaSec, recordHistory = true) => {
      if (Math.abs(deltaSec) < 0.0005) return;
      const clipIdSet = new Set(get().selectedClipIds);
      const mediaIdSet = new Set(get().selectedMediaClipIds);
      if (clipIdSet.size === 0 && mediaIdSet.size === 0) return;
      mutateUndoable((p) => {
        const minShift = (() => {
          let allowed = deltaSec;
          for (const c of p.clips) {
            if (clipIdSet.has(c.id)) allowed = Math.max(allowed, -c.start);
          }
          for (const mc of p.mediaClips ?? []) {
            if (mediaIdSet.has(mc.id)) allowed = Math.max(allowed, -mc.timelineStart);
          }
          return allowed;
        })();

        const prevMedia = p.mediaClips ?? [];
        const movedDirectClips = p.clips.map((c) => {
          if (!clipIdSet.has(c.id)) return c;
          if (c.track === 'caption' && c.payload.type === 'caption') {
            return shiftCaptionClipTiming(c, minShift);
          }
          return {
            ...c,
            start: Number(Math.max(0, c.start + minShift).toFixed(3)),
            end: Number(Math.max(0.2, c.end + minShift).toFixed(3)),
          };
        });
        let nextMedia = prevMedia.map((mc) =>
          mediaIdSet.has(mc.id)
            ? {
                ...mc,
                timelineStart: Number(Math.max(0, mc.timelineStart + minShift).toFixed(3)),
              }
            : mc,
        );
        if (p.magnetEnabled) {
          const tracks = getNormalizedTracks(p);
          nextMedia = packTrackMagnetically(nextMedia, getMainVisualTrackId(tracks));
          nextMedia = packTrackMagnetically(nextMedia, getMainAudioTrackId(tracks));
        }
        // Also move captions linked to dragged video/audio unless already explicitly selected above
        const unselectedSynced = syncLinkedCaptionsWithMediaMove(
          movedDirectClips.filter((c) => !clipIdSet.has(c.id)),
          prevMedia,
          nextMedia,
          p.linkVideoAudio !== false,
        );
        const syncedMap = new Map(unselectedSynced.map((c) => [c.id, c]));
        const nextClips = movedDirectClips.map((c) => syncedMap.get(c.id) ?? c);
        return { ...p, clips: nextClips, mediaClips: nextMedia };
      }, recordHistory);
    },
    deleteSelectedTimelineItems: () => {
      const clipIdSet = new Set(get().selectedClipIds);
      const mediaIdSet = new Set(get().selectedMediaClipIds);
      const count = clipIdSet.size + mediaIdSet.size;
      if (count === 0) return;
      mutateUndoable((p) => {
        const prevMedia = p.mediaClips ?? [];
        let nextClips = p.clips.filter((c) => !clipIdSet.has(c.id));
        let nextMedia = prevMedia.filter((mc) => !mediaIdSet.has(mc.id));
        if (p.magnetEnabled) {
          const tracks = getNormalizedTracks(p);
          nextMedia = packTrackMagnetically(nextMedia, getMainVisualTrackId(tracks));
          nextMedia = packTrackMagnetically(nextMedia, getMainAudioTrackId(tracks));
          nextClips = syncLinkedCaptionsWithMediaMove(
            nextClips,
            prevMedia,
            nextMedia,
            p.linkVideoAudio !== false,
          );
        }
        return { ...p, clips: nextClips, mediaClips: nextMedia };
      });
      set({
        selectedClipId: null,
        selectedClipIds: [],
        selectedMediaClipId: null,
        selectedMediaClipIds: [],
        statusMessage: `Removed ${count} selected timeline item(s).`,
      });
    },
    setSelectedCutId: (selectedCutId) =>
      set({
        selectedCutId,
        selectedClipId: null,
        selectedClipIds: [],
        selectedVideoSegmentId: null,
        selectedMediaClipId: null,
        selectedMediaClipIds: [],
      }),
    setReviewMode: (reviewMode) => set({ reviewMode, reviewIndex: 0 }),
    setReviewIndex: (reviewIndex) => set({ reviewIndex }),
    setPointerPlayMode: (pointerPlayMode) => {
      if (!pointerPlayMode) liveSkimHoverSec = null;
      set((s) =>
        // Turning P off with a skim pending puts the preview back on the (unmoved) playhead
        !pointerPlayMode && s.playheadAnchorSec !== null
          ? { pointerPlayMode, playheadSec: s.playheadAnchorSec, playheadAnchorSec: null, seekNonce: s.seekNonce + 1 }
          : { pointerPlayMode },
      );
    },
    setPreviewToolMode: (previewToolMode) =>
      set((s) => ({
        previewToolMode,
        ...(previewToolMode === 'transform' && s.aiSubjectStrokes.length > 0
          ? { aiSubjectStrokes: [] }
          : {}),
      })),
    setPreviewBrushRadiusPx: (radius) =>
      set({ previewBrushRadiusPx: Math.max(4, Math.min(120, Math.round(radius))) }),
    setAiBrushIsNegative: (aiBrushIsNegative) => set({ aiBrushIsNegative }),
    setAiSubjectStrokes: (aiSubjectStrokes) => set({ aiSubjectStrokes }),
    setPendingTrackSelection: (pendingTrackSelection) => set({ pendingTrackSelection }),
    setAiDetectedCandidates: (aiDetectedCandidates) => set({ aiDetectedCandidates }),
    setVisionJobStatus: (visionJobStatus) => set({ visionJobStatus }),
    bumpMaskCacheVersion: () => set((s) => ({ maskCacheVersion: s.maskCacheVersion + 1 })),

    selectActiveMotionTrack: (targetKind, targetId, trackId) => {
      mutateUndoable((p) => {
        const updateEl = <T extends TimelineMediaClip | Clip>(el: T): T => {
          const next = getActiveMotionTrack(el, trackId);
          if (!next) return el;
          return { ...el, activeMotionTrackId: next.id, motionTrack: next };
        };
        if (targetKind === 'media') {
          return {
            ...p,
            mediaClips: (p.mediaClips ?? []).map((m) => (m.id === targetId ? updateEl(m) : m)),
          };
        }
        return { ...p, clips: p.clips.map((c) => (c.id === targetId ? updateEl(c) : c)) };
      }, true);
    },

    renameMotionTrack: (targetKind, targetId, trackId, name) => {
      mutateUndoable((p) => {
        if (targetKind === 'media') {
          return {
            ...p,
            mediaClips: (p.mediaClips ?? []).map((m) =>
              m.id === targetId ? { ...m, ...renameMotionTrackOnElement(m, trackId, name) } : m,
            ),
          };
        }
        return {
          ...p,
          clips: p.clips.map((c) =>
            c.id === targetId ? { ...c, ...renameMotionTrackOnElement(c, trackId, name) } : c,
          ),
        };
      }, true);
      set({ statusMessage: `Renamed track to "${name.trim() || 'Track'}".` });
    },

    deleteMotionTrack: (targetKind, targetId, trackId) => {
      mutateUndoable((p) => {
        if (targetKind === 'media') {
          return {
            ...p,
            mediaClips: (p.mediaClips ?? []).map((m) =>
              m.id === targetId ? { ...m, ...deleteMotionTrackFromElement(m, trackId) } : m,
            ),
          };
        }
        return {
          ...p,
          clips: p.clips.map((c) =>
            c.id === targetId ? { ...c, ...deleteMotionTrackFromElement(c, trackId) } : c,
          ),
        };
      }, true);
      set({ statusMessage: 'Deleted motion track.' });
    },

    clearTrackBinding: (targetKind, targetId, clearKeyframes = true) => {
      mutateUndoable((p) => {
        const strip = <T extends TimelineMediaClip | Clip>(el: T): T => {
          if (!clearKeyframes) return { ...el, trackBinding: undefined };
          const nextKfs = { ...(el.keyframes ?? {}) };
          delete nextKfs.posX;
          delete nextKfs.posY;
          delete nextKfs.scale;
          delete nextKfs.rotation;
          return {
            ...el,
            trackBinding: undefined,
            keyframes: Object.keys(nextKfs).length > 0 ? nextKfs : undefined,
          };
        };
        if (targetKind === 'media') {
          return {
            ...p,
            mediaClips: (p.mediaClips ?? []).map((m) => (m.id === targetId ? strip(m) : m)),
          };
        }
        return { ...p, clips: p.clips.map((c) => (c.id === targetId ? strip(c) : c)) };
      }, true);
      set({ statusMessage: 'Unlinked element from motion track.' });
    },

    applyTrackPinToTarget: (sourceClipId, targetKind, targetId, opts) => {
      const state = get();
      const aspect = state.aspectRatio;
      const dims = resolveAspectDimensions(aspect, state.customAspectSize);
      const proj = state.project;
      const resolved = resolveMappedTrackForAction(proj, sourceClipId, dims, opts?.trackId);
      if (!resolved) return;

      const { track, srcStart } = resolved;
      const followSpeed = opts?.followSpeed ?? track.defaultFollowSpeed ?? 1;
      const trackPosition = opts?.trackPosition ?? true;
      const trackScale = opts?.trackScale ?? false;
      const trackRotation = opts?.trackRotation ?? false;

      mutateUndoable((p) => {
        const tgtMedia =
          targetKind === 'media' ? (p.mediaClips ?? []).find((m) => m.id === targetId) : undefined;
        const tgtClip = targetKind === 'clip' ? p.clips.find((c) => c.id === targetId) : undefined;
        const tgtStart = tgtMedia ? tgtMedia.timelineStart : tgtClip?.start ?? srcStart;
        if (!tgtMedia && !tgtClip) return p;

        const mappedSamples = resolved.mappedSamples.map((s) => ({
          ...s,
          time: Number(Math.max(0, s.time + (srcStart - tgtStart)).toFixed(3)),
        }));

        const baseBox = tgtMedia
          ? getMediaClipBaseBox(dims.w, dims.h)
          : getClipBaseBox(tgtClip!, dims.w, dims.h);
        const baseCenterNorm = {
          cx: baseBox.baseCx / Math.max(1, dims.w),
          cy: baseBox.baseCy / Math.max(1, dims.h),
        };

        const pinKfs = buildOverlayPinKeyframes(mappedSamples, baseCenterNorm, {
          offsetX: opts?.offsetX ?? 0,
          offsetY: opts?.offsetY ?? 0,
          trackPosition,
          trackScale,
          trackRotation,
          baseScale: (tgtMedia?.scale ?? tgtClip?.scale) ?? 1,
          baseRotation: (tgtMedia?.rotation ?? tgtClip?.rotation) ?? 0,
          followSpeed,
          smoothingWindow: opts?.smoothingWindow ?? 1,
        });

        const nextBinding: MotionTrackBinding = {
          sourceClipId,
          trackId: track.id,
          trackPosition,
          trackScale,
          trackRotation,
          followSpeed,
          smoothingWindow: opts?.smoothingWindow ?? 1,
          offsetX: opts?.offsetX ?? 0,
          offsetY: opts?.offsetY ?? 0,
        };

        const mergeTarget = <T extends TimelineMediaClip | Clip>(el: T): T => ({
          ...el,
          trackBinding: nextBinding,
          keyframes: {
            ...(el.keyframes ?? {}),
            ...(pinKfs.posX ? { posX: pinKfs.posX } : {}),
            ...(pinKfs.posY ? { posY: pinKfs.posY } : {}),
            ...(pinKfs.scale ? { scale: pinKfs.scale } : {}),
            ...(pinKfs.rotation ? { rotation: pinKfs.rotation } : {}),
          },
        });

        if (targetKind === 'media' && tgtMedia) {
          return {
            ...p,
            mediaClips: (p.mediaClips ?? []).map((m) => (m.id === targetId ? mergeTarget(m) : m)),
          };
        }
        return {
          ...p,
          clips: p.clips.map((c) => (c.id === targetId ? mergeTarget(c) : c)),
        };
      }, true);
      set({
        statusMessage: `Linked to "${track.name}" (${followSpeed.toFixed(1)}× speed).`,
      });
    },

    applyTrackAutoReframe: (sourceMediaClipId, targetAspect = '9:16', opts) => {
      const state = get();
      const proj = state.project;
      const mc = (proj.mediaClips ?? []).find((m) => m.id === sourceMediaClipId);
      const track = mc ? getActiveMotionTrack(mc, opts?.trackId) : undefined;
      if (!mc || !track || track.samples.length === 0) return;

      const libItem = proj.mediaLibrary?.find((l) => l.id === mc.mediaId);
      const srcW = libItem?.width || 1920;
      const srcH = libItem?.height || 1080;
      const dstDims = resolveAspectDimensions(targetAspect, state.customAspectSize);
      const { posX, posY } = buildAutoReframeKeyframes(
        track.samples,
        srcW,
        srcH,
        dstDims.w,
        dstDims.h,
        {
          ...opts,
          followSpeed: opts?.followSpeed ?? track.defaultFollowSpeed ?? 1,
        },
      );

      mutateUndoable(
        (p) => ({
          ...p,
          mediaClips: (p.mediaClips ?? []).map((m) =>
            m.id === sourceMediaClipId
              ? {
                  ...m,
                  keyframes: {
                    ...(m.keyframes ?? {}),
                    posX,
                    ...(opts?.verticalFollow ? { posY } : {}),
                  },
                }
              : m,
          ),
        }),
        true,
      );
      get().setAspectRatio(targetAspect);
      set({
        statusMessage: `Auto-Reframed clip to ${targetAspect} following "${track.name}" (${posX.length} keyframes).`,
      });
    },

    applyTrackMaskLock: (targetKind, targetId, sourceClipId, sourceTrackId) => {
      const state = get();
      const dims = resolveAspectDimensions(state.aspectRatio, state.customAspectSize);
      const proj = state.project;
      const srcId = sourceClipId ?? targetId;
      const resolved = resolveMappedTrackForAction(proj, srcId, dims, sourceTrackId);
      if (!resolved) return;

      const maskKfs = buildMaskKeyframesFromTrack(resolved.mappedSamples);

      mutateUndoable((p) => {
        if (targetKind === 'media') {
          return {
            ...p,
            mediaClips: (p.mediaClips ?? []).map((m) => {
              if (m.id !== targetId) return m;
              const curMask = m.mask ?? createDefaultMaskConfig('ellipse');
              return {
                ...m,
                mask: {
                  ...curMask,
                  enabled: true,
                  keyframes: maskKfs,
                },
              };
            }),
          };
        }
        return {
          ...p,
          clips: p.clips.map((c) => {
            if (c.id !== targetId) return c;
            const curMask = c.mask ?? createDefaultMaskConfig('ellipse');
            return {
              ...c,
              mask: {
                ...curMask,
                enabled: true,
                keyframes: maskKfs,
              },
            };
          }),
        };
      }, true);
      set({
        statusMessage: `Locked mask onto "${resolved.track.name}" (${maskKfs.length} keyframes).`,
      });
    },

    createPinnedCalloutFromTrack: (sourceClipId, opts) => {
      const state = get();
      const dims = resolveAspectDimensions(state.aspectRatio, state.customAspectSize);
      const proj = state.project;
      const resolved = resolveMappedTrackForAction(proj, sourceClipId, dims, opts?.trackId);
      if (!resolved) return;

      const { track, srcMedia, srcClip, mappedSamples } = resolved;
      const startSec = srcMedia ? srcMedia.timelineStart : srcClip?.start ?? 0;
      const endSec = srcMedia ? getMediaClipEnd(srcMedia) : srcClip?.end ?? startSec + 4;
      const followSpeed = opts?.followSpeed ?? track.defaultFollowSpeed ?? 1;

      const firstBox = mappedSamples[0];
      const pinKfs = buildOverlayPinKeyframes(
        mappedSamples,
        { cx: 0.5, cy: 0.5 },
        {
          offsetX: 0,
          offsetY: -Math.max(0.08, firstBox.h * 0.62),
          trackPosition: true,
          trackScale: Boolean(opts?.trackScale),
          trackRotation: Boolean(opts?.trackRotation),
          followSpeed,
          smoothingWindow: 1,
        },
      );

      const newClipId = `callout-${crypto.randomUUID().slice(0, 8)}`;
      const tracks = getNormalizedTracks(proj);
      const topVisualTrack = tracks.find((t) => t.kind === 'visual')?.id ?? 'v2';
      const labelText = (opts?.labelText || track.label || track.name || 'Tracked Subject').trim();
      const newClip: Clip = {
        id: newClipId,
        track: 'caption',
        trackId: topVisualTrack,
        linkedMediaClipId: srcMedia?.id,
        start: Number(startSec.toFixed(3)),
        end: Number(endSec.toFixed(3)),
        opacity: 1,
        posX: pinKfs.posX?.[0]?.value ?? 0,
        posY: pinKfs.posY?.[0]?.value ?? -0.15,
        trackBinding: {
          sourceClipId,
          trackId: track.id,
          trackPosition: true,
          trackScale: Boolean(opts?.trackScale),
          trackRotation: Boolean(opts?.trackRotation),
          followSpeed,
          smoothingWindow: 1,
          offsetX: 0,
          offsetY: -Math.max(0.08, firstBox.h * 0.62),
        },
        keyframes: {
          ...(pinKfs.posX ? { posX: pinKfs.posX } : {}),
          ...(pinKfs.posY ? { posY: pinKfs.posY } : {}),
          ...(pinKfs.scale ? { scale: pinKfs.scale } : {}),
          ...(pinKfs.rotation ? { rotation: pinKfs.rotation } : {}),
        },
        payload: {
          type: 'caption',
          data: {
            ...DEFAULT_CAPTION_PAYLOAD,
            text: labelText,
            positionY: 50,
            fontSize: 42,
            bgStyle: 'solid',
            backgroundColor: opts?.bgColor ?? '#FF6B2B',
            backgroundOpacity: 0.92,
            textColor: opts?.textColor ?? '#09090B',
            activeWordColor: opts?.textColor ?? '#09090B',
            strokeWidth: 0,
            animationStyle: 'bounce',
            words: labelText.split(/\s+/).filter(Boolean).map((w, idx, arr) => ({
              index: idx,
              text: w,
              clean: w.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase() || w.toLowerCase(),
              start: startSec + (idx / Math.max(1, arr.length)) * (endSec - startSec),
              end: startSec + ((idx + 1) / Math.max(1, arr.length)) * (endSec - startSec),
            })),
          },
        },
        status: 'accepted',
        confidence: 1,
        source: 'manual',
        warnings: [],
      };

      mutateUndoable((p) => ({ ...p, clips: [...p.clips, newClip] }), true);
      set({
        selectedClipId: newClipId,
        selectedClipIds: [newClipId],
        selectedMediaClipId: null,
        selectedMediaClipIds: [],
        statusMessage: `Created pinned text callout "${labelText}" following "${track.name}".`,
      });
    },

    createTrackedBlurRegionClip: (sourceMediaClipId, blurStrength = 16, trackId) => {
      const state = get();
      const dims = resolveAspectDimensions(state.aspectRatio, state.customAspectSize);
      const proj = state.project;
      const resolved = resolveMappedTrackForAction(proj, sourceMediaClipId, dims, trackId);
      if (!resolved || !resolved.srcMedia) return;

      const mc = resolved.srcMedia;
      const mappedSamples = resolved.mappedSamples;
      const maskKfs = buildMaskKeyframesFromTrack(mappedSamples);
      const tracks = getNormalizedTracks(proj);
      const visualTracks = tracks.filter((t) => t.kind === 'visual');
      const curIdx = visualTracks.findIndex((t) => t.id === mc.trackId);
      const aboveTrack = curIdx > 0 ? visualTracks[curIdx - 1] : null;
      const newTrackId = aboveTrack?.id ?? `v${visualTracks.length + 1}`;

      const blurClipId = `blur-${crypto.randomUUID().slice(0, 8)}`;
      const blurClip: TimelineMediaClip = {
        ...mc,
        id: blurClipId,
        trackId: newTrackId,
        name: `${mc.name} (Tracked Blur)`,
        audioDetached: true,
        muted: true,
        gain: 0,
        linkGroupId: undefined,
        motionTrack: undefined,
        motionTracks: undefined,
        activeMotionTrackId: undefined,
        color: { ...(mc.color ?? {}), blur: blurStrength },
        mask: {
          enabled: true,
          mode: 'ellipse',
          shape: {
            cx: mappedSamples[0].cx,
            cy: mappedSamples[0].cy,
            w: mappedSamples[0].w * 1.05,
            h: mappedSamples[0].h * 1.05,
            rotation: 0,
          },
          featherPx: 14,
          invert: false,
          opacity: 1,
          keyframes: maskKfs,
        },
      };

      mutateUndoable(
        (p) => ({
          ...p,
          tracks: aboveTrack
            ? p.tracks
            : [{ id: newTrackId, kind: 'visual', name: `Visual ${visualTracks.length + 1}` }, ...(p.tracks ?? [])],
          mediaClips: [...(p.mediaClips ?? []), blurClip],
        }),
        true,
      );
      set({
        selectedMediaClipId: blurClipId,
        selectedMediaClipIds: [blurClipId],
        statusMessage: `Added tracked blur mask layer above video (${resolved.track.name}).`,
      });
    },
    setSkimHoverSec: (sec) => {
      liveSkimHoverSec = sec;
    },
    getSkimHoverSec: () => liveSkimHoverSec,

    // Title / speaker / church edits flow into every title and Now Ministering card
    updateMeta: (patch) =>
      mutateUndoable((p) => {
        const next = { ...p, meta: { ...p.meta, ...patch } };
        if (patch.title === undefined && patch.speakerName === undefined) return next;
        return { ...next, clips: syncCardsWithProjectDetails(next) };
      }),
    updateBrand: (patch) =>
      mutateUndoable((p) => {
        const next = { ...p, meta: { ...p.meta, brand: { ...p.meta.brand, ...patch } } };
        if (patch.churchName === undefined) return next;
        return { ...next, clips: syncCardsWithProjectDetails(next, p.meta.brand.churchName) };
      }),
    syncCardsToProjectDetails: () => {
      const p = get().project;
      const clips = syncCardsWithProjectDetails(p);
      if (clips !== p.clips) mutateUndoable((cur) => ({ ...cur, clips: syncCardsWithProjectDetails(cur) }));
    },
    setSpeakerPhotoFile: async (file) => {
      const current = get().project;
      const blobRef = `speakerphoto-${current.id}-${Date.now()}`;
      await saveMediaBlob(blobRef, file, file.name);
      const url = URL.createObjectURL(file);
      set((s) => ({ mediaObjectUrls: { ...s.mediaObjectUrls, [blobRef]: url } }));
      mutateUndoable((p) => ({
        ...p,
        // In the Media Library too, so single cards can pick it and it reloads with the project
        mediaLibrary: [
          ...(p.mediaLibrary ?? []),
          {
            id: `lib-photo-${Date.now()}`,
            kind: 'image',
            name: file.name,
            blobRef,
            mimeType: file.type || 'image/png',
            fileSize: file.size,
            durationSec: 10,
            addedAt: Date.now(),
          },
        ],
        settings: { ...p.settings, speakerPhotoBlobRef: blobRef },
      }));
    },
    setSpeakerPhotoRef: (blobRef) =>
      mutateUndoable((p) => ({ ...p, settings: { ...p.settings, speakerPhotoBlobRef: blobRef } })),
    updateSettings: (patch) => {
      if (patch.flags?.enableDeepgramV2 !== undefined) {
        void saveGlobalDeepgramEnabled(patch.flags.enableDeepgramV2);
      }
      mutateUndoable((p) => ({ ...p, settings: { ...p.settings, ...patch } }));
    },
    setOverlayVisibility: (patch) =>
      mutateUndoable((p) => ({
        ...p,
        settings: {
          ...p.settings,
          overlayVisibility: {
            churchWatermark: true,
            title: true,
            nowMinistering: true,
            scripture: true,
            punchline: true,
            broll: true,
            caption: true,
            ...p.settings.overlayVisibility,
            ...patch,
          },
        },
      })),
    setClipRange: (start, end, recordHistory = true) =>
      mutateUndoable(
        (p) => ({
          ...p,
          clipRange: {
            start: Math.max(0, Math.min(start, end)),
            end: Math.max(start, end),
          },
        }),
        recordHistory,
      ),
    markClipIn: () => {
      const cur = get();
      const inSec = Number(Math.max(0, cur.playheadSec).toFixed(2));
      const fallbackEnd = Math.max(inSec + 1, getBaseMediaDuration(cur.project), cur.project.clipRange.end);
      const nextEnd =
        cur.project.clipRange.end > inSec + 0.1 ? cur.project.clipRange.end : Number(fallbackEnd.toFixed(2));
      cur.setClipRange(inSec, nextEnd);
      cur.setStatusMessage(`In point (I) set to ${formatTimecode(inSec)}.`);
    },
    markClipOut: () => {
      const cur = get();
      const outSec = Number(Math.max(0.25, cur.playheadSec).toFixed(2));
      const nextStart = cur.project.clipRange.start < outSec - 0.1 ? cur.project.clipRange.start : 0;
      cur.setClipRange(Number(nextStart.toFixed(2)), outSec);
      cur.setStatusMessage(`Out point (O) set to ${formatTimecode(outSec)}.`);
    },
    setProjectName: (name) => {
      mutateUndoable((p) => ({ ...p, name }), false);
      set((s) => ({
        projectsList: s.projectsList.map((entry) =>
          entry.id === s.project.id
            ? { ...entry, name, updatedAt: s.project.updatedAt }
            : entry,
        ),
      }));
    },

    splitSourceVideoAt: (outputSec) =>
      mutateUndoable((p) => {
        const base = getNormalizedSourceClips(p);
        const next = splitSourceClipAtOutputSec(base, outputSec);
        if (next === base) return p;
        return { ...p, sourceVideoClips: next };
      }),

    updateSourceVideoClip: (id, patch, pushHistory = true) =>
      mutateUndoable((p) => {
        const base = getNormalizedSourceClips(p);
        return {
          ...p,
          sourceVideoClips: base.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        };
      }, pushHistory),

    deleteSourceVideoClip: (id) =>
      mutateUndoable((p) => {
        const base = getNormalizedSourceClips(p);
        if (base.length <= 1) return p;
        return {
          ...p,
          sourceVideoClips: base.filter((c) => c.id !== id),
        };
      }),

    moveSourceVideoClip: (id, dir) =>
      mutateUndoable((p) => {
        const base = [...getNormalizedSourceClips(p)];
        const idx = base.findIndex((c) => c.id === id);
        const target = idx + dir;
        if (idx === -1 || target < 0 || target >= base.length) return p;
        const [item] = base.splice(idx, 1);
        base.splice(target, 0, item);
        return { ...p, sourceVideoClips: base };
      }),

    addClip: (clip) =>
      mutateUndoable((p) => {
        const nextClips = [...p.clips, clip];
        if (clip.status === 'rejected') {
          return { ...p, clips: nextClips };
        }
        const resolved = resolveVisualTrackOverlaps(
          getNormalizedTracks(p),
          p.mediaClips ?? [],
          nextClips,
        );
        return { ...p, tracks: resolved.tracks, clips: resolved.clips };
      }),

    applyOverlayDesignToAll: (clipId) => {
      let changed = 0;
      let family = '';
      mutateUndoable((p) => {
        const res = applyOverlayDesignToAll(p, clipId);
        changed = res.changed;
        const src = p.clips.find((c) => c.id === clipId);
        const fam = src ? overlayFamilyOf(src) : null;
        family = fam ? FAMILY_LABELS[fam].toLowerCase() : 'overlays';
        return res.project;
      });
      set({
        statusMessage: `Applied this design to ${changed} other clip${changed === 1 ? '' : 's'}: its layout and background for ${family}, and its style and colour as the theme for every overlay. Undo with Ctrl+Z.`,
      });
      return changed;
    },

    applyThemePack: (style) => {
      let changed = 0;
      mutateUndoable((p) => {
        const res = applyThemePackToProject(p, style);
        changed = res.changed;
        return res.project;
      });
      set({
        statusMessage: `Theme pack "${styleMeta(style).label}" applied to titles, now ministering, scriptures, quotes and points (${changed} clip${changed === 1 ? '' : 's'} updated; kept designs unchanged). Undo with Ctrl+Z.`,
      });
      return changed;
    },

    setThemeColor: (color) => {
      mutateUndoable((p) => syncProjectTheme(p, themeOf(p.settings).style, color).project);
    },

    updateClip: (id, patch, pushHistory = true) =>
      mutateUndoable(
        (p) => ({
          ...p,
          clips: p.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        }),
        pushHistory,
      ),

    deleteClip: (id) => {
      mutateUndoable((p) => ({
        ...p,
        clips: p.clips.filter((c) => c.id !== id),
      }));
      const curSel = get().selectedClipIds.filter((cid) => cid !== id);
      set({
        selectedClipIds: curSel,
        selectedClipId: get().selectedClipId === id ? (curSel[0] ?? null) : get().selectedClipId,
      });
    },

    splitClipAtTime: (id, sourceSec) =>
      mutateUndoable((p) => {
        const target = p.clips.find((c) => c.id === id);
        if (!target || sourceSec <= target.start + 0.5 || sourceSec >= target.end - 0.5) {
          return p;
        }
        const left: Clip = { ...structuredClone(target), end: sourceSec };
        const right: Clip = {
          ...structuredClone(target),
          id: crypto.randomUUID(),
          start: sourceSec,
          source: 'manual',
        };
        return {
          ...p,
          clips: p.clips.flatMap((c) => (c.id === id ? [left, right] : [c])),
        };
      }),

    setClipStatus: (id, status) =>
      mutateUndoable((p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === id ? { ...c, status } : c)),
      })),

    acceptHighConfidenceClips: (threshold = 0.8) =>
      mutateUndoable((p) => ({
        ...p,
        clips: p.clips.map((c) =>
          c.status === 'suggested' && c.confidence >= threshold && !c.conflictReason
            ? { ...c, status: 'accepted' }
            : c,
        ),
      })),

    replaceTrackClips: (track, newClips, preserveManual = true) =>
      mutateUndoable((p) => ({
        ...p,
        clips: [
          ...p.clips.filter(
            (c) => c.track !== track || (preserveManual && c.source === 'manual'),
          ),
          ...newClips,
        ],
      })),

    setAllClips: (clips) => mutateUndoable((p) => withResolvedVisualTracks({ ...p, clips })),

    installBibleVersion: async (bible) => {
      const existing = get().bibleVersions.filter(
        (b) => b.id.toUpperCase() !== bible.id.toUpperCase(),
      );
      const next = [...existing, bible].toSorted((a, b) => a.id.localeCompare(b.id));
      set({
        bibleVersions: next,
        statusMessage: `Installed ${bible.id} (${bible.dataset.books.length} books).`,
      });
      await saveBibleVersion(bible, next.map((b) => b.id));
    },

    removeBibleVersion: async (id) => {
      const next = get().bibleVersions.filter(
        (b) => b.id.toUpperCase() !== id.toUpperCase(),
      );
      set({ bibleVersions: next, statusMessage: `Removed Bible version ${id}.` });
      await deleteBibleVersion(id, next.map((b) => b.id));
    },

    refillScriptureVersion: async (versionId) => {
      const norm = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const want = norm(versionId);
      const installed = get().bibleVersions.find((b) => norm(b.id) === want);
      if (!installed) return 0;
      const hasTargets = get().project.clips.some(
        (c) => c.payload.type === 'scripture' && norm(c.payload.data.version ?? '') === want,
      );
      if (!hasTargets) return 0;
      const kjv = await loadKjvIndex().catch(() => null);
      let count = 0;
      mutateUndoable((p) => ({
        ...p,
        clips: p.clips.map((c) => {
          if (c.payload.type !== 'scripture') return c;
          const d = c.payload.data;
          if (norm(d.version ?? '') !== want) return c;
          const r = resolveScriptureVerses({
            kjv,
            installedBibles: [installed],
            preferredVersion: installed.id,
            book: d.book,
            chapter: d.chapter,
            verseStart: d.verseStart,
            verseEnd: d.verseEnd,
          });
          if (r.resolvedVersion !== installed.id || r.verses.length === 0) return c;
          count++;
          return {
            ...c,
            payload: {
              type: 'scripture' as const,
              data: {
                ...d,
                version: installed.id,
                kjvText: r.verses.map((v) => v.text).join(' '),
                versesList: r.verses,
                textSource: d.textSource === 'manual' ? ('manual' as const) : ('kjv' as const),
              },
            },
          };
        }),
      }));
      return count;
    },

    setCuts: (cuts) => mutateUndoable((p) => ({ ...p, cuts })),
    updateCut: (id, patch) =>
      mutateUndoable((p) => {
        const nextCuts = p.cuts.map((c) => (c.id === id ? { ...c, ...patch } : c));
        return resyncProjectAfterCutChange(p, nextCuts);
      }),
    addCut: (cut) =>
      mutateUndoable((p) => resyncProjectAfterCutChange(p, [...p.cuts, cut])),
    deleteCut: (id) => {
      mutateUndoable((p) =>
        resyncProjectAfterCutChange(
          p,
          p.cuts.filter((c) => c.id !== id),
        ),
      );
      if (get().selectedCutId === id) set({ selectedCutId: null });
    },
    acceptHighMediumCuts: () =>
      mutateUndoable((p) => {
        const nextCuts = p.cuts.map((c) =>
          c.inClipRange && (c.risk === 'high' || c.risk === 'medium')
            ? { ...c, status: 'accepted' as const, applied: true }
            : c,
        );
        return resyncProjectAfterCutChange(p, nextCuts);
      }),
    applyCutVerdicts: (verdicts) =>
      mutateUndoable((p) => {
        const nextCuts = p.cuts.map((c) => {
          if (!(c.id in verdicts)) return c;
          const approved = Boolean(verdicts[c.id]);
          return {
            ...c,
            applied: approved,
            status: (approved ? 'accepted' : 'rejected') as Cut['status'],
          };
        });
        return resyncProjectAfterCutChange(p, nextCuts);
      }),

    applyAiChatActions: (actions) => {
      const summaries: string[] = [];
      let pendingSeek: number | null = null;

      mutateUndoable((p) => {
        let nextRange = { ...p.clipRange };
        let nextCuts = [...p.cuts];
        let nextClips = [...p.clips];
        const maxDur = Math.max(
          p.audio.duration || 0,
          p.words.at(-1)?.end ?? 0,
          nextRange.end,
        );

        for (const act of actions) {
          if (act.type === 'set_clip_range') {
            const s =
              typeof act.startSec === 'number'
                ? Math.max(0, Math.min(act.startSec, maxDur || act.startSec))
                : nextRange.start;
            const e =
              typeof act.endSec === 'number'
                ? Math.max(s + 1, Math.min(act.endSec, maxDur || act.endSec))
                : nextRange.end;
            nextRange = { start: s, end: e };
            nextCuts = nextCuts.map((c) => ({
              ...c,
              inClipRange: c.end > s && c.start < e,
            }));
            summaries.push(
              `Set clip range ${formatTimecode(s)} – ${formatTimecode(e)}`,
            );
          } else if (act.type === 'add_cut') {
            const built = buildManualCutFromRange(
              p.words,
              act.startSec,
              act.endSec,
              nextRange,
              act.reason || 'AI Assistant cut',
            );
            const applied = act.applyImmediately ?? true;
            const cut: Cut = {
              ...built,
              applied,
              status: applied ? 'accepted' : 'suggested',
            };
            nextCuts.push(cut);
            summaries.push(
              `Added cut ${formatTimecode(cut.start)} – ${formatTimecode(cut.end)}`,
            );
          } else if (act.type === 'remove_cut') {
            const target = act.cutId
              ? nextCuts.find((c) => c.id === act.cutId)
              : typeof act.aroundSec === 'number'
                ? nextCuts.find(
                    (c) =>
                      c.start <= act.aroundSec! + 5 && c.end >= act.aroundSec! - 5,
                  )
                : undefined;
            if (target) {
              nextCuts = nextCuts.filter((c) => c.id !== target.id);
              summaries.push(
                `Removed cut at ${formatTimecode(target.start)}`,
              );
            }
          } else if (act.type === 'expand_cut') {
            const target = act.cutId
              ? nextCuts.find((c) => c.id === act.cutId)
              : undefined;
            if (target) {
              const updatedStart =
                typeof act.startSec === 'number' ? act.startSec : target.start;
              const updatedEnd =
                typeof act.endSec === 'number' ? act.endSec : target.end;
              const rebuilt = buildManualCutFromRange(
                p.words,
                updatedStart,
                updatedEnd,
                nextRange,
                target.reason,
              );
              nextCuts = nextCuts.map((c) =>
                c.id === target.id
                  ? {
                      ...rebuilt,
                      id: target.id,
                      applied: target.applied,
                      status: target.status,
                    }
                  : c,
              );
              summaries.push(
                `Adjusted cut to ${formatTimecode(rebuilt.start)} – ${formatTimecode(rebuilt.end)}`,
              );
            }
          } else if (act.type === 'add_clip') {
            const s = Math.max(0, act.startSec);
            const e = Math.max(s + 2, act.endSec);
            const id = crypto.randomUUID();
            const base = {
              id,
              track: act.track,
              start: s,
              end: e,
              status: 'accepted' as const,
              confidence: 0.96,
              source: 'manual' as const,
              warnings: [] as ClipWarning[],
            };
            if (act.track === 'title') {
              nextClips.push({
                ...base,
                payload: {
                  type: 'title',
                  data: {
                    title: act.text || p.meta.title,
                    subtitle: p.meta.brand.churchName,
                    churchName: p.meta.brand.churchName,
                    variant:
                      getDesignDefaults('title', p.settings, projectHasVideo(p)).layout === 'fullscreen'
                        ? 'intro-full'
                        : 'lower-third',
                    blendMode: 'source-over',
                    trackingAmplitude: p.settings.defaultTrackingAmplitude,
                  },
                },
              });
            } else if (act.track === 'nowMinistering') {
              nextClips.push({
                ...base,
                payload: {
                  type: 'nowMinistering',
                  data: {
                    label: 'NOW MINISTERING',
                    speakerName: p.meta.speakerName,
                    variant:
                      getDesignDefaults('nowMinistering', p.settings, projectHasVideo(p)).layout === 'fullscreen'
                        ? 'card'
                        : 'lower-third',
                    blendMode: 'source-over',
                    trackingAmplitude: p.settings.defaultTrackingAmplitude,
                  },
                },
              });
            } else if (act.track === 'scripture') {
              const ref =
                act.reference ||
                (act.book && act.chapter && act.verseStart
                  ? `${act.book} ${act.chapter}:${act.verseStart}${act.verseEnd && act.verseEnd !== act.verseStart ? `-${act.verseEnd}` : ''}`
                  : act.text || 'Scripture');
              const vs = act.verses?.length
                ? act.verses
                : [{ verse: act.verseStart ?? 1, text: act.text || ref }];
              const joined = vs.map((v) => v.text).join(' ');
              nextClips.push({
                ...base,
                payload: {
                  type: 'scripture',
                  data: {
                    reference: ref,
                    book: act.book || 'Scripture',
                    chapter: act.chapter ?? 1,
                    verseStart: act.verseStart ?? 1,
                    verseEnd: act.verseEnd ?? act.verseStart ?? 1,
                    version: act.version || 'KJV',
                    namedAtWordIndex: null,
                    namedAtTime: s,
                    readSpans: [
                      {
                        startWord: 0,
                        endWord: 0,
                        startTime: s,
                        endTime: e,
                        verses: vs.map((v) => ({
                          verse: v.verse,
                          startWord: 0,
                          endWord: 0,
                          startTime: s,
                          endTime: e,
                        })),
                      },
                    ],
                    callbacks: [],
                    kind: 'read',
                    textSource: 'kjv',
                    kjvText: joined,
                    spokenText: act.text || joined,
                    manualText: '',
                    versesList: vs,
                    mismatchScore: 0,
                    wordSync: false,
                    misattribution: null,
                    namedWithoutReading: false,
                    blendMode: p.settings.defaultBlendMode,
                    trackingAmplitude: 10,
                  },
                },
              });
            } else if (act.track === 'punchline') {
              nextClips.push({
                ...base,
                payload: {
                  type: 'punchline',
                  data: {
                    displayText: act.text || 'Key quote',
                    score: 5,
                    star: true,
                    variant: 'large-centered',
                    placement: getDesignDefaults('quote', p.settings, projectHasVideo(p)).layout,
                    startWord: 0,
                    endWord: 0,
                    blendMode: p.settings.defaultBlendMode,
                    trackingAmplitude: p.settings.defaultTrackingAmplitude,
                  },
                },
              });
            } else if (act.track === 'broll') {
              const sum = act.summary || act.text || 'Illustration scene';
              nextClips.push({
                ...base,
                payload: {
                  type: 'broll',
                  data: {
                    summary: sum,
                    storyType: 'personal',
                    brollNeeded: true,
                    optional: false,
                    shots: [],
                    transition: 'crossfade',
                    startWord: 0,
                    endWord: 0,
                  },
                },
              });
            }
            summaries.push(
              `Added ${act.track} clip (${formatTimecode(s)} – ${formatTimecode(e)})`,
            );
          } else if (act.type === 'update_clip') {
            const target = nextClips.find((c) => c.id === act.clipId);
            if (target) {
              nextClips = nextClips.map((c) => {
                if (c.id !== target.id) return c;
                const s = typeof act.startSec === 'number' ? act.startSec : c.start;
                const e = typeof act.endSec === 'number' ? Math.max(s + 1, act.endSec) : c.end;
                let payload = c.payload;
                if (act.text && c.payload.type === 'punchline') {
                  payload = {
                    type: 'punchline',
                    data: { ...c.payload.data, displayText: act.text },
                  };
                } else if (act.text && c.payload.type === 'broll') {
                  payload = { type: 'broll', data: { ...c.payload.data, summary: act.text } };
                }
                return {
                  ...c,
                  start: s,
                  end: e,
                  status: act.status ?? c.status,
                  payload,
                };
              });
              summaries.push(`Updated clip at ${formatTimecode(target.start)}`);
            }
          } else if (act.type === 'reject_clip') {
            const target = act.clipId
              ? nextClips.find((c) => c.id === act.clipId)
              : typeof act.aroundSec === 'number'
                ? nextClips.find(
                    (c) =>
                      (!act.track || c.track === act.track) &&
                      c.start <= act.aroundSec! + 4 &&
                      c.end >= act.aroundSec! - 4,
                  )
                : undefined;
            if (target) {
              nextClips = nextClips.map((c) =>
                c.id === target.id ? { ...c, status: 'rejected' as const } : c,
              );
              summaries.push(`Rejected ${target.track} clip`);
            }
          } else if (act.type === 'seek_to') {
            pendingSeek = Math.max(0, act.timeSec);
            summaries.push(`Jumped playhead to ${formatTimecode(pendingSeek)}`);
          }
        }

        const withRange = { ...p, clipRange: nextRange, clips: nextClips };
        return resyncProjectAfterCutChange(withRange, nextCuts);
      });

      if (pendingSeek !== null) {
        get().seekPlayhead(pendingSeek);
      } else if (get().viewMode === 'withCuts') {
        const cur = get().playheadSec;
        const hit = get().project.cuts.find(
          (c) => c.applied && cur >= c.start && cur < c.end,
        );
        if (hit) get().seekPlayhead(hit.end);
      }
      return summaries;
    },

    setStartAndEndCandidates: (startCandidate, endCandidates) =>
      mutateUndoable((p) => ({ ...p, startCandidate, endCandidates }), false),

    recordAnalysisRun: (run) =>
      mutateUndoable(
        (p) => ({ ...p, analysisRuns: [run, ...p.analysisRuns.slice(0, 19)] }),
        false,
      ),

    nudgeTranscriptSync: async (deltaSec) => {
      const p = get().project;
      const shift = (t: number) => Math.max(0, Number((t + deltaSec).toFixed(3)));
      const nextWords = p.words.map((w) => ({
        ...w,
        start: shift(w.start),
        end: Math.max(shift(w.start) + 0.01, shift(w.end)),
      }));
      const nextLines = p.lines.map((l) => ({
        ...l,
        startTime: shift(l.startTime),
        endTime: Math.max(shift(l.startTime) + 0.01, shift(l.endTime)),
      }));
      const nextCuts = p.cuts.map((c) => ({
        ...c,
        start: shift(c.start),
        end: Math.max(shift(c.start) + 0.05, shift(c.end)),
      }));
      const nextClips = p.clips.map((c) => {
        const s = shift(c.start);
        const e = Math.max(s + 0.2, shift(c.end));
        if (c.payload.type === 'scripture') {
          const d = c.payload.data;
          return {
            ...c,
            start: s,
            end: e,
            payload: {
              type: 'scripture' as const,
              data: {
                ...d,
                namedAtTime: d.namedAtTime !== null ? shift(d.namedAtTime) : null,
                readSpans: d.readSpans.map((rs) => ({
                  ...rs,
                  startTime: shift(rs.startTime),
                  endTime: shift(rs.endTime),
                  verses: rs.verses.map((v) => ({
                    ...v,
                    startTime: shift(v.startTime),
                    endTime: shift(v.endTime),
                  })),
                })),
              },
            },
          };
        }
        return { ...c, start: s, end: e };
      });
      const prevOffset = p.settings.audioSyncOffsetSec ?? 0;
      const nextOffset = Number((prevOffset + deltaSec).toFixed(2));
      const updated: Project = {
        ...p,
        updatedAt: Date.now(),
        words: nextWords,
        lines: nextLines,
        cuts: nextCuts,
        clips: nextClips,
        settings: { ...p.settings, audioSyncOffsetSec: nextOffset },
      };
      set({
        project: updated,
        statusMessage: `Transcript & cuts shifted ${nextOffset >= 0 ? '+' : ''}${nextOffset.toFixed(2)}s vs audio.`,
      });
      await saveProject(updated);
      await refreshProjectsList();
    },

    setReelDrafts: (reels) =>
      mutateUndoable((p) => ({ ...p, reelDrafts: reels }), false),

    saveReelDraft: (reel) =>
      mutateUndoable((p) => {
        const prev = p.reelDrafts ?? [];
        const exists = prev.some((r) => r.id === reel.id);
        return {
          ...p,
          reelDrafts: exists
            ? prev.map((r) => (r.id === reel.id ? reel : r))
            : [reel, ...prev],
        };
      }, false),

    deleteReelDraft: (reelId) =>
      mutateUndoable(
        (p) => ({
          ...p,
          reelDrafts: (p.reelDrafts ?? []).filter((r) => r.id !== reelId),
        }),
        false,
      ),

    undo: () => {
      const { past, future, project } = get();
      if (past.length === 0) return;
      const prev = past[past.length - 1];
      const nextProject: Project = keepAspect({ ...project, ...prev, updatedAt: Date.now() }, project);
      set({
        project: nextProject,
        past: past.slice(0, -1),
        future: [snapshotUndoable(project), ...future.slice(0, 49)],
      });
      schedulePersist(nextProject);
    },

    redo: () => {
      const { past, future, project } = get();
      if (future.length === 0) return;
      const next = future[0];
      const nextProject: Project = keepAspect({ ...project, ...next, updatedAt: Date.now() }, project);
      set({
        project: nextProject,
        past: [...past.slice(-49), snapshotUndoable(project)],
        future: future.slice(1),
      });
      schedulePersist(nextProject);
    },
  };
});
