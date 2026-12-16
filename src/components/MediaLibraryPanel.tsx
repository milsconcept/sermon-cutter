import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Link2,
  FileAudio,
  FileText,
  Film,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  Mic,
  PlaySquare,
  Plus,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import { formatTimecode } from '../lib/timeMap';
import { useProjectStore } from '../store/useProjectStore';
import { ContextMenu, type ContextMenuState } from './ContextMenu';

type MediaFilter = 'all' | 'video' | 'audio' | 'image' | 'subproject' | 'transcript';

interface MediaLibraryPanelProps {
  compact?: boolean;
}

export function MediaLibraryPanel({ compact = false }: MediaLibraryPanelProps) {
  const project = useProjectStore((s) => s.project);
  const apiKeys = useProjectStore((s) => s.apiKeys);
  const waveformProgress = useProjectStore((s) => s.waveformProgress);
  const mediaObjectUrls = useProjectStore((s) => s.mediaObjectUrls);
  const playheadSec = useProjectStore((s) => s.playheadSec);
  const importMediaToLibrary = useProjectStore((s) => s.importMediaToLibrary);
  const placeMediaOnTimeline = useProjectStore((s) => s.placeMediaOnTimeline);
  const openSubprojectTab = useProjectStore((s) => s.openSubprojectTab);
  const removeMediaFromLibrary = useProjectStore((s) => s.removeMediaFromLibrary);
  const relinkMediaItem = useProjectStore((s) => s.relinkMediaItem);
  const missingMediaRefs = useProjectStore((s) => s.missingMediaRefs);
  const relinkInputRef = useRef<HTMLInputElement>(null);
  const relinkTargetRef = useRef<string | null>(null);
  const startRelink = (mediaId: string) => {
    relinkTargetRef.current = mediaId;
    relinkInputRef.current?.click();
  };
  const activateTranscriptAsset = useProjectStore((s) => s.activateTranscriptAsset);
  const removeTranscriptAsset = useProjectStore((s) => s.removeTranscriptAsset);
  const transcribeMediaLibraryItem = useProjectStore((s) => s.transcribeMediaLibraryItem);
  const generateCaptionsForMediaClip = useProjectStore((s) => s.generateCaptionsForMediaClip);

  const [filter, setFilter] = useState<MediaFilter>('all');
  const [autoPlace, setAutoPlace] = useState(true);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [transcribingId, setTranscribingId] = useState<string | null>(null);
  const [deepgramProgress, setDeepgramProgress] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const mediaItems = project.mediaLibrary ?? [];
  const transcriptItems = project.transcripts ?? [];

  const handleFiles = async (files: FileList | File[] | null | undefined) => {
    if (!files || files.length === 0) return;
    setErr(null);
    setBusyMessage(`Importing ${files.length} file(s)…`);
    try {
      await importMediaToLibrary(files, { placeOnTimeline: autoPlace });
    } catch (e) {
      setErr((e as Error).message || 'Media import failed');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleTranscribeMediaItem = async (mediaId: string, itemName: string) => {
    if (!apiKeys.deepgramKey.trim()) {
      setErr('Add your Deepgram API key in Settings (top bar) before transcribing.');
      return;
    }
    setErr(null);
    setTranscribingId(mediaId);
    setDeepgramProgress(0.02);
    setBusyMessage(`Transcribing "${itemName}" with Deepgram…`);
    try {
      await transcribeMediaLibraryItem(mediaId, {
        onProgress: (p, msg) => {
          setDeepgramProgress(p);
          setBusyMessage(msg);
        },
      });
      setDeepgramProgress(1);
    } catch (e) {
      setErr(`Transcription failed: ${(e as Error).message}`);
    } finally {
      setTranscribingId(null);
      setDeepgramProgress(null);
      setBusyMessage(null);
    }
  };

  const filteredMedia = mediaItems.filter((m) =>
    filter === 'all' ? true : filter === 'transcript' ? false : m.kind === filter,
  );
  const filteredTranscripts =
    filter === 'all' || filter === 'transcript' ? transcriptItems : [];

  const totalCount = mediaItems.length + transcriptItems.length;
  const activeProg = waveformProgress ?? deepgramProgress;
  const pct =
    activeProg !== null ? Math.min(100, Math.max(0, Math.round(activeProg * 100))) : null;

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDraggingOver(true);
        }
      }}
      onDragLeave={() => setIsDraggingOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files?.length) return;
        e.preventDefault();
        setIsDraggingOver(false);
        void handleFiles(e.dataTransfer.files);
      }}
      className={`flex flex-col h-full min-h-0 ${
        isDraggingOver ? 'ring-2 ring-[#FF6B2B] bg-[#FF6B2B]/5' : ''
      }`}
    >
      {/* Category Filters & Compact Right-Aligned Import Row */}
      <div className="shrink-0 p-2.5 border-b border-white/[0.06] space-y-2">
        <div className="flex flex-wrap gap-1 text-[10px]">
          {(
            [
              ['all', `All (${totalCount})`],
              ['video', 'Video'],
              ['audio', 'Audio'],
              ['image', 'Images'],
              ['subproject', 'Reels'],
              ['transcript', 'SRT'],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilter(k)}
              className={`px-2 py-0.5 rounded-full font-medium transition-colors ${
                filter === k
                  ? 'bg-[#FF6B2B] text-[#09090B] font-semibold'
                  : 'bg-[#1F1F24] text-[#A1A1AA] hover:text-white'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px]">
          <label className="inline-flex items-center gap-1.5 text-[#A1A1AA] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoPlace}
              onChange={(e) => setAutoPlace(e.target.checked)}
              className="accent-[#FF6B2B]"
            />
            <span>Auto-place</span>
          </label>

          <label
            title="Import Videos, Audio, Images & Transcripts"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF6B2B] hover:bg-[#FF8552] text-[#09090B] px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors shrink-0 shadow-sm"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{busyMessage ? 'Importing…' : 'Import'}</span>
            <input
              type="file"
              multiple
              accept="video/*,audio/*,image/*,.mp4,.webm,.mov,.mkv,.mp3,.wav,.m4a,.srt,.vtt,.txt"
              className="sr-only"
              onChange={(e) => {
                const files = e.target.files;
                void handleFiles(files).finally(() => {
                  e.currentTarget.value = '';
                });
              }}
            />
          </label>
          <input
            ref={relinkInputRef}
            type="file"
            accept="video/*,audio/*,image/*,.mp4,.webm,.mov,.mkv,.mp3,.wav,.m4a"
            className="sr-only"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0];
              const target = relinkTargetRef.current;
              e.currentTarget.value = '';
              if (file && target) void relinkMediaItem(target, file);
            }}
          />
        </div>

        {err && (
          <p className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-200">
            {err}
          </p>
        )}

        {(busyMessage || pct !== null) && (
          <div className="space-y-1">
            <div className="flex justify-between text-[10px] text-[#A1A1AA]">
              <span className="truncate">{busyMessage || 'Processing…'}</span>
              {pct !== null && <span>{pct}%</span>}
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-[#FF6B2B] transition-all"
                style={{ width: `${pct ?? 45}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Media Assets Square Grid & Transcripts Bin */}
      <div
        className={`flex-1 min-h-0 overflow-y-auto p-2 space-y-2.5 sc-scroll ${
          compact ? 'max-h-64' : ''
        }`}
      >
        {filteredMedia.length === 0 && filteredTranscripts.length === 0 && (
          <div className="p-5 text-center text-xs text-[#71717A] space-y-1">
            <FolderPlus className="w-6 h-6 mx-auto text-[#FF6B2B]/70" aria-hidden="true" />
            <p>Project Media Library is empty.</p>
            <p className="text-[11px]">
              Drop multiple MP4/MOV/MP3/WAV/PNG/SRT files here or click Import above.
            </p>
          </div>
        )}

        {filteredMedia.length > 0 && (
          <div className="grid grid-cols-2 gap-2">
            {filteredMedia.map((item) => {
              const Icon =
                item.kind === 'video'
                  ? Video
                  : item.kind === 'audio'
                    ? FileAudio
                    : item.kind === 'subproject'
                      ? Film
                      : ImageIcon;
              const previewUrl = item.blobRef ? mediaObjectUrls[item.blobRef] : undefined;
              const isMissing = Boolean(item.blobRef && missingMediaRefs.includes(item.blobRef));
              const isSpeechCapable = item.kind === 'video' || item.kind === 'audio';
              const isTranscribingThis = transcribingId === item.id;
              const placedInstances = isSpeechCapable
                ? (project.mediaClips ?? []).filter((mc) => mc.mediaId === item.id)
                : [];
              const hasCaptionsOnTimeline =
                placedInstances.length > 0 &&
                placedInstances.every((mc) =>
                  project.clips.some((c) => c.linkedMediaClipId === mc.id),
                );

              return (
                <div
                  key={item.id}
                  draggable
                  title={`${item.name} (${item.kind.toUpperCase()} • ${
                    item.kind === 'image' ? 'Image' : formatTimecode(item.durationSec)
                  })`}
                  onDoubleClick={() => {
                    if (item.kind === 'subproject' && item.subprojectId) {
                      openSubprojectTab(item.subprojectId);
                    }
                  }}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-sermoncutter-media', item.id);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setContextMenu({
                      x: e.clientX,
                      y: e.clientY,
                      title: item.name,
                      items: [
                        {
                          id: 'place-timeline',
                          label: 'Place at Playhead',
                          icon: <Plus className="w-3.5 h-3.5" aria-hidden="true" />,
                          onSelect: () =>
                            placeMediaOnTimeline(item.id, { timelineStart: playheadSec }),
                        },
                        ...(item.blobRef && item.kind !== 'subproject'
                          ? [
                              {
                                id: 'relink-media',
                                label: isMissing ? 'Relink missing file…' : 'Replace file (relink)…',
                                icon: <Link2 className="w-3.5 h-3.5" aria-hidden="true" />,
                                onSelect: () => startRelink(item.id),
                              },
                            ]
                          : []),
                        ...(item.kind === 'subproject' && item.subprojectId
                          ? [
                              {
                                id: 'open-subproject',
                                label: 'Open Subproject Tab',
                                icon: <Layers className="w-3.5 h-3.5" aria-hidden="true" />,
                                onSelect: () => openSubprojectTab(item.subprojectId!),
                              },
                            ]
                          : []),
                        ...(isSpeechCapable
                          ? [
                              {
                                id: 'transcribe-item',
                                label: item.transcript ? 'Re-transcribe' : 'Transcribe Audio/Video',
                                icon: <Mic className="w-3.5 h-3.5" aria-hidden="true" />,
                                disabled: Boolean(busyMessage),
                                onSelect: () => void handleTranscribeMediaItem(item.id, item.name),
                              },
                            ]
                          : []),
                        ...(item.transcript && placedInstances.length > 0 && !hasCaptionsOnTimeline
                          ? [
                              {
                                id: 'add-captions',
                                label: 'Add Timeline Captions',
                                icon: <PlaySquare className="w-3.5 h-3.5" aria-hidden="true" />,
                                onSelect: () => {
                                  for (const mc of placedInstances) {
                                    generateCaptionsForMediaClip(mc.id);
                                  }
                                },
                              },
                            ]
                          : []),
                        {
                          id: 'delete-media',
                          label: 'Remove from Library',
                          danger: true,
                          separatorBefore: true,
                          icon: <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />,
                          onSelect: () => void removeMediaFromLibrary(item.id),
                        },
                      ],
                    });
                  }}
                  className="group relative aspect-square rounded-xl border border-white/10 bg-[#0B0B0D] overflow-hidden hover:border-[#FF6B2B]/75 transition-all cursor-grab active:cursor-grabbing shadow-sm"
                >
                  {/* Visual Preview Background */}
                  {item.kind === 'video' && previewUrl ? (
                    <video
                      src={previewUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover pointer-events-none"
                    />
                  ) : item.kind === 'image' && previewUrl ? (
                    <img
                      src={previewUrl}
                      alt={item.name}
                      className="w-full h-full object-cover pointer-events-none"
                    />
                  ) : (
                    <div
                      className={`w-full h-full flex flex-col items-center justify-center p-2 ${
                        item.kind === 'subproject'
                          ? 'bg-gradient-to-br from-[#FF6B2B]/20 via-[#18181B] to-[#09090B]'
                          : item.kind === 'audio'
                            ? 'bg-gradient-to-br from-sky-500/15 via-[#141418] to-[#09090B]'
                            : 'bg-[#121216]'
                      }`}
                    >
                      <Icon
                        className={`w-7 h-7 ${
                          item.kind === 'subproject'
                            ? 'text-[#FF8C5A]'
                            : item.kind === 'audio'
                              ? 'text-sky-300'
                              : item.kind === 'video'
                                ? 'text-[#FF8C5A]'
                                : 'text-emerald-300'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="mt-1.5 text-[9.5px] font-mono uppercase text-[#A1A1AA]">
                        {item.kind === 'subproject' ? 'Subproject' : item.kind}
                      </span>
                      {item.kind !== 'image' && (
                        <span className="text-[9px] font-mono text-[#71717A]">
                          {formatTimecode(item.durationSec)}
                        </span>
                      )}
                    </div>
                  )}

                  {isMissing && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        startRelink(item.id);
                      }}
                      title={`The stored copy of "${item.name}" is missing. Pick the original file to relink it; your edits are kept.`}
                      className="absolute inset-x-1.5 top-1.5 z-20 inline-flex items-center justify-center gap-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#1C1300] px-2 py-1 text-[10px] font-semibold shadow"
                    >
                      <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">Missing · Relink file</span>
                    </button>
                  )}

                  {/* Subtle top-left transcribed indicator if speech is ready */}
                  {item.transcript && (
                    <span
                      title={`${item.transcript.wordCount} words transcribed`}
                      className="absolute top-1.5 left-1.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-500/90 text-[#052E16] shadow pointer-events-none"
                    >
                      <Check className="w-3 h-3 stroke-[2.5]" aria-hidden="true" />
                    </span>
                  )}

                  {/* Full Name Revealed on Hover */}
                  <div className="absolute inset-0 opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity bg-gradient-to-t from-black/95 via-black/65 to-black/25 p-2 flex flex-col justify-start">
                    <p className="text-[10.5px] font-medium text-white leading-snug break-words line-clamp-3 drop-shadow">
                      {item.name}
                    </p>
                    <p className="mt-0.5 text-[9px] font-mono text-[#D4D4D8]">
                      {item.kind === 'image' ? 'IMAGE' : formatTimecode(item.durationSec)}
                    </p>
                  </div>

                  {/* Single Clean Transcribe Pill on Speech Items */}
                  {isSpeechCapable && (
                    <button
                      type="button"
                      disabled={Boolean(busyMessage)}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleTranscribeMediaItem(item.id, item.name);
                      }}
                      title={item.transcript ? 'Re-transcribe this file' : 'Transcribe this file'}
                      className={`absolute bottom-1.5 right-1.5 left-1.5 z-10 inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold backdrop-blur-sm transition-colors disabled:opacity-40 shadow ${
                        item.transcript
                          ? 'bg-black/75 hover:bg-black/90 text-emerald-200 border border-emerald-400/40'
                          : 'bg-[#FF6B2B]/95 hover:bg-[#FF8552] text-[#09090B]'
                      }`}
                    >
                      <Mic className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {isTranscribingThis
                          ? 'Transcribing…'
                          : item.transcript
                            ? 'Transcribed ✓'
                            : 'Transcribe'}
                      </span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {filteredTranscripts.map((tr) => {
          const isActive = project.activeTranscriptId === tr.id;
          return (
            <div
              key={tr.id}
              className={`rounded-xl border p-2 space-y-1.5 ${
                isActive
                  ? 'border-[#FF6B2B]/65 bg-[#FF6B2B]/10'
                  : 'border-white/[0.08] bg-[#0B0B0D]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-lg bg-[#2dd4bf]/15 text-[#2dd4bf] flex items-center justify-center shrink-0">
                    <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#F4F4F5] truncate">{tr.name}</p>
                    <p className="text-[10px] font-mono text-[#A1A1AA]">
                      {tr.wordCount.toLocaleString()} words • {formatTimecode(tr.durationSec)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void removeTranscriptAsset(tr.id)}
                  aria-label={`Remove ${tr.name}`}
                  className="p-1 rounded hover:bg-rose-500/20 text-[#71717A] hover:text-rose-300 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void activateTranscriptAsset(tr.id, 'replace')}
                  className={`flex-1 rounded-lg py-1 text-[10px] font-semibold transition-colors ${
                    isActive
                      ? 'bg-[#FF6B2B] text-[#09090B]'
                      : 'bg-white/10 hover:bg-white/20 text-[#E4E4E7]'
                  }`}
                >
                  {isActive ? 'Active Transcript' : 'Load Transcript'}
                </button>
                <button
                  type="button"
                  onClick={() => void activateTranscriptAsset(tr.id, 'append')}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/10 hover:bg-white/20 px-2 py-1 text-[10px] text-[#D4D4D8]"
                  title="Append words after the current active transcript"
                >
                  <Layers className="w-3 h-3" aria-hidden="true" />
                  + Append
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <ContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
    </div>
  );
}
