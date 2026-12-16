import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Download,
  FileText,
  FolderOpen,
  Shapes,
  Wand2,
  Keyboard,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Pencil,
  Plus,
  Redo2,
  Scissors,
  Settings,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { Clip, TrackType } from './types/project';
import { runAutoFillSectionF } from './analysis/autoFill';
import { loadKjvIndex } from './analysis/kjvIndex';
import { executeLlmAnalysisMerge, executeOfflineAnalysis } from './analysis/runPipeline';
import { computeGapSafeCutBounds } from './lib/cutHelpers';
import { DEFAULT_CAPTION_PAYLOAD } from './lib/captionGenerator';
import { formatTimecode } from './lib/timeMap';
import { buildEffectiveTimelineTranscript } from './lib/timelineTranscript';
import { createEditorElementClip } from './lib/editorElements';
import { BUILTIN_VISUAL_EFFECTS, createEffectClip } from './lib/effects';
import { EffectsBrowserPanel } from './components/EffectsBrowserPanel';
import { findSubproject } from './lib/subprojects';
import { getBaseMediaDuration, getMediaClipEnd } from './lib/videoTimeline';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { getDesignDefaults, projectHasVideo } from './render/overlayDesign';
import { createManualPointsData } from './lib/points';
import { runLlmAnalysisPasses, type AnalysisPassName } from './llm/orchestrator';
import { useProjectStore } from './store/useProjectStore';
import { TranscriptPanel } from './components/TranscriptPanel';
import { MediaLibraryPanel } from './components/MediaLibraryPanel';
import { ElementsBrowserPanel } from './components/ElementsBrowserPanel';
import { TransitionsBrowserPanel } from './components/TransitionsBrowserPanel';
import { PreviewStage } from './components/PreviewStage';
import { Timeline } from './components/Timeline';
import { InspectorPanel } from './components/InspectorPanel';
import { PaneSplitter } from './components/PaneSplitter';
import { SettingsDialog } from './components/SettingsDialog';
import { AnalysisDialog } from './components/AnalysisDialog';
import { CutApprovalDialog } from './components/CutApprovalDialog';
import { ExportDialog } from './components/ExportDialog';
import { BrollPromptDialog } from './components/BrollPromptDialog';
import { ShortcutHelpDialog } from './components/ShortcutHelpDialog';
import { ProjectInfoDialog } from './components/ProjectInfoDialog';

interface WorkspaceLayoutState {
  leftWidth: number;
  rightWidth: number;
  timelineHeight: number;
  showLeft: boolean;
  showRight: boolean;
  showTimeline: boolean;
}

const LAYOUT_STORAGE_KEY = 'sermoncutter-layout-v1';

function getDefaultLayout(): WorkspaceLayoutState {
  const vh = typeof window !== 'undefined' ? window.innerHeight : 820;
  return {
    leftWidth: 270,
    rightWidth: 295,
    timelineHeight: Math.max(185, Math.min(270, Math.round(vh * 0.34))),
    showLeft: true,
    showRight: true,
    showTimeline: true,
  };
}

function loadSavedLayout(): WorkspaceLayoutState {
  const def = getDefaultLayout();
  if (typeof localStorage === 'undefined') return def;
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<WorkspaceLayoutState>;
    return {
      leftWidth:
        typeof parsed.leftWidth === 'number'
          ? Math.max(200, Math.min(500, parsed.leftWidth))
          : def.leftWidth,
      rightWidth:
        typeof parsed.rightWidth === 'number'
          ? Math.max(220, Math.min(520, parsed.rightWidth))
          : def.rightWidth,
      timelineHeight:
        typeof parsed.timelineHeight === 'number'
          ? Math.max(150, Math.min(480, parsed.timelineHeight))
          : def.timelineHeight,
      showLeft: typeof parsed.showLeft === 'boolean' ? parsed.showLeft : true,
      showRight: typeof parsed.showRight === 'boolean' ? parsed.showRight : true,
      showTimeline:
        typeof parsed.showTimeline === 'boolean' ? parsed.showTimeline : true,
    };
  } catch {
    return def;
  }
}

