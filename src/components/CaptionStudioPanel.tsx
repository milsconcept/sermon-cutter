import { useMemo, useState, type ReactNode } from 'react';
import {
  Box,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  ImagePlus,
  MessageSquareText,
  Monitor,
  Move,
  Palette,
  PenLine,
  PenTool,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Rows3,
  Search,
  Sparkles,
  Spline,
  Square,
  Star,
  SunDim,
  Trash2,
  Type,
  Upload,
  Wand2,
  type LucideIcon,
} from 'lucide-react';
import {
  ALL_BLEND_MODES,
  type CaptionAnimationStyle,
  type CaptionBgStyle,
  type CaptionBlendMode,
  type CaptionPathShape,
  type CaptionPayload,
  type CaptionPerspectivePreset,
  type CaptionTextTransform,
  type CaptionWordItem,
  type Clip,
} from '../types/project';
import {
  CAPTION_ANIMATION_CATALOG,
  CAPTION_STYLE_PRESETS,
  CREATOR_FONT_OPTIONS,
  normalizeCaptionAnimId,
} from '../lib/captionAnimations';
import {
  DEFAULT_CAPTION_PAYLOAD,
  getEffectiveCaptionWords,
} from '../lib/captionGenerator';
import {
  apply3DPresetConfig,
  captionsToSrt,
  captionsToTxt,
  captionsToVtt,
  loadFavoriteAnimations,
  saveFavoriteAnimations,
} from '../lib/captionLayouts';
import { formatTimecode } from '../lib/timeMap';
import { useProjectStore } from '../store/useProjectStore';
import {
  CustomPathDrawerModal,
  StackBuilderModal,
  WordFxModal,
} from './CaptionModals';

type CaptionStudioSubTab = 'words' | 'font' | 'styles' | 'animations' | 'export';

interface CaptionStudioPanelProps {
  onSeek: (sec: number) => void;
}

