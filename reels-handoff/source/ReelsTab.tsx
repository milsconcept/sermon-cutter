import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Clapperboard,
  Copy,
  Download,
  Film,
  Layers,
  Link2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AudioTransitionType,
  Project,
  ReelBeatRole,
  ReelDraft,
  ReelPillar,
  ReelSegment,
  SegmentTransitionType,
  TranscriptLine,
  WordToken,
} from '../types/project';
import { detectExportCapabilities } from '../export/capabilities';
import { buildReelTimelineMap, exportReelVideo } from '../export/reelExporter';
import { triggerFileDownload } from '../lib/dataExports';
import { loadMediaBlob } from '../lib/storage';
import { formatTimecode, parseTimecodeInput } from '../lib/timeMap';
import { computeReelTotalDuration, curateReels } from '../llm/reelCurator';
import { useResolvedMediaAssets } from '../render/mediaCache';
import { useProjectStore } from '../store/useProjectStore';
import { TransitionPicker } from './TransitionPicker';

const ROLE_LABELS: Record<ReelBeatRole, string> = {
  hook: 'HOOK',
  build: 'BUILD',
  climax: 'CLIMAX',
  atmosphere: 'ATMOSPHERE',
  'high-point': 'HIGH POINT',
  declaration: 'DECLARATION',
};

interface ReelsTabProps {
  onSeek: (sec: number) => void;
}