export function App() {
  const initialized = useProjectStore((s) => s.initialized);
  const project = useProjectStore((s) => s.project);
  const projectsList = useProjectStore((s) => s.projectsList);
  const apiKeys = useProjectStore((s) => s.apiKeys);
  const past = useProjectStore((s) => s.past);
  const future = useProjectStore((s) => s.future);
  const statusMessage = useProjectStore((s) => s.statusMessage);
  const playheadSec = useProjectStore((s) => s.playheadSec);
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const playbackRate = useProjectStore((s) => s.playbackRate);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const selectedMediaClipId = useProjectStore((s) => s.selectedMediaClipId);

  const initStore = useProjectStore((s) => s.initStore);
  const forceInitializeFallback = useProjectStore((s) => s.forceInitializeFallback);
  const switchProject = useProjectStore((s) => s.switchProject);
  const createNewProject = useProjectStore((s) => s.createNewProject);
  const removeProject = useProjectStore((s) => s.removeProject);
  const setClipRange = useProjectStore((s) => s.setClipRange);
  const openSubprojectIds = useProjectStore((s) => s.openSubprojectIds);
  const activeSubprojectId = useProjectStore((s) => s.activeSubprojectId);
  const openSubprojectTab = useProjectStore((s) => s.openSubprojectTab);
  const closeSubprojectTab = useProjectStore((s) => s.closeSubprojectTab);
  const switchToMainTimeline = useProjectStore((s) => s.switchToMainTimeline);
  const editorMode = useProjectStore((s) => s.editorMode);
  const bibleVersions = useProjectStore((s) => s.bibleVersions);
  const seekPlayhead = useProjectStore((s) => s.seekPlayhead);
  const viewMode = useProjectStore((s) => s.viewMode);
  const pointerPlayMode = useProjectStore((s) => s.pointerPlayMode);
  const setPointerPlayMode = useProjectStore((s) => s.setPointerPlayMode);
  const getSkimHoverSec = useProjectStore((s) => s.getSkimHoverSec);
  const setIsPlaying = useProjectStore((s) => s.setIsPlaying);
  const setPlaybackRate = useProjectStore((s) => s.setPlaybackRate);
  const addClip = useProjectStore((s) => s.addClip);
  const setAllClips = useProjectStore((s) => s.setAllClips);
  const deleteClip = useProjectStore((s) => s.deleteClip);
  const splitClipAtTime = useProjectStore((s) => s.splitClipAtTime);
  const splitMediaClipAt = useProjectStore((s) => s.splitMediaClipAt);
  const deleteMediaClip = useProjectStore((s) => s.deleteMediaClip);
  const addCut = useProjectStore((s) => s.addCut);
  const setCuts = useProjectStore((s) => s.setCuts);
  const setStartAndEndCandidates = useProjectStore((s) => s.setStartAndEndCandidates);
  const recordAnalysisRun = useProjectStore((s) => s.recordAnalysisRun);
  const setStatusMessage = useProjectStore((s) => s.setStatusMessage);
  const setSelectedClipId = useProjectStore((s) => s.setSelectedClipId);
  const setSelectedCutId = useProjectStore((s) => s.setSelectedCutId);
  const setSelectedVideoSegmentId = useProjectStore((s) => s.setSelectedVideoSegmentId);
  const setSelectedMediaClipId = useProjectStore((s) => s.setSelectedMediaClipId);
  const splitSourceVideoAt = useProjectStore((s) => s.splitSourceVideoAt);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);

  const audioRef = useRef<HTMLAudioElement>(null);
  const [leftTab, setLeftTab] = useState<'media' | 'transcript' | 'elements' | 'transitions' | 'effects'>('transcript');
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [cutApprovalOpen, setCutApprovalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [projectInfoOpen, setProjectInfoOpen] = useState(false);
  const [webCodecsBannerDismissed, setWebCodecsBannerDismissed] = useState(false);
  const [showSlowLoadActions, setShowSlowLoadActions] = useState(false);
  const [layout, setLayout] = useState<WorkspaceLayoutState>(loadSavedLayout);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 900 : true,
  );

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout));
    } catch {
      // Ignore storage quota issues
    }
  }, [layout]);

  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= 900);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const missingWebCodecs =
    typeof window !== 'undefined' && typeof VideoEncoder === 'undefined';

  useEffect(() => {
    void initStore();
    const slowTimer = setTimeout(() => {
      if (!useProjectStore.getState().initialized) {
        setShowSlowLoadActions(true);
      }
    }, 3000);
    return () => clearTimeout(slowTimer);
  }, [initStore]);

  const seekTo = useCallback(
    (sourceSec: number) => {
      const clamped = Math.max(0, sourceSec);
      seekPlayhead(clamped);
      if (audioRef.current && Math.abs(audioRef.current.currentTime - clamped) > 0.02) {
        audioRef.current.currentTime = clamped;
      }
    },
    [seekPlayhead],
  );

  const togglePlay = useCallback(() => {
    setIsPlaying(!isPlaying);
  }, [isPlaying, setIsPlaying]);

  const handleAutoFill = useCallback(() => {
    const filled = runAutoFillSectionF(project);
    setAllClips(filled);
    setStatusMessage('Auto-filled Title & Now Ministering placements.');
  }, [project, setAllClips, setStatusMessage]);

  const handleRunOfflineScan = useCallback(async () => {
    const startedAt = Date.now();
    setStatusMessage('Loading KJV dataset & running offline sermon scan…');
    const kjv = await loadKjvIndex();
    const res = await executeOfflineAnalysis(project, kjv);
    setAllClips(res.clips);
    setCuts(res.cuts);
    setStartAndEndCandidates(res.startCandidate, res.endCandidates);
    recordAnalysisRun({
      id: crypto.randomUUID(),
      startedAt,
      completedAt: Date.now(),
      mode: 'deterministic',
      passes: ['scriptures', 'dated', 'stories', 'points', 'startEnd'],
      requestsUsed: 0,
      summary: res.summaryText,
    });
    setStatusMessage(res.summaryText);
    if (res.cuts.some((c) => c.inClipRange && c.status === 'suggested')) {
      setTimeout(() => setCutApprovalOpen(true), 80);
    }
  }, [
    project,
    setAllClips,
    setCuts,
    setStartAndEndCandidates,
    recordAnalysisRun,
    setStatusMessage,
  ]);

  const handleRunLlmAnalysis = useCallback(
    async (
      passes: AnalysisPassName[],
      signal: AbortSignal,
      onProgress: (done: number, total: number) => void,
      onLog: (msg: string) => void,
    ) => {
      const startedAt = Date.now();
      const provider = project.settings.llmProvider;
      const apiKey = provider === 'gemini' ? apiKeys.geminiKey : apiKeys.claudeKey;
      const kjv = await loadKjvIndex();
      const llmRes = await runLlmAnalysisPasses({
        project,
        apiKey,
        passes,
        kjv,
        installedBibles: bibleVersions,
        signal,
        onProgress,
        onStatus: (msg) => {
          onLog(msg);
          setStatusMessage(msg);
        },
      });
      const merged = await executeLlmAnalysisMerge(project, llmRes, passes, kjv);
      setAllClips(merged.clips);
      setCuts(merged.cuts);
      setStartAndEndCandidates(merged.startCandidate, merged.endCandidates);
      recordAnalysisRun({
        id: crypto.randomUUID(),
        startedAt,
        completedAt: Date.now(),
        mode: provider,
        passes,
        requestsUsed: llmRes.requestsUsed,
        summary: merged.summaryText,
      });
      setStatusMessage(merged.summaryText);
      if (merged.cuts.some((c) => c.inClipRange && c.status === 'suggested')) {
        setTimeout(() => setCutApprovalOpen(true), 80);
      }
    },
    [
      project,
      apiKeys,
      bibleVersions,
      setAllClips,
      setCuts,
      setStartAndEndCandidates,
      recordAnalysisRun,
      setStatusMessage,
    ],
  );

  const getLivePlayheadSec = useCallback(() => useProjectStore.getState().playheadSec, []);
  // End key / → stop at the end of what's on the timeline (or of the open reel)
  const getKeyboardTimelineEnd = useCallback(() => {
    const st = useProjectStore.getState();
    if (st.editorMode === 'reel') {
      const reel = st.project.reelDrafts?.find((r) => r.id === st.activeReelId) ?? st.project.reelDrafts?.[0];
      if (reel) return reel.segments.reduce((sum, seg) => sum + Math.max(0.2, seg.sourceEnd - seg.sourceStart), 0);
    }
    return getBaseMediaDuration(st.project);
  }, []);

  useKeyboardShortcuts({
    words: project.words,
    playheadSec,
    getPlayheadSec: getLivePlayheadSec,
    getTimelineEnd: getKeyboardTimelineEnd,
    isPlaying,
    playbackRate,
    selectedClipId,
    hasCustomSelection: Boolean(selectedMediaClipId),
    pointerPlayMode,
    getSkimHoverSec,
    onTogglePointerPlay: () => setPointerPlayMode(!useProjectStore.getState().pointerPlayMode),
    onCommitSkim: () => useProjectStore.getState().commitSkim(),
    onTogglePlay: togglePlay,
    onSetPlaying: setIsPlaying,
    onSetPlaybackRate: setPlaybackRate,
    onSeek: seekTo,
    onUndo: undo,
    onRedo: redo,
    onSplitClip: (id, sec) => {
      if (id) {
        splitClipAtTime(id, sec);
        return;
      }
      const st = useProjectStore.getState();
      if (st.selectedMediaClipId) {
        splitMediaClipAt(st.selectedMediaClipId, sec);
        return;
      }
      if (st.editorMode === 'reel') {
        const reel =
          st.project.reelDrafts?.find((r) => r.id === st.activeReelId) ??
          st.project.reelDrafts?.[0];
        if (reel) {
          let cursor = 0;
          for (const seg of reel.segments) {
            const dur = Math.max(0.2, seg.sourceEnd - seg.sourceStart);
            if (sec > cursor + 0.3 && sec < cursor + dur - 0.3) {
              const splitSrc = Number((seg.sourceStart + (sec - cursor)).toFixed(2));
              st.saveReelDraft({
                ...reel,
                segments: reel.segments.flatMap((s) =>
                  s.id === seg.id
                    ? [
                        { ...seg, sourceEnd: splitSrc },
                        {
                          ...seg,
                          id: crypto.randomUUID(),
                          sourceStart: splitSrc,
                          transitionIn: { type: 'cut' as const, durationSec: 0.35 },
                          audioTransitionIn: { type: 'micro-declick' as const, durationSec: 0.12 },
                        },
                      ]
                    : [s],
                ),
              });
              break;
            }
            cursor += dur;
          }
          return;
        }
      }
      const under = (st.project.mediaClips ?? []).find(
        (mc) => sec > mc.timelineStart + 0.25 && sec < getMediaClipEnd(mc) - 0.25,
      );
      if (under) {
        splitMediaClipAt(under.id, sec);
        return;
      }
      splitSourceVideoAt(sec);
    },
    onDeleteClip: (id) => {
      if (id) deleteClip(id);
      else if (useProjectStore.getState().selectedMediaClipId) {
        deleteMediaClip(useProjectStore.getState().selectedMediaClipId!);
      }
    },
    onSetClipIn: () => useProjectStore.getState().markClipIn(),
    onSetClipOut: () => useProjectStore.getState().markClipOut(),
    onDeselect: () => {
      const st = useProjectStore.getState();
      if (st.previewToolMode !== 'transform' || st.aiDetectedCandidates.length > 0) {
        st.setPreviewToolMode('transform');
        st.setAiDetectedCandidates([]);
        return;
      }
      setSelectedClipId(null);
      setSelectedCutId(null);
      setSelectedVideoSegmentId(null);
      setSelectedMediaClipId(null);
    },
    onOpenShortcuts: () => setHelpOpen(true),
  });

  const createManualClip = useCallback(
    (
      track: TrackType,
      startSec: number,
      endSec?: number,
      selectedText?: string,
      startWord = 0,
      endWord = 0,
      trackId?: string,
    ) => {
      const end = endSec && endSec > startSec + 0.5 ? endSec : startSec + 5;
      const s = project.settings;
      const base = {
        id: crypto.randomUUID(),
        track,
        ...(trackId ? { trackId } : {}),
        start: Number(startSec.toFixed(3)),
        end: Number(end.toFixed(3)),
        status: 'accepted' as const,
        confidence: 1,
        source: 'manual' as const,
        warnings: [],
        evidence: selectedText,
      };

      let clip: Clip;
      if (track === 'effect') {
        // Starts as Film grain; the Effects tab opens so another can be picked or dragged in
        clip = createEffectClip({ spec: BUILTIN_VISUAL_EFFECTS[0], startSec, endSec, trackId });
        setLeftTab('effects');
      } else if (track === 'text' || track === 'shape') {
        clip = createEditorElementClip({
          kind: track,
          startSec: startSec,
          endSec: end,
          trackId,
          project,
        });
      } else if (track === 'title') {
        clip = {
          ...base,
          payload: {
            type: 'title',
            data: {
              title: project.meta.title || 'Untitled Message',
              subtitle: project.meta.brand.churchName,
              churchName: project.meta.brand.churchName,
              variant:
                getDesignDefaults('title', project.settings, projectHasVideo(project)).layout === 'fullscreen'
                  ? 'intro-full'
                  : 'lower-third',
              blendMode: 'source-over',
              trackingAmplitude: s.defaultTrackingAmplitude,
            },
          },
        };
      } else if (track === 'nowMinistering') {
        clip = {
          ...base,
          payload: {
            type: 'nowMinistering',
            data: {
              speakerName: project.meta.speakerName || 'Guest Speaker',
              label: 'Now Ministering',
              variant:
                getDesignDefaults('nowMinistering', project.settings, projectHasVideo(project)).layout === 'fullscreen'
                  ? 'card'
                  : 'lower-third',
              blendMode: 'source-over',
              trackingAmplitude: 10,
            },
          },
        };
      } else if (track === 'points') {
        clip = {
          ...base,
          end: Number(Math.max(end, startSec + 12).toFixed(3)),
          payload: {
            type: 'points',
            data: createManualPointsData(project, startSec, Math.max(end, startSec + 12), selectedText),
          },
        };
      } else if (track === 'scripture') {
        clip = {
          ...base,
          payload: {
            type: 'scripture',
            data: {
              reference: 'Scripture Reference',
              book: 'John',
              chapter: 1,
              verseStart: 1,
              verseEnd: 1,
              version: null,
              namedAtWordIndex: null,
              namedAtTime: null,
              readSpans:
                endWord >= startWord && project.words.length > 0
                  ? [
                      {
                        startWord,
                        endWord,
                        startTime: startSec,
                        endTime: end,
                        verses: [
                          {
                            verse: 1,
                            startWord,
                            endWord,
                            startTime: startSec,
                            endTime: end,
                          },
                        ],
                      },
                    ]
                  : [],
              callbacks: [],
              kind: 'read',
              textSource: 'spoken',
              kjvText: '',
              spokenText: selectedText || 'Enter scripture verse text…',
              manualText: selectedText || '',
              versesList: [],
              mismatchScore: 0,
              wordSync: s.scriptureWordSyncDefault,
              misattribution: null,
              namedWithoutReading: false,
              blendMode: s.defaultBlendMode,
              trackingAmplitude: 10,
            },
          },
        };
      } else if (track === 'punchline') {
        clip = {
          ...base,
          payload: {
            type: 'punchline',
            data: {
              displayText: selectedText || 'Key quotable statement',
              score: 5,
              star: true,
              variant: 'large-centered',
              placement: getDesignDefaults('quote', project.settings, projectHasVideo(project)).layout,
              startWord,
              endWord,
              blendMode: s.defaultBlendMode,
              trackingAmplitude: s.defaultTrackingAmplitude,
            },
          },
        };
      } else if (track === 'caption') {
        const activeWords = buildEffectiveTimelineTranscript(project).words;
        const overlappingWords =
          endWord >= startWord && activeWords.length > endWord
            ? activeWords.slice(startWord, endWord + 1)
            : activeWords.filter((w) => w.end >= startSec && w.start <= end);
        clip = {
          ...base,
          opacity: 1,
          blendMode: 'source-over',
          payload: {
            type: 'caption',
            data: {
              ...DEFAULT_CAPTION_PAYLOAD,
              text:
                selectedText ||
                (overlappingWords.length > 0
                  ? overlappingWords.map((w) => w.text).join(' ')
                  : 'Caption text'),
              words: overlappingWords,
            },
          },
        };
      } else {
        const activeWords = buildEffectiveTimelineTranscript(project).words;
        const overlappingWords =
          endWord > startWord && activeWords.length > endWord
            ? activeWords.slice(startWord, endWord + 1)
            : activeWords.filter((w) => w.end >= startSec && w.start <= end);
        const effStartWord =
          overlappingWords.length > 0 ? overlappingWords[0].index : startWord;
        const effEndWord =
          overlappingWords.length > 0
            ? overlappingWords[overlappingWords.length - 1].index
            : endWord;
        const spokenExcerpt =
          overlappingWords.length > 0
            ? overlappingWords.map((w) => w.text).join(' ')
            : selectedText || '';
        const summary =
          selectedText ||
          (spokenExcerpt
            ? spokenExcerpt.split(/\s+/).slice(0, 9).join(' ')
            : 'Sermon Illustration');
        clip = {
          ...base,
          payload: {
            type: 'broll',
            data: {
              summary,
              storyType: 'personal',
              brollNeeded: true,
              optional: false,
              shots: [],
              transition: 'crossfade',
              startWord: effStartWord,
              endWord: effEndWord,
            },
          },
        };
      }

      addClip(clip);
      setSelectedClipId(clip.id);
    },
    [project.meta, project.settings, project.words, addClip, setSelectedClipId],
  );

  const handleSelectionAction = (
    kind: 'punchline' | 'scripture' | 'broll' | 'cut' | 'caption',
    startWord: number,
    endWord: number,
    text: string,
  ) => {
    const activeTranscript = buildEffectiveTimelineTranscript(project);
    const activeWords = activeTranscript.words;
    const w0 = activeWords[startWord];
    const w1 = activeWords[endWord];
    if (!w0 || !w1) return;

    if (kind === 'cut') {
      const bounds = computeGapSafeCutBounds(activeWords, startWord, endWord);
      const cutId = crypto.randomUUID();
      addCut({
        id: cutId,
        start: bounds.start,
        end: bounds.end,
        startWord,
        endWord,
        words: text.length > 140 ? `${text.slice(0, 137)}…` : text,
        category: 'manual',
        risk: 'high',
        suggestion: 'cut',
        reason: 'Manually marked cut from transcript selection',
        status: 'accepted',
        applied: true,
        inClipRange:
          bounds.start >= project.clipRange.start &&
          bounds.end <= project.clipRange.end,
      });
      setSelectedCutId(cutId);
      if (viewMode === 'withCuts') {
        const cur = useProjectStore.getState().playheadSec;
        if (cur >= bounds.start && cur < bounds.end) {
          seekTo(bounds.end);
        }
      }
      setStatusMessage(`Marked cut area (${(bounds.end - bounds.start).toFixed(1)}s) from transcript.`);
      return;
    }

    createManualClip(kind, w0.start, w1.end, text, startWord, endWord);
  };

  if (!initialized) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 bg-[#090a0f] text-sm text-[#989ab0] px-4 text-center">
        <div className="w-6 h-6 rounded-full border-2 border-[#FF6B2B] border-t-transparent animate-spin" aria-hidden="true" />
        <span>Loading local projects from IndexedDB…</span>
        {showSlowLoadActions && (
          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => forceInitializeFallback()}
              className="rounded-lg bg-[#FF6B2B] hover:bg-[#FF8149] px-3 py-1.5 text-xs font-semibold text-[#09090B]"
            >
              Open Studio Now
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg border border-white/15 bg-[#16161A] hover:bg-white/10 px-3 py-1.5 text-xs text-zinc-200"
            >
              Reload Page
            </button>
          </div>
        )}
      </div>
    );
  }

  const pendingCutsCount = project.cuts.filter(
    (c) => c.inClipRange && c.status === 'suggested',
  ).length;

  return (
    <div className="flex flex-col h-full bg-[#09090B] text-[#F4F4F5] p-1.5 sm:p-2 gap-1.5 overflow-clip">
      {/* Top Studio Header Bar */}
      <header className="h-12 shrink-0 flex items-center justify-between gap-2 px-3 rounded-xl border border-white/[0.06] bg-[#131316] overflow-x-auto sc-scroll">
        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          <div className="flex items-center gap-2 font-semibold tracking-tight text-sm text-[#F4F4F5]">
            <span
              className="grid grid-cols-2 gap-0.5 w-4 h-4 p-0.5 rounded-md bg-[#1B1B1F] border border-white/10"
              aria-hidden="true"
            >
              <span className="rounded-full bg-[#FF6B2B]" />
              <span className="rounded-full bg-[#38BDF8]" />
              <span className="rounded-full bg-[#8B5CF6]" />
              <span className="rounded-full bg-[#2DD4BF]" />
            </span>
            <span>SermonCutter</span>
          </div>

          {/* Panel Visibility Toggles */}
          <div
            role="group"
            aria-label="Workspace panels"
            className="hidden sm:flex items-center gap-0.5 rounded-lg border border-white/[0.06] bg-[#0B0B0D] p-0.5 ml-1"
          >
            <button
              type="button"
              aria-pressed={layout.showLeft}
              aria-label="Toggle Transcript panel"
              title="Toggle Transcript panel"
              onClick={() => setLayout((l) => ({ ...l, showLeft: !l.showLeft }))}
              className={`p-1.5 rounded-md transition-colors ${
                layout.showLeft
                  ? 'bg-[#1F1F24] text-[#F4F4F5]'
                  : 'text-[#71717A] hover:text-[#D4D4D8]'
              }`}
            >
              <PanelLeft className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-pressed={layout.showTimeline}
              aria-label="Toggle Timeline panel"
              title="Toggle Timeline panel"
              onClick={() => setLayout((l) => ({ ...l, showTimeline: !l.showTimeline }))}
              className={`p-1.5 rounded-md transition-colors ${
                layout.showTimeline
                  ? 'bg-[#1F1F24] text-[#F4F4F5]'
                  : 'text-[#71717A] hover:text-[#D4D4D8]'
              }`}
            >
              <PanelBottom className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-pressed={layout.showRight}
              aria-label="Toggle Inspector panel"
              title="Toggle Inspector panel"
              onClick={() => setLayout((l) => ({ ...l, showRight: !l.showRight }))}
              className={`p-1.5 rounded-md transition-colors ${
                layout.showRight
                  ? 'bg-[#1F1F24] text-[#F4F4F5]'
                  : 'text-[#71717A] hover:text-[#D4D4D8]'
              }`}
            >
              <PanelRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={undo}
              aria-disabled={past.length === 0}
              aria-label="Undo"
              title="Undo (Cmd/Ctrl+Z)"
              className={`p-1.5 rounded-lg border border-white/[0.06] bg-[#0B0B0D] ${
                past.length === 0
                  ? 'opacity-35 cursor-not-allowed text-[#71717A]'
                  : 'text-[#D4D4D8] hover:bg-[#1F1F24] hover:text-white'
              }`}
            >
              <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={redo}
              aria-disabled={future.length === 0}
              aria-label="Redo"
              title="Redo"
              className={`p-1.5 rounded-lg border border-white/[0.06] bg-[#0B0B0D] ${
                future.length === 0
                  ? 'opacity-35 cursor-not-allowed text-[#71717A]'
                  : 'text-[#D4D4D8] hover:bg-[#1F1F24] hover:text-white'
              }`}
            >
              <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Center Project Breadcrumb Selector */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 rounded-full bg-[#0B0B0D] border border-white/[0.07] px-2.5 py-1">
            <FolderOpen className="w-3.5 h-3.5 text-[#71717A] shrink-0" aria-hidden="true" />
            <span className="hidden md:inline text-[11px] text-[#71717A]">Projects /</span>
            <select
              aria-label="Active project"
              value={project.id}
              onChange={(e) => void switchProject(e.target.value)}
              className="bg-transparent text-xs font-medium text-[#F4F4F5] focus:outline-none max-w-[175px] truncate cursor-pointer"
            >
              {projectsList.map((p) => (
                <option key={p.id} value={p.id} className="bg-[#131316] text-[#F4F4F5]">
                  {p.id === project.id ? project.name : p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setProjectInfoOpen(true)}
              aria-label="Edit project details and backdrop"
              title="Edit project name, church/brand, title, speaker & backdrop"
              className="p-1 rounded-full hover:bg-[#FF6B2B]/20 text-[#FF8C5A] hover:text-white transition-colors"
            >
              <Pencil className="w-3 h-3" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => void createNewProject()}
              aria-label="New project"
              title="Create new project"
              className="p-1 rounded-full hover:bg-white/10 text-[#A1A1AA] hover:text-white transition-colors"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (
                  window.confirm(
                    `Delete project "${project.name}"? This cannot be undone.`,
                  )
                ) {
                  void removeProject(project.id);
                }
              }}
              aria-label="Delete project"
              title="Delete active project"
              className="p-1 rounded-full hover:bg-red-500/20 hover:text-red-300 text-[#71717A] transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <p role="status" className="text-[11px] text-[#71717A] truncate hidden xl:block max-w-[220px]">
            {statusMessage ||
              (project.words.length === 0
                ? 'Import audio & SRT to begin'
                : `${project.words.length.toLocaleString()} words`)}
          </p>
        </div>

        {/* Right Studio Actions + Export */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setAnalysisOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#1B1B1F] hover:bg-[#242429] px-3 py-1.5 text-xs font-medium text-[#E4E4E7] transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#FF6B2B]" aria-hidden="true" />
            Analyze
          </button>

          {pendingCutsCount > 0 && (
            <button
              type="button"
              onClick={() => setCutApprovalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 px-3 py-1.5 text-xs font-semibold text-rose-200 transition-colors"
            >
              <Scissors className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
              Cuts ({pendingCutsCount})
            </button>
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#1B1B1F] hover:bg-[#242429] px-3 py-1.5 text-xs font-medium text-[#E4E4E7] transition-colors"
          >
            <Settings className="w-3.5 h-3.5 text-[#A1A1AA]" aria-hidden="true" />
            Settings
          </button>

          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            className="p-1.5 rounded-full border border-white/[0.08] bg-[#1B1B1F] hover:bg-[#242429] text-[#A1A1AA] hover:text-white transition-colors"
          >
            <Keyboard className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full bg-white text-[#09090B] hover:bg-[#E4E4E7] px-3.5 py-1.5 text-xs font-semibold shadow-sm transition-colors"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export
          </button>
        </div>
      </header>

      {missingWebCodecs && !webCodecsBannerDismissed && (
        <div
          role="status"
          className="shrink-0 flex items-center justify-between gap-3 px-4 py-2 bg-[#FF6B2B]/15 border-b border-[#FF6B2B]/35 text-xs text-[#FFE8DB]"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#FF8C5A] shrink-0" aria-hidden="true" />
            WebCodecs hardware MP4 encoding is unavailable in this browser — export automatically falls back to real-time WebM recording.
          </span>
          <button
            type="button"
            onClick={() => setWebCodecsBannerDismissed(true)}
            className="text-[#FFD4BD] hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Resizable Editor Workspace */}
      <main className="flex-1 flex flex-col min-h-0 overflow-clip gap-0.5">
        <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-clip gap-1.5 lg:gap-0">
          {layout.showLeft && (
            <>
              <div
                style={isDesktop ? { width: `${layout.leftWidth}px` } : undefined}
                className="shrink-0 h-56 lg:h-full min-h-0 overflow-clip rounded-xl border border-white/[0.06] bg-[#131316] flex flex-col"
              >
                <div
                  role="tablist"
                  aria-label="Left dock"
                  className="shrink-0 grid grid-cols-5 border-b border-white/[0.06] bg-[#16161A] p-1 gap-0.5 font-medium"
                >
                  {(
                    [
                      ['media', 'Media', FolderOpen],
                      ['transcript', 'Transcript', FileText],
                      ['elements', 'Elements', Shapes],
                      ['transitions', 'Transitions', ArrowLeftRight],
                      ['effects', 'Effects', Wand2],
                    ] as const
                  ).map(([id, label, Icon]) => {
                    const count =
                      id === 'media' ? (project.mediaLibrary?.length ?? 0) + (project.transcripts?.length ?? 0) : 0;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={leftTab === id}
                        title={count ? `${label} (${count})` : label}
                        onClick={() => setLeftTab(id)}
                        className={`relative min-w-0 flex flex-col items-center gap-0.5 rounded-lg pt-1.5 pb-1 px-0.5 transition-colors ${
                          leftTab === id
                            ? 'bg-[#FF6B2B] text-[#09090B] font-semibold'
                            : 'text-[#A1A1AA] hover:text-white hover:bg-white/[0.04]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span className="w-full truncate text-center text-[9px] tracking-tight leading-tight">{label}</span>
                        {count > 0 && (
                          <span
                            className={`absolute top-0.5 right-0.5 min-w-[14px] rounded-full px-1 text-[8px] leading-[14px] text-center ${
                              leftTab === id ? 'bg-[#09090B]/20 text-[#09090B]' : 'bg-white/10 text-[#D4D4D8]'
                            }`}
                          >
                            {count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <div className="flex-1 min-h-0 overflow-hidden">
                  {leftTab === 'media' ? (
                    <MediaLibraryPanel />
                  ) : leftTab === 'elements' ? (
                    <ElementsBrowserPanel />
                  ) : leftTab === 'transitions' ? (
                    <TransitionsBrowserPanel />
                  ) : leftTab === 'effects' ? (
                    <EffectsBrowserPanel />
                  ) : (
                    <TranscriptPanel
                      onSeek={seekTo}
                      onAddSelectionClip={handleSelectionAction}
                      onSetRangeStart={(wordIdx) => {
                        const live = useProjectStore.getState().project;
                        const activeWords = buildEffectiveTimelineTranscript(live).words;
                        const w = activeWords[wordIdx];
                        if (!w) return;
                        const maxEnd = Math.max(
                          live.audio.duration || 0,
                          activeWords.at(-1)?.end ?? 0,
                          w.start + 1,
                        );
                        const nextEnd =
                          live.clipRange.end > w.start + 1
                            ? live.clipRange.end
                            : maxEnd;
                        setClipRange(Number(w.start.toFixed(2)), nextEnd);
                        setStatusMessage(`Clip start set to ${w.text} (${Math.round(w.start)}s).`);
                      }}
                      onSetRangeEnd={(wordIdx) => {
                        const live = useProjectStore.getState().project;
                        const activeWords = buildEffectiveTimelineTranscript(live).words;
                        const w = activeWords[wordIdx];
                        if (!w) return;
                        const nextStart =
                          live.clipRange.start < w.end - 0.5 ? live.clipRange.start : 0;
                        setClipRange(nextStart, Number(w.end.toFixed(2)));
                        setStatusMessage(`Clip end set after ${w.text} (${Math.round(w.end)}s).`);
                      }}
                    />
                  )}
                </div>
              </div>
              {isDesktop && (
                <PaneSplitter
                  orientation="vertical"
                  label="Resize transcript panel width"
                  onDelta={(dx) =>
                    setLayout((l) => ({
                      ...l,
                      leftWidth: Math.max(200, Math.min(500, l.leftWidth + dx)),
                    }))
                  }
                  onDoubleClick={() =>
                    setLayout((l) => ({
                      ...l,
                      leftWidth: getDefaultLayout().leftWidth,
                    }))
                  }
                />
              )}
            </>
          )}

          <div className="flex-1 min-w-0 min-h-0 overflow-clip relative flex flex-col rounded-xl border border-white/[0.06] bg-[#131316]">
            {project.words.length === 0 && !project.audio.blobRef && (project.mediaLibrary?.length ?? 0) === 0 && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 rounded-full border border-white/10 bg-[#1B1B1F]/95 backdrop-blur px-4 py-1.5 text-xs shadow-lg">
                <Sparkles className="w-3.5 h-3.5 text-[#FF6B2B]" aria-hidden="true" />
                <span className="text-[#E4E4E7]">Import video, audio &amp; SRT in Media Library</span>
                <button
                  type="button"
                  onClick={() => {
                    setLayout((l) => ({ ...l, showLeft: true }));
                    setLeftTab('media');
                  }}
                  className="font-semibold text-[#FF8C5A] hover:underline"
                >
                  Open Media Library
                </button>
              </div>
            )}
            <PreviewStage
              audioRef={audioRef}
              onSeek={seekTo}
              onTogglePlay={togglePlay}
            />
          </div>

          {layout.showRight && (
            <>
              {isDesktop && (
                <PaneSplitter
                  orientation="vertical"
                  label="Resize inspector panel width"
                  onDelta={(dx) =>
                    setLayout((l) => ({
                      ...l,
                      rightWidth: Math.max(220, Math.min(520, l.rightWidth - dx)),
                    }))
                  }
                  onDoubleClick={() =>
                    setLayout((l) => ({
                      ...l,
                      rightWidth: getDefaultLayout().rightWidth,
                    }))
                  }
                />
              )}
              <div
                style={isDesktop ? { width: `${layout.rightWidth}px` } : undefined}
                className="shrink-0 h-80 lg:h-full min-h-0 overflow-clip flex flex-col rounded-xl border border-white/[0.06] bg-[#131316]"
              >
                <InspectorPanel
                  onSeek={seekTo}
                  onReviewCuts={() => setCutApprovalOpen(true)}
                />
              </div>
            </>
          )}
        </div>

        {layout.showTimeline && (
          <>
            <PaneSplitter
              orientation="horizontal"
              label="Resize bottom panel height"
              onDelta={(dy) =>
                setLayout((l) => ({
                  ...l,
                  timelineHeight: Math.max(
                    160,
                    Math.min(520, l.timelineHeight - dy),
                  ),
                }))
              }
              onDoubleClick={() =>
                setLayout((l) => ({
                  ...l,
                  timelineHeight: getDefaultLayout().timelineHeight,
                }))
              }
            />
            <div
              style={{ height: `${layout.timelineHeight}px` }}
              className="flex flex-col rounded-xl bg-[#131316] border border-white/[0.06] shrink-0 min-h-0 overflow-clip"
            >
              {/* Bottom Docker Tab Bar (Timeline | Open Subproject Tabs + Clip Range I/O Readout) */}
              <div className="shrink-0 flex items-center justify-between gap-2 px-2.5 py-1 border-b border-white/[0.06] bg-[#111114] text-[11px]">
                <div
                  role="tablist"
                  aria-label="Open timelines and subprojects"
                  className="flex items-center gap-1 overflow-x-auto sc-scroll min-w-0"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={editorMode === 'sermon' && !activeSubprojectId}
                    onClick={() => switchToMainTimeline()}
                    className={`shrink-0 px-2.5 py-0.5 rounded-md font-medium transition-colors ${
                      editorMode === 'sermon' && !activeSubprojectId
                        ? 'bg-[#FF6B2B] text-[#09090B] font-semibold'
                        : 'text-[#A1A1AA] hover:text-white hover:bg-white/5'
                    }`}
                  >
                    Timeline
                  </button>

                  {openSubprojectIds.map((subId) => {
                    const sub = findSubproject(project, subId);
                    if (!sub) return null;
                    const isAct = editorMode === 'reel' && activeSubprojectId === sub.id;
                    return (
                      <div
                        key={sub.id}
                        className={`shrink-0 inline-flex items-center gap-1 rounded-md pl-2 pr-1 py-0.5 text-[11px] font-medium border transition-colors ${
                          isAct
                            ? 'bg-indigo-500/25 border-indigo-400/60 text-indigo-100 font-semibold'
                            : 'bg-white/[0.04] border-white/[0.07] text-[#A1A1AA] hover:text-white'
                        }`}
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={isAct}
                          onClick={() => openSubprojectTab(sub.id)}
                          className="truncate max-w-[140px]"
                          title={`Switch to Subproject: ${sub.name}`}
                        >
                          {sub.name}
                        </button>
                        <button
                          type="button"
                          aria-label={`Close ${sub.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            closeSubprojectTab(sub.id);
                          }}
                          className="p-0.5 rounded hover:bg-white/15 text-[#A1A1AA] hover:text-white"
                        >
                          <X className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden sm:flex items-center gap-2 text-[10px] font-mono text-[#71717A] shrink-0">
                  <span>
                    Range: {formatTimecode(project.clipRange.start)} –{' '}
                    {formatTimecode(project.clipRange.end)}
                  </span>
                  <span className="text-[#52525B]">·</span>
                  <span>
                    <kbd className="px-1 py-0.5 rounded bg-white/5 text-[#A1A1AA]">I</kbd> In /{' '}
                    <kbd className="px-1 py-0.5 rounded bg-white/5 text-[#A1A1AA]">O</kbd> Out
                  </span>
                </div>
              </div>

              <Timeline
                fillParent
                onSeek={seekTo}
                onReviewCuts={() => setCutApprovalOpen(true)}
                onAddManualClip={(track, startSec, trackId) =>
                  createManualClip(track, startSec, undefined, undefined, 0, 0, trackId)
                }
              />
            </div>
          </>
        )}
      </main>

      <AnalysisDialog
        open={analysisOpen}
        onClose={() => setAnalysisOpen(false)}
        onRunOffline={handleRunOfflineScan}
        onAutoFill={handleAutoFill}
        onRunLlm={handleRunLlmAnalysis}
      />
      <CutApprovalDialog
        open={cutApprovalOpen}
        onClose={() => setCutApprovalOpen(false)}
        onSeek={seekTo}
      />
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} />
      <BrollPromptDialog />
      <ShortcutHelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
      <ProjectInfoDialog open={projectInfoOpen} onClose={() => setProjectInfoOpen(false)} />
    </div>
  );
}