function downloadTextFile(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Card + heading used by every section, matching the Effects/Transitions panels. */
function Section({
  icon: Icon,
  title,
  action,
  children,
}: {
  icon: LucideIcon;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
          <Icon className="w-3 h-3 text-[#FF6B2B]" aria-hidden="true" />
          {title}
        </h4>
        {action}
      </div>
      {children}
    </section>
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="space-y-1 min-w-0">
      <span className="text-[10.5px] text-[#A1A1AA] block">{label}</span>
      <span className="flex items-center gap-1.5 rounded-lg bg-[#131316] border border-white/[0.08] pl-1 pr-2 py-1 focus-within:border-[#FF6B2B]/60">
        <input
          type="color"
          value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'}
          onChange={(e) => onChange(e.target.value)}
          className="w-5 h-5 shrink-0 rounded cursor-pointer bg-transparent border-0 p-0"
          aria-label={`${label} colour`}
        />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="min-w-0 flex-1 bg-transparent outline-none font-mono text-[10px] uppercase text-[#E4E4E7]"
          aria-label={`${label} hex value`}
        />
      </span>
    </label>
  );
}

const ghostBtn =
  'inline-flex items-center justify-center gap-1 rounded-md bg-[#1F1F24] hover:bg-[#2A2A31] border border-white/[0.06] text-[#E4E4E7] font-medium transition-colors';
const fieldCls = 'w-full rounded-lg bg-[#131316] border border-white/[0.08] px-2 py-1.5 text-[11px] focus:border-[#FF6B2B]/60 outline-none';

export function CaptionStudioPanel({ onSeek }: CaptionStudioPanelProps) {
  const project = useProjectStore((s) => s.project);
  const playheadSec = useProjectStore((s) => s.playheadSec);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const setSelectedClipId = useProjectStore((s) => s.setSelectedClipId);
  const addClip = useProjectStore((s) => s.addClip);
  const updateClip = useProjectStore((s) => s.updateClip);
  const generateCaptionsFromTranscript = useProjectStore((s) => s.generateCaptionsFromTranscript);
  const rechunkCaptionsFromCurrent = useProjectStore((s) => s.rechunkCaptionsFromCurrent);
  const applyStyleToAllCaptions = useProjectStore((s) => s.applyStyleToAllCaptions);
  const nudgeAllCaptions = useProjectStore((s) => s.nudgeAllCaptions);
  const splitCaptionClipAtWord = useProjectStore((s) => s.splitCaptionClipAtWord);
  const mergeCaptionWordWithNext = useProjectStore((s) => s.mergeCaptionWordWithNext);
  const deleteCaptionWord = useProjectStore((s) => s.deleteCaptionWord);
  const applyStackLayoutToAllCaptions = useProjectStore((s) => s.applyStackLayoutToAllCaptions);
  const clearAllCaptions = useProjectStore((s) => s.clearAllCaptions);
  const setOverlayVisibility = useProjectStore((s) => s.setOverlayVisibility);
  const captionsShown = useProjectStore((s) => s.project.settings.overlayVisibility?.caption !== false);
  const setStatusMessage = useProjectStore((s) => s.setStatusMessage);

  const [subTab, setSubTab] = useState<CaptionStudioSubTab>('words');
  const [applyTarget, setApplyTarget] = useState<'all' | 'selected'>('all');
  const [wordsPerChunk, setWordsPerChunk] = useState(2);
  const [animSearch, setAnimSearch] = useState('');
  const [favAnims, setFavAnims] = useState<CaptionAnimationStyle[]>(() => loadFavoriteAnimations());
  const [localFonts, setLocalFonts] = useState<string[]>([]);
  const [uploadedFonts, setUploadedFonts] = useState<string[]>([]);

  // Inline editors & active modals
  const [inlineEditingClipId, setInlineEditingClipId] = useState<string | null>(null);
  const [inlineTextDraft, setInlineTextDraft] = useState('');
  const [activeWordModal, setActiveWordModal] = useState<{
    clipId: string;
    wordIdx: number;
  } | null>(null);
  const [stackBuilderClipId, setStackBuilderClipId] = useState<string | null>(null);
  const [pathDrawerOpen, setPathDrawerOpen] = useState(false);

  const captionClips = useMemo(
    () =>
      project.clips
        .filter((c) => c.track === 'caption' && c.status !== 'rejected' && c.payload.type === 'caption')
        .sort((a, b) => a.start - b.start),
    [project.clips],
  );

  const selectedCaptionClip: Clip | null = useMemo(() => {
    const byId = captionClips.find((c) => c.id === selectedClipId);
    if (byId) return byId;
    const atPlayhead = captionClips.find(
      (c) => playheadSec >= c.start && playheadSec <= c.end,
    );
    return atPlayhead ?? captionClips[0] ?? null;
  }, [captionClips, selectedClipId, playheadSec]);

  const activeStyle: CaptionPayload =
    selectedCaptionClip?.payload.type === 'caption'
      ? selectedCaptionClip.payload.data
      : DEFAULT_CAPTION_PAYLOAD;

  const commitStylePatch = (
    patch: Partial<CaptionPayload> & { opacity?: number; blendMode?: CaptionBlendMode },
  ) => {
    if (applyTarget === 'all' || !selectedCaptionClip) {
      applyStyleToAllCaptions(patch);
      return;
    }
    if (selectedCaptionClip.payload.type !== 'caption') return;
    const { opacity, blendMode, ...rest } = patch;
    const normClipBlend =
      blendMode === undefined
        ? selectedCaptionClip.blendMode
        : blendMode === 'color' || blendMode === 'lighter'
          ? 'source-over'
          : blendMode;
    updateClip(selectedCaptionClip.id, {
      ...(opacity !== undefined ? { opacity } : {}),
      ...(normClipBlend !== undefined ? { blendMode: normClipBlend } : {}),
      payload: {
        type: 'caption',
        data: {
          ...selectedCaptionClip.payload.data,
          ...rest,
          ...(opacity !== undefined ? { opacity } : {}),
          ...(blendMode !== undefined ? { blendMode } : {}),
        },
      },
    });
  };

  const toggleFavoriteAnim = (id: CaptionAnimationStyle) => {
    setFavAnims((prev) => {
      const exists = prev.includes(id);
      const next = exists ? prev.filter((x) => x !== id) : [id, ...prev];
      saveFavoriteAnimations(next);
      return next;
    });
  };

  const handleScanLocalFonts = async () => {
    const win = window as unknown as {
      queryLocalFonts?: () => Promise<Array<{ family: string }>>;
    };
    if (typeof win.queryLocalFonts === 'function') {
      try {
        const list = await win.queryLocalFonts();
        const uniq = Array.from(new Set(list.map((f) => f.family))).sort();
        setLocalFonts(uniq);
        setStatusMessage(`Scanned ${uniq.length} installed PC fonts.`);
      } catch {
        setStatusMessage('PC font permission dismissed or unavailable.');
      }
    } else {
      setStatusMessage('Browser does not support queryLocalFonts — use Upload Font below.');
    }
  };

  const handleUploadFont = async (file: File) => {
    const fontName = file.name.replace(/\.[^/.]+$/, '').trim() || 'CustomFont';
    try {
      const buf = await file.arrayBuffer();
      const face = new FontFace(fontName, buf);
      await face.load();
      document.fonts.add(face);
      setUploadedFonts((prev) => Array.from(new Set([...prev, fontName])));
      commitStylePatch({ fontFamily: fontName });
      setStatusMessage(`Loaded custom font "${fontName}".`);
    } catch (e) {
      setStatusMessage(`Could not load font: ${(e as Error).message}`);
    }
  };

  const handleAddManualCaption = () => {
    const dur = 2.4;
    const start = Number(Math.max(0, playheadSec).toFixed(2));
    const end = Number((start + dur).toFixed(2));
    const defaultText = 'New Studio Caption';
    const wordItems = getEffectiveCaptionWords(
      { ...activeStyle, text: defaultText, wordItems: undefined, words: undefined },
      start,
      end,
    );
    const id = `cap-${crypto.randomUUID().slice(0, 8)}`;
    addClip({
      id,
      track: 'caption',
      start,
      end,
      status: 'accepted',
      confidence: 1,
      source: 'manual',
      warnings: [],
      opacity: activeStyle.opacity ?? 1,
      blendMode:
        activeStyle.blendMode === 'color' || activeStyle.blendMode === 'lighter'
          ? 'source-over'
          : (activeStyle.blendMode ?? 'source-over'),
      payload: {
        type: 'caption',
        data: {
          ...activeStyle,
          text: defaultText,
          wordItems,
          words: wordItems.map((w, i) => ({
            index: i,
            start: w.start,
            end: w.end,
            text: w.word,
            clean: w.word.toLowerCase(),
          })),
        },
      },
    });
    setSelectedClipId(id);
  };

  const handleSaveInlineText = (clip: Clip) => {
    if (clip.payload.type !== 'caption') return;
    const cleaned = inlineTextDraft.trim();
    if (!cleaned) return;
    const tokens = cleaned.split(/\s+/).filter(Boolean);
    const dur = Math.max(0.2, clip.end - clip.start);
    const oldWords = getEffectiveCaptionWords(clip.payload.data, clip.start, clip.end);
    const nextWords: CaptionWordItem[] = tokens.map((tok, i) => {
      const old = oldWords[i];
      return {
        word: tok,
        start: Number((clip.start + (i / tokens.length) * dur).toFixed(3)),
        end: Number((clip.start + ((i + 1) / tokens.length) * dur).toFixed(3)),
        customAnim: old?.customAnim ?? null,
        customColor: old?.customColor ?? null,
        customBg: old?.customBg ?? null,
        customBlendMode: old?.customBlendMode ?? null,
        emoji: old?.emoji ?? null,
      };
    });
    updateClip(clip.id, {
      payload: {
        type: 'caption',
        data: {
          ...clip.payload.data,
          text: tokens.join(' '),
          wordItems: nextWords,
          words: nextWords.map((w, i) => ({
            index: i,
            start: w.start,
            end: w.end,
            text: w.word,
            clean: w.word.toLowerCase(),
          })),
          stackLayout: null,
        },
      },
    });
    setInlineEditingClipId(null);
  };

  const handleAddWordToClip = (clip: Clip) => {
    if (clip.payload.type !== 'caption') return;
    const wordStr = typeof window !== 'undefined' ? window.prompt('Add word to caption:', '') : null;
    if (!wordStr || !wordStr.trim()) return;
    const items = [...getEffectiveCaptionWords(clip.payload.data, clip.start, clip.end)];
    items.push({
      word: wordStr.trim(),
      start: clip.start,
      end: clip.end,
      customAnim: null,
      customColor: null,
      customBg: null,
      customBlendMode: null,
      emoji: null,
    });
    const dur = Math.max(0.2, clip.end - clip.start);
    const retimed = items.map((w, idx) => ({
      ...w,
      start: Number((clip.start + (idx / items.length) * dur).toFixed(3)),
      end: Number((clip.start + ((idx + 1) / items.length) * dur).toFixed(3)),
    }));
    updateClip(clip.id, {
      payload: {
        type: 'caption',
        data: {
          ...clip.payload.data,
          text: retimed.map((w) => w.word).join(' '),
          wordItems: retimed,
          words: retimed.map((w, i) => ({
            index: i,
            start: w.start,
            end: w.end,
            text: w.word,
            clean: w.word.toLowerCase(),
          })),
        },
      },
    });
  };

  const canonicalActiveAnim = normalizeCaptionAnimId(activeStyle.animationStyle);
  const filteredAnims = CAPTION_ANIMATION_CATALOG.filter((a) =>
    !animSearch.trim()
      ? true
      : a.label.toLowerCase().includes(animSearch.toLowerCase()) ||
        a.category.toLowerCase().includes(animSearch.toLowerCase()),
  );

  const renderAnimCard = (
    desc: (typeof CAPTION_ANIMATION_CATALOG)[number],
    keyPrefix: string,
  ) => {
    const active = canonicalActiveAnim === desc.id;
    const isFav = favAnims.includes(desc.id);
    return (
      <div
        key={`${keyPrefix}${desc.id}`}
        title={desc.label}
        role="button"
        tabIndex={0}
        aria-pressed={active}
        onClick={() => commitStylePatch({ animationStyle: desc.id })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            commitStylePatch({ animationStyle: desc.id });
          }
        }}
        className={`group rounded-lg border p-1.5 cursor-pointer transition-colors ${
          active
            ? 'border-[#FF6B2B] bg-[#FF6B2B]/[0.08]'
            : 'border-white/[0.08] bg-[#0B0B0D] hover:border-white/20'
        }`}
      >
        <div className="rounded-md bg-[#131316] py-2 text-center text-[10px] font-black tracking-wider text-[#E4E4E7] truncate px-1">
          {desc.previewText}
        </div>
        <div className="mt-1 flex items-center justify-between gap-1">
          <span className={`truncate text-[10px] font-medium ${active ? 'text-white' : 'text-[#D4D4D8]'}`}>
            {desc.label}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            {desc.badge && (
              <span className="text-[8px] px-1 rounded bg-[#1F1F24] text-[#A1A1AA] uppercase tracking-wide">
                {desc.badge}
              </span>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleFavoriteAnim(desc.id);
              }}
              className={`transition-opacity ${
                isFav ? 'opacity-100' : 'opacity-0 group-hover:opacity-60 hover:!opacity-100 focus:opacity-100'
              }`}
              title={isFav ? 'Remove from favourites' : 'Add to favourites'}
              aria-label={isFav ? 'Remove from favourites' : 'Add to favourites'}
            >
              <Star
                className={`w-3 h-3 ${isFav ? 'text-[#FF6B2B] fill-[#FF6B2B]' : 'text-[#A1A1AA]'}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Modal targets
  const modalWordClip = activeWordModal
    ? captionClips.find((c) => c.id === activeWordModal.clipId) ?? null
    : null;
  const modalWordItems =
    modalWordClip && modalWordClip.payload.type === 'caption'
      ? getEffectiveCaptionWords(modalWordClip.payload.data, modalWordClip.start, modalWordClip.end)
      : [];
  const modalWordItem =
    activeWordModal && modalWordItems[activeWordModal.wordIdx]
      ? modalWordItems[activeWordModal.wordIdx]
      : null;

  const stackClip = stackBuilderClipId
    ? captionClips.find((c) => c.id === stackBuilderClipId) ?? null
    : null;
  const stackClipIndex = stackClip
    ? captionClips.findIndex((c) => c.id === stackClip.id)
    : -1;

  return (
    // The whole panel scrolls (rather than just the lower half) so nothing gets squeezed
    // out of view when the timeline is dragged up; the tool tabs stay pinned at the top.
    <div className="flex flex-col h-full min-h-0 -m-3.5 text-xs text-[#E4E4E7] overflow-y-auto sc-scroll">
      {/* Quick Presets Bar & Target Scope */}
      <div className="shrink-0 px-3 pt-2.5 pb-2 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 [&_button]:whitespace-nowrap">
          <div
            className="inline-flex rounded-lg bg-[#0B0B0D] p-0.5 border border-white/[0.06] text-[10px]"
            title="Which captions style changes apply to"
          >
            <button
              type="button"
              onClick={() => setApplyTarget('all')}
              className={`px-2 py-0.5 rounded-md font-semibold transition-colors ${
                applyTarget === 'all'
                  ? 'bg-[#FF6B2B] text-[#09090B]'
                  : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              All ({captionClips.length})
            </button>
            <button
              type="button"
              onClick={() => setApplyTarget('selected')}
              className={`px-2 py-0.5 rounded-md font-semibold transition-colors ${
                applyTarget === 'selected'
                  ? 'bg-[#FF6B2B] text-[#09090B]'
                  : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              Selected
            </button>
          </div>

          <div className="flex items-center gap-1">
            {/* Captions on/off: hides every caption in the preview and the exported video */}
            <button
              type="button"
              role="switch"
              aria-checked={captionsShown}
              aria-label="Show captions"
              title={
                captionsShown
                  ? 'Captions are on — click to hide them in the preview and export'
                  : 'Captions are off — hidden in the preview and export. Click to turn on'
              }
              onClick={() => {
                setOverlayVisibility({ caption: !captionsShown });
                setStatusMessage(captionsShown ? 'Captions turned off.' : 'Captions turned on.');
              }}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                captionsShown
                  ? 'border-[#FF6B2B]/40 bg-[#FF6B2B]/10 text-[#FF8C5A] hover:bg-[#FF6B2B]/20'
                  : 'border-white/[0.08] bg-[#1F1F24] text-[#A1A1AA] hover:text-white'
              }`}
            >
              {captionsShown ? (
                <Eye className="w-3 h-3" aria-hidden="true" />
              ) : (
                <EyeOff className="w-3 h-3" aria-hidden="true" />
              )}
              {captionsShown ? 'On' : 'Off'}
            </button>
            {selectedCaptionClip && captionClips.length > 1 && selectedCaptionClip.payload.type === 'caption' && (
              <button
                type="button"
                onClick={() => {
                  const selCap = selectedCaptionClip.payload.type === 'caption' ? selectedCaptionClip.payload.data : null;
                  if (!selCap) return;
                  applyStyleToAllCaptions({
                    animationStyle: selCap.animationStyle,
                    fontFamily: selCap.fontFamily,
                    fontSize: selCap.fontSize,
                    fontWeight: selCap.fontWeight,
                    textTransform: selCap.textTransform,
                    letterSpacing: selCap.letterSpacing,
                    textColor: selCap.textColor,
                    activeWordColor: selCap.activeWordColor,
                    backgroundColor: selCap.backgroundColor,
                    backgroundOpacity: selCap.backgroundOpacity,
                    bgStyle: selCap.bgStyle,
                    bgPattern: selCap.bgPattern,
                    bgPatternImgUrl: selCap.bgPatternImgUrl,
                    bgPadding: selCap.bgPadding,
                    bgRadius: selCap.bgRadius,
                    strokeColor: selCap.strokeColor,
                    strokeWidth: selCap.strokeWidth,
                    shadowColor: selCap.shadowColor,
                    shadowBlur: selCap.shadowBlur,
                    shadowOffsetY: selCap.shadowOffsetY,
                    shadowOpacity: selCap.shadowOpacity,
                    opacity: selectedCaptionClip.opacity ?? selCap.opacity,
                    blendMode: selectedCaptionClip.blendMode ?? selCap.blendMode,
                    positionY: selCap.positionY,
                    maxWordsPerLine: selCap.maxWordsPerLine,
                    uppercase: selCap.uppercase,
                    animScope: selCap.animScope,
                    animScale: selCap.animScale,
                    inactiveDim: selCap.inactiveDim,
                    path: selCap.path,
                    perspective: selCap.perspective,
                    posX: selectedCaptionClip.posX ?? 0,
                    posY: selectedCaptionClip.posY ?? 0,
                    scale: selectedCaptionClip.scale ?? 1,
                    rotation: selectedCaptionClip.rotation ?? 0,
                    flipX: Boolean(selectedCaptionClip.flipX),
                    flipY: Boolean(selectedCaptionClip.flipY),
                    keyframes: selectedCaptionClip.keyframes,
                  });
                  if (selCap.stackLayout) {
                    applyStackLayoutToAllCaptions(selCap.stackLayout);
                  }
                  setStatusMessage(
                    `Synced animation, position, transform, keyframes & styling across all ${captionClips.length} captions.`,
                  );
                }}
                className={`${ghostBtn} px-2 py-0.5 text-[10px]`}
                title="Copy the active caption's animation, position, transform, keyframes, stack & styling across every caption in this project"
              >
                <Copy className="w-3 h-3" aria-hidden="true" />
                Copy to all
              </button>
            )}
            {project.words.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const n = rechunkCaptionsFromCurrent(wordsPerChunk, activeStyle);
                  if (n === 0) generateCaptionsFromTranscript({ maxWordsPerClip: wordsPerChunk });
                }}
                className={`${ghostBtn} px-2 py-0.5 text-[10px]`}
                title="Generate or regroup captions from transcript"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                Sync
              </button>
            )}
            <button
              type="button"
              onClick={handleAddManualCaption}
              className="inline-flex items-center gap-1 rounded-md bg-[#FF6B2B] hover:bg-[#FF8552] text-[#09090B] font-semibold px-2 py-0.5 text-[10px] transition-colors"
              title="Insert new caption at playhead"
            >
              <Plus className="w-3 h-3" />
              Add
            </button>
          </div>
        </div>

        {/* Scrollable Quick Style Presets Row */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 sc-scroll">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#71717A] shrink-0 mr-0.5">
            Presets
          </span>
          {CAPTION_STYLE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                commitStylePatch(preset.patch);
                setStatusMessage(`Applied ${preset.label} preset.`);
              }}
              className="shrink-0 rounded-full bg-[#1F1F24] text-[#D4D4D8] hover:bg-white hover:text-[#09090B] px-2 py-0.5 text-[10px] font-medium whitespace-nowrap transition-colors"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Sub-tabs (same icon-over-label style as the left dock); pinned while the panel scrolls */}
      <div className="sticky top-0 z-10 shrink-0 px-3 pt-0.5 pb-2 bg-[#131316] border-b border-white/[0.06]">
        <div
          role="tablist"
          aria-label="Caption tools"
          className="grid grid-cols-5 gap-0.5 rounded-lg bg-[#0B0B0D] p-0.5 border border-white/[0.06]"
        >
          {(
            [
              ['words', 'Words', MessageSquareText],
              ['font', 'Font', Type],
              ['styles', 'Style', Palette],
              ['animations', 'Motion', Sparkles],
              ['export', 'Export', Download],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={subTab === id}
              onClick={() => setSubTab(id)}
              className={`min-w-0 flex flex-col items-center gap-0.5 rounded-md pt-1.5 pb-1 transition-colors ${
                subTab === id
                  ? 'bg-[#FF6B2B] text-[#09090B] font-semibold'
                  : 'text-[#A1A1AA] hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="w-full truncate text-center text-[9px] tracking-tight leading-tight">{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Sub-Tab Content Container */}
      <div className="flex-1 p-3 space-y-3">
        {/* ==================== SUB-TAB 1: WORDS FX & TIMELINE ==================== */}
        {subTab === 'words' && (
          <div className="space-y-2.5">
            <Section
              icon={Rows3}
              title="Grouping & timing"
              action={
                <button
                  type="button"
                  onClick={() => {
                    const n = rechunkCaptionsFromCurrent(wordsPerChunk, activeStyle);
                    if (n === 0) {
                      generateCaptionsFromTranscript({
                        maxWordsPerClip: wordsPerChunk,
                        styleTemplate: activeStyle,
                      });
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-[#FF6B2B] hover:bg-[#FF8552] text-[#09090B] font-semibold px-2 py-0.5 text-[10px] transition-colors"
                >
                  <Wand2 className="w-3 h-3" aria-hidden="true" />
                  Auto group
                </button>
              }
            >
              <label className="block space-y-1">
                <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                  <span>Words on screen</span>
                  <strong className="text-white font-semibold tabular-nums">{wordsPerChunk}</strong>
                </span>
                <input
                  type="range"
                  min={1}
                  max={8}
                  step={1}
                  value={wordsPerChunk}
                  onChange={(e) => setWordsPerChunk(Number(e.target.value))}
                  className="w-full accent-[#FF6B2B]"
                />
              </label>
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <span className="text-[#A1A1AA]">Shift all captions</span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => nudgeAllCaptions(-0.1)}
                    className={`${ghostBtn} px-1.5 py-0.5 text-[10px] tabular-nums`}
                    title="Move every caption 0.1 s earlier"
                  >
                    <ChevronsLeft className="w-3 h-3" aria-hidden="true" />
                    0.1s
                  </button>
                  <button
                    type="button"
                    onClick={() => nudgeAllCaptions(0.1)}
                    className={`${ghostBtn} px-1.5 py-0.5 text-[10px] tabular-nums`}
                    title="Move every caption 0.1 s later"
                  >
                    0.1s
                    <ChevronsRight className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </Section>

            {captionClips.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/15 bg-[#0B0B0D] p-5 text-center space-y-2.5">
                <MessageSquareText className="w-6 h-6 mx-auto text-[#71717A]" aria-hidden="true" />
                <p className="text-[11px] text-[#A1A1AA]">
                  No captions yet. Build word-timed captions from your transcript, or add one by hand.
                </p>
                <div className="flex justify-center gap-2">
                  {project.words.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        generateCaptionsFromTranscript({
                          maxWordsPerClip: wordsPerChunk,
                          styleTemplate: activeStyle,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-[#FF6B2B] hover:bg-[#FF8552] text-[#09090B] font-semibold px-3 py-1.5 text-[11px] transition-colors"
                    >
                      <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
                      From transcript
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleAddManualCaption}
                    className={`${ghostBtn} rounded-lg px-3 py-1.5 text-[11px]`}
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Add caption
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {captionClips.map((clip, cIdx) => {
                  if (clip.payload.type !== 'caption') return null;
                  const data = clip.payload.data;
                  const isLive = playheadSec >= clip.start && playheadSec <= clip.end;
                  const isSelected = selectedCaptionClip?.id === clip.id;
                  const words = getEffectiveCaptionWords(data, clip.start, clip.end);
                  const stackLen = data.stackLayout?.stacks?.length || 1;
                  const isEditingInline = inlineEditingClipId === clip.id;

                  return (
                    <div
                      key={clip.id}
                      onClick={() => {
                        setSelectedClipId(clip.id);
                        onSeek(clip.start + 0.02);
                      }}
                      className={`rounded-xl border p-2 space-y-1.5 cursor-pointer transition-colors ${
                        isLive
                          ? 'border-[#FF6B2B] bg-[#FF6B2B]/[0.07]'
                          : isSelected
                            ? 'border-[#FF6B2B]/50 bg-[#0B0B0D]'
                            : 'border-white/[0.08] bg-[#0B0B0D] hover:border-white/20'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="px-1.5 py-0.5 rounded bg-[#1F1F24] text-[#D4D4D8] font-semibold tabular-nums">
                            {cIdx + 1}
                          </span>
                          <span className="font-mono text-[#A1A1AA] tabular-nums truncate">
                            {formatTimecode(clip.start)} – {formatTimecode(clip.end)}
                          </span>
                          {isLive && (
                            <span className="inline-flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wider text-[#FF8C5A]">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#FF6B2B]" aria-hidden="true" />
                              Live
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setStackBuilderClipId(clip.id);
                            }}
                            className={`inline-flex items-center gap-1 h-6 px-1.5 rounded-md text-[10px] transition-colors ${
                              stackLen > 1
                                ? 'bg-[#FF6B2B]/15 text-[#FF8C5A] hover:bg-[#FF6B2B]/25'
                                : 'text-[#A1A1AA] hover:text-white hover:bg-white/[0.06]'
                            }`}
                            title="Multi-line stack layout"
                            aria-label="Multi-line stack layout"
                          >
                            <Rows3 className="w-3.5 h-3.5" aria-hidden="true" />
                            {stackLen > 1 && <span className="tabular-nums">{stackLen}</span>}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isEditingInline) {
                                setInlineEditingClipId(null);
                              } else {
                                setInlineEditingClipId(clip.id);
                                setInlineTextDraft(words.map((w) => w.word).join(' '));
                              }
                            }}
                            className={`inline-flex items-center justify-center w-6 h-6 rounded-md transition-colors ${
                              isEditingInline
                                ? 'bg-white/[0.1] text-white'
                                : 'text-[#A1A1AA] hover:text-white hover:bg-white/[0.06]'
                            }`}
                            title="Edit caption text"
                            aria-label="Edit caption text"
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleAddWordToClip(clip);
                            }}
                            className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[#A1A1AA] hover:text-white hover:bg-white/[0.06] transition-colors"
                            title="Add a word"
                            aria-label="Add a word"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {isEditingInline && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="rounded-lg border border-white/[0.1] bg-[#131316] p-2 space-y-1.5"
                        >
                          <textarea
                            rows={2}
                            value={inlineTextDraft}
                            onChange={(e) => setInlineTextDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                e.preventDefault();
                                handleSaveInlineText(clip);
                              }
                            }}
                            className="w-full rounded-md bg-[#0B0B0D] border border-white/[0.08] focus:border-[#FF6B2B]/60 outline-none px-2 py-1 text-xs"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInlineEditingClipId(null)}
                              className={`${ghostBtn} px-2 py-0.5 text-[10px]`}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveInlineText(clip)}
                              className="px-2 py-0.5 rounded-md bg-[#FF6B2B] hover:bg-[#FF8552] text-[#09090B] font-semibold text-[10px] transition-colors"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Clickable Word Pills */}
                      <div className="rounded-lg bg-[#131316] border border-white/[0.06] p-1.5 flex flex-wrap gap-1">
                        {data.stackLayout && data.stackLayout.stacks.length > 1 ? (
                          data.stackLayout.stacks.map((st, sIdx) => (
                            <div
                              key={st.id}
                              className="w-full flex flex-wrap items-center gap-1 py-0.5"
                            >
                              <span className="text-[9px] font-semibold px-1 rounded bg-[#1F1F24] text-[#71717A]">
                                L{sIdx + 1}
                              </span>
                              {st.wordIndices.map((wIdx) => {
                                const wObj = words[wIdx];
                                if (!wObj) return null;
                                const hasFx = Boolean(
                                  wObj.customAnim ||
                                    wObj.customColor ||
                                    wObj.customBg ||
                                    wObj.emoji,
                                );
                                return (
                                  <button
                                    key={wIdx}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveWordModal({ clipId: clip.id, wordIdx: wIdx });
                                    }}
                                    title={hasFx ? 'Word has its own effects — click to edit' : 'Click to style this word'}
                                    className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium border transition-colors ${
                                      hasFx
                                        ? 'border-[#FF6B2B]/60 bg-[#FF6B2B]/10 text-[#FFB38F]'
                                        : 'border-white/[0.08] bg-[#1F1F24] text-[#E4E4E7] hover:border-[#FF6B2B]/60'
                                    }`}
                                  >
                                    {wObj.emoji && <span>{wObj.emoji}</span>}
                                    <span>{wObj.word}</span>
                                    {wObj.customAnim && (
                                      <span className="text-[8.5px] px-1 rounded bg-black/40 text-[#A1A1AA]">
                                        {wObj.customAnim.replace(/_/g, ' ')}
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          ))
                        ) : (
                          words.map((wObj, wIdx) => {
                            const hasFx = Boolean(
                              wObj.customAnim ||
                                wObj.customColor ||
                                wObj.customBg ||
                                wObj.emoji,
                            );
                            return (
                              <button
                                key={wIdx}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveWordModal({ clipId: clip.id, wordIdx: wIdx });
                                }}
                                title={hasFx ? 'Word has its own effects — click to edit' : 'Click to style this word'}
                                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium border transition-colors ${
                                  hasFx
                                    ? 'border-[#FF6B2B]/60 bg-[#FF6B2B]/10 text-[#FFB38F]'
                                    : 'border-white/[0.08] bg-[#1F1F24] text-[#E4E4E7] hover:border-[#FF6B2B]/60'
                                }`}
                              >
                                {wObj.emoji && <span>{wObj.emoji}</span>}
                                <span>{wObj.word}</span>
                                {wObj.customAnim && (
                                  <span className="text-[8.5px] px-1 rounded bg-black/40 text-[#A1A1AA]">
                                    {wObj.customAnim.replace(/_/g, ' ')}
                                  </span>
                                )}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ==================== SUB-TAB 2: FONT & TYPOGRAPHY ==================== */}
        {subTab === 'font' && (
          <div className="space-y-2.5">
            <Section icon={Type} title="Typeface">
            <label className="block">
              <span className="sr-only">Font family</span>
              <select
                value={activeStyle.fontFamily}
                onChange={(e) => commitStylePatch({ fontFamily: e.target.value })}
                className={fieldCls}
                style={{ fontFamily: activeStyle.fontFamily }}
              >
                <optgroup label="Popular Creator Fonts">
                  {CREATOR_FONT_OPTIONS.filter((f) => f.group === 'Creator').map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Standard System Fonts">
                  {CREATOR_FONT_OPTIONS.filter((f) => f.group === 'System').map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </optgroup>
                {(localFonts.length > 0 || uploadedFonts.length > 0) && (
                  <optgroup label="Custom / Installed PC Fonts">
                    {uploadedFonts.map((uf) => (
                      <option key={`up-${uf}`} value={uf}>
                        {uf} (Uploaded)
                      </option>
                    ))}
                    {localFonts.map((lf) => (
                      <option key={`pc-${lf}`} value={lf}>
                        {lf} (PC Installed)
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => void handleScanLocalFonts()}
                className={`${ghostBtn} rounded-lg px-2 py-1.5 text-[10px]`}
              >
                <Monitor className="w-3 h-3" aria-hidden="true" />
                Use PC fonts
              </button>
              <label className={`${ghostBtn} rounded-lg px-2 py-1.5 text-[10px] cursor-pointer`}>
                <Upload className="w-3 h-3" aria-hidden="true" />
                Upload font
                <input
                  type="file"
                  accept=".ttf,.otf,.woff,.woff2"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.currentTarget.value = '';
                    if (f) void handleUploadFont(f);
                  }}
                />
              </label>
            </div>
            </Section>

            <Section icon={PenLine} title="Size & spacing">
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                  <span>Font Size</span>
                  <strong className="text-[#FF8C5A]">{activeStyle.fontSize}px</strong>
                </span>
                <input
                  type="range"
                  min={20}
                  max={140}
                  step={1}
                  value={activeStyle.fontSize}
                  onChange={(e) => commitStylePatch({ fontSize: Number(e.target.value) })}
                  className="w-full accent-[#FF6B2B]"
                />
              </label>

              <label className="space-y-1">
                <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                  <span>Font Weight</span>
                  <strong className="text-[#FF8C5A]">{activeStyle.fontWeight}</strong>
                </span>
                <input
                  type="range"
                  min={400}
                  max={900}
                  step={100}
                  value={activeStyle.fontWeight}
                  onChange={(e) =>
                    commitStylePatch({
                      fontWeight: Number(e.target.value) as CaptionPayload['fontWeight'],
                    })
                  }
                  className="w-full accent-[#FF6B2B]"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-[10.5px] text-[#A1A1AA] block">Text Transform</span>
                <select
                  value={
                    activeStyle.textTransform ?? (activeStyle.uppercase ? 'uppercase' : 'none')
                  }
                  onChange={(e) => {
                    const mode = e.target.value as CaptionTextTransform;
                    commitStylePatch({
                      textTransform: mode,
                      uppercase: mode === 'uppercase',
                    });
                  }}
                  className={`${fieldCls} !py-1`}
                >
                  <option value="uppercase">UPPERCASE</option>
                  <option value="capitalize">Capitalize Words</option>
                  <option value="lowercase">lowercase</option>
                  <option value="none">Original Text</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                  <span>Letter Spacing</span>
                  <strong className="text-[#FF8C5A]">{activeStyle.letterSpacing ?? 1}px</strong>
                </span>
                <input
                  type="range"
                  min={-3}
                  max={10}
                  step={0.5}
                  value={activeStyle.letterSpacing ?? 1}
                  onChange={(e) =>
                    commitStylePatch({ letterSpacing: Number(e.target.value) })
                  }
                  className="w-full accent-[#FF6B2B]"
                />
              </label>
            </div>
            </Section>
          </div>
        )}

        {/* ==================== SUB-TAB 3: STYLES, PATTERNS, PATH & 3D ==================== */}
        {subTab === 'styles' && (
          <div className="space-y-2.5">
            <Section icon={Palette} title="Colour & outline">
            <div className="grid grid-cols-2 gap-2">
              <ColorField
                label="Text"
                value={activeStyle.textColor}
                onChange={(v) => commitStylePatch({ textColor: v })}
              />
              <ColorField
                label="Spoken word"
                value={activeStyle.activeWordColor}
                onChange={(v) => commitStylePatch({ activeWordColor: v })}
              />
              <ColorField
                label="Outline"
                value={activeStyle.strokeColor}
                onChange={(v) => commitStylePatch({ strokeColor: v })}
              />
              <label className="space-y-1">
                <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                  <span>Outline width</span>
                  <strong className="text-[#FF8C5A]">{activeStyle.strokeWidth}px</strong>
                </span>
                <input
                  type="range"
                  min={0}
                  max={25}
                  step={1}
                  value={activeStyle.strokeWidth}
                  onChange={(e) => commitStylePatch({ strokeWidth: Number(e.target.value) })}
                  className="w-full accent-[#FF6B2B]"
                />
              </label>
            </div>
            </Section>

            <Section icon={SunDim} title="Shadow & glow">
              <div className="grid grid-cols-2 gap-2">
                <ColorField
                  label="Colour"
                  value={activeStyle.shadowColor ?? '#000000'}
                  onChange={(v) => commitStylePatch({ shadowColor: v })}
                />
                <label className="space-y-1">
                  <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                    <span>Blur</span>
                    <strong className="text-[#FF8C5A]">{activeStyle.shadowBlur ?? 12}px</strong>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={40}
                    step={1}
                    value={activeStyle.shadowBlur ?? 12}
                    onChange={(e) => commitStylePatch({ shadowBlur: Number(e.target.value) })}
                    className="w-full accent-[#FF6B2B]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                    <span>Drop</span>
                    <strong className="text-[#FF8C5A]">{activeStyle.shadowOffsetY ?? 4}px</strong>
                  </span>
                  <input
                    type="range"
                    min={-20}
                    max={30}
                    step={1}
                    value={activeStyle.shadowOffsetY ?? 4}
                    onChange={(e) => commitStylePatch({ shadowOffsetY: Number(e.target.value) })}
                    className="w-full accent-[#FF6B2B]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                    <span>Strength</span>
                    <strong className="text-[#FF8C5A]">
                      {Math.round((activeStyle.shadowOpacity ?? 0.9) * 100)}%
                    </strong>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round((activeStyle.shadowOpacity ?? 0.9) * 100)}
                    onChange={(e) =>
                      commitStylePatch({ shadowOpacity: Number(e.target.value) / 100 })
                    }
                    className="w-full accent-[#FF6B2B]"
                  />
                </label>
              </div>
            </Section>

            <Section icon={Square} title="Background">
              {(() => {
                const bgValue: CaptionBgStyle =
                  activeStyle.bgStyle ?? (activeStyle.backgroundOpacity > 0.01 ? 'solid' : 'none');
                return (
                  <div className="grid grid-cols-4 gap-0.5 rounded-lg bg-[#131316] p-0.5 border border-white/[0.06] text-[10px]">
                    {(
                      [
                        ['none', 'None'],
                        ['solid', 'Box'],
                        ['pill', 'Pill'],
                        ['pattern', 'Pattern'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={bgValue === id}
                        onClick={() =>
                          commitStylePatch({
                            bgStyle: id,
                            backgroundOpacity: id === 'none' ? 0 : activeStyle.backgroundOpacity || 0.75,
                          })
                        }
                        className={`py-1 rounded-md font-semibold transition-colors ${
                          bgValue === id
                            ? 'bg-[#FF6B2B] text-[#09090B]'
                            : 'text-[#A1A1AA] hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                );
              })()}

              {activeStyle.bgStyle === 'pattern' && (
                <div className="grid grid-cols-3 gap-1">
                  {(['stripes', 'dots', 'grid', 'carbon', 'hazard'] as const).map((pat) => (
                    <button
                      key={pat}
                      type="button"
                      onClick={() => commitStylePatch({ bgPattern: pat })}
                      className={`py-1 rounded-md text-[10px] capitalize transition-colors ${
                        (activeStyle.bgPattern ?? 'stripes') === pat
                          ? 'bg-white text-[#09090B] font-semibold'
                          : 'bg-[#1F1F24] text-[#A1A1AA] hover:text-white'
                      }`}
                    >
                      {pat}
                    </button>
                  ))}
                  <label
                    className={`inline-flex items-center justify-center gap-1 py-1 rounded-md text-[10px] cursor-pointer transition-colors ${
                      activeStyle.bgPattern === 'custom'
                        ? 'bg-white text-[#09090B] font-semibold'
                        : 'bg-[#1F1F24] text-[#A1A1AA] hover:text-white'
                    }`}
                  >
                    <ImagePlus className="w-3 h-3" aria-hidden="true" />
                    Image
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.currentTarget.value = '';
                        if (!f) return;
                        const r = new FileReader();
                        r.onload = (ev) => {
                          const dataUrl = String(ev.target?.result || '');
                          if (dataUrl) {
                            commitStylePatch({ bgPattern: 'custom', bgPatternImgUrl: dataUrl });
                          }
                        };
                        r.readAsDataURL(f);
                      }}
                    />
                  </label>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <ColorField
                  label="Colour"
                  value={activeStyle.backgroundColor}
                  onChange={(v) => commitStylePatch({ backgroundColor: v })}
                />
                <label className="space-y-1">
                  <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                    <span>Opacity</span>
                    <strong className="text-[#FF8C5A]">
                      {Math.round(activeStyle.backgroundOpacity * 100)}%
                    </strong>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(activeStyle.backgroundOpacity * 100)}
                    onChange={(e) =>
                      commitStylePatch({ backgroundOpacity: Number(e.target.value) / 100 })
                    }
                    className="w-full accent-[#FF6B2B]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                    <span>Padding</span>
                    <strong className="text-[#FF8C5A]">{activeStyle.bgPadding ?? 16}px</strong>
                  </span>
                  <input
                    type="range"
                    min={4}
                    max={40}
                    step={2}
                    value={activeStyle.bgPadding ?? 16}
                    onChange={(e) => commitStylePatch({ bgPadding: Number(e.target.value) })}
                    className="w-full accent-[#FF6B2B]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                    <span>Radius</span>
                    <strong className="text-[#FF8C5A]">{activeStyle.bgRadius ?? 12}px</strong>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={50}
                    step={2}
                    value={activeStyle.bgRadius ?? 12}
                    onChange={(e) => commitStylePatch({ bgRadius: Number(e.target.value) })}
                    className="w-full accent-[#FF6B2B]"
                  />
                </label>
              </div>
            </Section>

            <Section icon={Move} title="Position & blend">
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                    <span>Height on screen</span>
                    <strong className="text-[#FF8C5A]">{activeStyle.positionY}%</strong>
                  </span>
                  <input
                    type="range"
                    min={10}
                    max={92}
                    step={1}
                    value={activeStyle.positionY}
                    onChange={(e) => commitStylePatch({ positionY: Number(e.target.value) })}
                    className="w-full accent-[#FF6B2B]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                    <span>Opacity</span>
                    <strong className="text-[#FF8C5A]">
                      {Math.round(activeStyle.opacity * 100)}%
                    </strong>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(activeStyle.opacity * 100)}
                    onChange={(e) => commitStylePatch({ opacity: Number(e.target.value) / 100 })}
                    className="w-full accent-[#FF6B2B]"
                  />
                </label>
              </div>
              <select
                value={activeStyle.blendMode}
                onChange={(e) =>
                  commitStylePatch({ blendMode: e.target.value as CaptionBlendMode })
                }
                className={fieldCls}
                aria-label="Blend mode"
              >
                {ALL_BLEND_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    Blend: {m.label}
                  </option>
                ))}
                <option value="color">Blend: Color Tint</option>
                <option value="lighter">Blend: Add / Lighter</option>
              </select>
            </Section>

            <Section
              icon={Spline}
              title="Text path"
              action={
                <button
                  type="button"
                  onClick={() => setPathDrawerOpen(true)}
                  className={`${ghostBtn} px-2 py-0.5 text-[10px]`}
                >
                  <PenTool className="w-3 h-3" aria-hidden="true" />
                  Draw
                </button>
              }
            >
              <select
                aria-label="Path shape"
                value={activeStyle.path?.shape ?? 'none'}
                onChange={(e) => {
                  const shape = e.target.value as CaptionPathShape;
                  commitStylePatch({
                    path: {
                      curvature: 40,
                      radius: 350,
                      angle: 0,
                      autoOrient: true,
                      ...activeStyle.path,
                      shape,
                    },
                  });
                }}
                className={fieldCls}
              >
                <option value="none">Straight line</option>
                <option value="arc_up">Arc up</option>
                <option value="arc_down">Arc down</option>
                <option value="wave_s">S-curve wave</option>
                <option value="wave_double">Double wave</option>
                <option value="circle_ring">Circle</option>
                <option value="spiral">Spiral</option>
                <option value="diagonal_slant">Diagonal</option>
                <option value="arch_bridge">Arch bridge</option>
                <option value="v_zigzag">Chevron</option>
                <option value="custom_drawn">Custom drawn</option>
              </select>

              {(activeStyle.path?.shape ?? 'none') !== 'none' && (
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-0.5">
                    <span className="flex justify-between text-[10px] text-[#A1A1AA]">
                      <span>Curvature</span>
                      <strong className="text-[#FF8C5A]">
                        {activeStyle.path?.curvature ?? 40}%
                      </strong>
                    </span>
                    <input
                      type="range"
                      min={-100}
                      max={100}
                      step={2}
                      value={activeStyle.path?.curvature ?? 40}
                      onChange={(e) =>
                        commitStylePatch({
                          path: {
                            shape: 'arc_up',
                            radius: 350,
                            angle: 0,
                            ...activeStyle.path,
                            curvature: Number(e.target.value),
                          },
                        })
                      }
                      className="w-full accent-[#FF6B2B]"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="flex justify-between text-[10px] text-[#A1A1AA]">
                      <span>Radius</span>
                      <strong className="text-[#FF8C5A]">
                        {activeStyle.path?.radius ?? 350}px
                      </strong>
                    </span>
                    <input
                      type="range"
                      min={100}
                      max={900}
                      step={10}
                      value={activeStyle.path?.radius ?? 350}
                      onChange={(e) =>
                        commitStylePatch({
                          path: {
                            shape: 'circle_ring',
                            curvature: 40,
                            angle: 0,
                            ...activeStyle.path,
                            radius: Number(e.target.value),
                          },
                        })
                      }
                      className="w-full accent-[#FF6B2B]"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="flex justify-between text-[10px] text-[#A1A1AA]">
                      <span>Rotation</span>
                      <strong className="text-[#FF8C5A]">{activeStyle.path?.angle ?? 0}°</strong>
                    </span>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={5}
                      value={activeStyle.path?.angle ?? 0}
                      onChange={(e) =>
                        commitStylePatch({
                          path: {
                            shape: activeStyle.path?.shape ?? 'arc_up',
                            curvature: 40,
                            radius: 350,
                            ...activeStyle.path,
                            angle: Number(e.target.value),
                          },
                        })
                      }
                      className="w-full accent-[#FF6B2B]"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      commitStylePatch({
                        path: {
                          shape: 'none',
                          curvature: 40,
                          radius: 350,
                          angle: 0,
                          customPoints: null,
                        },
                      })
                    }
                    className={`${ghostBtn} self-end py-1 text-[10px]`}
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    Reset
                  </button>
                </div>
              )}
            </Section>

            <Section
              icon={Box}
              title="3D perspective"
              action={
                <button
                  type="button"
                  onClick={() => commitStylePatch({ perspective: apply3DPresetConfig('none') })}
                  className={`${ghostBtn} px-2 py-0.5 text-[10px]`}
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  Reset
                </button>
              }
            >
              <select
                aria-label="3D preset"
                value={activeStyle.perspective?.preset ?? 'none'}
                onChange={(e) =>
                  commitStylePatch({
                    perspective: apply3DPresetConfig(e.target.value as CaptionPerspectivePreset),
                  })
                }
                className={fieldCls}
              >
                <option value="none">Flat (no 3D)</option>
                <option value="star_wars">Receding crawl</option>
                <option value="billboard_left">Left wall</option>
                <option value="billboard_right">Right wall</option>
                <option value="ground_floor">Floor</option>
                <option value="ceiling_tilt">Ceiling</option>
                <option value="isometric_left">Isometric left</option>
                <option value="isometric_right">Isometric right</option>
                <option value="hero_3d_pop">3D pop</option>
                <option value="custom_3d">Custom</option>
              </select>

              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['Tilt', 'rotateX', -75, 75, 1, '°'],
                    ['Turn', 'rotateY', -75, 75, 1, '°'],
                    ['Roll', 'rotateZ', -180, 180, 2, '°'],
                    ['Lens depth', 'depth', 200, 2500, 50, 'px'],
                    ['Distance', 'zDist', -400, 400, 10, 'px'],
                  ] as const
                ).map(([lbl, key, minV, maxV, stepV, unit]) => {
                  const val = activeStyle.perspective?.[key] ?? (key === 'depth' ? 800 : 0);
                  return (
                    <label key={key} className="space-y-0.5">
                      <span className="flex justify-between text-[10px] text-[#A1A1AA]">
                        <span>{lbl}</span>
                        <strong className="text-[#FF8C5A]">
                          {val}
                          {unit}
                        </strong>
                      </span>
                      <input
                        type="range"
                        min={minV}
                        max={maxV}
                        step={stepV}
                        value={val}
                        onChange={(e) =>
                          commitStylePatch({
                            perspective: {
                              rotateX: 0,
                              rotateY: 0,
                              rotateZ: 0,
                              depth: 800,
                              zDist: 0,
                              vpY: 0,
                              ...activeStyle.perspective,
                              preset: 'custom_3d',
                              [key]: Number(e.target.value),
                            },
                          })
                        }
                        className="w-full accent-[#FF6B2B]"
                      />
                    </label>
                  );
                })}
              </div>
            </Section>
          </div>
        )}

        {/* ==================== SUB-TAB 4: ANIMATIONS GALLERY ==================== */}
        {subTab === 'animations' && (
          <div className="space-y-2.5">
            <Section icon={Sparkles} title="Motion">
              <div className="grid grid-cols-2 gap-0.5 rounded-lg bg-[#131316] p-0.5 border border-white/[0.06] text-[10px]">
                <button
                  type="button"
                  aria-pressed={(activeStyle.animScope ?? 'word') === 'word'}
                  onClick={() => commitStylePatch({ animScope: 'word' })}
                  title="Words animate one after another as they are spoken"
                  className={`inline-flex items-center justify-center gap-1 py-1 rounded-md font-semibold transition-colors ${
                    (activeStyle.animScope ?? 'word') === 'word'
                      ? 'bg-[#FF6B2B] text-[#09090B]'
                      : 'text-[#A1A1AA] hover:text-white'
                  }`}
                >
                  <Type className="w-3 h-3" aria-hidden="true" />
                  Word by word
                </button>
                <button
                  type="button"
                  aria-pressed={activeStyle.animScope === 'group'}
                  onClick={() => commitStylePatch({ animScope: 'group' })}
                  title="The whole caption animates together"
                  className={`inline-flex items-center justify-center gap-1 py-1 rounded-md font-semibold transition-colors ${
                    activeStyle.animScope === 'group'
                      ? 'bg-[#FF6B2B] text-[#09090B]'
                      : 'text-[#A1A1AA] hover:text-white'
                  }`}
                >
                  <Rows3 className="w-3 h-3" aria-hidden="true" />
                  Whole caption
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-0.5">
                  <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                    <span>Pop size</span>
                    <strong className="text-[#FF8C5A]">
                      {(activeStyle.animScale ?? 1.25).toFixed(2)}x
                    </strong>
                  </span>
                  <input
                    type="range"
                    min={1.05}
                    max={1.6}
                    step={0.05}
                    value={activeStyle.animScale ?? 1.25}
                    onChange={(e) => commitStylePatch({ animScale: Number(e.target.value) })}
                    className="w-full accent-[#FF6B2B]"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="flex justify-between text-[10.5px] text-[#A1A1AA]">
                    <span>Dim unspoken</span>
                    <strong className="text-[#FF8C5A]">
                      {Math.round((activeStyle.inactiveDim ?? 0.3) * 100)}%
                    </strong>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round((activeStyle.inactiveDim ?? 0.3) * 100)}
                    onChange={(e) => commitStylePatch({ inactiveDim: Number(e.target.value) / 100 })}
                    className="w-full accent-[#FF6B2B]"
                  />
                </label>
              </div>
            </Section>

            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                placeholder={`Search ${CAPTION_ANIMATION_CATALOG.length} animations…`}
                value={animSearch}
                onChange={(e) => setAnimSearch(e.target.value)}
                className="w-full rounded-lg bg-[#0B0B0D] border border-white/[0.08] focus:border-[#FF6B2B]/60 outline-none pl-8 pr-2.5 py-1.5 text-[11px]"
              />
            </div>

            {favAnims.length > 0 && !animSearch.trim() && (
              <div className="space-y-1.5">
                <h4 className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
                  <Star className="w-3 h-3 text-[#FF6B2B] fill-[#FF6B2B]" aria-hidden="true" />
                  Favourites
                </h4>
                <div className="grid grid-cols-2 gap-1.5">
                  {favAnims.map((favId) => {
                    const desc = CAPTION_ANIMATION_CATALOG.find((a) => a.id === favId);
                    return desc ? renderAnimCard(desc, 'fav-') : null;
                  })}
                </div>
              </div>
            )}

            {favAnims.length > 0 && !animSearch.trim() && (
              <h4 className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
                <Sparkles className="w-3 h-3 text-[#FF6B2B]" aria-hidden="true" />
                All animations
              </h4>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              {filteredAnims.map((desc) => renderAnimCard(desc, ''))}
            </div>
            {filteredAnims.length === 0 && (
              <p className="text-center text-[11px] text-[#71717A] py-4">No animations match “{animSearch}”.</p>
            )}
          </div>
        )}

        {/* ==================== SUB-TAB 5: SUBTITLE FILE EXPORT ==================== */}
        {subTab === 'export' && (
          <div className="space-y-2.5">
            <Section icon={Download} title="Subtitle files">
              <p className="text-[11px] leading-relaxed text-[#A1A1AA]">
                Save the timed captions as a subtitle or text file. To burn the styled, animated captions into the
                video, use <strong className="text-white font-semibold">Export</strong> in the top bar.
              </p>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={captionClips.length === 0}
                  onClick={() => {
                    downloadTextFile(
                      captionsToSrt(project.clips),
                      `${project.name || 'captions'}.srt`,
                      'text/plain;charset=utf-8',
                    );
                    setStatusMessage('Downloaded .SRT captions.');
                  }}
                  className={`${ghostBtn} rounded-lg py-2 text-[11px] disabled:opacity-40 disabled:pointer-events-none`}
                >
                  <FileText className="w-3.5 h-3.5 text-[#A1A1AA]" aria-hidden="true" />
                  .SRT
                </button>
                <button
                  type="button"
                  disabled={captionClips.length === 0}
                  onClick={() => {
                    downloadTextFile(
                      captionsToVtt(project.clips),
                      `${project.name || 'captions'}.vtt`,
                      'text/vtt;charset=utf-8',
                    );
                    setStatusMessage('Downloaded .VTT captions.');
                  }}
                  className={`${ghostBtn} rounded-lg py-2 text-[11px] disabled:opacity-40 disabled:pointer-events-none`}
                >
                  <FileText className="w-3.5 h-3.5 text-[#A1A1AA]" aria-hidden="true" />
                  .VTT
                </button>
                <button
                  type="button"
                  disabled={captionClips.length === 0}
                  onClick={() => {
                    downloadTextFile(
                      captionsToTxt(project.clips),
                      `${project.name || 'transcript'}.txt`,
                      'text/plain;charset=utf-8',
                    );
                    setStatusMessage('Downloaded .TXT transcript.');
                  }}
                  className={`${ghostBtn} rounded-lg py-2 text-[11px] disabled:opacity-40 disabled:pointer-events-none`}
                >
                  <FileText className="w-3.5 h-3.5 text-[#A1A1AA]" aria-hidden="true" />
                  .TXT
                </button>
              </div>
            </Section>

            {captionClips.length > 0 && (
              <button
                type="button"
                onClick={() => clearAllCaptions()}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0B0B0D] hover:bg-red-500/10 hover:border-red-500/30 py-2 text-[11px] font-medium text-[#A1A1AA] hover:text-red-300 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Remove all captions ({captionClips.length})
              </button>
            )}
          </div>
        )}
      </div>

      {/* Modals */}
      {activeWordModal && modalWordClip && modalWordClip.payload.type === 'caption' && modalWordItem && (
        <WordFxModal
          word={modalWordItem}
          wordIndex={activeWordModal.wordIdx}
          canMergeNext={activeWordModal.wordIdx < modalWordItems.length - 1}
          canSplitHere={
            activeWordModal.wordIdx > 0 && activeWordModal.wordIdx < modalWordItems.length
          }
          defaultHighlightColor={modalWordClip.payload.data.activeWordColor}
          onClose={() => setActiveWordModal(null)}
          onSave={(updatedWord) => {
            if (modalWordClip.payload.type !== 'caption') return;
            const nextWords = modalWordItems.map((w, idx) =>
              idx === activeWordModal.wordIdx ? updatedWord : w,
            );
            const minStart = Math.min(modalWordClip.start, ...nextWords.map((w) => w.start));
            const maxEnd = Math.max(modalWordClip.end, ...nextWords.map((w) => w.end));
            updateClip(modalWordClip.id, {
              start: Number(minStart.toFixed(3)),
              end: Number(maxEnd.toFixed(3)),
              payload: {
                type: 'caption',
                data: {
                  ...modalWordClip.payload.data,
                  text: nextWords.map((w) => w.word).join(' '),
                  wordItems: nextWords,
                  words: nextWords.map((w, i) => ({
                    index: i,
                    start: w.start,
                    end: w.end,
                    text: w.word,
                    clean: w.word.toLowerCase(),
                  })),
                },
              },
            });
            setActiveWordModal(null);
          }}
          onMergeNext={() => {
            mergeCaptionWordWithNext(modalWordClip.id, activeWordModal.wordIdx);
            setActiveWordModal(null);
          }}
          onSplitHere={() => {
            splitCaptionClipAtWord(modalWordClip.id, activeWordModal.wordIdx);
            setActiveWordModal(null);
          }}
          onDeleteWord={() => {
            deleteCaptionWord(modalWordClip.id, activeWordModal.wordIdx);
            setActiveWordModal(null);
          }}
        />
      )}

      {stackClip && stackClip.payload.type === 'caption' && (
        <StackBuilderModal
          captionNumber={stackClipIndex + 1}
          words={getEffectiveCaptionWords(stackClip.payload.data, stackClip.start, stackClip.end)}
          globalStyle={stackClip.payload.data}
          initialLayout={stackClip.payload.data.stackLayout}
          onClose={() => setStackBuilderClipId(null)}
          onApplyPresetToAll={(presetOrDraft) => {
            applyStackLayoutToAllCaptions(presetOrDraft);
            setStatusMessage('Applied stack layout across all captions.');
          }}
          onApply={(layout, applyToAllFlag) => {
            if (applyToAllFlag) {
              applyStackLayoutToAllCaptions(layout);
              setStatusMessage(`Applied stack layout across all ${captionClips.length} captions.`);
            } else if (stackClip.payload.type === 'caption') {
              const items = getEffectiveCaptionWords(
                stackClip.payload.data,
                stackClip.start,
                stackClip.end,
              );
              updateClip(stackClip.id, {
                payload: {
                  type: 'caption',
                  data: {
                    ...stackClip.payload.data,
                    wordItems: items,
                    stackLayout: layout,
                  },
                },
              });
            }
            setStackBuilderClipId(null);
          }}
        />
      )}

      {pathDrawerOpen && (
        <CustomPathDrawerModal
          title="Draw freehand or place waypoints to bend captions along any custom curve."
          initialPoints={activeStyle.path?.customPoints}
          initialAutoOrient={activeStyle.path?.autoOrient !== false}
          initialClosedLoop={Boolean(activeStyle.path?.closedLoop)}
          onClose={() => setPathDrawerOpen(false)}
          onApply={({ points, autoOrient, closedLoop }) => {
            commitStylePatch({
              path: {
                curvature: 40,
                radius: 350,
                angle: 0,
                ...activeStyle.path,
                shape: 'custom_drawn',
                customPoints: points,
                autoOrient,
                closedLoop,
              },
            });
            setPathDrawerOpen(false);
          }}
        />
      )}
    </div>
  );
}
