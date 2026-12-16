import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  CheckCheck,
  Copy,
  Film,
  Play,
  SkipForward,
  Sparkles,
  Trash2,
  Upload,
  X,
  EyeOff,
} from 'lucide-react';
import { openBrollPrompt } from './BrollPromptDialog';
import {
  ALL_BLEND_MODES,
  type AudioTransitionType,
  type BlendMode,
  type BrollPayload,
  type CaptionAnimationStyle,
  type Clip,
  type OverlayFamily,
  type PunchlineVariant,
  type ScripturePayload,
  type SegmentTransitionType,
  type ShapeElementPayload,
  type ShapeKind,
  type ShapeOverlayAnimation,
  type TextElementPayload,
  type TextOverlayAnimation,
  type TrackType,
} from '../types/project';
import { CAPTION_ANIMATION_CATALOG, CREATOR_FONT_OPTIONS } from '../lib/captionAnimations';
import {
  SHAPE_ANIMATION_OPTIONS,
  SHAPE_ELEMENT_PRESETS,
  TEXT_ANIMATION_OPTIONS,
  TEXT_ELEMENT_PRESETS,
} from '../lib/editorElements';
import {
  formatTimecode,
  getEditedDuration,
} from '../lib/timeMap';
import { expandCutSentenceBounds } from '../lib/cutHelpers';
import {
  getMediaClipEnd,
  getNormalizedSourceClips,
  getNormalizedTracks,
} from '../lib/videoTimeline';
import { useProjectStore } from '../store/useProjectStore';
import { getDesignDefaults, projectHasVideo } from '../render/overlayDesign';
import { countApplyTargets } from '../lib/applyOverlayDesign';
import { AiChatTab } from './AiChatTab';
import { OverlayDesignEditor } from './OverlayDesignControls';
import { NowMinisteringClipEditor, PointsClipEditor, TitleClipEditor } from './PackClipEditors';
import { EffectClipEditor } from './EffectClipEditor';

const FAMILY_NOUN: Record<OverlayFamily, string> = {
  scripture: 'scripture',
  quote: 'quote',
  title: 'title',
  nowMinistering: 'now-ministering card',
  points: 'points checklist',
};
import { CaptionStudioPanel } from './CaptionStudioPanel';
import { InspectorSubTabs, type InspectorSubTab } from './InspectorSubTabs';
import {
  TransformFxInspector,
  getFxSectionsForKind,
  type FxSection,
  type InspectorElementKind,
} from './TransformFxInspector';
import { TransitionPicker } from './TransitionPicker';
import { ScriptureVersionMissingNotice, ScriptureVersionSelect } from './ScriptureVersionPicker';

type OverlaySubTab = 'design' | 'timing' | FxSection;
type MediaSubTab = 'clip' | 'transitions' | FxSection;

const FX_TAB_LABELS: Record<FxSection, string> = {
  transform: 'Transform',
  audio: 'Audio & Speed',
  color: 'Color',
  mask: 'Mask & Track',
  keyframes: 'Keyframes',
};

interface InspectorPanelProps {
  onSeek: (sourceSec: number) => void;
  onReviewCuts?: () => void;
}

