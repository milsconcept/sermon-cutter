import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, FileSpreadsheet, Film, Gauge, Layers, Music, X } from 'lucide-react';
import type { TrackType } from '../types/project';
import { useDialogLightDismiss } from '../hooks/useDialogLightDismiss';
import {
  exportBrollShotListCsv,
  exportCutListCsv,
  exportProjectJson,
  exportPunchlineCsv,
  exportRetimedSrt,
  exportScriptureCsv,
  triggerFileDownload,
} from '../lib/dataExports';
import { loadMediaBlob } from '../lib/storage';
import { formatTimecode, getEditedDuration } from '../lib/timeMap';
import { useResolvedMediaAssets } from '../render/mediaCache';
import { useProjectStore } from '../store/useProjectStore';
import { detectExportCapabilities, type ExportCapabilities } from '../export/capabilities';
import { exportFallbackWebm } from '../export/fallbackExporter';
import { exportOverlayTrackOnly, type TransparencyExportFormat } from '../export/overlayExporter';
import { exportProjectMp4, resolveExportDimensions } from '../export/mp4Exporter';
import {
  EXPORT_FRAME_RATES,
  EXPORT_QUALITIES,
  EXPORT_RESOLUTIONS,
  audioBitrateFor,
  loadExportPrefs,
  saveExportPrefs,
  videoBitrateFor,
  type ExportQuality,
  type ExportResolutionPreset,
} from '../export/exportSettings';
import { exportReelVideo } from '../export/reelExporter';
import type { ExportProgressInfo } from '../export/progress';
import {
  AUDIO_EXPORT_FORMATS,
  estimateAudioExportBytes,
  exportProjectAudio,
  type AudioExportFormat,
} from '../export/audioExporter';
import { clampOutputSpeed } from '../export/timeStretch';
import { planEditedTimeline } from '../export/editedAudio';

const SPEED_OPTIONS = [0.75, 0.9, 1, 1.1, 1.15, 1.2, 1.25, 1.5, 1.75, 2];
const AUDIO_PREFS_KEY = 'sermon-cutter.audioExport';

function loadAudioPrefs(): { format: AudioExportFormat; quality: string } {
  try {
    const raw = JSON.parse(localStorage.getItem(AUDIO_PREFS_KEY) ?? 'null') as { format?: string; quality?: string } | null;
    const fmt = AUDIO_EXPORT_FORMATS.find((f) => f.id === raw?.format) ?? AUDIO_EXPORT_FORMATS[0];
    const quality = fmt.qualities.some((q) => q.id === raw?.quality) ? raw!.quality! : fmt.defaultQuality;
    return { format: fmt.id, quality };
  } catch {
    return { format: AUDIO_EXPORT_FORMATS[0].id, quality: AUDIO_EXPORT_FORMATS[0].defaultQuality };
  }
}