export function ReelsTab({ onSeek }: ReelsTabProps) {
  const project = useProjectStore((s) => s.project);
  const apiKeys = useProjectStore((s) => s.apiKeys);
  const aspectRatio = useProjectStore((s) => s.aspectRatio);
  const customAspectSize = useProjectStore((s) => s.customAspectSize);
  const mediaObjectUrls = useProjectStore((s) => s.mediaObjectUrls);
  const activeReelId = useProjectStore((s) => s.activeReelId);
  const setActiveReelId = useProjectStore((s) => s.setActiveReelId);
  const setEditorMode = useProjectStore((s) => s.setEditorMode);
  const saveReelDraft = useProjectStore((s) => s.saveReelDraft);
  const saveReelsAsSubprojects = useProjectStore((s) => s.saveReelsAsSubprojects);
  const openSubprojectTab = useProjectStore((s) => s.openSubprojectTab);
  const setStatusMessage = useProjectStore((s) => s.setStatusMessage);
  const mediaAssets = useResolvedMediaAssets(project, mediaObjectUrls);

  const [sourceKind, setSourceKind] = useState<'project' | 'youtube'>('project');
  const [ytUrl, setYtUrl] = useState('');
  const [ytFetchingTranscript, setYtFetchingTranscript] = useState(false);
  const [ytData, setYtData] = useState<{
    videoId: string;
    title: string;
    channel: string;
    durationSec: number;
    words: WordToken[];
    lines: TranscriptLine[];
  } | null>(null);
  const [ytAssembling, setYtAssembling] = useState(false);
  const [ytStreamedReel, setYtStreamedReel] = useState<{
    fileName: string;
    url: string;
    sizeBytes: number;
  } | null>(null);

  const [sourceScope, setSourceScope] = useState<'range' | 'full' | 'custom'>('range');
  const [customStart, setCustomStart] = useState('00:00');
  const [customEnd, setCustomEnd] = useState('02:00');
  const [pillar, setPillar] = useState<ReelPillar>('sermon');
  const [maxDurationSec, setMaxDurationSec] = useState<60 | 75 | 90>(90);
  const [allowReorder, setAllowReorder] = useState(true);

  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const drafts = project.reelDrafts ?? [];
  const activeReel =
    drafts.find((r) => r.id === activeReelId) ?? drafts[0] ?? null;

  const effectiveProject = useMemo<Project>(() => {
    if (sourceKind === 'youtube' && ytData) {
      return {
        ...project,
        name: ytData.title,
        meta: {
          ...project.meta,
          title: ytData.title,
          speakerName: project.meta.speakerName || ytData.channel,
        },
        audio: {
          ...project.audio,
          duration: ytData.durationSec,
          blobRef: null,
        },
        words: ytData.words,
        lines: ytData.lines,
        clipRange: { start: 0, end: ytData.durationSec },
      };
    }
    return project;
  }, [sourceKind, ytData, project]);

  const activeMap = useMemo(
    () => buildReelTimelineMap(activeReel?.segments ?? []),
    [activeReel],
  );

  const updateActiveReel = (updater: (r: ReelDraft) => ReelDraft) => {
    if (!activeReel) return;
    const next = updater(activeReel);
    const recomputed: ReelDraft = {
      ...next,
      totalDurationSec: computeReelTotalDuration(next.segments),
    };
    saveReelDraft(recomputed);
    setYtStreamedReel(null);
  };

  const resolveSourceWindow = (): { start: number; end: number } => {
    const maxSec = Math.max(
      effectiveProject.audio.duration || 0,
      effectiveProject.words.at(-1)?.end ?? 0,
      effectiveProject.clipRange.end,
      30,
    );
    if (sourceScope === 'full') return { start: 0, end: maxSec };
    if (sourceScope === 'custom') {
      const s = parseTimecodeInput(customStart) ?? 0;
      const e = parseTimecodeInput(customEnd) ?? Math.min(maxSec, s + 120);
      return { start: Math.max(0, s), end: Math.max(s + 5, Math.min(maxSec, e)) };
    }
    return {
      start: Math.max(0, effectiveProject.clipRange.start),
      end: Math.max(effectiveProject.clipRange.start + 5, effectiveProject.clipRange.end),
    };
  };

  const handleFetchYoutubeTranscript = async () => {
    const trimmed = ytUrl.trim();
    if (!trimmed) {
      setErrorMsg('Paste a YouTube video link first.');
      return;
    }
    setErrorMsg(null);
    setYtStreamedReel(null);
    setYtFetchingTranscript(true);
    setStatusNote('Extracting full YouTube transcript (no video downloaded)…');

    try {
      const res = await fetch('/api/youtube/transcript', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      });
      const data = (await res.json()) as {
        error?: string;
        videoId?: string;
        title?: string;
        channel?: string;
        durationSec?: number;
        words?: WordToken[];
        lines?: TranscriptLine[];
      };
      if (!res.ok) {
        throw new Error(data.error || `Failed (${res.status}) to extract YouTube transcript.`);
      }
      setYtData({
        videoId: data.videoId || 'yt',
        title: data.title || 'YouTube Sermon',
        channel: data.channel || 'YouTube',
        durationSec: data.durationSec || data.words?.at(-1)?.end || 0,
        words: data.words || [],
        lines: data.lines || [],
      });
      setSourceScope('full');
      setStatusNote(
        `Extracted ${(data.words?.length ?? 0).toLocaleString()} words (${formatTimecode(data.durationSec ?? 0)}).`,
      );
    } catch (err) {
      setErrorMsg((err as Error).message || 'Could not extract YouTube transcript.');
    } finally {
      setYtFetchingTranscript(false);
    }
  };

  const handleGenerate = async () => {
    if (effectiveProject.words.length === 0) {
      setErrorMsg(
        sourceKind === 'youtube'
          ? 'Extract the YouTube transcript first.'
          : 'Load a word-level transcript first via Import.',
      );
      return;
    }
    setErrorMsg(null);
    setYtStreamedReel(null);
    setBusy(true);
    const { start, end } = resolveSourceWindow();
    const provider = project.settings.llmProvider;
    const key = provider === 'gemini' ? apiKeys.geminiKey : apiKeys.claudeKey;

    try {
      const res = await curateReels({
        project: effectiveProject,
        sourceStart: start,
        sourceEnd: end,
        pillar,
        maxDurationSec,
        allowReorder,
        apiKey: key,
        onStatus: setStatusNote,
      });
      // Inject crisp default transitions between reordered beats & tag YouTube URL if used
      const enriched = res.reels.map((r) => ({
        ...r,
        showCta: true,
        showContextBridge: true,
        youtubeSourceUrl: sourceKind === 'youtube' ? ytUrl.trim() : undefined,
        segments: r.segments.map((s, idx) => ({
          ...s,
          transitionIn:
            idx > 0
              ? s.transitionIn ?? { type: 'crossfade' as const, durationSec: 0.3 }
              : undefined,
        })),
      }));
      const savedSubs = saveReelsAsSubprojects(enriched);
      if (enriched[0]) {
        setActiveReelId(enriched[0].id);
      }
      setStatusNote(
        `Saved ${savedSubs.length} Reel Subproject(s) to Media Library — drag onto any Timeline track or open a Subproject tab (${
          res.mode === 'deterministic' ? 'Offline Smart Matrix' : res.mode.toUpperCase()
        }).`,
      );
    } catch (err) {
      setErrorMsg((err as Error).message || 'Reel generation failed.');
    } finally {
      setBusy(false);
    }
  };

  const moveSegment = (idx: number, dir: -1 | 1) => {
    if (!activeReel) return;
    const target = idx + dir;
    if (target < 0 || target >= activeReel.segments.length) return;
    updateActiveReel((r) => {
      const nextSegs = [...r.segments];
      const [item] = nextSegs.splice(idx, 1);
      nextSegs.splice(target, 0, item);
      return { ...r, segments: nextSegs };
    });
  };

  const updateSegment = (segId: string, patch: Partial<ReelSegment>) => {
    updateActiveReel((r) => ({
      ...r,
      segments: r.segments.map((s) => (s.id === segId ? { ...s, ...patch } : s)),
    }));
  };

  const deleteSegment = (segId: string) => {
    updateActiveReel((r) => ({
      ...r,
      segments: r.segments.filter((s) => s.id !== segId),
    }));
  };

  const handleStreamYoutubeReel = async () => {
    if (!activeReel || activeReel.segments.length === 0) return;
    const targetUrl = (ytUrl || activeReel.youtubeSourceUrl || '').trim();
    if (!targetUrl) {
      setErrorMsg('YouTube link missing.');
      return;
    }
    setErrorMsg(null);
    setYtAssembling(true);
    setStatusNote(
      `Streaming ${activeReel.segments.length} selected section(s) only from YouTube…`,
    );

    try {
      const res = await fetch('/api/youtube/assemble-reel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: targetUrl,
          aspectRatio,
          title: activeReel.title,
          segments: activeReel.segments.map((s) => ({
            start: s.sourceStart,
            end: s.sourceEnd,
          })),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        fileName?: string;
        url?: string;
        sizeBytes?: number;
      };
      if (!res.ok || !data.url) {
        throw new Error(data.error || `Failed (${res.status}) to assemble YouTube Reel.`);
      }
      const assembled = {
        fileName: data.fileName || 'youtube-reel.mp4',
        url: data.url,
        sizeBytes: data.sizeBytes || 0,
      };
      setYtStreamedReel(assembled);
      const link = document.createElement('a');
      link.href = assembled.url;
      link.download = assembled.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setStatusNote(
        `Downloaded ${assembled.fileName} (${(assembled.sizeBytes / (1024 * 1024)).toFixed(1)} MB).`,
      );
    } catch (err) {
      setErrorMsg((err as Error).message || 'YouTube streaming failed.');
    } finally {
      setYtAssembling(false);
    }
  };

  const handleExportReel = async (transparentOnly: boolean) => {
    if (!activeReel || activeReel.segments.length === 0) return;
    setExporting(true);
    setErrorMsg(null);
    try {
      const caps = await detectExportCapabilities();
      const audioRec =
        sourceKind === 'project' && project.audio.blobRef
          ? await loadMediaBlob(project.audio.blobRef)
          : undefined;
      const preset = aspectRatio === '9:16' ? 'vertical' : '1080p';
      const out = await exportReelVideo({
        project: effectiveProject,
        reel: activeReel,
        audioBlob: audioRec?.blob ?? null,
        mediaAssets,
        resolution: preset,
        fps: 30,
        aspectRatio,
        customAspectSize,
        transparentOnly,
        h264Codec: caps.h264Codec,
        onProgress: (info) => setExportProgress(info.progress),
      });
      const slug = activeReel.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      triggerFileDownload(
        out.blob,
        `${slug || 'reel'}${transparentOnly ? '-transparent' : ''}.${out.extension}`,
        out.extension === 'mp4' ? 'video/mp4' : 'video/webm',
      );
      setStatusNote(
        transparentOnly
          ? `Exported transparent Reel (${out.extension.toUpperCase()}).`
          : `Exported Reel (${out.extension.toUpperCase()}).`,
      );
    } catch (err) {
      setErrorMsg(`Reel export failed: ${(err as Error).message}`);
    } finally {
      setExporting(false);
      setExportProgress(null);
    }
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Unified Header Pill */}
      <div className="rounded-xl bg-[#0B0B0D] border border-white/[0.06] p-2.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-[#F4F4F5] inline-flex items-center gap-1.5">
            <Clapperboard className="w-3.5 h-3.5 text-[#FF6B2B]" aria-hidden="true" />
            Reels Sequencer
          </span>
          <div className="inline-flex rounded-full bg-[#131316] border border-white/[0.07] p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => setSourceKind('project')}
              className={`px-2 py-0.5 rounded-full font-medium ${
                sourceKind === 'project' ? 'bg-white text-[#09090B]' : 'text-[#A1A1AA]'
              }`}
            >
              Project
            </button>
            <button
              type="button"
              onClick={() => setSourceKind('youtube')}
              className={`px-2 py-0.5 rounded-full font-medium inline-flex items-center gap-1 ${
                sourceKind === 'youtube' ? 'bg-white text-[#09090B]' : 'text-[#A1A1AA]'
              }`}
            >
              <Link2 className="w-2.5 h-2.5" aria-hidden="true" />
              YouTube
            </button>
          </div>
        </div>

        {sourceKind === 'youtube' && (
          <div className="space-y-1.5">
            <div className="flex gap-1.5">
              <input
                type="url"
                value={ytUrl}
                onChange={(e) => setYtUrl(e.target.value)}
                placeholder="https://youtube.com/watch?v=..."
                aria-label="YouTube video link"
                className="flex-1 min-w-0 rounded-lg bg-[#16161A] border border-white/10 px-2.5 py-1.5 text-[11px]"
              />
              <button
                type="button"
                disabled={ytFetchingTranscript || !ytUrl.trim()}
                onClick={() => void handleFetchYoutubeTranscript()}
                className="shrink-0 rounded-lg bg-[#1F1F24] hover:bg-[#27272D] border border-white/10 px-2.5 py-1.5 text-[11px] font-medium disabled:opacity-40"
              >
                {ytFetchingTranscript ? '…' : 'Extract'}
              </button>
            </div>
            {ytData && (
              <p className="text-[10px] text-[#38BDF8] truncate">
                {ytData.words.length.toLocaleString()} words • {formatTimecode(ytData.durationSec)} ({ytData.title})
              </p>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[10px] text-[#71717A]">Scope</span>
            <select
              value={sourceScope}
              onChange={(e) => setSourceScope(e.target.value as 'range' | 'full' | 'custom')}
              className="w-full rounded-lg bg-[#16161A] border border-white/10 px-2 py-1 text-[11px]"
            >
              {sourceKind === 'project' && <option value="range">Clip Range</option>}
              <option value="full">Full Transcript</option>
              <option value="custom">Custom Time</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[10px] text-[#71717A]">Pillar</span>
            <select
              value={pillar}
              onChange={(e) => setPillar(e.target.value as ReelPillar)}
              className="w-full rounded-lg bg-[#16161A] border border-white/10 px-2 py-1 text-[11px]"
            >
              <option value="sermon">Sermon Hook</option>
              <option value="testimony">Testimony</option>
              <option value="worship">Worship</option>
              <option value="prayer">Prayer</option>
            </select>
          </label>
        </div>

        {sourceScope === 'custom' && (
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              placeholder="00:00"
              className="rounded-lg bg-[#16161A] border border-white/10 px-2 py-1 font-mono text-[11px]"
            />
            <input
              type="text"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              placeholder="02:00"
              className="rounded-lg bg-[#16161A] border border-white/10 px-2 py-1 font-mono text-[11px]"
            />
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <select
            value={maxDurationSec}
            onChange={(e) => setMaxDurationSec(Number(e.target.value) as 60 | 75 | 90)}
            className="rounded-lg bg-[#16161A] border border-white/10 px-2 py-1 text-[11px]"
          >
            <option value={90}>Max 1:30</option>
            <option value={75}>Max 1:15</option>
            <option value={60}>Max 1:00</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#D4D4D8] cursor-pointer">
            <input
              type="checkbox"
              checked={allowReorder}
              onChange={(e) => setAllowReorder(e.target.checked)}
              className="accent-[#FF6B2B]"
            />
            Pull hook first
          </label>
        </div>

        <button
          type="button"
          disabled={busy || effectiveProject.words.length === 0}
          onClick={() => void handleGenerate()}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-[#FF6B2B] text-[#09090B] hover:bg-[#FF8C5A] py-1.5 font-semibold disabled:opacity-40 transition-colors"
        >
          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
          {busy ? 'Curating Viral Beats…' : 'Generate & Save Subprojects to Media'}
        </button>
      </div>

      {errorMsg && (
        <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
          {errorMsg}
        </p>
      )}
      {statusNote && !errorMsg && (
        <p role="status" className="text-[11px] text-[#FF8C5A]">
          {statusNote}
        </p>
      )}

      {activeReel && (
        <div className="space-y-3">
          {/* Option Switcher + Subproject Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {drafts.map((d, idx) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    setActiveReelId(d.id);
                    setYtStreamedReel(null);
                    onSeek(0);
                  }}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                    d.id === activeReel.id
                      ? 'bg-white text-[#09090B] border-white font-semibold'
                      : 'bg-[#1B1B1F] text-[#A1A1AA] border-white/10 hover:text-white'
                  }`}
                >
                  Option {idx + 1} ({formatTimecode(d.totalDurationSec)})
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const [saved] = saveReelsAsSubprojects([activeReel]);
                  setStatusNote(`Saved "${activeReel.title}" to Media Library — drag onto Timeline.`);
                  if (saved) {
                    setStatusMessage(`Saved Subproject "${saved.name}" to Media Library.`);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/40 text-emerald-100 px-2.5 py-1 text-[11px] font-semibold"
                title="Save updated Reel Subproject into Media Library so you can drag & cut it on any Timeline track"
              >
                <Layers className="w-3 h-3" aria-hidden="true" />
                Save to Media
              </button>
              <button
                type="button"
                onClick={() => {
                  const [saved] = saveReelsAsSubprojects([activeReel]);
                  if (saved) openSubprojectTab(saved.id);
                }}
                className="inline-flex items-center gap-1 rounded-full bg-white/10 hover:bg-white/20 text-[#E4E4E7] px-2.5 py-1 text-[11px] font-medium"
                title="Open this Reel as a clickable Subproject tab beside Main Timeline"
              >
                <Clapperboard className="w-3 h-3 text-[#FF8C5A]" aria-hidden="true" />
                Open Subproject Tab
              </button>
            </div>
          </div>

          {/* Reel Title + CTA & Bridge Toggles */}
          <div className="rounded-xl bg-[#0B0B0D] border border-white/[0.06] p-2.5 space-y-2">
            <input
              type="text"
              value={activeReel.title}
              aria-label="Reel title"
              onChange={(e) => updateActiveReel((r) => ({ ...r, title: e.target.value }))}
              className="w-full rounded-lg bg-[#16161A] border border-white/10 px-2.5 py-1.5 text-[11px] font-medium"
            />
            <input
              type="text"
              value={activeReel.ctaOverlay ?? ''}
              aria-label="Full sermon CTA pill text"
              placeholder="CTA pill text..."
              onChange={(e) =>
                updateActiveReel((r) => ({ ...r, ctaOverlay: e.target.value }))
              }
              className="w-full rounded-lg bg-[#16161A] border border-white/10 px-2.5 py-1.5 text-[11px]"
            />
            <div className="flex items-center gap-3 text-[11px] pt-0.5">
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#D4D4D8]">
                <input
                  type="checkbox"
                  checked={activeReel.showCta !== false}
                  onChange={(e) =>
                    updateActiveReel((r) => ({ ...r, showCta: e.target.checked }))
                  }
                  className="accent-[#FF6B2B]"
                />
                Show CTA Pill
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#D4D4D8]">
                <input
                  type="checkbox"
                  checked={activeReel.showContextBridge !== false}
                  onChange={(e) =>
                    updateActiveReel((r) => ({
                      ...r,
                      showContextBridge: e.target.checked,
                    }))
                  }
                  className="accent-[#FF6B2B]"
                />
                Context Bridge Tags
              </label>
            </div>
          </div>

          {/* Storyboard Beats with Transitions */}
          <div className="space-y-2">
            {activeReel.segments.map((seg, idx) => {
              const dur = Math.max(0.2, seg.sourceEnd - seg.sourceStart);
              return (
                <div
                  key={seg.id}
                  className="rounded-xl border border-white/[0.07] bg-[#1B1B1F]/70 p-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditorMode('reel');
                        const mapped = activeMap.mapped[idx];
                        onSeek(mapped ? mapped.reelStart : 0);
                      }}
                      className="text-left min-w-0 flex-1"
                    >
                      <span className="inline-block font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FF6B2B] text-[#09090B] mr-1.5">
                        #{idx + 1} {ROLE_LABELS[seg.role]}
                      </span>
                      <span className="font-mono text-[10px] text-[#A1A1AA]">
                        {formatTimecode(seg.sourceStart, true)}–{formatTimecode(seg.sourceEnd, true)} ({dur.toFixed(1)}s)
                      </span>
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveSegment(idx, -1)}
                        aria-label="Move beat up"
                        className="p-1 rounded hover:bg-white/10 disabled:opacity-30"
                      >
                        <ArrowUp className="w-3 h-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === activeReel.segments.length - 1}
                        onClick={() => moveSegment(idx, 1)}
                        aria-label="Move beat down"
                        className="p-1 rounded hover:bg-white/10 disabled:opacity-30"
                      >
                        <ArrowDown className="w-3 h-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteSegment(seg.id)}
                        aria-label="Remove beat"
                        className="p-1 rounded text-rose-400 hover:bg-rose-500/20"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#E4E4E7] leading-snug">“{seg.quoteText}”</p>
                  {idx > 0 && (
                    <div className="space-y-2 pt-1 border-t border-white/[0.06]">
                      <div>
                        <span className="block text-[10px] font-medium text-[#A1A1AA] mb-1">
                          Video Transition In
                        </span>
                        <TransitionPicker
                          kind="video"
                          value={seg.transitionIn?.type ?? 'cut'}
                          durationSec={seg.transitionIn?.durationSec ?? 0.35}
                          onChangeType={(t) =>
                            updateSegment(seg.id, {
                              transitionIn: {
                                type: t as SegmentTransitionType,
                                durationSec: seg.transitionIn?.durationSec ?? 0.35,
                              },
                            })
                          }
                          onChangeDuration={(durSec) =>
                            updateSegment(seg.id, {
                              transitionIn: {
                                type: seg.transitionIn?.type ?? 'crossfade',
                                durationSec: durSec,
                              },
                            })
                          }
                        />
                      </div>
                      <div>
                        <span className="block text-[10px] font-medium text-[#A1A1AA] mb-1">
                          Audio Transition In
                        </span>
                        <TransitionPicker
                          kind="audio"
                          value={seg.audioTransitionIn?.type ?? 'equal-power'}
                          durationSec={seg.audioTransitionIn?.durationSec ?? 0.16}
                          onChangeType={(t) =>
                            updateSegment(seg.id, {
                              audioTransitionIn: {
                                type: t as AudioTransitionType,
                                durationSec: seg.audioTransitionIn?.durationSec ?? 0.16,
                              },
                            })
                          }
                          onChangeDuration={(durSec) =>
                            updateSegment(seg.id, {
                              audioTransitionIn: {
                                type: seg.audioTransitionIn?.type ?? 'equal-power',
                                durationSec: durSec,
                              },
                            })
                          }
                        />
                      </div>
                    </div>
                  )}
                  <input
                    type="text"
                    value={seg.contextBridgeOverlay ?? ''}
                    placeholder="Context bridge OST..."
                    onChange={(e) =>
                      updateSegment(seg.id, { contextBridgeOverlay: e.target.value })
                    }
                    className="w-full rounded bg-[#0B0B0D] border border-white/10 px-2 py-1 text-[10px]"
                  />
                </div>
              );
            })}
          </div>

          {exportProgress !== null && (
            <progress className="w-full h-1.5" value={Math.round(exportProgress * 100)} max={100} />
          )}

          {/* Export / YouTube Stream Controls */}
          <div className="space-y-1.5 pt-1">
            {(sourceKind === 'youtube' || activeReel.youtubeSourceUrl) && (
              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={ytAssembling}
                  onClick={() => void handleStreamYoutubeReel()}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-white text-[#09090B] hover:bg-[#E4E4E7] py-1.5 font-semibold disabled:opacity-40"
                >
                  <Film className="w-3.5 h-3.5" aria-hidden="true" />
                  {ytAssembling ? 'Streaming Selected Sections…' : 'Stream & Download YouTube MP4'}
                </button>
                {ytStreamedReel && (
                  <a
                    href={ytStreamedReel.url}
                    download={ytStreamedReel.fileName}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 py-1.5 text-[11px] font-medium"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Save {ytStreamedReel.fileName}
                  </a>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={exporting || activeMap.totalDuration <= 0.2}
                onClick={() => void handleExportReel(false)}
                className="inline-flex items-center justify-center gap-1 rounded-full bg-[#FF6B2B] text-[#09090B] hover:bg-[#FF8C5A] py-1.5 font-semibold disabled:opacity-40"
              >
                <Download className="w-3 h-3" aria-hidden="true" />
                Export Reel
              </button>
              <button
                type="button"
                disabled={exporting || activeMap.totalDuration <= 0.2}
                onClick={() => void handleExportReel(true)}
                className="inline-flex items-center justify-center gap-1 rounded-full border border-white/10 bg-[#1B1B1F] hover:bg-[#27272D] py-1.5 font-medium disabled:opacity-40"
              >
                <Layers className="w-3 h-3 text-[#38BDF8]" aria-hidden="true" />
                Overlays
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(
                  `${activeReel.title}\n\n${activeReel.caption}`,
                );
                setStatusMessage('Copied Reel title & caption.');
              }}
              className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-white/[0.07] bg-[#0B0B0D] hover:bg-[#1B1B1F] py-1 text-[10px] text-[#A1A1AA]"
            >
              <Copy className="w-3 h-3" aria-hidden="true" />
              Copy Social Caption
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