export function InspectorPanel({
  onSeek,
  onReviewCuts,
}: InspectorPanelProps) {
  const project = useProjectStore((s) => s.project);
  const captionsShown = project.settings.overlayVisibility?.caption !== false;
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const selectedCutId = useProjectStore((s) => s.selectedCutId);
  const selectedVideoSegmentId = useProjectStore((s) => s.selectedVideoSegmentId);
  const selectedMediaClipId = useProjectStore((s) => s.selectedMediaClipId);
  const editorMode = useProjectStore((s) => s.editorMode);
  const activeReelId = useProjectStore((s) => s.activeReelId);
  const tab = useProjectStore((s) => s.inspectorTab);
  const setTab = useProjectStore((s) => s.setInspectorTab);
  const playheadSec = useProjectStore((s) => s.playheadSec);
  const reviewMode = useProjectStore((s) => s.reviewMode);
  const reviewIndex = useProjectStore((s) => s.reviewIndex);

  const setSelectedClipId = useProjectStore((s) => s.setSelectedClipId);
  const setSelectedCutId = useProjectStore((s) => s.setSelectedCutId);
  const setSelectedVideoSegmentId = useProjectStore((s) => s.setSelectedVideoSegmentId);
  const setSelectedMediaClipId = useProjectStore((s) => s.setSelectedMediaClipId);
  const updateMediaClip = useProjectStore((s) => s.updateMediaClip);
  const trimMediaClipEdge = useProjectStore((s) => s.trimMediaClipEdge);
  const splitMediaClipAt = useProjectStore((s) => s.splitMediaClipAt);
  const detachAudioFromVideoClip = useProjectStore((s) => s.detachAudioFromVideoClip);
  const reattachAudioToVideoClip = useProjectStore((s) => s.reattachAudioToVideoClip);
  const deleteMediaClip = useProjectStore((s) => s.deleteMediaClip);
  const applyStyleToAllCaptions = useProjectStore((s) => s.applyStyleToAllCaptions);
  const applyStackLayoutToAllCaptions = useProjectStore((s) => s.applyStackLayoutToAllCaptions);
  const setClipRange = useProjectStore((s) => s.setClipRange);
  const splitSourceVideoAt = useProjectStore((s) => s.splitSourceVideoAt);
  const updateSourceVideoClip = useProjectStore((s) => s.updateSourceVideoClip);
  const deleteSourceVideoClip = useProjectStore((s) => s.deleteSourceVideoClip);
  const moveSourceVideoClip = useProjectStore((s) => s.moveSourceVideoClip);
  const saveReelDraft = useProjectStore((s) => s.saveReelDraft);
  const updateClip = useProjectStore((s) => s.updateClip);
  const deleteClip = useProjectStore((s) => s.deleteClip);
  const setClipStatus = useProjectStore((s) => s.setClipStatus);
  const acceptHighConfidenceClips = useProjectStore((s) => s.acceptHighConfidenceClips);
  const updateCut = useProjectStore((s) => s.updateCut);
  const deleteCut = useProjectStore((s) => s.deleteCut);
  const acceptHighMediumCuts = useProjectStore((s) => s.acceptHighMediumCuts);
  const attachBrollMedia = useProjectStore((s) => s.attachBrollMedia);
  const clearBrollMedia = useProjectStore((s) => s.clearBrollMedia);
  const setReviewMode = useProjectStore((s) => s.setReviewMode);
  const setReviewIndex = useProjectStore((s) => s.setReviewIndex);
  const setIsPlaying = useProjectStore((s) => s.setIsPlaying);
  const setViewMode = useProjectStore((s) => s.setViewMode);
  const setStatusMessage = useProjectStore((s) => s.setStatusMessage);
  const updateSettings = useProjectStore((s) => s.updateSettings);

  const applyOverlayDesignToAll = useProjectStore((s) => s.applyOverlayDesignToAll);

  const [needsAttentionOnly, setNeedsAttentionOnly] = useState(false);
  // Sub-tab choice is remembered while you click between items of the same sort
  const [overlaySubTab, setOverlaySubTab] = useState<OverlaySubTab>('design');
  const [mediaSubTab, setMediaSubTab] = useState<MediaSubTab>('clip');
  const [captionSyncScope, setCaptionSyncScope] = useState({
    style: true,
    animation: true,
    position: true,
    keyframes: true,
  });

  const selectedClip = project.clips.find((c) => c.id === selectedClipId) ?? null;
  const selectedCut = project.cuts.find((c) => c.id === selectedCutId) ?? null;
  const selectedMediaClip =
    (project.mediaClips ?? []).find((m) => m.id === selectedMediaClipId) ?? null;
  const activeReel =
    project.reelDrafts?.find((r) => r.id === activeReelId) ??
    project.reelDrafts?.[0] ??
    null;
  const sourceClips = useMemo(() => getNormalizedSourceClips(project), [project]);
  const allTracks = useMemo(() => getNormalizedTracks(project), [project]);

  const flaggedItems = useMemo(() => {
    const items: Array<
      | { kind: 'clip'; id: string; start: number; label: string; clip: Clip }
      | { kind: 'cut'; id: string; start: number; label: string }
    > = [];

    for (const c of project.clips) {
      if (
        c.warnings.length > 0 ||
        Boolean(c.conflictReason) ||
        c.confidence < 0.78 ||
        c.status === 'suggested'
      ) {
        const label =
          c.payload.type === 'scripture'
            ? c.payload.data.reference
            : c.payload.type === 'broll'
              ? c.payload.data.summary
              : c.payload.type === 'punchline'
                ? c.payload.data.displayText
                : c.track;
        items.push({ kind: 'clip', id: c.id, start: c.start, label, clip: c });
      }
    }
    for (const cut of project.cuts) {
      if (cut.status === 'suggested' && cut.inClipRange) {
        items.push({
          kind: 'cut',
          id: cut.id,
          start: cut.start,
          label: `Cut (${cut.risk}): ${cut.words}`,
        });
      }
    }
    return items.toSorted((a, b) => a.start - b.start);
  }, [project.clips, project.cuts]);

  const copyPromptText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setStatusMessage(`${label} copied to clipboard`);
    } catch {
      setStatusMessage('Clipboard copy failed');
    }
  };

  const updateClipPayload = (clip: Clip, nextPayload: Clip['payload']) => {
    updateClip(clip.id, { payload: nextPayload });
  };

  const renderGroupedReview = () => {
    const visibleClips = project.clips.filter((c) => {
      if (!needsAttentionOnly) return true;
      return (
        c.warnings.length > 0 ||
        Boolean(c.conflictReason) ||
        c.confidence < 0.78
      );
    });

    const groups: Record<TrackType, Clip[]> = {
      caption: [],
      scripture: [],
      broll: [],
      punchline: [],
      nowMinistering: [],
      title: [],
      text: [],
      shape: [],
      points: [],
      effect: [],
    };
    for (const c of visibleClips) {
      groups[c.track].push(c);
    }

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => acceptHighConfidenceClips(0.8)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 px-2.5 py-1.5 text-xs font-medium hover:bg-emerald-500/30"
          >
            <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
            Accept High Confidence
          </button>

          <label className="flex items-center gap-1.5 text-xs text-[#b5b8cc] cursor-pointer">
            <input
              type="checkbox"
              checked={needsAttentionOnly}
              onChange={(e) => setNeedsAttentionOnly(e.target.checked)}
            />
            Needs attention
          </label>
        </div>

        {/* Review Mode Stepper */}
        <div className="rounded-xl border border-white/10 bg-[#090a0f] p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">
              Review Mode ({flaggedItems.length} flagged)
            </span>
            <button
              type="button"
              onClick={() => {
                const next = !reviewMode;
                setReviewMode(next);
                if (next && flaggedItems.length > 0) {
                  const first = flaggedItems[0];
                  onSeek(first.start);
                  if (first.kind === 'clip') setSelectedClipId(first.id);
                  else setSelectedCutId(first.id);
                  setIsPlaying(true);
                } else {
                  setIsPlaying(false);
                }
              }}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                reviewMode
                  ? 'bg-[#FF6B2B] text-[#090a0f]'
                  : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              <Play className="w-3 h-3" aria-hidden="true" />
              {reviewMode ? 'Stop Review' : 'Start Review'}
            </button>
          </div>
          {reviewMode && flaggedItems[reviewIndex] && (
            <div className="flex items-center justify-between gap-2 text-xs pt-1 border-t border-white/10">
              <span className="truncate text-[#FFD4BD]">
                #{reviewIndex + 1}: {flaggedItems[reviewIndex].label}
              </span>
              <button
                type="button"
                onClick={() => {
                  const nextIdx = (reviewIndex + 1) % flaggedItems.length;
                  setReviewIndex(nextIdx);
                  const item = flaggedItems[nextIdx];
                  onSeek(item.start);
                  if (item.kind === 'clip') setSelectedClipId(item.id);
                  else setSelectedCutId(item.id);
                  setIsPlaying(true);
                }}
                className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-1 hover:bg-white/20 shrink-0"
              >
                Next
                <SkipForward className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Dated Cuts Summary */}
        {project.cuts.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-rose-300">
                Dated Cuts ({project.cuts.filter((c) => c.inClipRange).length} in range)
              </h3>
              <div className="flex items-center gap-2">
                {onReviewCuts && (
                  <button
                    type="button"
                    onClick={onReviewCuts}
                    className="text-[11px] text-[#FF6B2B] hover:underline font-medium"
                  >
                    Review Verdict
                  </button>
                )}
                <button
                  type="button"
                  onClick={acceptHighMediumCuts}
                  className="text-[11px] text-rose-200 hover:underline"
                >
                  Accept High/Med
                </button>
              </div>
            </div>
            <ul className="space-y-1">
              {project.cuts.map((cut) => (
                <li
                  key={cut.id}
                  className="flex items-start justify-between gap-2 rounded-lg border border-white/10 bg-[#0d0f17] px-2.5 py-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCutId(cut.id);
                      onSeek(cut.start);
                    }}
                    className="text-left min-w-0 flex-1"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] text-[#8e93ab]">
                        {formatTimecode(cut.start)}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          cut.risk === 'high'
                            ? 'bg-rose-500/25 text-rose-200'
                            : cut.risk === 'medium'
                              ? 'bg-[#FF6B2B]/25 text-[#FFD4BD]'
                              : 'bg-white/10 text-[#b5b8cc]'
                        }`}
                      >
                        {cut.risk}
                      </span>
                      {!cut.inClipRange && (
                        <span className="text-[10px] text-[#7c819a]">outside</span>
                      )}
                    </div>
                    <p className="truncate text-[#e6e7ef] mt-0.5">{cut.words}</p>
                  </button>
                  <input
                    type="checkbox"
                    aria-label={`Apply cut ${cut.words}`}
                    checked={cut.applied}
                    onChange={(e) =>
                      updateCut(cut.id, {
                        applied: e.target.checked,
                        status: e.target.checked ? 'accepted' : 'rejected',
                      })
                    }
                    className="mt-1"
                  />
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Grouped Clips */}
        {(Object.keys(groups) as TrackType[]).map((track) => {
          const list = groups[track];
          if (list.length === 0) return null;
          return (
            <div key={track} className="space-y-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#989ab0]">
                {track} ({list.length})
              </h3>
              <ul className="space-y-1">
                {list.map((clip) => {
                  const title =
                    clip.payload.type === 'scripture'
                      ? clip.payload.data.reference
                      : clip.payload.type === 'broll'
                        ? clip.payload.data.summary
                        : clip.payload.type === 'punchline'
                          ? clip.payload.data.displayText
                          : clip.payload.type === 'title'
                            ? clip.payload.data.title
                            : clip.payload.type === 'text'
                              ? clip.payload.data.text
                              : clip.payload.type === 'shape'
                                ? clip.payload.data.label || clip.payload.data.shapeKind
                                : clip.payload.type === 'caption'
                                  ? clip.payload.data.text
                                  : clip.payload.type === 'points'
                                    ? clip.payload.data.title
                                    : clip.payload.type === 'effect'
                                      ? clip.payload.data.spec.name
                                      : clip.payload.data.speakerName;
                  return (
                    <li
                      key={clip.id}
                      className={`rounded-lg border px-2.5 py-2 text-xs ${
                        selectedClipId === clip.id
                          ? 'border-[#FF6B2B] bg-[#FF6B2B]/10'
                          : 'border-white/10 bg-[#0d0f17]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedClipId(clip.id);
                            onSeek(clip.start);
                          }}
                          className="text-left min-w-0 flex-1"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[10px] text-[#8e93ab]">
                              {formatTimecode(clip.start)}
                            </span>
                            <span className="text-[10px] text-[#989ab0]">
                              {Math.round(clip.confidence * 100)}%
                            </span>
                            {(clip.warnings.length > 0 || clip.conflictReason) && (
                              <AlertTriangle
                                className="w-3 h-3 text-[#FF8C5A]"
                                aria-label="Needs attention"
                              />
                            )}
                          </div>
                          <p className="truncate font-medium mt-0.5">{title}</p>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            aria-label="Accept clip"
                            onClick={() => setClipStatus(clip.id, 'accepted')}
                            className={`p-1 rounded ${
                              clip.status === 'accepted'
                                ? 'bg-emerald-500/30 text-emerald-200'
                                : 'text-[#7c819a] hover:text-white'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label="Reject clip"
                            onClick={() => setClipStatus(clip.id, 'rejected')}
                            className={`p-1 rounded ${
                              clip.status === 'rejected'
                                ? 'bg-rose-500/30 text-rose-200'
                                : 'text-[#7c819a] hover:text-white'
                            }`}
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    );
  };

  const renderApplyDesignToAll = (
    clip: Clip,
    family: OverlayFamily,
    locked: boolean,
    setLocked: (locked: boolean) => void,
  ) => {
    const { targets, locked: lockedCount } = countApplyTargets(project, clip.id);
    const noun = FAMILY_NOUN[family];
    return (
      <div className="rounded-xl border border-[#FF6B2B]/30 bg-[#FF6B2B]/[0.06] p-2.5 space-y-2">
        <button
          type="button"
          onClick={() => applyOverlayDesignToAll(clip.id)}
          className="w-full rounded-lg bg-[#FF6B2B] hover:bg-[#FF8552] text-[#140803] py-1.5 text-[11px] font-semibold transition-colors"
        >
          {targets > 0 ? `Apply this design to all ${noun}s (${targets} more)` : `Use this design for all ${noun}s`}
        </button>
        <p className="text-[10px] text-[#B5B8CC] leading-snug">
          Copies this look (layout, background and lower-third position) to every other {noun} and makes it the
          default for new ones. Its style and colour become the theme for every overlay.
          {lockedCount > 0 && ` ${lockedCount} kept ${noun}${lockedCount === 1 ? '' : 's'} won't change.`}
        </p>
        <label className="flex items-center gap-2 cursor-pointer text-[11px] text-[#D4D4D8]">
          <input
            type="checkbox"
            checked={locked}
            onChange={(e) => setLocked(e.target.checked)}
            className="accent-[#FF6B2B]"
          />
          Keep this {noun}&apos;s design when another is applied to all
        </label>
      </div>
    );
  };

  const renderClipInspector = (clip: Clip) => {
    if (clip.payload.type === 'effect') {
      // Effects cover the whole frame (or the sound): no transform / keyframe tabs
      return (
        <EffectClipEditor
          data={clip.payload.data}
          start={clip.start}
          end={clip.end}
          onChange={(next) => updateClipPayload(clip, { type: 'effect', data: next })}
          onRetime={(start, end) => updateClip(clip.id, { start: Number(start.toFixed(3)), end: Number(end.toFixed(3)) })}
        />
      );
    }
    const fxKind: InspectorElementKind =
      clip.payload.type === 'broll' ? 'visual-overlay' : clip.payload.type === 'shape' ? 'shape' : 'text';
    const fxSections = getFxSectionsForKind(fxKind, true);
    const hasKeyframes = Object.values(clip.keyframes ?? {}).some((pts) => Array.isArray(pts) && pts.length > 0);
    const designLabel =
      clip.payload.type === 'scripture' ||
      clip.payload.type === 'punchline' ||
      clip.payload.type === 'title' ||
      clip.payload.type === 'nowMinistering' ||
      clip.payload.type === 'points'
        ? 'Design'
        : clip.payload.type === 'broll'
          ? 'B-roll'
          : clip.payload.type === 'caption'
            ? 'Caption'
            : 'Content';
    const ovTabs: Array<InspectorSubTab<OverlaySubTab>> = [
      { id: 'design', label: designLabel },
      { id: 'timing', label: 'Timing' },
      ...fxSections.map((s) => ({
        id: s as OverlaySubTab,
        label: FX_TAB_LABELS[s],
        dot: s === 'keyframes' && hasKeyframes,
      })),
    ];
    const ovTab: OverlaySubTab = ovTabs.some((t) => t.id === overlaySubTab) ? overlaySubTab : 'design';
    const fxPatch = (patch: Partial<Clip>, rec = true) => {
      if (
        patch.opacity !== undefined &&
        (clip.payload.type === 'caption' || clip.payload.type === 'broll')
      ) {
        updateClip(
          clip.id,
          {
            ...patch,
            payload: {
              ...clip.payload,
              data: { ...clip.payload.data, opacity: patch.opacity },
            } as Clip['payload'],
          },
          rec,
        );
      } else {
        updateClip(clip.id, patch, rec);
      }
    };
    return (
      <div className="space-y-4 text-xs">
        <InspectorSubTabs
          label="Overlay inspector sections"
          tabs={ovTabs}
          value={ovTab}
          onChange={setOverlaySubTab}
        />
        <div className="flex items-center justify-end gap-2 pb-2 border-b border-white/10">
          <div className="flex items-center gap-1.5">
            <span className="px-2 py-0.5 rounded bg-white/10 font-mono text-[11px] uppercase">
              {clip.track}
            </span>
            <select
              aria-label="Clip status"
              value={clip.status}
              onChange={(e) =>
                setClipStatus(clip.id, e.target.value as Clip['status'])
              }
              className="rounded bg-[#090a0f] border border-white/15 px-2 py-1 text-xs"
            >
              <option value="accepted">Accepted</option>
              <option value="suggested">Suggested</option>
              <option value="rejected">Rejected</option>
            </select>
            <button
              type="button"
              aria-label="Delete clip"
              onClick={() => {
                deleteClip(clip.id);
                setSelectedClipId(null);
              }}
              className="p-1.5 rounded bg-rose-500/15 text-rose-300 hover:bg-rose-500/30"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Timing controls */}
        {ovTab === 'timing' && (
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[11px] text-[#989ab0]">Start (s)</span>
            <input
              type="number"
              step="0.1"
              value={Number(clip.start.toFixed(2))}
              onChange={(e) =>
                updateClip(clip.id, {
                  start: Math.max(0, Math.min(clip.end - 0.5, Number(e.target.value))),
                })
              }
              className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1.5 font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[#989ab0]">End (s)</span>
            <input
              type="number"
              step="0.1"
              value={Number(clip.end.toFixed(2))}
              onChange={(e) =>
                updateClip(clip.id, {
                  end: Math.max(clip.start + 0.5, Number(e.target.value)),
                })
              }
              className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1.5 font-mono"
            />
          </label>
        </div>
        )}

        {ovTab === 'transform' && (
        <>
        <label className="flex items-center gap-2 rounded-lg bg-[#090a0f] border border-white/10 px-2.5 py-1.5 text-[11px]">
          <span className="text-[#989ab0]">Layer</span>
          <select
            aria-label="Visual Track Layer"
            value={clip.trackId ?? allTracks.find((t) => t.kind === 'visual')?.id ?? 'v2'}
            onChange={(e) => updateClip(clip.id, { trackId: e.target.value })}
            className="flex-1 rounded bg-[#16161A] border border-white/15 px-2 py-0.5 text-xs text-white"
          >
            {allTracks
              .filter((t) => t.kind === 'visual')
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </select>
        </label>

        {/* Universal Layer Blending & Opacity for All Visual Clips */}
        <div className="rounded-lg border border-white/10 bg-[#090a0f] p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-[#D4D4D8]">Layer Blend &amp; Opacity</span>
            <span className="font-mono text-[#FF8C5A]">
              {Math.round((clip.opacity ?? (clip.payload.type === 'caption' ? clip.payload.data.opacity : 1)) * 100)}%
            </span>
          </div>
          <div className="grid grid-cols-[1fr_1fr] gap-2 items-center">
            <select
              aria-label="Layer blend mode"
              value={
                clip.blendMode ??
                (clip.payload.type === 'broll'
                  ? clip.payload.data.blendMode ?? 'source-over'
                  : 'blendMode' in clip.payload.data
                    ? clip.payload.data.blendMode ?? 'source-over'
                    : 'source-over')
              }
              onChange={(e) => {
                const bm = e.target.value as BlendMode;
                if (clip.payload.type === 'caption' || clip.payload.type === 'broll') {
                  updateClip(clip.id, {
                    blendMode: bm,
                    payload: {
                      ...clip.payload,
                      data: { ...clip.payload.data, blendMode: bm },
                    } as Clip['payload'],
                  });
                } else {
                  updateClip(clip.id, { blendMode: bm });
                }
              }}
              className="rounded bg-[#16161A] border border-white/15 px-2 py-1 text-[11px] text-white"
            >
              {ALL_BLEND_MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            <input
              type="range"
              aria-label="Layer opacity"
              min={0}
              max={1}
              step={0.05}
              value={clip.opacity ?? (clip.payload.type === 'caption' ? clip.payload.data.opacity : 1)}
              onChange={(e) => {
                const op = Number(e.target.value);
                if (clip.payload.type === 'caption' || clip.payload.type === 'broll') {
                  updateClip(clip.id, {
                    opacity: op,
                    payload: {
                      ...clip.payload,
                      data: { ...clip.payload.data, opacity: op },
                    } as Clip['payload'],
                  });
                } else {
                  updateClip(clip.id, { opacity: op });
                }
              }}
              className="sc-range w-full"
            />
          </div>
        </div>

        </>
        )}

        {/* Preview-Draggable Transform, Color, Mask & Keyframes (one sub-tab at a time) */}
        {(fxSections as string[]).includes(ovTab) && (
          <TransformFxInspector
            key={clip.id}
            kind={fxKind}
            sections={[ovTab as FxSection]}
            elementId={clip.id}
            element={clip}
            clipStart={clip.start}
            clipEnd={clip.end}
            playheadSec={playheadSec}
            onSeek={onSeek}
            onPatch={fxPatch}
          />
        )}

        {/* Independent Text & Entrance/Exit Animation Timing */}
        {ovTab === 'timing' && (clip.payload.type === 'scripture' ||
          clip.payload.type === 'punchline' ||
          clip.payload.type === 'title' ||
          clip.payload.type === 'nowMinistering' ||
          clip.payload.type === 'points' ||
          clip.payload.type === 'text' ||
          clip.payload.type === 'shape') && (() => {
          const pData = clip.payload.data;
          const defIn =
            clip.payload.type === 'title'
              ? 0.65
              : clip.payload.type === 'punchline'
                ? 0.5
                : 0.55;
          const defOut = clip.payload.type === 'title' ? 0.45 : 0.4;
          const defTextIn =
            clip.payload.type === 'punchline'
              ? 1.2
              : clip.payload.type === 'scripture'
                ? 0.9
                : 0.8;
          const patchTiming = (patch: {
            animInSec?: number;
            animOutSec?: number;
            textInSec?: number;
            textDelaySec?: number;
          }) => {
            updateClipPayload(clip, {
              ...clip.payload,
              data: { ...pData, ...patch },
            } as Clip['payload']);
          };
          const playheadOffset = Number(Math.max(0, playheadSec - clip.start).toFixed(2));
          const inClipWindow = playheadSec >= clip.start && playheadSec <= clip.end;

          return (
            <div className="rounded-xl border border-white/10 bg-[#090a0f] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#FF6B2B]">
                  In / Out &amp; Text Animation Timing
                </span>
                <button
                  type="button"
                  onClick={() =>
                    patchTiming({
                      animInSec: undefined,
                      animOutSec: undefined,
                      textInSec: undefined,
                      textDelaySec: undefined,
                    })
                  }
                  className="text-[10px] text-[#989ab0] hover:text-white underline"
                >
                  Reset
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px] text-[#989ab0]">In Anim (s)</span>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    step={0.1}
                    value={pData.animInSec ?? defIn}
                    onChange={(e) =>
                      patchTiming({
                        animInSec: Math.max(0, Math.min(5, Number(e.target.value) || 0)),
                      })
                    }
                    className="w-full rounded bg-[#11131b] border border-white/15 px-2 py-1 font-mono text-[11px]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-[#989ab0]">Out Anim (s)</span>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    step={0.1}
                    value={pData.animOutSec ?? defOut}
                    onChange={(e) =>
                      patchTiming({
                        animOutSec: Math.max(0, Math.min(5, Number(e.target.value) || 0)),
                      })
                    }
                    className="w-full rounded bg-[#11131b] border border-white/15 px-2 py-1 font-mono text-[11px]"
                  />
                </label>
                <label className="space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] text-[#989ab0]">Text Delay (s)</span>
                    {inClipWindow && (
                      <button
                        type="button"
                        onClick={() => patchTiming({ textDelaySec: playheadOffset })}
                        title={`Start text animation at playhead (+${playheadOffset}s)`}
                        className="text-[9px] text-[#2dd4bf] hover:underline font-medium"
                      >
                        @ Playhead
                      </button>
                    )}
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    step={0.1}
                    value={pData.textDelaySec ?? 0}
                    onChange={(e) =>
                      patchTiming({
                        textDelaySec: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                      })
                    }
                    className="w-full rounded bg-[#11131b] border border-white/15 px-2 py-1 font-mono text-[11px]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-[#989ab0]">Text Reveal (s)</span>
                  <input
                    type="number"
                    min={0.1}
                    max={10}
                    step={0.1}
                    value={pData.textInSec ?? defTextIn}
                    onChange={(e) =>
                      patchTiming({
                        textInSec: Math.max(0.1, Math.min(10, Number(e.target.value) || 0.1)),
                      })
                    }
                    className="w-full rounded bg-[#11131b] border border-white/15 px-2 py-1 font-mono text-[11px]"
                  />
                </label>
              </div>
              <p className="text-[10px] text-[#7c819a] leading-snug">
                Text reveal speed stays locked in seconds — extending the clip end on the timeline only holds the text on screen until Out Anim.
              </p>
            </div>
          );
        })()}

        {ovTab === 'design' && (
        <>
        {/* Warnings / Evidence */}
        {(clip.warnings.length > 0 || clip.conflictReason) && (
          <div className="rounded-lg border border-[#FF6B2B]/40 bg-[#FF6B2B]/10 p-2.5 space-y-1.5 text-[#FFE8DB]">
            {clip.conflictReason && <p>Conflict: {clip.conflictReason}</p>}
            {clip.warnings.map((w, idx) => (
              <p key={idx} className="flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#FF8C5A]" />
                <span>{w.message}</span>
              </p>
            ))}
          </div>
        )}

        {clip.evidence && (
          <div className="rounded-lg bg-white/[0.04] border border-white/10 p-2.5">
            <span className="text-[10px] uppercase tracking-wider text-[#8e93ab]">
              Evidence
            </span>
            <p className="text-[#d9dbe6] mt-1 italic">“{clip.evidence}”</p>
          </div>
        )}

        {/* Track-specific fields */}
        {clip.payload.type === 'title' && (() => {
          const data = clip.payload.data;
          return (
            <TitleClipEditor
              data={data}
              project={project}
              onChange={(next) => updateClipPayload(clip, { type: 'title', data: next })}
              applyAll={renderApplyDesignToAll(clip, 'title', Boolean(data.designLocked), (locked) =>
                updateClipPayload(clip, { type: 'title', data: { ...data, designLocked: locked || undefined } }),
              )}
            />
          );
        })()}

        {clip.payload.type === 'points' && (() => {
          const data = clip.payload.data;
          return (
            <PointsClipEditor
              data={data}
              project={project}
              clipStart={clip.start}
              clipEnd={clip.end}
              playheadSec={playheadSec}
              onSeek={onSeek}
              onChange={(next) => updateClipPayload(clip, { type: 'points', data: next })}
              onRetime={(start, end) => updateClip(clip.id, { start: Number(start.toFixed(3)), end: Number(end.toFixed(3)) })}
              applyAll={renderApplyDesignToAll(clip, 'points', Boolean(data.designLocked), (locked) =>
                updateClipPayload(clip, { type: 'points', data: { ...data, designLocked: locked || undefined } }),
              )}
            />
          );
        })()}

        {clip.payload.type === 'text' && (() => {
          const td = clip.payload.data;
          const patchText = (patch: Partial<TextElementPayload>) =>
            updateClipPayload(clip, {
              type: 'text',
              data: { ...td, ...patch },
            });
          return (
            <div className="space-y-3">
              <div className="space-y-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#FF8C5A] block">
                  Text / 3D Preset Style
                </span>
                <div className="grid grid-cols-2 gap-1">
                  {TEXT_ELEMENT_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        patchText({
                          ...p.defaultData,
                          text: td.text || p.defaultData.text,
                          subtext: td.subtext ?? p.defaultData.subtext,
                        })
                      }
                      className={`rounded-lg border px-2 py-1 text-left text-[10px] truncate transition-colors ${
                        td.preset === p.id
                          ? 'border-[#FF6B2B] bg-[#FF6B2B]/20 text-[#FFD4BD] font-semibold'
                          : 'border-white/10 bg-[#090a0f] text-[#A1A1AA] hover:text-white'
                      }`}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>

              <label className="block space-y-1">
                <span className="text-[#989ab0]">Text Content</span>
                <textarea
                  rows={2}
                  value={td.text}
                  onChange={(e) => patchText({ text: e.target.value })}
                  className="w-full rounded bg-[#090a0f] border border-white/15 px-2.5 py-1.5 text-xs"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[#989ab0]">Eyebrow / Subtext (Optional)</span>
                <input
                  type="text"
                  value={td.subtext ?? ''}
                  onChange={(e) => patchText({ subtext: e.target.value })}
                  placeholder="SERIES OPENER"
                  className="w-full rounded bg-[#090a0f] border border-white/15 px-2.5 py-1 text-xs"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-[#989ab0]">Animation</span>
                  <select
                    value={td.animation}
                    onChange={(e) =>
                      patchText({ animation: e.target.value as TextOverlayAnimation })
                    }
                    className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1.5 text-[11px]"
                  >
                    {TEXT_ANIMATION_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[#989ab0]">Font</span>
                  <select
                    value={td.fontFamily}
                    onChange={(e) => patchText({ fontFamily: e.target.value })}
                    className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1.5 text-[11px]"
                  >
                    {CREATOR_FONT_OPTIONS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* 3D Depth & Perspective Controls */}
              <div className="rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-2.5 space-y-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-200 block">
                  3D Extrusion &amp; Tilt
                </span>
                <label className="block space-y-0.5">
                  <div className="flex justify-between text-[10px] text-[#A1A1AA]">
                    <span>3D Extrude Depth</span>
                    <span className="font-mono text-white">{td.depth3d ?? 0}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={32}
                    step={1}
                    value={td.depth3d ?? 0}
                    onChange={(e) => patchText({ depth3d: Number(e.target.value) })}
                    className="sc-range w-full"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[10px] text-[#A1A1AA]">
                      <span>Tilt X</span>
                      <span className="font-mono">{td.tiltXDeg ?? 0}°</span>
                    </div>
                    <input
                      type="range"
                      min={-40}
                      max={40}
                      step={1}
                      value={td.tiltXDeg ?? 0}
                      onChange={(e) => patchText({ tiltXDeg: Number(e.target.value) })}
                      className="sc-range w-full"
                    />
                  </label>
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[10px] text-[#A1A1AA]">
                      <span>Tilt Y</span>
                      <span className="font-mono">{td.tiltYDeg ?? 0}°</span>
                    </div>
                    <input
                      type="range"
                      min={-40}
                      max={40}
                      step={1}
                      value={td.tiltYDeg ?? 0}
                      onChange={(e) => patchText({ tiltYDeg: Number(e.target.value) })}
                      className="sc-range w-full"
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="block space-y-1">
                  <span className="text-[10px] text-[#989ab0]">Size ({td.fontSize}px)</span>
                  <input
                    type="range"
                    min={22}
                    max={180}
                    step={2}
                    value={td.fontSize}
                    onChange={(e) => patchText({ fontSize: Number(e.target.value) })}
                    className="sc-range w-full"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[10px] text-[#989ab0]">Text Color</span>
                  <input
                    type="color"
                    value={td.color}
                    onChange={(e) => patchText({ color: e.target.value })}
                    className="w-full h-7 rounded bg-[#090a0f] border border-white/15 p-0.5 cursor-pointer"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[10px] text-[#989ab0]">3D / Accent</span>
                  <input
                    type="color"
                    value={td.accentColor}
                    onChange={(e) => patchText({ accentColor: e.target.value })}
                    className="w-full h-7 rounded bg-[#090a0f] border border-white/15 p-0.5 cursor-pointer"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-[10px] text-[#989ab0]">
                    Backdrop Opacity ({Math.round((td.bgOpacity ?? 0) * 100)}%)
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={td.bgOpacity ?? 0}
                    onChange={(e) => patchText({ bgOpacity: Number(e.target.value) })}
                    className="sc-range w-full"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[10px] text-[#989ab0]">Outline ({td.strokeWidth ?? 0}px)</span>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={0.5}
                    value={td.strokeWidth ?? 0}
                    onChange={(e) => patchText({ strokeWidth: Number(e.target.value) })}
                    className="sc-range w-full"
                  />
                </label>
              </div>
            </div>
          );
        })()}

        {clip.payload.type === 'shape' && (() => {
          const sd = clip.payload.data;
          const patchShape = (patch: Partial<ShapeElementPayload>) =>
            updateClipPayload(clip, {
              type: 'shape',
              data: { ...sd, ...patch },
            });
          return (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-[#989ab0]">Shape / Element</span>
                  <select
                    value={sd.shapeKind}
                    onChange={(e) => {
                      const chosen = SHAPE_ELEMENT_PRESETS.find((p) => p.id === e.target.value);
                      patchShape({
                        ...(chosen?.defaultData ?? {}),
                        shapeKind: e.target.value as ShapeKind,
                        label: sd.label ?? chosen?.defaultData.label,
                      });
                    }}
                    className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1.5 text-[11px]"
                  >
                    {SHAPE_ELEMENT_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[#989ab0]">Animation</span>
                  <select
                    value={sd.animation}
                    onChange={(e) =>
                      patchShape({ animation: e.target.value as ShapeOverlayAnimation })
                    }
                    className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1.5 text-[11px]"
                  >
                    {SHAPE_ANIMATION_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[#989ab0]">Inner Label Text (Optional)</span>
                <input
                  type="text"
                  value={sd.label ?? ''}
                  onChange={(e) => patchShape({ label: e.target.value })}
                  placeholder="Optional text inside shape / pill"
                  className="w-full rounded bg-[#090a0f] border border-white/15 px-2.5 py-1 text-xs"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-0.5">
                  <div className="flex justify-between text-[10px] text-[#A1A1AA]">
                    <span>Width</span>
                    <span className="font-mono">{Math.round((sd.widthRatio ?? 0.34) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={0.95}
                    step={0.01}
                    value={sd.widthRatio ?? 0.34}
                    onChange={(e) => patchShape({ widthRatio: Number(e.target.value) })}
                    className="sc-range w-full"
                  />
                </label>
                <label className="block space-y-0.5">
                  <div className="flex justify-between text-[10px] text-[#A1A1AA]">
                    <span>Height</span>
                    <span className="font-mono">{Math.round((sd.heightRatio ?? 0.22) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.02}
                    max={0.95}
                    step={0.01}
                    value={sd.heightRatio ?? 0.22}
                    onChange={(e) => patchShape({ heightRatio: Number(e.target.value) })}
                    className="sc-range w-full"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="block space-y-1">
                  <span className="text-[10px] text-[#989ab0]">Fill 1</span>
                  <input
                    type="color"
                    value={sd.fillColor}
                    onChange={(e) => patchShape({ fillColor: e.target.value })}
                    className="w-full h-7 rounded bg-[#090a0f] border border-white/15 p-0.5 cursor-pointer"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[10px] text-[#989ab0]">Fill 2</span>
                  <input
                    type="color"
                    value={sd.fillColor2 ?? sd.fillColor}
                    onChange={(e) => patchShape({ fillColor2: e.target.value, useGradient: true })}
                    className="w-full h-7 rounded bg-[#090a0f] border border-white/15 p-0.5 cursor-pointer"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[10px] text-[#989ab0]">Stroke</span>
                  <input
                    type="color"
                    value={sd.strokeColor}
                    onChange={(e) => patchShape({ strokeColor: e.target.value })}
                    className="w-full h-7 rounded bg-[#090a0f] border border-white/15 p-0.5 cursor-pointer"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="block space-y-0.5">
                  <span className="text-[10px] text-[#989ab0]">Fill ({Math.round(sd.fillOpacity * 100)}%)</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={sd.fillOpacity}
                    onChange={(e) => patchShape({ fillOpacity: Number(e.target.value) })}
                    className="sc-range w-full"
                  />
                </label>
                <label className="block space-y-0.5">
                  <span className="text-[10px] text-[#989ab0]">Stroke ({sd.strokeWidth}px)</span>
                  <input
                    type="range"
                    min={0}
                    max={20}
                    step={0.5}
                    value={sd.strokeWidth}
                    onChange={(e) => patchShape({ strokeWidth: Number(e.target.value) })}
                    className="sc-range w-full"
                  />
                </label>
                <label className="block space-y-0.5">
                  <span className="text-[10px] text-[#989ab0]">Radius ({sd.cornerRadius ?? 0})</span>
                  <input
                    type="range"
                    min={0}
                    max={80}
                    step={2}
                    value={sd.cornerRadius ?? 0}
                    onChange={(e) => patchShape({ cornerRadius: Number(e.target.value) })}
                    className="sc-range w-full"
                  />
                </label>
              </div>

              <label className="inline-flex items-center gap-2 text-[11px] text-[#D4D4D8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(sd.useGradient)}
                  onChange={(e) => patchShape({ useGradient: e.target.checked })}
                  className="accent-[#FF6B2B]"
                />
                <span>Use Linear Fill Gradient</span>
              </label>
            </div>
          );
        })()}

        {clip.payload.type === 'nowMinistering' && (() => {
          const data = clip.payload.data;
          return (
            <NowMinisteringClipEditor
              data={data}
              project={project}
              onChange={(next) => updateClipPayload(clip, { type: 'nowMinistering', data: next })}
              onSetProjectPhoto={(ref) => {
                updateSettings({ speakerPhotoBlobRef: ref });
                setStatusMessage(ref ? 'Every Now Ministering card now uses this photo (unless a clip picks its own).' : 'Project photo cleared.');
              }}
              applyAll={renderApplyDesignToAll(clip, 'nowMinistering', Boolean(data.designLocked), (locked) =>
                updateClipPayload(clip, { type: 'nowMinistering', data: { ...data, designLocked: locked || undefined } }),
              )}
            />
          );
        })()}

        {clip.payload.type === 'scripture' && (() => {
          const data: ScripturePayload = clip.payload.data;
          const activeText =
            data.textSource === 'spoken'
              ? data.spokenText
              : data.textSource === 'manual'
                ? data.manualText
                : data.kjvText;
          return (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <label className="col-span-2 space-y-1">
                  <span className="text-[#989ab0]">Reference</span>
                  <input
                    type="text"
                    value={data.reference}
                    onChange={(e) =>
                      updateClipPayload(clip, {
                        type: 'scripture',
                        data: { ...data, reference: e.target.value },
                      })
                    }
                    className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1.5"
                  />
                </label>
                <ScriptureVersionSelect
                  data={data}
                  onChange={(next) => updateClipPayload(clip, { type: 'scripture', data: next })}
                />
              </div>

              <ScriptureVersionMissingNotice data={data} />

              <div className="flex items-center justify-between gap-2">
                <label className="flex-1 space-y-1">
                  <span className="text-[#989ab0]">Text Source</span>
                  <select
                    value={data.textSource}
                    onChange={(e) =>
                      updateClipPayload(clip, {
                        type: 'scripture',
                        data: {
                          ...data,
                          textSource: e.target.value as 'kjv' | 'spoken' | 'manual',
                        },
                      })
                    }
                    className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1.5"
                  >
                    <option value="kjv">Bundled KJV</option>
                    <option value="spoken">Spoken Words</option>
                    <option value="manual">Manual Paste</option>
                  </select>
                </label>
                <div className="pt-4">
                  <span className="px-2 py-1 rounded bg-white/10 font-mono text-[10px]">
                    Mismatch {Math.round(data.mismatchScore)}%
                  </span>
                </div>
              </div>

              <label className="block space-y-1">
                <span className="text-[#989ab0]">Look</span>
                <select
                  value={data.styleTheme === 'polarity-flip' ? 'polarity-flip' : 'design'}
                  onChange={(e) =>
                    updateClipPayload(clip, {
                      type: 'scripture',
                      data: {
                        ...data,
                        styleTheme: e.target.value === 'polarity-flip' ? 'polarity-flip' : undefined,
                      },
                    })
                  }
                  className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1.5 text-xs text-[#FF6B2B] font-medium"
                >
                  <option value="design">Designed card (style + background)</option>
                  <option value="polarity-flip">Polarity-flip kinetic type (full screen)</option>
                </select>
              </label>

              {data.styleTheme !== 'polarity-flip' && (
                <OverlayDesignEditor
                  family="scripture"
                  mode="clip"
                  locked={Boolean(data.designLocked)}
                  defaults={getDesignDefaults('scripture', project.settings, projectHasVideo(project))}
                  override={data.design}
                  layout={data.layout}
                  onLayoutChange={(layout) =>
                    updateClipPayload(clip, { type: 'scripture', data: { ...data, layout } })
                  }
                  onChange={(design) =>
                    updateClipPayload(clip, { type: 'scripture', data: { ...data, design } })
                  }
                  mediaLibrary={project.mediaLibrary ?? []}
                />
              )}

              {renderApplyDesignToAll(clip, 'scripture', Boolean(data.designLocked), (locked) =>
                updateClipPayload(clip, { type: 'scripture', data: { ...data, designLocked: locked || undefined } }),
              )}

              <label className="block space-y-1">
                <span className="text-[#989ab0]">Displayed Verse Text</span>
                <textarea
                  rows={4}
                  value={activeText}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateClipPayload(clip, {
                      type: 'scripture',
                      data:
                        data.textSource === 'spoken'
                          ? { ...data, spokenText: val }
                          : data.textSource === 'kjv'
                            ? { ...data, kjvText: val }
                            : { ...data, manualText: val },
                    });
                  }}
                  className="w-full rounded bg-[#090a0f] border border-white/15 px-2.5 py-1.5 resize-y"
                />
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={data.wordSync}
                  onChange={(e) =>
                    updateClipPayload(clip, {
                      type: 'scripture',
                      data: { ...data, wordSync: e.target.checked },
                    })
                  }
                />
                <span>Word-by-word highlight sync</span>
              </label>
            </div>
          );
        })()}

        {clip.payload.type === 'punchline' && (() => {
          const data = clip.payload.data;
          return (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-[#989ab0]">Overlay Text</span>
                <textarea
                  rows={3}
                  value={data.displayText}
                  onChange={(e) =>
                    updateClipPayload(clip, {
                      type: 'punchline',
                      data: { ...data, displayText: e.target.value },
                    })
                  }
                  className="w-full rounded bg-[#090a0f] border border-white/15 px-2.5 py-1.5 resize-y"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[#989ab0]">Look</span>
                <select
                  value={data.variant === 'polarity-flip' ? 'polarity-flip' : 'design'}
                  onChange={(e) =>
                    updateClipPayload(clip, {
                      type: 'punchline',
                      data: {
                        ...data,
                        variant: (e.target.value === 'polarity-flip'
                          ? 'polarity-flip'
                          : 'large-centered') as PunchlineVariant,
                      },
                    })
                  }
                  className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1.5 text-xs text-[#FF6B2B] font-medium"
                >
                  <option value="design">Designed card (style + background)</option>
                  <option value="polarity-flip">Polarity-flip kinetic type (full screen)</option>
                </select>
              </label>

              {data.variant !== 'polarity-flip' && (
                <OverlayDesignEditor
                  family="quote"
                  mode="clip"
                  locked={Boolean(data.designLocked)}
                  defaults={getDesignDefaults('quote', project.settings, projectHasVideo(project))}
                  override={data.design}
                  layout={data.placement}
                  layoutAlwaysSet
                  onLayoutChange={(layout) =>
                    updateClipPayload(clip, {
                      type: 'punchline',
                      data: { ...data, placement: layout ?? 'fullscreen' },
                    })
                  }
                  onChange={(design) =>
                    updateClipPayload(clip, { type: 'punchline', data: { ...data, design } })
                  }
                  mediaLibrary={project.mediaLibrary ?? []}
                />
              )}

              {renderApplyDesignToAll(clip, 'quote', Boolean(data.designLocked), (locked) =>
                updateClipPayload(clip, { type: 'punchline', data: { ...data, designLocked: locked || undefined } }),
              )}
            </div>
          );
        })()}

        {clip.payload.type === 'caption' && (() => {
          const cap = clip.payload.data;
          const patchCap = (patch: Partial<typeof cap>) =>
            updateClipPayload(clip, { type: 'caption', data: { ...cap, ...patch } });
          return (
            <div className="space-y-2.5 text-xs">
              <button
                type="button"
                onClick={() => setTab('captions')}
                className="w-full rounded-lg bg-[#FF6B2B]/15 hover:bg-[#FF6B2B]/25 border border-[#FF6B2B]/40 py-1.5 px-2.5 text-[11px] font-semibold text-[#FF8C5A] transition-colors"
              >
                ✨ Open Full Caption Studio (Word FX • Stacks • Paths • 3D)
              </button>

              <label className="block space-y-1">
                <span className="text-[11px] text-[#989ab0]">Caption Text</span>
                <textarea
                  rows={2}
                  value={cap.text}
                  onChange={(e) => patchCap({ text: e.target.value })}
                  className="w-full rounded-lg bg-[#090a0f] border border-white/15 px-2.5 py-1.5 text-xs"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px] text-[#989ab0]">Text Animation</span>
                  <select
                    value={cap.animationStyle}
                    onChange={(e) =>
                      patchCap({ animationStyle: e.target.value as CaptionAnimationStyle })
                    }
                    className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1 text-xs"
                  >
                    {CAPTION_ANIMATION_CATALOG.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[10px] text-[#989ab0]">Font Family</span>
                  <select
                    value={cap.fontFamily}
                    onChange={(e) => patchCap({ fontFamily: e.target.value })}
                    className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1 text-xs"
                  >
                    {CREATOR_FONT_OPTIONS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.value}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <div className="flex justify-between text-[10px] text-[#989ab0]">
                    <span>Font Size</span>
                    <span className="font-mono text-[#FF8C5A]">{cap.fontSize}px</span>
                  </div>
                  <input
                    type="range"
                    min={24}
                    max={110}
                    step={2}
                    value={cap.fontSize}
                    onChange={(e) => patchCap({ fontSize: Number(e.target.value) })}
                    className="sc-range w-full"
                  />
                </label>

                <label className="space-y-1">
                  <div className="flex justify-between text-[10px] text-[#989ab0]">
                    <span>Vertical Pos</span>
                    <span className="font-mono text-[#FF8C5A]">{cap.positionY}%</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={92}
                    step={1}
                    value={cap.positionY}
                    onChange={(e) => patchCap({ positionY: Number(e.target.value) })}
                    className="sc-range w-full"
                  />
                </label>
              </div>

              <div className="grid grid-cols-4 gap-1.5 text-[10px]">
                <label className="space-y-1">
                  <span className="text-[#989ab0] block truncate">Text</span>
                  <input
                    type="color"
                    value={cap.textColor}
                    onChange={(e) => patchCap({ textColor: e.target.value })}
                    className="w-full h-7 rounded bg-[#090a0f] border border-white/15 cursor-pointer"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[#989ab0] block truncate">Active</span>
                  <input
                    type="color"
                    value={cap.activeWordColor}
                    onChange={(e) => patchCap({ activeWordColor: e.target.value })}
                    className="w-full h-7 rounded bg-[#090a0f] border border-white/15 cursor-pointer"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[#989ab0] block truncate">BG Box</span>
                  <input
                    type="color"
                    value={cap.backgroundColor}
                    onChange={(e) => patchCap({ backgroundColor: e.target.value })}
                    className="w-full h-7 rounded bg-[#090a0f] border border-white/15 cursor-pointer"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[#989ab0] block truncate">Outline</span>
                  <input
                    type="color"
                    value={cap.strokeColor}
                    onChange={(e) => patchCap({ strokeColor: e.target.value })}
                    className="w-full h-7 rounded bg-[#090a0f] border border-white/15 cursor-pointer"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <div className="flex justify-between text-[10px] text-[#989ab0]">
                    <span>Box Opacity</span>
                    <span className="font-mono text-[#FF8C5A]">
                      {Math.round(cap.backgroundOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={cap.backgroundOpacity}
                    onChange={(e) => patchCap({ backgroundOpacity: Number(e.target.value) })}
                    className="sc-range w-full"
                  />
                </label>
                <label className="space-y-1">
                  <div className="flex justify-between text-[10px] text-[#989ab0]">
                    <span>Outline Width</span>
                    <span className="font-mono text-[#FF8C5A]">{cap.strokeWidth}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={12}
                    step={1}
                    value={cap.strokeWidth}
                    onChange={(e) => patchCap({ strokeWidth: Number(e.target.value) })}
                    className="sc-range w-full"
                  />
                </label>
              </div>

              <div className="space-y-2 pt-0.5">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#D4D4D8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cap.uppercase}
                    onChange={(e) => patchCap({ uppercase: e.target.checked })}
                    className="accent-[#FF6B2B]"
                  />
                  ALL CAPS
                </label>

                <div className="rounded-lg border border-[#FF6B2B]/30 bg-[#FF6B2B]/[0.06] p-2 space-y-1.5">
                  <span className="block text-[10px] font-semibold text-[#FFD4BD]">
                    Apply Across All Captions in Project (
                    {project.clips.filter((c) => c.track === 'caption').length})
                  </span>
                  <div className="flex flex-wrap gap-2 text-[10px] text-[#D4D4D8]">
                    {(
                      [
                        ['animation', 'Animation'],
                        ['position', 'Position & Transform'],
                        ['style', 'Fonts, Colors & FX'],
                        ['keyframes', 'Keyframes'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <label key={k} className="inline-flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={captionSyncScope[k]}
                          onChange={(e) =>
                            setCaptionSyncScope((prev) => ({
                              ...prev,
                              [k]: e.target.checked,
                            }))
                          }
                          className="accent-[#FF6B2B]"
                        />
                        {lbl}
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={
                      !captionSyncScope.animation &&
                      !captionSyncScope.position &&
                      !captionSyncScope.style &&
                      !captionSyncScope.keyframes
                    }
                    onClick={() => {
                      applyStyleToAllCaptions({
                        ...(captionSyncScope.animation
                          ? {
                              animationStyle: cap.animationStyle,
                              animScope: cap.animScope,
                              animScale: cap.animScale,
                              inactiveDim: cap.inactiveDim,
                              path: cap.path,
                              perspective: cap.perspective,
                            }
                          : {}),
                        ...(captionSyncScope.style
                          ? {
                              fontFamily: cap.fontFamily,
                              fontSize: cap.fontSize,
                              fontWeight: cap.fontWeight,
                              textTransform: cap.textTransform,
                              letterSpacing: cap.letterSpacing,
                              textColor: cap.textColor,
                              activeWordColor: cap.activeWordColor,
                              backgroundColor: cap.backgroundColor,
                              backgroundOpacity: cap.backgroundOpacity,
                              bgStyle: cap.bgStyle,
                              bgPattern: cap.bgPattern,
                              bgPatternImgUrl: cap.bgPatternImgUrl,
                              bgPadding: cap.bgPadding,
                              bgRadius: cap.bgRadius,
                              strokeColor: cap.strokeColor,
                              strokeWidth: cap.strokeWidth,
                              shadowColor: cap.shadowColor,
                              shadowBlur: cap.shadowBlur,
                              shadowOffsetY: cap.shadowOffsetY,
                              shadowOpacity: cap.shadowOpacity,
                              opacity: clip.opacity ?? cap.opacity,
                              blendMode: clip.blendMode ?? cap.blendMode,
                              uppercase: cap.uppercase,
                            }
                          : {}),
                        ...(captionSyncScope.position
                          ? {
                              positionY: cap.positionY,
                              posX: clip.posX ?? 0,
                              posY: clip.posY ?? 0,
                              scale: clip.scale ?? 1,
                              rotation: clip.rotation ?? 0,
                              flipX: Boolean(clip.flipX),
                              flipY: Boolean(clip.flipY),
                            }
                          : {}),
                        ...(captionSyncScope.keyframes ? { keyframes: clip.keyframes } : {}),
                      });
                      if (captionSyncScope.style && cap.stackLayout) {
                        applyStackLayoutToAllCaptions(cap.stackLayout);
                      }
                      setStatusMessage('Applied selected caption settings across all project captions.');
                    }}
                    className="w-full rounded-lg bg-[#FF6B2B]/25 border border-[#FF6B2B]/50 hover:bg-[#FF6B2B]/40 text-[#FFD4BD] px-2.5 py-1 text-[10px] font-semibold disabled:opacity-40"
                  >
                    Apply Selected to All Captions
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {clip.payload.type === 'broll' && (() => {
          const data: BrollPayload = clip.payload.data;
          const setData = (patch: Partial<BrollPayload>) =>
            updateClipPayload(clip, { type: 'broll', data: { ...data, ...patch } });
          const spoken =
            data.endWord >= data.startWord && project.words.length > data.endWord
              ? project.words
                  .slice(data.startWord, Math.min(project.words.length, data.endWord + 1))
                  .map((w) => w.text)
                  .join(' ')
              : '';
          const brief = [
            `B-roll needed ${formatTimecode(clip.start)}–${formatTimecode(clip.end)} (${(clip.end - clip.start).toFixed(0)}s)`,
            `About: ${data.summary}`,
            data.storyline ? `Storyline: ${data.storyline}` : '',
            ...data.shots.map(
              (sh, i) => `Beat ${i + 1} (${formatTimecode(sh.start)}–${formatTimecode(sh.end)}): ${sh.summary}`,
            ),
            spoken ? `What he says: "${spoken.length > 900 ? `${spoken.slice(0, 900)}…` : spoken}"` : '',
          ]
            .filter(Boolean)
            .join('\n');
          const hasFootage = Boolean(data.mediaBlobRef) || data.shots.some((sh) => sh.mediaBlobRef);

          return (
            <div className="space-y-3">
              <div
                className={`rounded-lg border px-2.5 py-2 text-[11px] leading-snug ${
                  hasFootage
                    ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-[#FF6B2B]/35 bg-[#FF6B2B]/10 text-[#FFD4BD]'
                }`}
              >
                {hasFootage
                  ? 'Footage added. It plays over the speaker for this stretch.'
                  : 'B-roll is needed here. Nothing shows in the video until you add footage; the speaker stays on screen.'}
              </div>

              <label className="block space-y-1">
                <span className="text-[#989ab0]">What the B-roll should be about</span>
                <textarea
                  rows={2}
                  value={data.summary}
                  onChange={(e) => setData({ summary: e.target.value })}
                  className="w-full rounded bg-[#090a0f] border border-white/15 px-2.5 py-1.5 resize-y"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[#989ab0]">Storyline</span>
                <textarea
                  rows={3}
                  value={data.storyline ?? ''}
                  placeholder="What happens in the story, in order"
                  onChange={(e) => setData({ storyline: e.target.value || undefined })}
                  className="w-full rounded bg-[#090a0f] border border-white/15 px-2.5 py-1.5 resize-y"
                />
              </label>

              <button
                type="button"
                onClick={() => openBrollPrompt(clip.id)}
                title="Opens a detailed prompt for any AI chat: stock and GIF search terms, image prompts and animation prompts"
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#FF6B2B] px-2.5 py-2 text-[12px] font-semibold text-[#0B0B0D] hover:bg-[#FF8552]"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Get AI prompt for footage
              </button>

              <button
                type="button"
                onClick={() => void copyPromptText(brief, 'B-roll brief')}
                title="Copies the time, what it is about, the storyline, the beats and the spoken words"
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#090a0f] px-2.5 py-1.5 text-[11px] text-[#d9dbe6] hover:border-[#FF6B2B]/60 hover:text-white"
              >
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                Copy short brief
              </button>

              <label className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-indigo-400/50 bg-indigo-500/10 p-3 cursor-pointer hover:bg-indigo-500/20">
                <Upload className="w-4 h-4 text-indigo-300" aria-hidden="true" />
                <span className="truncate">
                  {data.mediaName ? `Replace ${data.mediaName}` : 'Add image or video footage'}
                </span>
                <input
                  type="file"
                  accept="image/*,video/mp4,video/webm"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void attachBrollMedia(clip.id, f);
                    e.target.value = '';
                  }}
                />
              </label>
              {data.mediaBlobRef && (
                <button
                  type="button"
                  onClick={() => clearBrollMedia(clip.id)}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-[11px] text-[#A1A1AA] hover:text-white hover:border-rose-400/50"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Remove footage
                </button>
              )}

              <label className="block space-y-1">
                <span className="text-[10px] text-[#989ab0]">Transition</span>
                <select
                  value={data.transition}
                  onChange={(e) => setData({ transition: e.target.value as 'crossfade' | 'push' })}
                  className="w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1 text-[11px]"
                >
                  <option value="crossfade">Crossfade</option>
                  <option value="push">Whip Push</option>
                </select>
              </label>

              {data.shots.length > 0 && (
                <div className="space-y-2">
                  <span className="text-[11px] font-semibold text-[#b5b8cc]">
                    Storyline beats ({data.shots.length})
                  </span>
                  {data.shots.map((shot, sIdx) => (
                    <div
                      key={shot.id}
                      className="rounded-lg border border-white/10 bg-[#0d0f17] p-2 space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[10px] text-[#FF6B2B]">
                          Beat {sIdx + 1} ({formatTimecode(shot.start)}–{formatTimecode(shot.end)})
                        </span>
                        <label className="inline-flex items-center gap-1 text-[10px] text-indigo-300 cursor-pointer hover:underline">
                          <Film className="w-3 h-3" aria-hidden="true" />
                          {shot.mediaName ? 'Replace' : 'Add footage'}
                          <input
                            type="file"
                            accept="image/*,video/mp4,video/webm"
                            className="sr-only"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void attachBrollMedia(clip.id, f, shot.id);
                            }}
                          />
                        </label>
                      </div>
                      <p className="text-[11px] text-[#d9dbe6]">{shot.summary}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}
        </>
        )}
      </div>
    );
  };

  return (
    <aside
      aria-label="Clip Inspector and Review"
      className="flex flex-col h-full min-h-0 overflow-hidden bg-[#131316] min-w-0"
    >
      <div className="shrink-0 p-2 border-b border-white/[0.06]">
        <div
          role="tablist"
          aria-label="Right panel mode"
          className="grid grid-cols-4 gap-1 rounded-lg bg-[#0B0B0D] p-1 border border-white/[0.06]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'inspector'}
            onClick={() => {
              if (tab === 'inspector' && (selectedClipId || selectedCutId || selectedVideoSegmentId)) {
                setSelectedClipId(null);
                setSelectedCutId(null);
                setSelectedVideoSegmentId(null);
              } else {
                setTab('inspector');
              }
            }}
            title={
              selectedClipId || selectedCutId || selectedVideoSegmentId
                ? 'Click to deselect and return to Inspector overview'
                : 'View Overview or item inspector'
            }
            className={`py-1.5 rounded-md text-[10.5px] font-medium transition-colors ${
              tab === 'inspector'
                ? 'bg-[#1F1F24] text-white shadow-sm'
                : 'text-[#71717A] hover:text-[#D4D4D8]'
            }`}
          >
            {selectedClipId || selectedCutId || selectedVideoSegmentId ? '← Overview' : 'Inspector'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'captions'}
            onClick={() => setTab('captions')}
            title={captionsShown ? 'Captions' : 'Captions (turned off — hidden in preview and export)'}
            className={`relative min-w-0 py-1.5 rounded-md text-[10.5px] font-medium transition-colors ${
              tab === 'captions'
                ? 'bg-[#1F1F24] text-[#FF8C5A] shadow-sm'
                : 'text-[#71717A] hover:text-[#D4D4D8]'
            }`}
          >
            <span className={!captionsShown ? 'opacity-60' : undefined}>Captions</span>
            {!captionsShown && (
              <EyeOff
                className="absolute top-0.5 right-0.5 w-2.5 h-2.5 text-[#A1A1AA]"
                aria-label="turned off"
              />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'review'}
            onClick={() => setTab('review')}
            className={`py-1.5 rounded-md text-[10.5px] font-medium transition-colors ${
              tab === 'review'
                ? 'bg-[#1F1F24] text-white shadow-sm'
                : 'text-[#71717A] hover:text-[#D4D4D8]'
            }`}
          >
            Review ({project.clips.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'chat'}
            onClick={() => setTab('chat')}
            className={`py-1.5 rounded-md text-[10.5px] font-medium transition-colors inline-flex items-center justify-center gap-1 ${
              tab === 'chat'
                ? 'bg-[#1F1F24] text-white shadow-sm'
                : 'text-[#71717A] hover:text-[#D4D4D8]'
            }`}
          >
            <Bot className="w-3 h-3 text-[#38BDF8]" aria-hidden="true" />
            Chat
          </button>
        </div>
      </div>

      {(selectedClipId || selectedCutId || selectedVideoSegmentId || selectedMediaClipId) &&
        tab === 'inspector' && (
          <div className="shrink-0 bg-[#FF6B2B]/10 border-b border-[#FF6B2B]/25 px-3 py-2 flex items-center justify-between text-xs">
            <span className="text-[#FF8C5A] font-medium truncate">
              {selectedClip
                ? `Editing: ${selectedClip.track} overlay`
                : selectedCut
                  ? 'Editing: Cut section'
                  : selectedMediaClip
                    ? `Editing: ${selectedMediaClip.kind.toUpperCase()} clip`
                    : editorMode === 'reel'
                      ? 'Editing: Reel beat'
                      : 'Editing: Video segment'}
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedClipId(null);
                setSelectedCutId(null);
                setSelectedVideoSegmentId(null);
                setSelectedMediaClipId(null);
              }}
              className="inline-flex items-center gap-1 bg-[#FF6B2B] text-[#09090B] hover:bg-[#FF8552] px-2.5 py-1 rounded font-semibold text-[11px] transition-colors shrink-0 shadow-sm"
            >
              <ArrowLeft className="w-3 h-3" aria-hidden="true" />
              Back
            </button>
          </div>
        )}

      <div
        className={
          tab === 'chat' || tab === 'captions'
            ? 'flex-1 min-h-0 flex flex-col p-3.5 overflow-hidden'
            : 'flex-1 overflow-y-auto p-3.5 space-y-4 sc-scroll'
        }
      >
        {tab === 'chat' ? (
          <AiChatTab onSeek={onSeek} />
        ) : tab === 'captions' ? (
          <CaptionStudioPanel onSeek={onSeek} />
        ) : tab === 'review' ? (
          renderGroupedReview()
        ) : selectedClip ? (
          renderClipInspector(selectedClip)
        ) : selectedMediaClip ? (
          (() => {
            const clipDur = Math.max(0.2, selectedMediaClip.sourceEnd - selectedMediaClip.sourceStart);
            const clipEnd = getMediaClipEnd(selectedMediaClip);
            const compatibleTracks = allTracks.filter((t) =>
              selectedMediaClip.kind === 'audio' ? t.kind === 'audio' : t.kind === 'visual',
            );
            const mFxKind: InspectorElementKind =
              selectedMediaClip.kind === 'subproject' ? 'video' : selectedMediaClip.kind;
            const mFxSections = getFxSectionsForKind(mFxKind, true);
            const mHasKeyframes = Object.values(selectedMediaClip.keyframes ?? {}).some(
              (pts) => Array.isArray(pts) && pts.length > 0,
            );
            const mTabs: Array<InspectorSubTab<MediaSubTab>> = [
              { id: 'clip', label: 'Clip' },
              ...mFxSections.map((s) => ({
                id: s as MediaSubTab,
                label: FX_TAB_LABELS[s],
                dot: s === 'keyframes' && mHasKeyframes,
              })),
              { id: 'transitions', label: 'Transitions' },
            ];
            const mTab: MediaSubTab = mTabs.some((t) => t.id === mediaSubTab) ? mediaSubTab : 'clip';
            return (
              <div className="space-y-3 text-xs">
                <InspectorSubTabs
                  label="Clip inspector sections"
                  tabs={mTabs}
                  value={mTab}
                  onChange={setMediaSubTab}
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="block font-semibold text-[#FF8C5A] truncate">
                      {selectedMediaClip.name}
                    </span>
                    <span className="font-mono text-[10px] text-[#A1A1AA]">
                      {selectedMediaClip.kind.toUpperCase()} • {formatTimecode(clipDur)} (Src{' '}
                      {formatTimecode(selectedMediaClip.sourceStart)}–
                      {formatTimecode(selectedMediaClip.sourceEnd)})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteMediaClip(selectedMediaClip.id)}
                    aria-label="Delete timeline clip"
                    className="p-1.5 rounded bg-rose-500/15 text-rose-300 hover:bg-rose-500/30 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>

                {mTab === 'clip' && (
                <>
                {/* Move to another track */}
                <label className="flex items-center justify-between gap-2 rounded-xl bg-[#0B0B0D] border border-white/10 p-2">
                  <span className="text-[11px] text-[#A1A1AA]">Track Placement</span>
                  <select
                    value={selectedMediaClip.trackId}
                    onChange={(e) =>
                      updateMediaClip(selectedMediaClip.id, { trackId: e.target.value })
                    }
                    className="rounded bg-[#16161A] border border-white/15 px-2 py-1 text-xs text-white"
                  >
                    {compatibleTracks.map((tr) => (
                      <option key={tr.id} value={tr.id}>
                        {tr.name}
                      </option>
                    ))}
                  </select>
                </label>

                {/* Unified Video Audio Detach / Reattach Control */}
                {selectedMediaClip.kind === 'video' && (
                  <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 flex items-center justify-between gap-2">
                    <div>
                      <span className="block font-semibold text-[11px] text-[#D4D4D8]">
                        Embedded Audio Channel
                      </span>
                      <span className="text-[10px] text-[#A1A1AA]">
                        {selectedMediaClip.audioDetached
                          ? 'Detached from video — reattach or recover embedded audio.'
                          : 'Audio stays linked inside this video clip until detached.'}
                      </span>
                    </div>
                    {!selectedMediaClip.audioDetached ? (
                      <button
                        type="button"
                        onClick={() => detachAudioFromVideoClip(selectedMediaClip.id)}
                        className="shrink-0 rounded-lg bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/40 px-2.5 py-1 text-[11px] font-medium text-sky-100"
                      >
                        Detach Audio
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => reattachAudioToVideoClip(selectedMediaClip.id)}
                        className="shrink-0 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/45 px-2.5 py-1 text-[11px] font-medium text-emerald-100"
                      >
                        Reattach / Recover Audio
                      </button>
                    )}
                  </div>
                )}

                {selectedMediaClip.kind === 'audio' &&
                  (project.mediaClips ?? []).some(
                    (v) =>
                      v.kind === 'video' &&
                      v.audioDetached &&
                      (v.id === selectedMediaClip.detachedFromClipId ||
                        (v.mediaId === selectedMediaClip.mediaId &&
                          Math.abs(v.sourceStart - selectedMediaClip.sourceStart) < 0.25 &&
                          Math.abs(v.sourceEnd - selectedMediaClip.sourceEnd) < 0.25)),
                  ) && (
                    <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 flex items-center justify-between gap-2">
                      <div>
                        <span className="block font-semibold text-[11px] text-[#D4D4D8]">
                          Linked Source Video
                        </span>
                        <span className="text-[10px] text-[#A1A1AA]">
                          Merge this audio back into its video clip on the timeline.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => reattachAudioToVideoClip(selectedMediaClip.id)}
                        className="shrink-0 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/45 px-2.5 py-1 text-[11px] font-medium text-emerald-100"
                      >
                        Reattach to Video
                      </button>
                    </div>
                  )}

                {/* Non-destructive Trim & Extend */}
                <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[11px] text-[#D4D4D8]">
                      Non-Destructive Trim / Extend
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        trimMediaClipEdge(
                          selectedMediaClip.id,
                          'start',
                          Math.max(0, selectedMediaClip.timelineStart - selectedMediaClip.sourceStart),
                          true,
                        );
                        trimMediaClipEdge(
                          selectedMediaClip.id,
                          'end',
                          selectedMediaClip.timelineStart + selectedMediaClip.mediaDurationSec,
                          true,
                        );
                      }}
                      className="text-[10px] text-[#FF8C5A] hover:underline"
                    >
                      Restore Full Source
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-[#A1A1AA]">Timeline Start (s)</span>
                      <input
                        type="number"
                        step="0.1"
                        value={Number(selectedMediaClip.timelineStart.toFixed(2))}
                        onChange={(e) =>
                          trimMediaClipEdge(
                            selectedMediaClip.id,
                            'start',
                            Math.max(0, Number(e.target.value)),
                            true,
                          )
                        }
                        className="w-full rounded bg-[#16161A] border border-white/15 px-2 py-1 font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-[#A1A1AA]">Timeline End (s)</span>
                      <input
                        type="number"
                        step="0.1"
                        value={Number(clipEnd.toFixed(2))}
                        onChange={(e) =>
                          trimMediaClipEdge(
                            selectedMediaClip.id,
                            'end',
                            Math.max(selectedMediaClip.timelineStart + 0.25, Number(e.target.value)),
                            true,
                          )
                        }
                        className="w-full rounded bg-[#16161A] border border-white/15 px-2 py-1 font-mono"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => splitMediaClipAt(selectedMediaClip.id, playheadSec)}
                    className="w-full rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 py-1.5 font-medium"
                  >
                    Split Clip at Playhead ({formatTimecode(playheadSec)})
                  </button>
                </div>
                </>
                )}

                {/* Blend Mode (Visual) + Full Transform / Volume / Speed Ramp / Color / Keyframes */}
                {mTab === 'transform' && selectedMediaClip.kind !== 'audio' && (
                  <label className="flex items-center justify-between gap-2 rounded-xl bg-[#0B0B0D] border border-white/10 px-2.5 py-2">
                    <span className="text-[11px] font-medium text-[#D4D4D8]">Layer Blend Mode</span>
                    <select
                      aria-label="Media layer blend mode"
                      value={selectedMediaClip.blendMode ?? 'source-over'}
                      onChange={(e) =>
                        updateMediaClip(selectedMediaClip.id, {
                          blendMode: e.target.value as BlendMode,
                        })
                      }
                      className="rounded bg-[#16161A] border border-white/15 px-2 py-1 text-[11px] text-white"
                    >
                      {ALL_BLEND_MODES.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {(mFxSections as string[]).includes(mTab) && (
                  <TransformFxInspector
                    key={selectedMediaClip.id}
                    kind={mFxKind}
                    sections={[mTab as FxSection]}
                    elementId={selectedMediaClip.id}
                    audioDetached={Boolean(selectedMediaClip.audioDetached)}
                    element={selectedMediaClip}
                    clipStart={selectedMediaClip.timelineStart}
                    clipEnd={clipEnd}
                    playheadSec={playheadSec}
                    onSeek={onSeek}
                    onPatch={(patch, rec = true) =>
                      updateMediaClip(selectedMediaClip.id, patch, rec)
                    }
                  />
                )}

                {/* Transitions Pickers: BOTH In/Seam AND Standalone Out */}
                {mTab !== 'transitions' ? null : selectedMediaClip.kind === 'audio' ? (
                  <div className="space-y-2">
                    <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 space-y-2">
                      <span className="font-semibold text-[11px] text-[#38BDF8]">
                        Audio Transition In / Seam (50 Engines)
                      </span>
                      <TransitionPicker
                        kind="audio"
                        value={selectedMediaClip.audioTransitionIn?.type ?? 'none'}
                        durationSec={selectedMediaClip.audioTransitionIn?.durationSec ?? 0.35}
                        onChangeType={(t) =>
                          updateMediaClip(selectedMediaClip.id, {
                            audioTransitionIn: {
                              type: t as AudioTransitionType,
                              durationSec: selectedMediaClip.audioTransitionIn?.durationSec ?? 0.35,
                            },
                          })
                        }
                        onChangeDuration={(durSec) =>
                          updateMediaClip(selectedMediaClip.id, {
                            audioTransitionIn: {
                              type: selectedMediaClip.audioTransitionIn?.type ?? 'equal-power',
                              durationSec: durSec,
                            },
                          })
                        }
                      />
                    </div>
                    <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 space-y-2">
                      <span className="font-semibold text-[11px] text-[#38BDF8]">
                        Audio Transition Out (Fade Out Tail)
                      </span>
                      <TransitionPicker
                        kind="audio"
                        value={selectedMediaClip.audioTransitionOut?.type ?? 'none'}
                        durationSec={selectedMediaClip.audioTransitionOut?.durationSec ?? 0.45}
                        onChangeType={(t) =>
                          updateMediaClip(selectedMediaClip.id, {
                            audioTransitionOut: {
                              type: t as AudioTransitionType,
                              durationSec: selectedMediaClip.audioTransitionOut?.durationSec ?? 0.45,
                            },
                          })
                        }
                        onChangeDuration={(durSec) =>
                          updateMediaClip(selectedMediaClip.id, {
                            audioTransitionOut: {
                              type: selectedMediaClip.audioTransitionOut?.type ?? 'linear-fade',
                              durationSec: durSec,
                            },
                          })
                        }
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 space-y-2">
                      <span className="font-semibold text-[11px] text-[#FF8C5A]">
                        Video Transition In / Seam (50 Engines)
                      </span>
                      <TransitionPicker
                        kind="video"
                        value={selectedMediaClip.transitionIn?.type ?? 'cut'}
                        durationSec={selectedMediaClip.transitionIn?.durationSec ?? 0.4}
                        onChangeType={(t) =>
                          updateMediaClip(selectedMediaClip.id, {
                            transitionIn: {
                              type: t as SegmentTransitionType,
                              durationSec: selectedMediaClip.transitionIn?.durationSec ?? 0.4,
                            },
                          })
                        }
                        onChangeDuration={(durSec) =>
                          updateMediaClip(selectedMediaClip.id, {
                            transitionIn: {
                              type: selectedMediaClip.transitionIn?.type ?? 'crossfade',
                              durationSec: durSec,
                            },
                          })
                        }
                      />
                    </div>
                    <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 space-y-2">
                      <span className="font-semibold text-[11px] text-[#FF8C5A]">
                        Video Transition Out (Exit Animation)
                      </span>
                      <TransitionPicker
                        kind="video"
                        value={selectedMediaClip.transitionOut?.type ?? 'cut'}
                        durationSec={selectedMediaClip.transitionOut?.durationSec ?? 0.4}
                        onChangeType={(t) =>
                          updateMediaClip(selectedMediaClip.id, {
                            transitionOut: {
                              type: t as SegmentTransitionType,
                              durationSec: selectedMediaClip.transitionOut?.durationSec ?? 0.4,
                            },
                          })
                        }
                        onChangeDuration={(durSec) =>
                          updateMediaClip(selectedMediaClip.id, {
                            transitionOut: {
                              type: selectedMediaClip.transitionOut?.type ?? 'crossfade',
                              durationSec: durSec,
                            },
                          })
                        }
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })()
        ) : selectedVideoSegmentId ? (
          (() => {
            if (editorMode === 'reel' && activeReel) {
              const segIdx = activeReel.segments.findIndex(
                (s) => s.id === selectedVideoSegmentId,
              );
              const seg = segIdx >= 0 ? activeReel.segments[segIdx] : null;
              if (!seg) return null;
              return (
                <div className="space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#FF8C5A]">
                      Reel Beat #{segIdx + 1} ({seg.role.toUpperCase()})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        saveReelDraft({
                          ...activeReel,
                          segments: activeReel.segments.filter((s) => s.id !== seg.id),
                        });
                        setSelectedVideoSegmentId(null);
                      }}
                      className="p-1.5 rounded bg-rose-500/15 text-rose-300 hover:bg-rose-500/30"
                      aria-label="Delete beat"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="rounded-lg bg-[#0B0B0D] border border-white/10 p-2.5 text-[#E4E4E7]">
                    “{seg.quoteText}”
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#A1A1AA]">Start (s)</span>
                      <input
                        type="number"
                        step="0.1"
                        value={Number(seg.sourceStart.toFixed(2))}
                        onChange={(e) => {
                          const v = Math.max(0, Math.min(seg.sourceEnd - 0.5, Number(e.target.value)));
                          saveReelDraft({
                            ...activeReel,
                            segments: activeReel.segments.map((s) =>
                              s.id === seg.id ? { ...s, sourceStart: v } : s,
                            ),
                          });
                        }}
                        className="w-full rounded bg-[#0B0B0D] border border-white/15 px-2 py-1.5 font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#A1A1AA]">End (s)</span>
                      <input
                        type="number"
                        step="0.1"
                        value={Number(seg.sourceEnd.toFixed(2))}
                        onChange={(e) => {
                          const v = Math.max(seg.sourceStart + 0.5, Number(e.target.value));
                          saveReelDraft({
                            ...activeReel,
                            segments: activeReel.segments.map((s) =>
                              s.id === seg.id ? { ...s, sourceEnd: v } : s,
                            ),
                          });
                        }}
                        className="w-full rounded bg-[#0B0B0D] border border-white/15 px-2 py-1.5 font-mono"
                      />
                    </label>
                  </div>
                  {segIdx > 0 && (
                    <div className="space-y-2">
                      <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 space-y-1.5">
                        <span className="font-semibold text-[11px] text-[#FF8C5A]">
                          Video Transition In (50)
                        </span>
                        <TransitionPicker
                          kind="video"
                          value={seg.transitionIn?.type ?? 'cut'}
                          durationSec={seg.transitionIn?.durationSec ?? 0.35}
                          onChangeType={(t) =>
                            saveReelDraft({
                              ...activeReel,
                              segments: activeReel.segments.map((s) =>
                                s.id === seg.id
                                  ? {
                                      ...s,
                                      transitionIn: {
                                        type: t as SegmentTransitionType,
                                        durationSec: s.transitionIn?.durationSec ?? 0.35,
                                      },
                                    }
                                  : s,
                              ),
                            })
                          }
                          onChangeDuration={(durSec) =>
                            saveReelDraft({
                              ...activeReel,
                              segments: activeReel.segments.map((s) =>
                                s.id === seg.id
                                  ? {
                                      ...s,
                                      transitionIn: {
                                        type: s.transitionIn?.type ?? 'crossfade',
                                        durationSec: durSec,
                                      },
                                    }
                                  : s,
                              ),
                            })
                          }
                        />
                      </div>
                      <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 space-y-1.5">
                        <span className="font-semibold text-[11px] text-[#38BDF8]">
                          Audio Transition In (50)
                        </span>
                        <TransitionPicker
                          kind="audio"
                          value={seg.audioTransitionIn?.type ?? 'equal-power'}
                          durationSec={seg.audioTransitionIn?.durationSec ?? 0.16}
                          onChangeType={(t) =>
                            saveReelDraft({
                              ...activeReel,
                              segments: activeReel.segments.map((s) =>
                                s.id === seg.id
                                  ? {
                                      ...s,
                                      audioTransitionIn: {
                                        type: t as AudioTransitionType,
                                        durationSec: s.audioTransitionIn?.durationSec ?? 0.16,
                                      },
                                    }
                                  : s,
                              ),
                            })
                          }
                          onChangeDuration={(durSec) =>
                            saveReelDraft({
                              ...activeReel,
                              segments: activeReel.segments.map((s) =>
                                s.id === seg.id
                                  ? {
                                      ...s,
                                      audioTransitionIn: {
                                        type: s.audioTransitionIn?.type ?? 'equal-power',
                                        durationSec: durSec,
                                      },
                                    }
                                  : s,
                              ),
                            })
                          }
                        />
                      </div>
                    </div>
                  )}
                  <label className="block space-y-1">
                    <span className="text-[11px] text-[#A1A1AA]">Context Bridge Overlay</span>
                    <input
                      type="text"
                      value={seg.contextBridgeOverlay ?? ''}
                      onChange={(e) =>
                        saveReelDraft({
                          ...activeReel,
                          segments: activeReel.segments.map((s) =>
                            s.id === seg.id
                              ? { ...s, contextBridgeOverlay: e.target.value }
                              : s,
                          ),
                        })
                      }
                      className="w-full rounded bg-[#0B0B0D] border border-white/15 px-2 py-1.5"
                    />
                  </label>
                </div>
              );
            }

            const vIdx = sourceClips.findIndex((c) => c.id === selectedVideoSegmentId);
            const vSeg = vIdx >= 0 ? sourceClips[vIdx] : null;
            if (!vSeg) return null;
            return (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-emerald-300">
                    Video Segment #{vIdx + 1}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={vIdx === 0}
                      onClick={() => moveSourceVideoClip(vSeg.id, -1)}
                      className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30"
                    >
                      Move ←
                    </button>
                    <button
                      type="button"
                      disabled={vIdx === sourceClips.length - 1}
                      onClick={() => moveSourceVideoClip(vSeg.id, 1)}
                      className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30"
                    >
                      Move →
                    </button>
                    <button
                      type="button"
                      disabled={sourceClips.length <= 1}
                      onClick={() => {
                        deleteSourceVideoClip(vSeg.id);
                        setSelectedVideoSegmentId(null);
                      }}
                      className="p-1.5 rounded bg-rose-500/15 text-rose-300 hover:bg-rose-500/30 disabled:opacity-30"
                      aria-label="Delete video segment"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#A1A1AA]">Source In (s)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={Number(vSeg.start.toFixed(2))}
                      onChange={(e) =>
                        updateSourceVideoClip(vSeg.id, {
                          start: Math.max(0, Math.min(vSeg.end - 0.5, Number(e.target.value))),
                        })
                      }
                      className="w-full rounded bg-[#0B0B0D] border border-white/15 px-2 py-1.5 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#A1A1AA]">Source Out (s)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={Number(vSeg.end.toFixed(2))}
                      onChange={(e) =>
                        updateSourceVideoClip(vSeg.id, {
                          end: Math.max(vSeg.start + 0.5, Number(e.target.value)),
                        })
                      }
                      className="w-full rounded bg-[#0B0B0D] border border-white/15 px-2 py-1.5 font-mono"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => splitSourceVideoAt(playheadSec)}
                  className="w-full rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 py-1.5 font-medium"
                >
                  Split Segment at Playhead ({formatTimecode(playheadSec)})
                </button>
                {vIdx > 0 && (
                  <div className="space-y-2">
                    <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 space-y-1.5">
                      <span className="font-semibold text-[11px] text-[#FF8C5A]">
                        Video Transition In (50)
                      </span>
                      <TransitionPicker
                        kind="video"
                        value={vSeg.transitionIn?.type ?? 'cut'}
                        durationSec={vSeg.transitionIn?.durationSec ?? 0.35}
                        onChangeType={(t) =>
                          updateSourceVideoClip(vSeg.id, {
                            transitionIn: {
                              type: t as SegmentTransitionType,
                              durationSec: vSeg.transitionIn?.durationSec ?? 0.35,
                            },
                          })
                        }
                        onChangeDuration={(durSec) =>
                          updateSourceVideoClip(vSeg.id, {
                            transitionIn: {
                              type: vSeg.transitionIn?.type ?? 'crossfade',
                              durationSec: durSec,
                            },
                          })
                        }
                      />
                    </div>
                    <div className="rounded-xl bg-[#0B0B0D] border border-white/10 p-2.5 space-y-1.5">
                      <span className="font-semibold text-[11px] text-[#38BDF8]">
                        Audio Transition In (50)
                      </span>
                      <TransitionPicker
                        kind="audio"
                        value={vSeg.audioTransitionIn?.type ?? 'equal-power'}
                        durationSec={vSeg.audioTransitionIn?.durationSec ?? 0.16}
                        onChangeType={(t) =>
                          updateSourceVideoClip(vSeg.id, {
                            audioTransitionIn: {
                              type: t as AudioTransitionType,
                              durationSec: vSeg.audioTransitionIn?.durationSec ?? 0.16,
                            },
                          })
                        }
                        onChangeDuration={(durSec) =>
                          updateSourceVideoClip(vSeg.id, {
                            audioTransitionIn: {
                              type: vSeg.audioTransitionIn?.type ?? 'equal-power',
                              durationSec: durSec,
                            },
                          })
                        }
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })()
        ) : selectedCut ? (
          (() => {
            const cutDur = Math.max(0.1, selectedCut.end - selectedCut.start);
            const editedTotal = getEditedDuration(project.cuts, project.clipRange);
            const sw = selectedCut.startWord;
            const ew = selectedCut.endWord;
            const beforeCtx =
              sw !== undefined && project.words.length > 0
                ? project.words
                    .slice(Math.max(0, sw - 5), sw)
                    .map((w) => w.text)
                    .join(' ')
                : '';
            const afterCtx =
              ew !== undefined && project.words.length > 0
                ? project.words
                    .slice(ew + 1, Math.min(project.words.length, ew + 6))
                    .map((w) => w.text)
                    .join(' ')
                : '';
            const isApplied = selectedCut.applied;
            const isKept = !selectedCut.applied && selectedCut.status === 'rejected';

            return (
              <div className="space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-rose-300">
                      Dated Reference Cut
                    </h3>
                    <span
                      className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide ${
                        isApplied
                          ? 'bg-rose-500/35 text-rose-100 border border-rose-400/60'
                          : isKept
                            ? 'bg-teal-500/25 text-teal-100 border border-teal-400/50'
                            : 'bg-[#FF6B2B]/25 text-[#FFE8DB] border border-[#FF6B2B]/50'
                      }`}
                    >
                      {isApplied
                        ? `Cut Active (−${cutDur.toFixed(1)}s)`
                        : isKept
                          ? 'Keeping Audio'
                          : 'Pending Verdict'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        deleteCut(selectedCut.id);
                        setStatusMessage('Deleted cut from Cut List.');
                      }}
                      aria-label="Delete cut"
                      title="Delete cut permanently"
                      className="p-1.5 rounded-lg bg-rose-500/15 text-rose-300 hover:bg-rose-500/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="rounded-lg border border-white/10 bg-[#090a0f] p-2.5 leading-relaxed">
                  {beforeCtx && <span className="text-[#7c819a]">…{beforeCtx} </span>}
                  <mark
                    className={`px-1 py-0.5 rounded font-medium ${
                      isApplied
                        ? 'bg-rose-500/30 text-rose-200 line-through'
                        : 'bg-[#FF6B2B]/20 text-[#FFE8DB]'
                    }`}
                  >
                    “{selectedCut.words}”
                  </mark>
                  {afterCtx && <span className="text-[#7c819a]"> {afterCtx}…</span>}
                </div>

                {/* Timing & Trim Nudge */}
                <div className="rounded-lg border border-white/10 bg-[#090a0f] p-2.5 space-y-2">
                  <div className="flex items-center justify-between font-mono text-[11px]">
                    <span>
                      {formatTimecode(selectedCut.start, true)} –{' '}
                      {formatTimecode(selectedCut.end, true)}
                    </span>
                    <span className="text-[#FF6B2B]">
                      {cutDur.toFixed(1)}s • Out: {formatTimecode(editedTotal)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                    <div className="flex items-center justify-between rounded bg-white/5 px-2 py-1">
                      <span className="text-[#989ab0]">Start</span>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            updateCut(selectedCut.id, {
                              start: Math.max(0, Number((selectedCut.start - 0.3).toFixed(2))),
                            })
                          }
                          className="px-1.5 rounded bg-white/10 hover:bg-white/20"
                        >
                          −0.3s
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateCut(selectedCut.id, {
                              start: Math.min(
                                selectedCut.end - 0.2,
                                Number((selectedCut.start + 0.3).toFixed(2)),
                              ),
                            })
                          }
                          className="px-1.5 rounded bg-white/10 hover:bg-white/20"
                        >
                          +0.3s
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center justify-between rounded bg-white/5 px-2 py-1">
                      <span className="text-[#989ab0]">End</span>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            updateCut(selectedCut.id, {
                              end: Math.max(
                                selectedCut.start + 0.2,
                                Number((selectedCut.end - 0.3).toFixed(2)),
                              ),
                            })
                          }
                          className="px-1.5 rounded bg-white/10 hover:bg-white/20"
                        >
                          −0.3s
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateCut(selectedCut.id, {
                              end: Number((selectedCut.end + 0.3).toFixed(2)),
                            })
                          }
                          className="px-1.5 rounded bg-white/10 hover:bg-white/20"
                        >
                          +0.3s
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {(
                      [
                        ['contain', 'Expand to Sentence'],
                        ['prev', '+ Prev Sentence'],
                        ['next', '+ Next Sentence'],
                      ] as const
                    ).map(([dir, label]) => (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => {
                          const patch = expandCutSentenceBounds(
                            selectedCut,
                            project.words,
                            dir,
                            project.clipRange,
                          );
                          if (patch) {
                            updateCut(selectedCut.id, patch);
                            setStatusMessage(`Expanded cut to: “${patch.words}”`);
                          }
                        }}
                        className="flex-1 rounded border border-white/15 bg-white/5 hover:bg-white/15 px-1.5 py-1 text-[10px] font-medium text-[#d4d6e4]"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="text-[#b5b8cc]">
                  Category: <strong>{selectedCut.category}</strong> • Risk:{' '}
                  <strong>{selectedCut.risk}</strong>
                </p>
                <p className="text-[#989ab0]">{selectedCut.reason}</p>

                {/* Audition Seam / Original */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode('withCuts');
                      onSeek(Math.max(0, selectedCut.start - 2.2));
                      setIsPlaying(true);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 py-1.5 text-[11px] font-medium"
                  >
                    <Play className="w-3 h-3 text-[#FF6B2B]" aria-hidden="true" />
                    Hear Cut Seam
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode('original');
                      onSeek(Math.max(0, selectedCut.start - 1.5));
                      setIsPlaying(true);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 py-1.5 text-[11px] font-medium"
                  >
                    <Play className="w-3 h-3 text-teal-300" aria-hidden="true" />
                    Hear Original
                  </button>
                </div>

                {/* Primary Verdict Buttons */}
                <div className="flex gap-2">
                  <button
                    type="button"
                    aria-pressed={isApplied}
                    onClick={() => {
                      updateCut(selectedCut.id, { applied: true, status: 'accepted' });
                      setViewMode('withCuts');
                      onSeek(Math.max(0, selectedCut.start - 2));
                      setStatusMessage(
                        `Cut applied at ${formatTimecode(selectedCut.start)} (−${cutDur.toFixed(1)}s). Word crossed out in transcript & skipped in With Cuts preview.`,
                      );
                    }}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg py-2 font-semibold border transition-colors ${
                      isApplied
                        ? 'bg-rose-500 text-white border-rose-300 shadow-sm'
                        : 'bg-rose-500/20 border-rose-400/50 text-rose-100 hover:bg-rose-500/35'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    {isApplied ? 'Cut Applied' : 'Apply Cut'}
                  </button>
                  <button
                    type="button"
                    aria-pressed={isKept}
                    onClick={() => {
                      updateCut(selectedCut.id, { applied: false, status: 'rejected' });
                      setStatusMessage(
                        `Kept original audio at ${formatTimecode(selectedCut.start)}–${formatTimecode(selectedCut.end)}.`,
                      );
                    }}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg py-2 font-semibold border transition-colors ${
                      isKept
                        ? 'bg-teal-500/35 text-teal-50 border-teal-400'
                        : 'bg-white/10 border-white/15 text-[#d9dbe6] hover:bg-white/15'
                    }`}
                  >
                    {isKept ? '✓ Keeping Audio' : 'Keep Audio'}
                  </button>
                </div>

                {onReviewCuts && (
                  <button
                    type="button"
                    onClick={onReviewCuts}
                    className="w-full rounded-lg border border-white/10 bg-white/[0.03] hover:bg-white/10 py-1.5 text-[11px] text-[#FF6B2B]"
                  >
                    Open Full Cut Verdict List ({project.cuts.filter((c) => c.applied).length}/{project.cuts.length} applied)
                  </button>
                )}
              </div>
            );
          })()
        ) : (
          <div className="space-y-4 text-xs">
            {/* Start / End Candidates if present */}
            {project.startCandidate && (
              <div className="rounded-xl border border-teal-400/30 bg-teal-500/10 p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-teal-200">Suggested Start</span>
                  <span className="font-mono text-[11px]">
                    {formatTimecode(project.startCandidate.time)}
                  </span>
                </div>
                <p className="text-[#d9dbe6]">“{project.startCandidate.preview}”</p>
                <button
                  type="button"
                  onClick={() => {
                    setClipRange(project.startCandidate!.time, project.clipRange.end);
                    onSeek(project.startCandidate!.time);
                  }}
                  className="w-full rounded bg-teal-500/25 hover:bg-teal-500/35 py-1.5 font-semibold text-teal-100"
                >
                  Apply Start Point
                </button>
              </div>
            )}

            {project.endCandidates.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#989ab0]">
                  Top End Points ({formatTimecode(project.settings.endFinderWindow.start)}–{formatTimecode(project.settings.endFinderWindow.end)})
                </h3>
                {project.endCandidates.map((cand, idx) => (
                  <div
                    key={cand.wordIndex}
                    className="rounded-lg border border-white/10 bg-[#090a0f] p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#FF6B2B]">
                        #{idx + 1} • {formatTimecode(cand.time)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setClipRange(project.clipRange.start, cand.time);
                          onSeek(Math.max(0, cand.time - 5));
                        }}
                        className="text-[11px] text-teal-300 hover:underline"
                      >
                        Use End
                      </button>
                    </div>
                    <p className="text-[11px] text-[#989ab0]">{cand.reason}</p>
                    <p className="text-[11px] text-[#d9dbe6] italic">…{cand.preview}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