function formatBytes(bytes: number): string {
  const mb = bytes / 1_000_000;
  return mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`;
}

interface ExportDialogProps {
  open: boolean;
  onClose: () => void;
}

function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const STAGE_LABEL: Record<NonNullable<ExportProgressInfo['stage']>, string> = {
  preparing: 'Preparing audio and media…',
  audio: 'Encoding audio…',
  frames: 'Rendering video…',
  finishing: 'Finishing the file…',
};

/** Live export status shown right under the button that started it. */
function ExportProgress({ info, startedAt, now }: { info: ExportProgressInfo; startedAt: number; now: number }) {
  const stage = info.stage ?? 'frames';
  const determinate = stage === 'audio' || stage === 'frames';
  const pct = Math.round(Math.min(1, Math.max(0, info.progress)) * 100);
  return (
    <div role="status" aria-live="polite" className="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-[11px]">
        <span className="font-semibold text-[#f4f2eb]">
          {STAGE_LABEL[stage]}
          {determinate && ` ${pct}%`}
        </span>
        <span className="font-mono text-[#989ab0]">
          {stage === 'frames' && info.totalFrames > 0 && `Frame ${info.frame.toLocaleString()} / ${info.totalFrames.toLocaleString()} · `}
          {stage === 'frames' && info.etaSec !== undefined && info.frame > 30 && `about ${formatClock(info.etaSec)} left · `}
          elapsed {formatClock((now - startedAt) / 1000)}
        </span>
      </div>
      {determinate ? (
        <progress aria-label="Export progress" className="w-full h-2" value={pct} max={100} />
      ) : (
        <progress aria-label="Export progress" className="w-full h-2" />
      )}
      <p className="text-[10px] text-[#989ab0]">Keep this window open until the download starts.</p>
    </div>
  );
}

export function ExportDialog({ open, onClose }: ExportDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const project = useProjectStore((s) => s.project);
  const aspectRatio = useProjectStore((s) => s.aspectRatio);
  const customAspectSize = useProjectStore((s) => s.customAspectSize);
  const editorMode = useProjectStore((s) => s.editorMode);
  const activeReelId = useProjectStore((s) => s.activeReelId);
  const mediaObjectUrls = useProjectStore((s) => s.mediaObjectUrls);
  const mediaAssets = useResolvedMediaAssets(project, mediaObjectUrls);
  const activeReel =
    editorMode === 'reel'
      ? (project.reelDrafts?.find((r) => r.id === activeReelId) ??
        project.reelDrafts?.[0] ??
        null)
      : null;

  const [caps, setCaps] = useState<ExportCapabilities | null>(null);
  const [resolution, setResolutionRaw] = useState<ExportResolutionPreset>(
    () => loadExportPrefs().resolution,
  );
  const [fps, setFpsRaw] = useState<number>(() => loadExportPrefs().fps);
  const [quality, setQualityRaw] = useState<ExportQuality>(() => loadExportPrefs().quality);
  const setResolution = (v: ExportResolutionPreset) => {
    setResolutionRaw(v);
    saveExportPrefs({ resolution: v });
  };
  const setFps = (v: number) => {
    setFpsRaw(v);
    saveExportPrefs({ fps: v });
  };
  const setQuality = (v: ExportQuality) => {
    setQualityRaw(v);
    saveExportPrefs({ quality: v });
  };
  const [overlayTrack, setOverlayTrack] = useState<TrackType | 'all'>('all');
  const [transparencyFormat, setTransparencyFormat] =
    useState<TransparencyExportFormat>('alpha-webm');
  const [includeAudioInTransparent, setIncludeAudioInTransparent] = useState(true);
  const [includeBrollInTransparent, setIncludeBrollInTransparent] = useState(false);
  const updateSettings = useProjectStore((s) => s.updateSettings);
  const speed = clampOutputSpeed(project.settings.outputSpeed ?? 1);
  const [audioFormat, setAudioFormatRaw] = useState<AudioExportFormat>(() => loadAudioPrefs().format);
  const [audioQuality, setAudioQualityRaw] = useState<string>(() => loadAudioPrefs().quality);
  const audioFormatInfo = AUDIO_EXPORT_FORMATS.find((f) => f.id === audioFormat) ?? AUDIO_EXPORT_FORMATS[0];
  const saveAudioPrefs = (format: AudioExportFormat, quality: string) => {
    try {
      localStorage.setItem(AUDIO_PREFS_KEY, JSON.stringify({ format, quality }));
    } catch {
      // Private mode etc.: just don't remember it
    }
  };
  const setAudioFormat = (f: AudioExportFormat) => {
    const info = AUDIO_EXPORT_FORMATS.find((x) => x.id === f) ?? AUDIO_EXPORT_FORMATS[0];
    const q = info.qualities.some((x) => x.id === audioQuality) ? audioQuality : info.defaultQuality;
    setAudioFormatRaw(f);
    setAudioQualityRaw(q);
    saveAudioPrefs(f, q);
  };
  const setAudioQuality = (q: string) => {
    setAudioQualityRaw(q);
    saveAudioPrefs(audioFormat, q);
  };
  const [exportingSection, setExportingSection] = useState<'main' | 'overlay' | 'audio' | null>(null);
  const exporting = exportingSection !== null;
  const [progressInfo, setProgressInfoRaw] = useState<ExportProgressInfo | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  // Exporters that only report frames: treat the last frame as "finishing"
  const setProgressInfo = (info: ExportProgressInfo) =>
    setProgressInfoRaw(info.stage ? info : { ...info, stage: info.progress >= 1 ? 'finishing' : 'frames' });

  const beginExport = (section: 'main' | 'overlay' | 'audio') => {
    setExportMsg(null);
    setExportingSection(section);
    setStartedAt(Date.now());
    setNow(Date.now());
    setProgressInfoRaw({ stage: 'preparing', progress: 0, frame: 0, totalFrames: 0 });
  };

  const endExport = () => {
    setExportingSection(null);
    setProgressInfoRaw(null);
  };

  useEffect(() => {
    void detectExportCapabilities().then(setCaps);
  }, []);

  // Tick the elapsed clock while exporting
  useEffect(() => {
    if (!exporting) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [exporting]);

  useDialogLightDismiss(dialogRef, open, onClose);

  const slug = (project.meta.title || project.name || 'sermon')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const handleMainExport = async () => {
    beginExport('main');
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const audioRec = project.audio.blobRef
        ? await loadMediaBlob(project.audio.blobRef)
        : undefined;
      const audioBlob = audioRec?.blob ?? null;

      if (activeReel && activeReel.segments.length > 0) {
        const out = await exportReelVideo({
          project,
          reel: activeReel,
          audioBlob,
          mediaAssets,
          resolution,
          fps,
          quality,
          aspectRatio,
          customAspectSize,
          transparentOnly: false,
          h264Codec: caps?.h264Codec ?? null,
          signal: controller.signal,
          onProgress: setProgressInfo,
        });
        triggerFileDownload(
          out.blob,
          `${slug}-reel.${out.extension}`,
          out.extension === 'mp4' ? 'video/mp4' : 'video/webm',
        );
        setExportMsg(`Reel ${out.extension.toUpperCase()} export downloaded!`);
      } else if (caps?.webCodecsMp4Supported && caps.h264Codec) {
        const blob = await exportProjectMp4({
          project,
          audioBlob,
          mediaAssets,
          resolution,
          fps,
          quality,
          h264Codec: caps.h264Codec,
          aspectRatio,
          customAspectSize,
          signal: controller.signal,
          onProgress: setProgressInfo,
        });
        triggerFileDownload(blob, `${slug}-${resolution}.mp4`, 'video/mp4');
        setExportMsg('MP4 export downloaded!');
      } else {
        const blob = await exportFallbackWebm({
          project,
          audioBlob,
          mediaAssets,
          resolution,
          fps,
          quality,
          aspectRatio,
          customAspectSize,
          signal: controller.signal,
          onProgress: setProgressInfo,
        });
        triggerFileDownload(blob, `${slug}-${resolution}.webm`, 'video/webm');
        setExportMsg('WebM fallback export downloaded!');
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        setExportMsg('Export cancelled.');
      } else {
        setExportMsg(`Export failed: ${(err as Error).message}`);
      }
    } finally {
      endExport();
      abortRef.current = null;
    }
  };

  const handleAudioExport = async () => {
    beginExport('audio');
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const audioRec = project.audio.blobRef ? await loadMediaBlob(project.audio.blobRef) : undefined;
      const res = await exportProjectAudio({
        project,
        audioBlob: audioRec?.blob ?? null,
        format: audioFormat,
        quality: audioQuality,
        speed,
        signal: controller.signal,
        onProgress: setProgressInfo,
      });
      triggerFileDownload(res.blob, `${slug}-audio.${res.extension}`, res.mime);
      setExportMsg(`${audioFormatInfo.label} audio downloaded!`);
    } catch (err) {
      setExportMsg(
        (err as Error).name === 'AbortError' ? 'Export cancelled.' : `Audio export failed: ${(err as Error).message}`,
      );
    } finally {
      endExport();
      abortRef.current = null;
    }
  };

  const handleOverlayExport = async () => {
    beginExport('overlay');
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const audioRec =
        includeAudioInTransparent && project.audio.blobRef
          ? await loadMediaBlob(project.audio.blobRef)
          : undefined;
      const res = await exportOverlayTrackOnly({
        project,
        track: overlayTrack,
        mediaAssets,
        resolution,
        fps,
        quality,
        aspectRatio,
        customAspectSize,
        vp9AlphaSupported: Boolean(caps?.vp9AlphaSupported),
        transparencyFormat,
        includeBroll: includeBrollInTransparent,
        includeAudio: includeAudioInTransparent,
        audioBlob: audioRec?.blob ?? null,
        h264Codec: caps?.h264Codec ?? null,
        signal: controller.signal,
        onProgress: setProgressInfo,
      });
      const labelSlug = overlayTrack === 'all' ? 'entire-asset-transparent' : `${overlayTrack}-overlay`;
      triggerFileDownload(
        res.blob,
        `${slug}-${labelSlug}.${res.extension}`,
        res.extension === 'mp4' ? 'video/mp4' : 'video/webm',
      );
      setExportMsg(
        res.usedChromaKey
          ? `Downloaded ${overlayTrack === 'all' ? 'entire transparent asset' : `${overlayTrack} overlay`} on #00FF00 chroma green (${res.extension.toUpperCase()}).`
          : `Downloaded true transparent RGBA WebM (${overlayTrack === 'all' ? 'entire asset — all overlays' : `${overlayTrack} track`}).`,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setExportMsg(`Transparent export failed: ${(err as Error).message}`);
      } else {
        setExportMsg('Export cancelled.');
      }
    } finally {
      endExport();
      abortRef.current = null;
    }
  };

  const editedDur = getEditedDuration(project.cuts, project.clipRange);
  // What the export will actually run for (timeline In/Out and cuts), before and after speed
  const plannedDur = useMemo(() => planEditedTimeline(project).editedDuration, [project]);
  const outputDur = plannedDur / speed;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="export-dialog-title"
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-full max-w-2xl bg-[#12141e] text-[#f4f2eb] border border-white/15 rounded-2xl shadow-2xl open:flex open:flex-col overflow-hidden max-h-[88vh]"
      style={{ overflow: 'hidden' }}
    >
      <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 shrink-0">
        <div>
          <h1 id="export-dialog-title" className="text-lg font-semibold">
            Export Video & Studio Data
          </h1>
          <p className="text-xs text-[#989ab0]">
            Final edited duration: {formatTimecode(editedDur)} (with {project.cuts.filter((c) => c.applied).length} cuts & 1.5s fade-out)
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close export dialog"
          className="p-2 rounded-lg text-[#989ab0] hover:text-white hover:bg-white/10"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-6 space-y-5 text-xs overflow-y-auto flex-1 min-h-0 sc-scroll">
        {caps?.bannerMessage && (
          <div className="flex items-start gap-2.5 rounded-xl border border-[#FF6B2B]/40 bg-[#FF6B2B]/10 p-3 text-[#FFE8DB]">
            <AlertTriangle className="w-4 h-4 shrink-0 text-[#FF8C5A] mt-0.5" />
            <p>{caps.bannerMessage}</p>
          </div>
        )}

        {/* Overall speed: applies to the video and audio-only exports */}
        <div className="rounded-xl border border-white/10 bg-[#090a0f] p-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Gauge className="w-4 h-4 text-[#FF6B2B]" aria-hidden="true" />
            Overall speed
          </h2>
          <select
            aria-label="Overall speed"
            value={String(speed)}
            disabled={exporting}
            onChange={(e) => updateSettings({ outputSpeed: Number(e.target.value) })}
            className="rounded-lg bg-[#11131b] border border-white/15 px-3 py-2"
          >
            {(SPEED_OPTIONS.includes(speed) ? SPEED_OPTIONS : [...SPEED_OPTIONS, speed].sort((a, b) => a - b)).map(
              (s) => (
                <option key={s} value={String(s)}>
                  {s === 1 ? 'Normal (1×)' : `${s}×${s > 1 ? ' faster' : ' slower'}`}
                </option>
              ),
            )}
          </select>
          <p className="text-[11px] text-[#989ab0] flex-1 min-w-[220px]">
            {speed === 1
              ? `Final length ${formatTimecode(plannedDur)}.`
              : `Final length ${formatTimecode(outputDur)} instead of ${formatTimecode(plannedDur)}.`}{' '}
            Voices keep their natural pitch. Applies to the MP4 and audio exports.
          </p>
        </div>

        {/* Main Video Export */}
        <div className="rounded-xl border border-white/10 bg-[#090a0f] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Film className="w-4 h-4 text-[#FF6B2B]" aria-hidden="true" />
              Main Video Export ({caps?.webCodecsMp4Supported ? 'WebCodecs MP4' : 'WebM Fallback'})
            </h2>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-[#989ab0]">Resolution</span>
              <select
                value={resolution}
                disabled={exporting}
                onChange={(e) => setResolution(e.target.value as ExportResolutionPreset)}
                className="w-full rounded-lg bg-[#11131b] border border-white/15 px-3 py-2"
              >
                {EXPORT_RESOLUTIONS.map((r) => {
                  const d = resolveExportDimensions(r.id, aspectRatio, customAspectSize);
                  return (
                    <option key={r.id} value={r.id}>
                      {r.label} · {d.width}×{d.height}
                    </option>
                  );
                })}
                <option value="vertical">Vertical 9:16 · 1080×1920</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[#989ab0]">Frame Rate</span>
              <select
                value={fps}
                disabled={exporting}
                onChange={(e) => setFps(Number(e.target.value))}
                className="w-full rounded-lg bg-[#11131b] border border-white/15 px-3 py-2"
              >
                {EXPORT_FRAME_RATES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[#989ab0]">Quality</span>
              <select
                value={quality}
                disabled={exporting}
                onChange={(e) => setQuality(e.target.value as ExportQuality)}
                className="w-full rounded-lg bg-[#11131b] border border-white/15 px-3 py-2"
              >
                {EXPORT_QUALITIES.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {(() => {
            const d = resolveExportDimensions(resolution, aspectRatio, customAspectSize);
            const vbps = videoBitrateFor(d.width, d.height, fps, quality);
            const totalBps = vbps + audioBitrateFor(quality);
            const estMb = (totalBps * Math.max(0, outputDur)) / 8 / 1_000_000;
            const sizeLabel = estMb >= 1000 ? `${(estMb / 1000).toFixed(1)} GB` : `${Math.max(1, Math.round(estMb))} MB`;
            return (
              <p className="text-[11px] text-[#989ab0]">
                Output {d.width}×{d.height} at {fps} fps · {(vbps / 1_000_000).toFixed(1)} Mbps · up to about {sizeLabel} for{' '}
                {formatTimecode(outputDur)}
                {speed !== 1 && ` at ${speed}× speed`}
                {d.width * d.height > 1920 * 1080 && ' · above 1080p takes noticeably longer to export'}
              </p>
            );
          })()}

          <div className="flex items-center justify-end gap-2 pt-1">
            {exportingSection === 'main' && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="rounded-lg border border-rose-400/50 text-rose-200 px-3 py-2 font-semibold"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              disabled={exporting || editedDur <= 0.2}
              onClick={() => void handleMainExport()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#FF6B2B] text-[#090a0f] px-4 py-2 font-semibold hover:bg-[#FF8552] disabled:opacity-40"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              {exportingSection === 'main' ? 'Exporting…' : caps?.webCodecsMp4Supported ? 'Export MP4' : 'Export WebM'}
            </button>
          </div>
          {exportingSection === 'main' && progressInfo && (
            <ExportProgress info={progressInfo} startedAt={startedAt} now={now} />
          )}
        </div>

        {/* Audio only */}
        <div className="rounded-xl border border-white/10 bg-[#090a0f] p-4 space-y-3">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Music className="w-4 h-4 text-[#FF6B2B]" aria-hidden="true" />
            Audio Only Export
          </h2>
          <p className="text-[11px] text-[#989ab0]">
            Just the sound of your edit: everything between the In and Out markers on the timeline, with cuts,
            volume, fades and audio effects applied. Set In/Out on the timeline to export one portion.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[#989ab0]">Format</span>
              <select
                aria-label="Audio format"
                value={audioFormat}
                disabled={exporting}
                onChange={(e) => setAudioFormat(e.target.value as AudioExportFormat)}
                className="w-full rounded-lg bg-[#11131b] border border-white/15 px-3 py-2"
              >
                {AUDIO_EXPORT_FORMATS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#989ab0]">Quality</span>
              <select
                aria-label="Audio quality"
                value={audioQuality}
                disabled={exporting}
                onChange={(e) => setAudioQuality(e.target.value)}
                className="w-full rounded-lg bg-[#11131b] border border-white/15 px-3 py-2"
              >
                {audioFormatInfo.qualities.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-[11px] text-[#989ab0]">
              {formatTimecode(outputDur)}
              {speed !== 1 && ` at ${speed}×`} · about{' '}
              {formatBytes(estimateAudioExportBytes(audioFormat, audioQuality, outputDur))}
            </p>
            <div className="flex items-center gap-2">
              {exportingSection === 'audio' && (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="rounded-lg border border-rose-400/50 text-rose-200 px-3 py-2 font-semibold"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                disabled={exporting || plannedDur <= 0.2}
                onClick={() => void handleAudioExport()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#FF6B2B] text-[#090a0f] px-4 py-2 font-semibold hover:bg-[#FF8552] disabled:opacity-40"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                {exportingSection === 'audio' ? 'Exporting…' : `Export ${audioFormatInfo.label.split(' ')[0]}`}
              </button>
            </div>
          </div>
          {exportingSection === 'audio' && progressInfo && (
            <ExportProgress info={progressInfo} startedAt={startedAt} now={now} />
          )}
        </div>

        {/* Transparent Entire Asset / Overlay Track Export */}
        <div className="rounded-xl border border-teal-400/25 bg-[#090a0f] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Layers className="w-4 h-4 text-teal-300" aria-hidden="true" />
              Transparent Background Export (Entire Asset or Single Track)
            </h2>
          </div>
          <p className="text-[11px] text-[#989ab0]">
            Exports overlays without the speaker/background layer so you can drop the entire asset directly over video in Premiere, CapCut, or DaVinci Resolve.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[#989ab0]">Scope</span>
              <select
                aria-label="Overlay track to export"
                value={overlayTrack}
                onChange={(e) => setOverlayTrack(e.target.value as TrackType | 'all')}
                className="w-full rounded-lg bg-[#11131b] border border-white/15 px-3 py-2"
              >
                <option value="all">Entire Asset (All Overlays Combined)</option>
                <option value="scripture">Scripture Track Only</option>
                <option value="punchline">Punchline Track Only</option>
                <option value="title">Title Track Only</option>
                <option value="text">Text &amp; 3D Titles Track Only</option>
                <option value="shape">Shapes &amp; Elements Track Only</option>
                <option value="nowMinistering">Now Ministering Track Only</option>
                <option value="broll">B-Roll Graphics Track Only</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#989ab0]">Transparency Format</span>
              <select
                aria-label="Transparency format"
                value={transparencyFormat}
                onChange={(e) =>
                  setTransparencyFormat(e.target.value as TransparencyExportFormat)
                }
                className="w-full rounded-lg bg-[#11131b] border border-white/15 px-3 py-2"
              >
                <option value="alpha-webm">True Transparent Alpha (WebM VP9/VP8)</option>
                {caps?.webCodecsMp4Supported && (
                  <option value="chroma-green-mp4">Fast Chroma Green #00FF00 (MP4)</option>
                )}
                <option value="chroma-green-webm">Chroma Key Green #00FF00 (WebM)</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#d4d6e4]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAudioInTransparent}
                  onChange={(e) => setIncludeAudioInTransparent(e.target.checked)}
                />
                <span>Include edited audio</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeBrollInTransparent}
                  onChange={(e) => setIncludeBrollInTransparent(e.target.checked)}
                />
                <span>Include B-Roll cards</span>
              </label>
            </div>
            <button
              type="button"
              disabled={exporting || editedDur <= 0.2}
              onClick={() => void handleOverlayExport()}
              className="rounded-lg border border-teal-400/50 bg-teal-500/20 text-teal-100 px-4 py-2 font-semibold hover:bg-teal-500/30 disabled:opacity-40"
            >
              {exportingSection === 'overlay' ? 'Exporting…' : 'Export Transparent Asset'}
            </button>
          </div>
          {exportingSection === 'overlay' && (
            <div className="flex items-start gap-2">
              <div className="flex-1">
                {progressInfo && <ExportProgress info={progressInfo} startedAt={startedAt} now={now} />}
              </div>
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="rounded-lg border border-rose-400/50 text-rose-200 px-3 py-2 font-semibold"
              >
                Cancel
              </button>
            </div>
          )}
        </div>

        {exportMsg && (
          <p role="status" className="text-teal-300 font-medium">
            {exportMsg}
          </p>
        )}

        {/* Data Exports */}
        <div className="rounded-xl border border-white/10 bg-[#090a0f] p-4 space-y-2.5">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-indigo-300" aria-hidden="true" />
            Data & Caption Exports
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(exportProjectJson(project), `${slug}.json`, 'application/json')
              }
              className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 py-2 px-3"
            >
              Project JSON
            </button>
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(exportScriptureCsv(project), `${slug}-scriptures.csv`, 'text/csv')
              }
              className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 py-2 px-3"
            >
              Scriptures CSV
            </button>
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(exportPunchlineCsv(project), `${slug}-punchlines.csv`, 'text/csv')
              }
              className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 py-2 px-3"
            >
              Punchlines CSV
            </button>
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(exportCutListCsv(project), `${slug}-cuts.csv`, 'text/csv')
              }
              className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 py-2 px-3"
            >
              Cut List CSV
            </button>
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(exportBrollShotListCsv(project), `${slug}-broll-shots.csv`, 'text/csv')
              }
              className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 py-2 px-3"
            >
              B-Roll Shot List CSV
            </button>
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(exportRetimedSrt(project), `${slug}-edited.srt`, 'text/plain')
              }
              className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 py-2 px-3"
            >
              Edited Retimed SRT
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
