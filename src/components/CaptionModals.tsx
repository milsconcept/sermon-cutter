import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Brush,
  ChevronDown,
  ChevronUp,
  Copy,
  Link2,
  MapPin,
  PenTool,
  Rows3,
  Scissors,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  ALL_BLEND_MODES,
  type CaptionAnimationStyle,
  type CaptionBgPattern,
  type CaptionBgStyle,
  type CaptionBlendMode,
  type CaptionPathPoint,
  type CaptionPathShape,
  type CaptionPayload,
  type CaptionPerspectivePreset,
  type CaptionSavedStackPreset,
  type CaptionStackLayout,
  type CaptionStackLineStyle,
  type CaptionStackPresetId,
  type CaptionWordItem,
} from '../types/project';
import { CAPTION_ANIMATION_CATALOG, CREATOR_FONT_OPTIONS } from '../lib/captionAnimations';
import {
  apply3DPresetConfig,
  createStackLayoutFromPreset,
  deleteSavedStackPreset,
  evaluatePathLayout,
  generateStarterPathPoints,
  loadSavedStackPresets,
  saveCustomStackPreset,
  smoothPointsArray,
  splitWordsForPreset,
} from '../lib/captionLayouts';

const ANIM_CATEGORIES = [
  'Directional & Smooth Fades',
  'Creator Impact & Viral Hooks',
  'Cinematic & Film FX',
  'Cyberpunk, Retro & Gaming',
  'Fluid Physics & Kinetic Motion',
  'Editorial, Fashion & Graphic Design',
  'Clean',
] as const;

const EMOJI_PRESETS = ['🔥', '🚀', '💥', '⚡', '💰', '🤯', '😱', '👑', '💡', '🎯', '💯', '🙏', '✨'];

const WORD_BOX_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: '#FF6B2B', label: 'Orange Box' },
  { value: '#FACC15', label: 'Yellow Box' },
  { value: '#22C55E', label: 'Green Box' },
  { value: '#EF4444', label: 'Red Box' },
  { value: '#EC4899', label: 'Pink Box' },
  { value: '#06B6D4', label: 'Cyan Box' },
  { value: '#000000', label: 'Black Box' },
];

// ============================================================================
// 1. Word-Level FX Inspector Modal
// ============================================================================
interface WordFxModalProps {
  word: CaptionWordItem;
  wordIndex: number;
  canMergeNext: boolean;
  canSplitHere: boolean;
  defaultHighlightColor: string;
  onClose: () => void;
  onSave: (updated: CaptionWordItem) => void;
  onMergeNext: () => void;
  onSplitHere: () => void;
  onDeleteWord: () => void;
}

export function WordFxModal({
  word,
  wordIndex,
  canMergeNext,
  canSplitHere,
  defaultHighlightColor,
  onClose,
  onSave,
  onMergeNext,
  onSplitHere,
  onDeleteWord,
}: WordFxModalProps) {
  const [text, setText] = useState(word.word);
  const [start, setStart] = useState(Number(word.start.toFixed(2)));
  const [end, setEnd] = useState(Number(word.end.toFixed(2)));
  const [customAnim, setCustomAnim] = useState<string>(word.customAnim || 'inherit');
  const [customColor, setCustomColor] = useState<string>(word.customColor || defaultHighlightColor);
  const [hasCustomColor, setHasCustomColor] = useState<boolean>(Boolean(word.customColor));
  const [customBg, setCustomBg] = useState<string>(word.customBg || 'none');
  const [customBlend, setCustomBlend] = useState<string>(word.customBlendMode || 'inherit');
  const [emoji, setEmoji] = useState<string>(word.emoji || '');

  const handleSave = () => {
    const cleanWord = text.trim() || word.word;
    const safeStart = Math.max(0, Number.isFinite(start) ? start : word.start);
    const safeEnd = Math.max(safeStart + 0.05, Number.isFinite(end) ? end : word.end);
    onSave({
      word: cleanWord,
      start: safeStart,
      end: safeEnd,
      customAnim: customAnim === 'inherit' ? null : (customAnim as CaptionAnimationStyle),
      customColor: hasCustomColor ? customColor : null,
      customBg: customBg === 'none' ? null : customBg,
      customBlendMode: customBlend === 'inherit' ? null : (customBlend as CaptionBlendMode),
      emoji: emoji.trim() || null,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Word FX Inspector"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-white/10 bg-[#131316] p-4 shadow-2xl space-y-3 text-xs text-[#E4E4E7]"
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
          <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-[#FF6B2B]" aria-hidden="true" />
            Word {wordIndex + 1}:{' '}
            <span className="text-[#FF8C5A]">&ldquo;{word.word}&rdquo;</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close word FX inspector"
            className="p-1 rounded-md hover:bg-white/10 text-[#A1A1AA] hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2.5">
          <label className="block space-y-1">
            <span className="text-[11px] text-[#A1A1AA]">Word Text / Spelling</span>
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSave();
                }
              }}
              autoFocus
              className="w-full rounded-lg bg-[#09090B] border border-white/15 px-2.5 py-1.5 text-sm font-bold text-white"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-[#A1A1AA]">Start Time (s)</span>
              <input
                type="number"
                step={0.05}
                min={0}
                value={start}
                onChange={(e) => setStart(Number(e.target.value))}
                className="w-full rounded-lg bg-[#09090B] border border-white/15 px-2 py-1 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#A1A1AA]">End Time (s)</span>
              <input
                type="number"
                step={0.05}
                min={0.05}
                value={end}
                onChange={(e) => setEnd(Number(e.target.value))}
                className="w-full rounded-lg bg-[#09090B] border border-white/15 px-2 py-1 font-mono"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#A1A1AA]">Word Specific Animation Effect</span>
            <select
              value={customAnim}
              onChange={(e) => setCustomAnim(e.target.value)}
              className="w-full rounded-lg bg-[#09090B] border border-white/15 px-2 py-1.5"
            >
              <option value="inherit">Same as caption</option>
              {ANIM_CATEGORIES.map((cat) => (
                <optgroup key={cat} label={cat}>
                  {CAPTION_ANIMATION_CATALOG.filter((a) => a.category === cat).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <span className="text-[11px] text-[#A1A1AA] block">Custom Word Color</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={customColor}
                  onChange={(e) => {
                    setCustomColor(e.target.value);
                    setHasCustomColor(true);
                  }}
                  className="w-7 h-7 rounded bg-transparent border border-white/15 cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => {
                    setHasCustomColor(false);
                    setCustomColor(defaultHighlightColor);
                  }}
                  className={`flex-1 rounded px-2 py-1 text-[10px] border ${
                    !hasCustomColor
                      ? 'border-[#FF6B2B]/60 bg-[#FF6B2B]/15 text-[#FFE8DB]'
                      : 'border-white/10 bg-[#09090B] text-[#A1A1AA]'
                  }`}
                >
                  {hasCustomColor ? 'Reset Default' : 'Using Default'}
                </button>
              </div>
            </div>

            <label className="space-y-1">
              <span className="text-[11px] text-[#A1A1AA] block">Custom Word Box</span>
              <select
                value={customBg}
                onChange={(e) => setCustomBg(e.target.value)}
                className="w-full rounded-lg bg-[#09090B] border border-white/15 px-2 py-1.5"
              >
                {WORD_BOX_OPTIONS.map((b) => (
                  <option key={b.value} value={b.value}>
                    {b.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#A1A1AA]">Custom Word Blending Mode</span>
            <select
              value={customBlend}
              onChange={(e) => setCustomBlend(e.target.value)}
              className="w-full rounded-lg bg-[#09090B] border border-white/15 px-2 py-1.5"
            >
              <option value="inherit">Same as caption</option>
              {ALL_BLEND_MODES.map((b) => (
                <option key={b.value} value={b.value}>
                  {b.label}
                </option>
              ))}
              <option value="color">Color Tint</option>
              <option value="lighter">Add / Lighter</option>
            </select>
          </label>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#A1A1AA]">Floating Emoji Sticker</span>
              <input
                type="text"
                placeholder="Type any emoji…"
                value={emoji}
                onChange={(e) => setEmoji(e.target.value)}
                className="w-24 rounded bg-[#09090B] border border-white/10 px-1.5 py-0.5 text-[10px] text-center"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setEmoji('')}
                className={`px-2 py-1 rounded text-[11px] border ${
                  !emoji
                    ? 'border-[#FF6B2B] bg-[#FF6B2B]/20 text-white'
                    : 'border-white/10 bg-[#09090B] text-[#A1A1AA]'
                }`}
              >
                None
              </button>
              {EMOJI_PRESETS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setEmoji(em)}
                  className={`px-2 py-1 rounded text-sm border ${
                    emoji === em
                      ? 'border-[#FF6B2B] bg-[#FF6B2B]/20'
                      : 'border-white/10 bg-[#09090B] hover:border-white/25'
                  }`}
                >
                  {em}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3">
          <div className="flex flex-wrap gap-1.5">
            {canMergeNext && (
              <button
                type="button"
                onClick={onMergeNext}
                className="inline-flex items-center gap-1 rounded-lg bg-[#1F1F24] hover:bg-[#2A2A31] border border-white/[0.06] px-2.5 py-1 text-[10px] font-medium"
              >
                <Link2 className="w-3 h-3" aria-hidden="true" />
                Merge with next
              </button>
            )}
            {canSplitHere && (
              <button
                type="button"
                onClick={onSplitHere}
                className="inline-flex items-center gap-1 rounded-lg bg-[#1F1F24] hover:bg-[#2A2A31] border border-white/[0.06] px-2.5 py-1 text-[10px] font-medium"
              >
                <Scissors className="w-3 h-3" aria-hidden="true" />
                Split here
              </button>
            )}
            <button
              type="button"
              onClick={onDeleteWord}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] hover:bg-red-500/10 hover:border-red-500/30 text-[#A1A1AA] hover:text-red-300 px-2.5 py-1 text-[10px] font-medium transition-colors"
            >
              <Trash2 className="w-3 h-3" aria-hidden="true" />
              Delete
            </button>
          </div>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-white/10 hover:bg-white/20 px-3 py-1.5 text-[11px]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="rounded-lg bg-[#FF6B2B] hover:bg-[#FF8552] text-[#09090B] font-bold px-3 py-1.5 text-[11px]"
            >
              Save Changes
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 2. Interactive Custom Path & Shape Drawer Modal
// ============================================================================
interface CustomPathDrawerModalProps {
  title: string;
  initialPoints?: CaptionPathPoint[] | null;
  initialAutoOrient?: boolean;
  initialClosedLoop?: boolean;
  onClose: () => void;
  onApply: (opts: {
    points: CaptionPathPoint[];
    autoOrient: boolean;
    closedLoop: boolean;
  }) => void;
}

export function CustomPathDrawerModal({
  title,
  initialPoints,
  initialAutoOrient = true,
  initialClosedLoop = false,
  onClose,
  onApply,
}: CustomPathDrawerModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<'draw' | 'points'>('draw');
  const [points, setPoints] = useState<CaptionPathPoint[]>(() =>
    initialPoints && initialPoints.length >= 2
      ? initialPoints.map((p) => ({ ...p }))
      : generateStarterPathPoints('arc'),
  );
  const [autoOrient, setAutoOrient] = useState(initialAutoOrient);
  const [closedLoop, setClosedLoop] = useState(initialClosedLoop);
  const isDrawingRef = useRef(false);

  useEffect(() => {
    const cvs = canvasRef.current;
    if (!cvs) return;
    const ctx = cvs.getContext('2d');
    if (!ctx) return;

    const cw = cvs.width;
    const ch = cvs.height;
    ctx.clearRect(0, 0, cw, ch);

    ctx.fillStyle = '#070c18';
    ctx.fillRect(0, 0, cw, ch);

    ctx.strokeStyle = 'rgba(255, 107, 43, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= cw; x += 30) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, ch);
      ctx.stroke();
    }
    for (let y = 0; y <= ch; y += 30) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(cw, y);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.beginPath();
    ctx.moveTo(cw / 2, 0);
    ctx.lineTo(cw / 2, ch);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, ch / 2);
    ctx.lineTo(cw, ch / 2);
    ctx.stroke();

    if (points.length >= 2) {
      ctx.save();
      ctx.shadowColor = '#FF6B2B';
      ctx.shadowBlur = 14;
      const grad = ctx.createLinearGradient(0, 0, cw, ch);
      grad.addColorStop(0, '#FF6B2B');
      grad.addColorStop(0.5, '#FACC15');
      grad.addColorStop(1, '#EC4899');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x, points[i].y);
      }
      if (closedLoop) ctx.closePath();
      ctx.stroke();
      ctx.restore();

      points.forEach((pt, idx) => {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, idx === 0 || idx === points.length - 1 ? 6 : 3.5, 0, Math.PI * 2);
        ctx.fillStyle =
          idx === 0 ? '#22c55e' : idx === points.length - 1 ? '#ef4444' : '#ffffff';
        ctx.fill();
      });

      const sampleWords = ['CREATIVE', 'ANIMATED', 'CUSTOM', 'CURVE', 'STUDIO'].map((w) => ({
        word: w,
        width: 66,
      }));
      const evalPts = evaluatePathLayout(
        sampleWords,
        { shape: 'custom_drawn', customPoints: points, angle: 0, autoOrient },
        cw / 2,
        ch / 2,
        380,
        18,
      );

      ctx.save();
      ctx.font = '800 13px Montserrat, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      evalPts.forEach((ep, wIdx) => {
        ctx.save();
        ctx.translate(ep.wordCenterX, ep.wordCenterY);
        if (autoOrient) ctx.rotate(ep.pathAngle);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.strokeStyle = '#FF6B2B';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(-34, -11, 68, 22, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = wIdx === 1 ? '#FF6B2B' : wIdx === 3 ? '#FACC15' : '#FFFFFF';
        ctx.fillText(ep.item.word, 0, 0);
        ctx.restore();
      });
      ctx.restore();
    }
  }, [points, autoOrient, closedLoop]);

  const toCanvasPt = (e: React.PointerEvent<HTMLCanvasElement>): CaptionPathPoint => {
    const cvs = canvasRef.current!;
    const rect = cvs.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * cvs.width) / rect.width,
      y: ((e.clientY - rect.top) * cvs.height) / rect.height,
    };
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Draw a text path"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl rounded-2xl border border-white/10 bg-[#131316] p-4 shadow-2xl space-y-3 text-xs text-[#E4E4E7]"
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <PenTool className="w-4 h-4 text-[#FF6B2B]" aria-hidden="true" />
              Draw a text path
            </h3>
            <p className="text-[11px] text-[#A1A1AA]">{title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close custom path drawer"
            className="p-1 rounded-md hover:bg-white/10 text-[#A1A1AA] hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0B0B0D] rounded-xl p-2 border border-white/[0.06]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTool('draw')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-semibold transition-colors ${
                tool === 'draw' ? 'bg-[#FF6B2B] text-[#09090B]' : 'bg-[#1F1F24] text-[#D4D4D8] hover:bg-[#2A2A31]'
              }`}
            >
              <Brush className="w-3 h-3" aria-hidden="true" />
              Freehand
            </button>
            <button
              type="button"
              onClick={() => setTool('points')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-semibold transition-colors ${
                tool === 'points' ? 'bg-[#FF6B2B] text-[#09090B]' : 'bg-[#1F1F24] text-[#D4D4D8] hover:bg-[#2A2A31]'
              }`}
            >
              <MapPin className="w-3 h-3" aria-hidden="true" />
              Points
            </button>
            <button
              type="button"
              onClick={() => setPoints((pts) => smoothPointsArray(pts))}
              className="inline-flex items-center gap-1 rounded-md bg-[#1F1F24] hover:bg-[#2A2A31] border border-white/[0.06] text-[#E4E4E7] font-medium transition-colors px-2.5 py-1 text-[10px]"
            >
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              Smooth
            </button>
            <button
              type="button"
              onClick={() => setPoints((pts) => [...pts].reverse())}
              className="inline-flex items-center gap-1 rounded-md bg-[#1F1F24] hover:bg-[#2A2A31] border border-white/[0.06] text-[#E4E4E7] font-medium transition-colors px-2.5 py-1 text-[10px]"
            >
              <ArrowLeftRight className="w-3 h-3" aria-hidden="true" />
              Reverse
            </button>
            <button
              type="button"
              onClick={() => setPoints([])}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] border border-white/[0.08] text-[#A1A1AA] hover:text-red-300 hover:bg-red-500/10 hover:border-red-500/30 transition-colors"
            >
              <Trash2 className="w-3 h-3" aria-hidden="true" />
              Clear
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] text-[#71717A] mr-1">Starter:</span>
            {(['arc', 'wave', 'circle', 'heart', 'spiral', 'zigzag'] as const).map((shape) => (
              <button
                key={shape}
                type="button"
                onClick={() => setPoints(generateStarterPathPoints(shape))}
                className="px-2 py-0.5 rounded bg-white/10 hover:bg-[#FF6B2B]/25 text-[10px] capitalize"
              >
                {shape}
              </button>
            ))}
          </div>
        </div>

        <div className="relative rounded-xl overflow-hidden border border-white/10 bg-[#070c18]">
          <canvas
            ref={canvasRef}
            width={760}
            height={340}
            onPointerDown={(e) => {
              const pt = toCanvasPt(e);
              if (tool === 'draw') {
                isDrawingRef.current = true;
                setPoints([pt]);
              } else {
                setPoints((prev) => [...prev, pt]);
              }
            }}
            onPointerMove={(e) => {
              if (tool !== 'draw' || !isDrawingRef.current) return;
              const pt = toCanvasPt(e);
              setPoints((prev) => {
                const last = prev[prev.length - 1];
                if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 8) {
                  return [...prev, pt];
                }
                return prev;
              });
            }}
            onPointerUp={() => {
              isDrawingRef.current = false;
            }}
            onPointerLeave={() => {
              isDrawingRef.current = false;
            }}
            className="w-full h-auto block cursor-crosshair touch-none"
          />
          <div className="absolute bottom-2 left-3 text-[10px] bg-black/75 border border-white/10 rounded px-2 py-0.5 text-[#A1A1AA] pointer-events-none">
            {points.length} points recorded • Click &amp; drag on canvas to draw
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-4">
            <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
              <input
                type="checkbox"
                checked={autoOrient}
                onChange={(e) => setAutoOrient(e.target.checked)}
                className="accent-[#FF6B2B]"
              />
              Auto-Rotate Words with Curve Tangent
            </label>
            <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
              <input
                type="checkbox"
                checked={closedLoop}
                onChange={(e) => setClosedLoop(e.target.checked)}
                className="accent-[#FF6B2B]"
              />
              Closed Loop
            </label>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-white/10 hover:bg-white/20 px-3 py-1.5"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={points.length < 2}
              onClick={() => onApply({ points, autoOrient, closedLoop })}
              className="rounded-lg bg-[#FF6B2B] hover:bg-[#FF8552] disabled:opacity-40 text-[#09090B] font-bold px-3 py-1.5"
            >
              Apply Custom Path Shape
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 3. Multi-Line Stack Layout & Preset Builder Modal
// ============================================================================
interface StackBuilderModalProps {
  captionNumber: number;
  words: CaptionWordItem[];
  globalStyle: CaptionPayload;
  initialLayout?: CaptionStackLayout | null;
  onClose: () => void;
  onApply: (layout: CaptionStackLayout, applyToAll: boolean) => void;
  onApplyPresetToAll: (presetOrDraft: CaptionStackPresetId | CaptionStackLayout) => void;
}

const BUILTIN_STACK_PRESETS: Array<{
  id: CaptionStackPresetId;
  title: string;
  badge: string;
}> = [
  { id: '1line', title: '1 Single Line', badge: '1 STACK' },
  { id: '2stack', title: '2 Stacks (Top / Bottom)', badge: '2 STACKS' },
  { id: '3stack', title: '3 Stacks (Top / Mid / Bot)', badge: '3 STACKS' },
  { id: 'middle_hero', title: 'Big Middle Hero', badge: 'VIRAL' },
  { id: 'headline_punch', title: 'Headline Punch', badge: 'PUNCH' },
];

export function StackBuilderModal({
  captionNumber,
  words,
  globalStyle,
  initialLayout,
  onClose,
  onApply,
  onApplyPresetToAll,
}: StackBuilderModalProps) {
  const [draft, setDraft] = useState<CaptionStackLayout>(() => {
    if (initialLayout && initialLayout.stacks.length > 0) {
      const cloned: CaptionStackLayout = JSON.parse(JSON.stringify(initialLayout));
      const assigned = new Set<number>();
      cloned.stacks.forEach((s) => s.wordIndices.forEach((i) => assigned.add(i)));
      for (let i = 0; i < words.length; i++) {
        if (!assigned.has(i) && cloned.stacks[0]) {
          cloned.stacks[0].wordIndices.push(i);
        }
      }
      cloned.wordsTotal = words.length;
      return cloned;
    }
    return createStackLayoutFromPreset(words, words.length >= 4 ? '2stack' : '1line');
  });

  const [savedPresets, setSavedPresets] = useState<CaptionSavedStackPreset[]>(() =>
    loadSavedStackPresets(),
  );
  const [expandedLanes, setExpandedLanes] = useState<Record<string, boolean>>({});
  const [globalBgOpen, setGlobalBgOpen] = useState(false);
  const [applyToAll, setApplyToAll] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState('');
  const [showSavePrompt, setShowSavePrompt] = useState(false);
  const [pathDrawerStackIdx, setPathDrawerStackIdx] = useState<number | null>(null);

  const wordTexts = words.length ? words.map((w) => w.word) : ['PREVIEW', 'CAPTION', 'WORDS'];

  const moveWordToLane = (wordIdx: number, fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx) return;
    setDraft((prev) => {
      const nextStacks = prev.stacks.map((s, idx) => {
        if (idx === fromIdx) {
          return { ...s, wordIndices: s.wordIndices.filter((w) => w !== wordIdx) };
        }
        if (idx === toIdx) {
          const merged = Array.from(new Set([...s.wordIndices, wordIdx])).sort((a, b) => a - b);
          return { ...s, wordIndices: merged };
        }
        return s;
      });
      return { ...prev, preset: 'custom', stacks: nextStacks };
    });
  };

  const updateLaneStyle = (laneIdx: number, patch: Partial<CaptionStackLineStyle>) => {
    setDraft((prev) => ({
      ...prev,
      preset: 'custom',
      stacks: prev.stacks.map((s, idx) =>
        idx === laneIdx ? { ...s, style: { ...s.style, ...patch } } : s,
      ),
    }));
  };

  const handleSavePreset = () => {
    const nm = presetNameInput.trim() || `My Stack Preset ${savedPresets.length + 1}`;
    const updated = saveCustomStackPreset(nm, draft);
    setSavedPresets(updated);
    setShowSavePrompt(false);
    setPresetNameInput('');
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Multi-Line Stack Layout & Preset Builder"
        onClick={onClose}
        className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl border border-white/10 bg-[#131316] p-4 shadow-2xl gap-3 text-xs text-[#E4E4E7]"
        >
          <div className="flex items-center justify-between border-b border-white/[0.08] pb-2 shrink-0">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                <Rows3 className="w-4 h-4 text-[#FF6B2B]" aria-hidden="true" />
                Multi-line layout
              </h3>
              <p className="text-[11px] text-[#A1A1AA]">
                Split the caption over several lines, drag words between them and style each line. Save a layout to reuse it.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close stack builder"
              className="p-1 rounded-md hover:bg-white/10 text-[#A1A1AA] hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[240px_1fr] gap-3 overflow-hidden">
            {/* Left Sidebar: Stack Presets & Saved Custom Presets */}
            <div className="overflow-y-auto pr-1 space-y-2 sc-scroll">
              <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
                <span>Layouts</span>
                <span className="text-[9px] normal-case tracking-normal font-normal text-[#71717A]">Live preview</span>
              </div>

              {BUILTIN_STACK_PRESETS.map((bp) => {
                const parts = splitWordsForPreset(wordTexts.length, bp.id);
                return (
                  <div
                    key={bp.id}
                    onClick={() => setDraft(createStackLayoutFromPreset(words, bp.id))}
                    className={`rounded-xl border p-2 cursor-pointer space-y-1.5 transition-colors ${
                      draft.preset === bp.id
                        ? 'border-[#FF6B2B] bg-[#FF6B2B]/10'
                        : 'border-white/10 bg-[#0B0B0D] hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10.5px] font-semibold">
                      <span className="truncate">{bp.title}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[8.5px] px-1 rounded bg-white/10 text-[#A1A1AA]">
                          {bp.badge}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const next = createStackLayoutFromPreset(words, bp.id);
                            setDraft(next);
                            onApplyPresetToAll(bp.id);
                          }}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#1F1F24] hover:bg-[#FF6B2B] hover:text-[#09090B] text-[#D4D4D8] text-[9px] font-semibold transition-colors"
                          title="Apply to ALL captions"
                        >
                          <Copy className="w-3 h-3" aria-hidden="true" />
                          All
                        </button>
                      </div>
                    </div>
                    <div className="rounded bg-black/80 px-2 py-1.5 text-center space-y-0.5">
                      {parts.map((idxs, lIdx) => (
                        <div
                          key={lIdx}
                          className="truncate font-bold"
                          style={{
                            color:
                              bp.id === 'middle_hero' && lIdx === 1
                                ? '#EC4899'
                                : bp.id === 'headline_punch' && lIdx === 0
                                  ? '#22C55E'
                                  : lIdx === 1
                                    ? '#FACC15'
                                    : '#FFFFFF',
                            fontSize:
                              bp.id === 'middle_hero' && lIdx === 1 ? '11px' : '9px',
                          }}
                        >
                          {idxs.map((i) => wordTexts[i]).join(' ') || '—'}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}

              {/* Custom Saved Presets */}
              <div className="pt-2 border-t border-white/[0.08] space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[#A1A1AA]">Saved layouts</span>
                  <button
                    type="button"
                    onClick={() => setShowSavePrompt((v) => !v)}
                    className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[9.5px]"
                  >
                    + Save
                  </button>
                </div>

                {showSavePrompt && (
                  <div className="flex gap-1">
                    <input
                      type="text"
                      placeholder="Preset name…"
                      value={presetNameInput}
                      onChange={(e) => setPresetNameInput(e.target.value)}
                      className="flex-1 min-w-0 rounded bg-[#09090B] border border-white/15 px-1.5 py-1 text-[10px]"
                    />
                    <button
                      type="button"
                      onClick={handleSavePreset}
                      className="rounded bg-[#FF6B2B] text-[#09090B] font-bold px-2 py-1 text-[10px]"
                    >
                      Save
                    </button>
                  </div>
                )}

                {savedPresets.length === 0 ? (
                  <p className="text-[9.5px] text-[#71717A] italic">No custom presets saved yet.</p>
                ) : (
                  savedPresets.map((sp) => (
                    <div
                      key={sp.id}
                      onClick={() =>
                        setDraft(createStackLayoutFromPreset(words, sp.id, sp))
                      }
                      className={`rounded-xl border p-2 cursor-pointer space-y-1 ${
                        draft.preset === sp.id
                          ? 'border-[#FF6B2B] bg-[#FF6B2B]/10'
                          : 'border-white/10 bg-[#0B0B0D]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <span className="font-semibold truncate">{sp.name}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onApplyPresetToAll(sp.id);
                            }}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#1F1F24] hover:bg-[#FF6B2B] hover:text-[#09090B] text-[#D4D4D8] text-[9px] font-semibold transition-colors"
                          >
                            <Copy className="w-3 h-3" aria-hidden="true" />
                            All
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSavedPresets(deleteSavedStackPreset(sp.id));
                            }}
                            className="p-0.5 rounded text-[#71717A] hover:text-red-300"
                            aria-label="Delete saved layout"
                            title="Delete saved layout"
                          >
                            <X className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Right Column: Interactive Lanes */}
            <div className="flex flex-col min-h-0 overflow-hidden gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="text-xs font-bold text-white">
                  Caption #{captionNumber}{' '}
                  <span className="font-normal text-[#71717A]">({words.length} words)</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        preset: 'custom',
                        stacks: [
                          ...prev.stacks,
                          {
                            id: `stack_${Date.now()}`,
                            label: `Line ${prev.stacks.length + 1}`,
                            zIndex: 1,
                            wordIndices: [],
                            style: {},
                          },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1F1F24] hover:bg-[#2A2A31] border border-white/[0.06] px-2.5 py-1 text-[10px] font-medium"
                  >
                    + Add Line Stack
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => {
                        const n = Math.max(1, prev.stacks.length);
                        const buckets: number[][] = Array.from({ length: n }, () => []);
                        words.forEach((_, idx) => {
                          const target = Math.min(n - 1, Math.floor((idx / words.length) * n));
                          buckets[target].push(idx);
                        });
                        return {
                          ...prev,
                          preset: 'custom',
                          stacks: prev.stacks.map((s, idx) => ({
                            ...s,
                            wordIndices: buckets[idx],
                          })),
                        };
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-md bg-[#1F1F24] hover:bg-[#2A2A31] border border-white/[0.06] text-[#E4E4E7] font-medium transition-colors rounded-lg px-2.5 py-1 text-[10px]"
                  >
                    <Wand2 className="w-3 h-3" aria-hidden="true" />
                    Spread words evenly
                  </button>
                </div>
              </div>

              {/* Global Stack Toolbar */}
              <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-2 space-y-2 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-[#A1A1AA]">Line Gap:</span>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      value={draft.lineGap ?? 10}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, lineGap: Number(e.target.value) }))
                      }
                      className="w-20 accent-[#FF6B2B]"
                    />
                    <span className="font-mono text-[10px] text-[#FF8C5A]">
                      {draft.lineGap ?? 10}px
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    {(['center', 'left', 'right'] as const).map((al) => (
                      <button
                        key={al}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, textAlign: al }))}
                        className={`px-2 py-0.5 rounded text-[10px] capitalize ${
                          draft.textAlign === al
                            ? 'bg-[#FF6B2B] text-[#09090B] font-bold'
                            : 'bg-white/10 text-[#A1A1AA]'
                        }`}
                      >
                        {al}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setGlobalBgOpen((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md bg-[#1F1F24] hover:bg-[#2A2A31] border border-white/[0.06] text-[#E4E4E7] font-medium transition-colors px-2 py-1 text-[10px]"
                    aria-expanded={globalBgOpen}
                  >
                    <Square className="w-3 h-3" aria-hidden="true" />
                    Block background
                    {globalBgOpen ? <ChevronUp className="w-3 h-3" aria-hidden="true" /> : <ChevronDown className="w-3 h-3" aria-hidden="true" />}
                  </button>
                </div>

                {globalBgOpen && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-white/[0.06] text-[10px]">
                    <label className="space-y-0.5">
                      <span className="text-[#71717A]">Block Box Style</span>
                      <select
                        value={draft.globalBg?.style ?? 'inherit'}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            globalBg: {
                              color: '#000000',
                              opacity: 80,
                              padding: 16,
                              radius: 12,
                              ...prev.globalBg,
                              style: e.target.value as CaptionBgStyle | 'inherit',
                            },
                          }))
                        }
                        className="w-full rounded bg-[#16161A] border border-white/10 px-1.5 py-1"
                      >
                        <option value="inherit">None (Transparent)</option>
                        <option value="solid">Solid Box</option>
                        <option value="pill">Pill / Capsule</option>
                        <option value="pattern">Pattern / Texture</option>
                      </select>
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[#71717A]">Box Color</span>
                      <input
                        type="color"
                        value={draft.globalBg?.color ?? '#000000'}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            globalBg: {
                              style: 'solid',
                              opacity: 80,
                              padding: 16,
                              radius: 12,
                              ...prev.globalBg,
                              color: e.target.value,
                            },
                          }))
                        }
                        className="w-full h-7 rounded bg-transparent border border-white/10"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[#71717A]">
                        Opacity ({draft.globalBg?.opacity ?? 80}%)
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={draft.globalBg?.opacity ?? 80}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            globalBg: {
                              style: 'solid',
                              color: '#000000',
                              padding: 16,
                              radius: 12,
                              ...prev.globalBg,
                              opacity: Number(e.target.value),
                            },
                          }))
                        }
                        className="w-full accent-[#FF6B2B]"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[#71717A]">Pattern</span>
                      <select
                        value={draft.globalBg?.pattern ?? 'stripes'}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            globalBg: {
                              style: 'pattern',
                              color: '#000000',
                              opacity: 80,
                              padding: 16,
                              radius: 12,
                              ...prev.globalBg,
                              pattern: e.target.value as CaptionBgPattern,
                            },
                          }))
                        }
                        className="w-full rounded bg-[#16161A] border border-white/10 px-1.5 py-1"
                      >
                        <option value="stripes">Stripes</option>
                        <option value="dots">Dots</option>
                        <option value="grid">Grid</option>
                        <option value="carbon">Carbon</option>
                        <option value="hazard">Hazard</option>
                      </select>
                    </label>
                  </div>
                )}
              </div>

              {/* Stack Lanes List */}
              <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1 sc-scroll">
                {draft.stacks.map((stack, sIdx) => {
                  const isExp = Boolean(expandedLanes[stack.id]);
                  const st = stack.style || {};
                  return (
                    <div
                      key={stack.id}
                      className="rounded-xl border border-white/10 bg-[#0B0B0D] p-2.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-white">
                            #{sIdx + 1} {stack.label}
                          </span>
                          <span className="text-[10px] text-[#71717A]">
                            ({stack.wordIndices.length} words)
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <div className="inline-flex items-center rounded bg-white/10 px-1.5 py-0.5 gap-1 text-[10px]">
                            <span>Z: {stack.zIndex || 1}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  stacks: prev.stacks.map((x, idx) =>
                                    idx === sIdx ? { ...x, zIndex: (x.zIndex || 1) + 1 } : x,
                                  ),
                                }))
                              }
                              className="hover:text-[#FF8C5A]"
                              title="Bring forward"
                              aria-label="Bring forward"
                            >
                              <ChevronUp className="w-3 h-3" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  stacks: prev.stacks.map((x, idx) =>
                                    idx === sIdx
                                      ? { ...x, zIndex: Math.max(0, (x.zIndex || 1) - 1) }
                                      : x,
                                  ),
                                }))
                              }
                              className="hover:text-[#FF8C5A]"
                              title="Send backward"
                              aria-label="Send backward"
                            >
                              <ChevronDown className="w-3 h-3" aria-hidden="true" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedLanes((prev) => ({
                                ...prev,
                                [stack.id]: !isExp,
                              }))
                            }
                            className="inline-flex items-center gap-1 rounded-md bg-[#1F1F24] hover:bg-[#2A2A31] border border-white/[0.06] text-[#E4E4E7] font-medium transition-colors px-2 py-0.5 text-[10px]"
                            aria-expanded={isExp}
                          >
                            <Settings2 className="w-3 h-3" aria-hidden="true" />
                            Style
                            {isExp ? <ChevronUp className="w-3 h-3" aria-hidden="true" /> : <ChevronDown className="w-3 h-3" aria-hidden="true" />}
                          </button>
                          {draft.stacks.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setDraft((prev) => {
                                  const orphaned = prev.stacks[sIdx]?.wordIndices ?? [];
                                  const rest = prev.stacks.filter((_, idx) => idx !== sIdx);
                                  if (rest[0] && orphaned.length) {
                                    rest[0] = {
                                      ...rest[0],
                                      wordIndices: Array.from(
                                        new Set([...rest[0].wordIndices, ...orphaned]),
                                      ).sort((a, b) => a - b),
                                    };
                                  }
                                  return { ...prev, preset: 'custom', stacks: rest };
                                })
                              }
                              className="p-1 rounded-md text-[#71717A] hover:text-red-300 hover:bg-red-500/10"
                              aria-label="Remove line"
                              title="Remove line"
                            >
                              <X className="w-3 h-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Drag & Drop Word Pills Area */}
                      <div
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          try {
                            const data = JSON.parse(e.dataTransfer.getData('application/json'));
                            if (
                              typeof data?.wordIdx === 'number' &&
                              typeof data?.fromStack === 'number'
                            ) {
                              moveWordToLane(data.wordIdx, data.fromStack, sIdx);
                            }
                          } catch {
                            // Ignore invalid drop
                          }
                        }}
                        className="min-h-[36px] rounded-lg border border-dashed border-white/15 bg-[#121216] p-1.5 flex flex-wrap gap-1.5 items-center"
                      >
                        {stack.wordIndices.length === 0 ? (
                          <span className="text-[10px] text-[#52525B] italic px-1">
                            Drag words into this line…
                          </span>
                        ) : (
                          stack.wordIndices.map((wIdx) => {
                            const wObj = words[wIdx];
                            if (!wObj) return null;
                            return (
                              <div
                                key={wIdx}
                                draggable
                                onDragStart={(e) =>
                                  e.dataTransfer.setData(
                                    'application/json',
                                    JSON.stringify({ fromStack: sIdx, wordIdx: wIdx }),
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded bg-[#1F1F26] border border-white/15 px-2 py-0.5 text-[11px] font-semibold cursor-grab active:cursor-grabbing hover:border-[#FF6B2B]/60"
                              >
                                <span className="text-[#71717A]">⠿</span>
                                <span>{wObj.word}</span>
                              </div>
                            );
                          })
                        )}
                      </div>

                      {/* Collapsible Per-Line Style & Motion Controls */}
                      {isExp && (
                        <div className="rounded-lg border border-white/[0.07] bg-[#141418] p-2.5 grid grid-cols-2 sm:grid-cols-3 gap-2 text-[10px]">
                          <label className="space-y-0.5">
                            <span className="text-[#71717A]">Font Family</span>
                            <select
                              value={st.fontFamily || 'inherit'}
                              onChange={(e) =>
                                updateLaneStyle(sIdx, {
                                  fontFamily: e.target.value,
                                })
                              }
                              className="w-full rounded bg-[#09090B] border border-white/10 px-1.5 py-1"
                            >
                              <option value="inherit">Same as caption ({globalStyle.fontFamily})</option>
                              {CREATOR_FONT_OPTIONS.map((f) => (
                                <option key={f.value} value={f.value}>
                                  {f.value}
                                </option>
                              ))}
                            </select>
                          </label>

                          <label className="space-y-0.5">
                            <span className="text-[#71717A]">
                              Size ({st.fontSize && st.fontSize !== 'inherit' ? st.fontSize : globalStyle.fontSize}px)
                            </span>
                            <input
                              type="range"
                              min={16}
                              max={140}
                              value={
                                st.fontSize && st.fontSize !== 'inherit'
                                  ? st.fontSize
                                  : globalStyle.fontSize
                              }
                              onChange={(e) =>
                                updateLaneStyle(sIdx, { fontSize: Number(e.target.value) })
                              }
                              className="w-full accent-[#FF6B2B]"
                            />
                          </label>

                          <label className="space-y-0.5">
                            <span className="text-[#71717A]">Text Color</span>
                            <div className="flex items-center gap-1">
                              <input
                                type="color"
                                value={
                                  st.textColor && st.textColor !== 'inherit'
                                    ? st.textColor
                                    : globalStyle.textColor
                                }
                                onChange={(e) =>
                                  updateLaneStyle(sIdx, { textColor: e.target.value })
                                }
                                className="w-6 h-6 rounded bg-transparent border border-white/10"
                              />
                              <button
                                type="button"
                                onClick={() => updateLaneStyle(sIdx, { textColor: 'inherit' })}
                                className="px-1.5 py-0.5 rounded bg-white/10 text-[9px]"
                              >
                                Reset
                              </button>
                            </div>
                          </label>

                          <label className="space-y-0.5">
                            <span className="text-[#71717A]">Line Animation</span>
                            <select
                              value={st.animation || 'inherit'}
                              onChange={(e) =>
                                updateLaneStyle(sIdx, {
                                  animation: e.target.value as CaptionAnimationStyle | 'inherit',
                                })
                              }
                              className="w-full rounded bg-[#09090B] border border-white/10 px-1.5 py-1"
                            >
                              <option value="inherit">Same as caption ({globalStyle.animationStyle})</option>
                              {CAPTION_ANIMATION_CATALOG.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.label}
                                </option>
                              ))}
                            </select>
                          </label>

                          <label className="space-y-0.5">
                            <span className="text-[#71717A]">Line Blend Mode</span>
                            <select
                              value={st.blendMode || 'inherit'}
                              onChange={(e) =>
                                updateLaneStyle(sIdx, {
                                  blendMode: e.target.value as CaptionBlendMode | 'inherit',
                                })
                              }
                              className="w-full rounded bg-[#09090B] border border-white/10 px-1.5 py-1"
                            >
                              <option value="inherit">Same as caption</option>
                              {ALL_BLEND_MODES.map((b) => (
                                <option key={b.value} value={b.value}>
                                  {b.label}
                                </option>
                              ))}
                            </select>
                          </label>

                          <div className="space-y-0.5">
                            <span className="text-[#71717A] block">Line Curve Path</span>
                            <div className="flex gap-1">
                              <select
                                value={st.pathShape || 'inherit'}
                                onChange={(e) =>
                                  updateLaneStyle(sIdx, {
                                    pathShape: e.target.value as CaptionPathShape | 'inherit',
                                  })
                                }
                                className="flex-1 min-w-0 rounded bg-[#09090B] border border-white/10 px-1 py-1"
                              >
                                <option value="inherit">Same as caption</option>
                                <option value="none">Straight</option>
                                <option value="arc_up">Rainbow Arc</option>
                                <option value="arc_down">Smile Arc</option>
                                <option value="wave_s">S-Wave</option>
                                <option value="circle_ring">Circle Ring</option>
                                <option value="custom_drawn">Custom Drawn</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => setPathDrawerStackIdx(sIdx)}
                                className="px-1.5 rounded-md bg-[#1F1F24] hover:bg-[#2A2A31] text-[#D4D4D8] inline-flex items-center"
                                title="Draw a custom curve for this line"
                                aria-label="Draw a custom curve for this line"
                              >
                                <PenTool className="w-3 h-3" aria-hidden="true" />
                              </button>
                            </div>
                          </div>

                          <label className="space-y-0.5">
                            <span className="text-[#71717A]">3D Space Preset</span>
                            <select
                              value={st.perspPreset || 'inherit'}
                              onChange={(e) => {
                                const preset = e.target.value as CaptionPerspectivePreset | 'inherit';
                                if (preset === 'inherit') {
                                  updateLaneStyle(sIdx, {
                                    perspPreset: 'inherit',
                                    perspRotateX: 'inherit',
                                    perspRotateY: 'inherit',
                                  });
                                } else {
                                  const cfg = apply3DPresetConfig(preset);
                                  updateLaneStyle(sIdx, {
                                    perspPreset: preset,
                                    perspRotateX: cfg.rotateX,
                                    perspRotateY: cfg.rotateY,
                                  });
                                }
                              }}
                              className="w-full rounded bg-[#09090B] border border-white/10 px-1.5 py-1"
                            >
                              <option value="inherit">Same as caption</option>
                              <option value="none">Flat 2D</option>
                              <option value="star_wars">Star Wars Crawl</option>
                              <option value="billboard_left">3D Left Wall</option>
                              <option value="billboard_right">3D Right Wall</option>
                              <option value="hero_3d_pop">Hero 3D Pop</option>
                            </select>
                          </label>

                          <label className="space-y-0.5">
                            <span className="text-[#71717A]">Line BG Box</span>
                            <select
                              value={st.bgStyle || 'inherit'}
                              onChange={(e) =>
                                updateLaneStyle(sIdx, {
                                  bgStyle: e.target.value as CaptionBgStyle | 'inherit',
                                })
                              }
                              className="w-full rounded bg-[#09090B] border border-white/10 px-1.5 py-1"
                            >
                              <option value="inherit">None</option>
                              <option value="solid">Solid Box</option>
                              <option value="pill">Pill Box</option>
                              <option value="pattern">Pattern Texture</option>
                            </select>
                          </label>

                          <label className="space-y-0.5">
                            <span className="text-[#71717A]">
                              Shadow Blur ({st.shadowBlur !== undefined && st.shadowBlur !== 'inherit' ? st.shadowBlur : globalStyle.shadowBlur ?? 12}px)
                            </span>
                            <input
                              type="range"
                              min={0}
                              max={40}
                              value={
                                st.shadowBlur !== undefined && st.shadowBlur !== 'inherit'
                                  ? st.shadowBlur
                                  : globalStyle.shadowBlur ?? 12
                              }
                              onChange={(e) =>
                                updateLaneStyle(sIdx, { shadowBlur: Number(e.target.value) })
                              }
                              className="w-full accent-[#FF6B2B]"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-2.5 shrink-0">
            <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
              <input
                type="checkbox"
                checked={applyToAll}
                onChange={(e) => setApplyToAll(e.target.checked)}
                className="accent-[#FF6B2B]"
              />
              Apply layout across all captions
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-white/10 hover:bg-white/20 px-3 py-1.5"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => onApply(draft, applyToAll)}
                className="rounded-lg bg-[#FF6B2B] hover:bg-[#FF8552] text-[#09090B] font-bold px-3 py-1.5"
              >
                Apply Stack Layout
              </button>
            </div>
          </div>
        </div>
      </div>

      {pathDrawerStackIdx !== null && (
        <CustomPathDrawerModal
          title={`Drawing Custom Path Shape for Line Stack #${pathDrawerStackIdx + 1}`}
          initialPoints={draft.stacks[pathDrawerStackIdx]?.style.pathCustomPoints}
          onClose={() => setPathDrawerStackIdx(null)}
          onApply={({ points }) => {
            updateLaneStyle(pathDrawerStackIdx, {
              pathShape: 'custom_drawn',
              pathCustomPoints: points,
            });
            setPathDrawerStackIdx(null);
          }}
        />
      )}
    </>
  );
}
