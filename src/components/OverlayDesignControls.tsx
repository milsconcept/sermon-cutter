import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { ThemeImportDialog, ThemeThumb } from './ThemeImportDialog';
import {
  customStyleId,
  customThemesVersion,
  listCustomThemes,
  subscribeCustomThemes,
} from '../render/customThemeRegistry';
import type {
  LowerThirdAdjust,
  MediaLibraryItem,
  OverlayBackground,
  OverlayBackgroundKind,
  OverlayDesignDefaults,
  OverlayDesignOverride,
  OverlayDesignStyle,
  OverlayFamily,
  OverlayLayout,
} from '../types/project';
import {
  FAMILY_LABELS,
  OVERLAY_STYLES,
  styleMeta,
  OVERLAY_STYLE_ORDER,
  fullscreenFallbackColor,
  lowerThirdOf,
  parseHex,
  shadeHex,
  toHex,
} from '../render/overlayDesign';
import { useProjectStore } from '../store/useProjectStore';

const inputCls =
  'w-full rounded bg-[#090a0f] border border-white/15 px-2 py-1.5 text-xs text-[#E4E4E7]';
const labelCls = 'text-[#989ab0] text-[11px]';

function safeHex(value: string | undefined, fallback: string): string {
  const c = parseHex(value) ?? parseHex(fallback) ?? [0, 0, 0];
  return toHex(c);
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex rounded-lg bg-[#090a0f] border border-white/10 p-0.5 gap-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`flex-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
            value === o.value
              ? 'bg-[#FF6B2B] text-[#1a0a03]'
              : 'text-[#b5b8cc] hover:bg-white/10'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Tiny visual hint of each style for the picker. */
function StyleSwatch({ style, color }: { style: OverlayDesignStyle; color: string }) {
  const base = 'relative w-full aspect-video rounded overflow-hidden';
  if (style === 'ember') {
    return (
      <div className={base} style={{ background: color }}>
        <span
          className="absolute right-1 top-0 text-[22px] leading-none"
          style={{ fontFamily: 'Syne', fontWeight: 500, color: 'rgba(255,255,255,0.18)' }}
        >
          3:16
        </span>
        <span
          className="absolute left-1.5 bottom-1.5 text-[9px] leading-tight"
          style={{ fontFamily: 'Syne', color: '#FFEBD1' }}
        >
          For God so
          <br />
          <b>loved</b>
        </span>
      </div>
    );
  }
  if (style === 'lecture') {
    return (
      <div className={base} style={{ background: '#DCE4EF' }}>
        <div className="absolute left-1 top-1 bottom-1 w-[68%] rounded" style={{ background: color }} />
        <span className="absolute left-2.5 top-2 text-[9px] leading-tight text-white" style={{ fontFamily: 'DM Sans', fontWeight: 700 }}>
          For God
          <br />
          <i style={{ fontFamily: 'Playfair Display', fontWeight: 500 }}>so loved</i>
        </span>
      </div>
    );
  }
  if (style === 'poster') {
    return (
      <div className={base} style={{ background: color }}>
        <span
          className="absolute inset-x-0 top-0 text-center text-[26px] leading-none"
          style={{ fontFamily: 'Anton', color: 'rgba(255,255,255,0.14)' }}
        >
          JOHN
        </span>
        <span className="absolute inset-x-0 top-[38%] text-center text-[10px] text-white" style={{ fontFamily: 'Anton' }}>
          For God so loved
        </span>
      </div>
    );
  }
  if (style === 'glass') {
    return (
      <div className={base} style={{ background: '#1C2230' }}>
        <span className="absolute -left-2 -top-3 w-10 h-10 rounded-full blur-md" style={{ background: color, opacity: 0.7 }} />
        <span className="absolute right-0 bottom-[-12px] w-12 h-10 rounded-full blur-md" style={{ background: '#FF8FB1', opacity: 0.5 }} />
        <div
          className="absolute inset-x-[14%] inset-y-[18%] rounded-md border border-white/50"
          style={{ background: 'rgba(255,255,255,0.16)', backdropFilter: 'blur(4px)' }}
        />
        <span className="absolute left-[22%] top-[34%] text-[9px] leading-tight text-white" style={{ fontFamily: 'DM Sans', fontWeight: 500 }}>
          09:30
          <br />
          Sunday Service
        </span>
      </div>
    );
  }
  if (style === 'cutout') {
    return (
      <div className={base} style={{ background: color }}>
        <span className="absolute inset-x-0 top-[18%] text-center text-[17px] leading-none" style={{ fontFamily: 'Anton', color: 'rgba(255,255,255,0.95)' }}>
          DIVE IN
        </span>
        <span className="absolute left-1/2 -translate-x-1/2 bottom-0 w-6 h-8 rounded-t-full" style={{ background: '#2A1B12' }} />
        <span className="absolute left-1 bottom-1.5 rounded-full bg-white px-1 text-[7px] text-[#16112E]" style={{ fontFamily: 'DM Sans', fontWeight: 600 }}>
          Seamless
        </span>
      </div>
    );
  }
  if (style === 'widget') {
    return (
      <div className={base} style={{ background: '#121316' }}>
        <span className="absolute left-[12%] top-[14%] w-6 h-2 rounded-sm" style={{ background: color }} />
        <div className="absolute left-[12%] right-[12%] top-[24%] bottom-[14%] rounded-md bg-[#1C1D22]" />
        <span className="absolute left-[18%] top-[36%] text-[9px] leading-tight text-white" style={{ fontFamily: 'DM Sans', fontWeight: 700 }}>
          Hi there,
          <br />
          <span style={{ color }}>I&apos;m Pastor</span>
        </span>
      </div>
    );
  }
  if (style === 'pills') {
    return (
      <div className={base} style={{ background: '#F3EFE7' }}>
        <div className="absolute inset-x-1 top-[30%] flex flex-wrap gap-0.5 justify-center">
          <span className="rounded-full bg-[#111] px-1 text-[8px] text-white" style={{ fontFamily: 'DM Sans', fontWeight: 700 }}>Grace</span>
          <span className="rounded-full px-1 text-[8px] text-white" style={{ background: color, fontFamily: 'DM Sans', fontWeight: 700 }}>is</span>
          <span className="rounded-full border border-[#111] px-1 text-[8px] text-[#111]" style={{ fontFamily: 'DM Sans', fontWeight: 700 }}>enough</span>
          <span className="w-2.5 h-2.5 rounded-full bg-[#2F7BFF]" />
        </div>
      </div>
    );
  }
  if (style === 'broadcast') {
    return (
      <div className={base} style={{ background: '#0D0D0F' }}>
        <span className="absolute left-1 top-1 w-3.5 h-3.5 text-[7px] text-white text-center leading-[14px]" style={{ background: color, fontFamily: 'Anton' }}>
          07
        </span>
        <span className="absolute left-5 top-1 rounded-sm px-0.5 text-[6px] text-white" style={{ background: color, fontFamily: 'DM Sans', fontWeight: 700 }}>
          LIVE
        </span>
        <span className="absolute left-1 top-[40%] text-[15px] leading-none text-white" style={{ fontFamily: 'Anton' }}>
          FAVOURED
        </span>
      </div>
    );
  }
  if (style === 'workshop') {
    return (
      <div className={base} style={{ background: '#EDF2FA' }}>
        <span className="absolute left-1 top-0.5 text-[5px] tracking-wide" style={{ fontFamily: 'DM Sans', fontWeight: 700, color: '#0E1A33' }}>
          GRACE CHAPEL
        </span>
        <span className="absolute inset-x-0 top-[14%] text-center text-[22px] leading-none" style={{ fontFamily: 'Playfair Display', fontWeight: 600, color: shadeHex(color, 0.82) }}>
          GRACE
        </span>
        <span className="absolute right-[14%] bottom-0 w-6 h-8 rounded-t-full" style={{ background: '#2A2F3A' }} />
        <span className="absolute left-1.5 bottom-1.5 text-[9px] leading-tight" style={{ fontFamily: 'Playfair Display', fontWeight: 600, color: '#0E1A33' }}>
          Back to
          <br />
          <i style={{ color }}>Base</i>
        </span>
      </div>
    );
  }
  if (style === 'spotlight') {
    return (
      <div className={base} style={{ background: shadeHex(color, -0.72) }}>
        <span className="absolute inset-x-0 top-[8%] text-center text-[12px] leading-none" style={{ fontFamily: 'Anton', color }}>
          WHAT A
        </span>
        <span className="absolute left-1/2 -translate-x-1/2 top-[40%] w-[52%] h-[18%] rounded-full border" style={{ borderColor: color, background: '#6B4A3A' }} />
        <span className="absolute inset-x-0 top-[62%] text-center text-[12px] leading-none" style={{ fontFamily: 'Anton', color }}>
          SAVIOUR
        </span>
      </div>
    );
  }
  if (style === 'card') {
    return (
      <div className={base} style={{ background: '#E7E0F5' }}>
        <div className="absolute inset-x-[16%] inset-y-[10%] rounded-md bg-white" />
        <span className="absolute left-[21%] top-[17%] w-[24%] h-[60%] rounded" style={{ background: shadeHex(color, 0.6) }} />
        <span className="absolute left-[50%] top-[20%] text-[8px] leading-tight text-[#17131F]" style={{ fontFamily: 'Playfair Display', fontWeight: 600 }}>
          Back to
          <br />
          Base
        </span>
        <span className="absolute left-[50%] bottom-[18%] rounded-full px-1 text-[5px] text-white" style={{ background: shadeHex(color, -0.5), fontFamily: 'DM Sans' }}>
          Grace
        </span>
      </div>
    );
  }
  if (style === 'frames') {
    return (
      <div className={base} style={{ background: color }}>
        <span className="absolute right-[6%] top-[12%] w-[38%] aspect-square rounded-lg border" style={{ borderColor: shadeHex(color, 0.35) }} />
        <span className="absolute right-[11%] top-[21%] w-[28%] aspect-square rounded-md" style={{ background: shadeHex(color, -0.28) }} />
        <span className="absolute right-[17%] top-[8%] w-[16%] h-[62%] rounded-t-full" style={{ background: '#2A1B12' }} />
        <span className="absolute left-1.5 top-[30%] text-[10px] leading-tight text-white" style={{ fontFamily: 'DM Sans', fontWeight: 700 }}>
          Walk
          <br />
          in faith
        </span>
      </div>
    );
  }
  if (style === 'notify') {
    return (
      <div className={base} style={{ background: '#1E2531' }}>
        <span className="absolute inset-x-0 top-[6%] text-center text-[9px] text-white/90" style={{ fontFamily: 'DM Sans', fontWeight: 500 }}>
          07 DEC
        </span>
        <div className="absolute inset-x-[10%] top-[42%] h-[36%] rounded-md bg-white/90" />
        <div className="absolute inset-x-[16%] top-[76%] h-[8%] rounded-b-md bg-white/50" />
        <span className="absolute left-[14%] top-[49%] w-2.5 h-2.5 rounded" style={{ background: color }} />
        <span className="absolute left-[30%] top-[47%] text-[6px] leading-tight text-[#111]" style={{ fontFamily: 'DM Sans', fontWeight: 700 }}>
          John 3:16
          <br />
          <span style={{ fontWeight: 400 }}>For God so loved…</span>
        </span>
      </div>
    );
  }
  if (style === 'rings') {
    return (
      <div className={base} style={{ background: color }}>
        <span className="absolute right-[4%] top-[6%] w-[46%] aspect-square rounded-full border" style={{ borderColor: shadeHex(color, -0.62) }} />
        <span className="absolute right-[12%] top-[20%] w-[30%] aspect-square rounded-full" style={{ background: shadeHex(color, -0.62) }} />
        <span className="absolute left-1.5 top-[32%] text-[10px] leading-tight" style={{ fontFamily: 'DM Sans', fontWeight: 700, color: shadeHex(color, -0.62) }}>
          Joy in
          <br />
          Him ✦
        </span>
      </div>
    );
  }
  return (
    <div className={base} style={{ background: color }}>
      <span className="absolute left-1.5 top-1 text-[8px]" style={{ fontFamily: 'DM Sans', color: shadeHex(color, -0.75) }}>
        [016]
      </span>
      <span className="absolute left-1.5 top-[36%] text-[10px] leading-tight text-white" style={{ fontFamily: 'DM Sans', fontWeight: 500 }}>
        For God so
        <br />
        <span style={{ color: shadeHex(color, -0.75) }}>loved</span>
      </span>
      <span className="absolute right-0 bottom-0 w-2 h-2 bg-[#1C1C1C]" />
      <span className="absolute right-2 bottom-2 w-2 h-2 bg-[#1C1C1C]" />
    </div>
  );
}

/** Imported themes known to the renderer (library + themes saved in the open project). */
function useCustomThemes() {
  useSyncExternalStore(subscribeCustomThemes, customThemesVersion);
  return listCustomThemes();
}

/** Grid of theme packs; `value` is the highlighted one. Ends with imported themes and an Import tile. */
export function ThemePackGrid({
  value,
  onSelect,
}: {
  value: OverlayDesignStyle | undefined;
  onSelect: (style: OverlayDesignStyle) => void;
}) {
  const customs = useCustomThemes();
  const [importing, setImporting] = useState(false);
  return (
    <div className="grid grid-cols-3 gap-2">
      <ThemeImportDialog open={importing} onClose={() => setImporting(false)} onApply={onSelect} />
      {customs.map((spec) => {
        const id = customStyleId(spec);
        const active = value === id;
        return (
          <button
            key={id}
            type="button"
            title={spec.description ?? spec.name}
            aria-pressed={active}
            onClick={() => onSelect(id)}
            className={`order-last rounded-lg p-1.5 text-left border transition-colors ${
              active ? 'border-[#FF6B2B] bg-[#FF6B2B]/10' : 'border-white/10 hover:border-white/30'
            }`}
          >
            <ThemeThumb style={id} width={256} />
            <span className="block mt-1 text-[11px] font-medium text-[#E4E4E7] truncate">{spec.name}</span>
            <span className="block text-[10px] leading-snug text-[#8b8ea3] line-clamp-2">
              {spec.description ?? 'Imported theme'}
            </span>
          </button>
        );
      })}
      <button
        type="button"
        onClick={() => setImporting(true)}
        className="order-last rounded-lg p-1.5 border border-dashed border-white/20 hover:border-[#FF6B2B] hover:bg-[#FF6B2B]/5 flex flex-col items-center justify-center gap-1 text-center min-h-[96px]"
      >
        <Plus className="w-5 h-5 text-[#FF6B2B]" aria-hidden="true" />
        <span className="text-[11px] font-medium text-[#E4E4E7]">Import theme</span>
        <span className="text-[10px] leading-snug text-[#8b8ea3]">Make one with AI from any design</span>
      </button>
      {OVERLAY_STYLE_ORDER.map((id) => {
        const meta = OVERLAY_STYLES[id];
        const active = value === id;
        return (
          <button
            key={id}
            type="button"
            title={meta.description}
            aria-pressed={active}
            onClick={() => onSelect(id)}
            className={`rounded-lg p-1.5 text-left border transition-colors ${
              active ? 'border-[#FF6B2B] bg-[#FF6B2B]/10' : 'border-white/10 hover:border-white/30'
            }`}
          >
            <StyleSwatch style={id} color={meta.defaultColor} />
            <span className="block mt-1 text-[11px] font-medium text-[#E4E4E7]">{meta.label}</span>
            <span className="block text-[10px] leading-snug text-[#8b8ea3] line-clamp-2">{meta.description}</span>
          </button>
        );
      })}
    </div>
  );
}

const BG_KINDS: Array<{ value: OverlayBackgroundKind; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'color', label: 'Colour' },
  { value: 'gradient', label: 'Gradient' },
  { value: 'image', label: 'Image' },
  { value: 'video', label: 'Video' },
];

export function OverlayBackgroundPicker({
  value,
  onChange,
  mediaLibrary,
  fallbackColor,
  noneHint,
}: {
  value: OverlayBackground;
  onChange: (next: OverlayBackground) => void;
  mediaLibrary: MediaLibraryItem[];
  /** Colour shown when the background has no colour of its own. */
  fallbackColor: string;
  noneHint: string;
}) {
  const patch = (p: Partial<OverlayBackground>) => onChange({ ...value, ...p });
  const mediaOptions = mediaLibrary.filter((m) => m.kind === value.kind);
  const isMedia = value.kind === 'image' || value.kind === 'video';

  return (
    <div className="space-y-2">
      <Segmented
        value={value.kind}
        options={BG_KINDS}
        onChange={(kind) => onChange({ ...value, kind })}
      />

      {value.kind === 'none' && <p className="text-[11px] text-[#8b8ea3]">{noneHint}</p>}

      {value.kind === 'color' && (
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={safeHex(value.color, fallbackColor)}
            onChange={(e) => patch({ color: e.target.value })}
            className="h-8 w-12 rounded bg-transparent border border-white/15 cursor-pointer"
          />
          <span className="font-mono text-[11px] text-[#b5b8cc]">
            {value.color ? safeHex(value.color, fallbackColor).toUpperCase() : 'Style colour'}
          </span>
          {value.color && (
            <button
              type="button"
              onClick={() => patch({ color: undefined })}
              className="ml-auto text-[11px] text-[#989ab0] hover:text-white"
            >
              Use style colour
            </button>
          )}
        </div>
      )}

      {value.kind === 'gradient' && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className={labelCls}>From</span>
              <input
                type="color"
                value={safeHex(value.gradientFrom, fallbackColor)}
                onChange={(e) => patch({ gradientFrom: e.target.value })}
                className="h-8 w-full rounded bg-transparent border border-white/15 cursor-pointer"
              />
            </label>
            <label className="space-y-1">
              <span className={labelCls}>To</span>
              <input
                type="color"
                value={safeHex(value.gradientTo, shadeHex(safeHex(value.gradientFrom, fallbackColor), -0.35))}
                onChange={(e) => patch({ gradientTo: e.target.value })}
                className="h-8 w-full rounded bg-transparent border border-white/15 cursor-pointer"
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className={labelCls}>Angle {Math.round(value.gradientAngle ?? 135)}°</span>
            <input
              type="range"
              min={0}
              max={360}
              step={5}
              value={value.gradientAngle ?? 135}
              onChange={(e) => patch({ gradientAngle: Number(e.target.value) })}
              className="w-full accent-[#FF6B2B]"
            />
          </label>
        </div>
      )}

      {isMedia && (
        <div className="space-y-2">
          {mediaOptions.length === 0 ? (
            <p className="text-[11px] text-amber-300/90">
              Import {value.kind === 'image' ? 'an image' : 'a video'} in the Media Library first, then pick it here.
            </p>
          ) : (
            <select
              value={value.mediaBlobRef ?? ''}
              onChange={(e) => {
                const item = mediaOptions.find((m) => m.blobRef === e.target.value);
                patch({ mediaBlobRef: item?.blobRef, mediaName: item?.name });
              }}
              className={inputCls}
            >
              <option value="">Choose {value.kind === 'image' ? 'an image' : 'a video'}…</option>
              {mediaOptions.map((m) => (
                <option key={m.id} value={m.blobRef}>
                  {m.name}
                </option>
              ))}
            </select>
          )}
          <label className="flex items-center gap-2 cursor-pointer text-[11px] text-[#D4D4D8]">
            <input
              type="checkbox"
              checked={Boolean(value.tintWithStyleColor)}
              onChange={(e) => patch({ tintWithStyleColor: e.target.checked })}
              className="accent-[#FF6B2B]"
            />
            Tint with the style colour
          </label>
          <label className="block space-y-1">
            <span className={labelCls}>Blur {Math.round(value.blur ?? 0)}</span>
            <input
              type="range"
              min={0}
              max={40}
              step={1}
              value={value.blur ?? 0}
              onChange={(e) => patch({ blur: Number(e.target.value) })}
              className="w-full accent-[#FF6B2B]"
            />
          </label>
        </div>
      )}

      {(isMedia || value.kind === 'none') && (
        <label className="block space-y-1">
          <span className={labelCls}>
            Darken {Math.round((value.dim ?? (value.kind === 'none' ? 0.45 : 0)) * 100)}%
          </span>
          <input
            type="range"
            min={0}
            max={0.9}
            step={0.05}
            value={value.dim ?? (value.kind === 'none' ? 0.45 : 0)}
            onChange={(e) => patch({ dim: Number(e.target.value) })}
            className="w-full accent-[#FF6B2B]"
          />
        </label>
      )}
    </div>
  );
}

/** Height (lift from the bottom), size and width of a lower third. */
function LowerThirdControls({
  value,
  inherited,
  onChange,
}: {
  value: LowerThirdAdjust | undefined;
  /** Showing the project default for this type (the clip has no adjustment of its own). */
  inherited: boolean;
  onChange: (next: LowerThirdAdjust | undefined) => void;
}) {
  const v = lowerThirdOf(value);
  const set = (p: Partial<LowerThirdAdjust>) => onChange({ ...v, ...p });
  const isDefault = v.raise === 0 && v.size === 1 && v.width === 1;
  const row = (label: string, display: string, input: ReactNode) => (
    <label className="block space-y-0.5">
      <span className="flex justify-between text-[11px] text-[#989ab0]">
        <span>{label}</span>
        <span className="font-mono text-[#b5b8cc]">{display}</span>
      </span>
      {input}
    </label>
  );
  return (
    <div className="space-y-1.5 rounded-lg border border-white/10 bg-white/[0.03] p-2">
      <div className="flex items-center justify-between">
        <span className={labelCls}>Lower-third position</span>
        {!isDefault && (
          <button type="button" onClick={() => onChange(undefined)} className="text-[11px] text-[#989ab0] hover:text-white">
            Reset
          </button>
        )}
      </div>
      {row(
        'Height (lift from bottom)',
        `${Math.round(v.raise * 100)}%`,
        <input
          type="range"
          aria-label="Lower third height"
          min={0}
          max={0.6}
          step={0.01}
          value={v.raise}
          onChange={(e) => set({ raise: Number(e.target.value) })}
          className="w-full accent-[#FF6B2B]"
        />,
      )}
      {row(
        'Size',
        `${Math.round(v.size * 100)}%`,
        <input
          type="range"
          aria-label="Lower third size"
          min={0.5}
          max={1.5}
          step={0.01}
          value={v.size}
          onChange={(e) => set({ size: Number(e.target.value) })}
          className="w-full accent-[#FF6B2B]"
        />,
      )}
      {row(
        'Width',
        `${Math.round(v.width * 100)}%`,
        <input
          type="range"
          aria-label="Lower third width"
          min={0.35}
          max={1}
          step={0.01}
          value={v.width}
          onChange={(e) => set({ width: Number(e.target.value) })}
          className="w-full accent-[#FF6B2B]"
        />,
      )}
      <p className="text-[10px] text-[#8b8ea3] leading-snug">
        {inherited
          ? 'Using the default for this overlay type. Moving a slider sets this clip only.'
          : 'Raise it off the preacher’s face, shrink it, or make the card narrower. Use “apply to all” to copy it.'}
      </p>
    </div>
  );
}

interface OverlayDesignEditorProps {
  family: OverlayFamily;
  /** 'project' edits the defaults; 'clip' edits one clip's override on top of `defaults`. */
  mode: 'project' | 'clip';
  defaults: OverlayDesignDefaults;
  override?: OverlayDesignOverride;
  /** Clip layout; undefined = project default (clip mode only). */
  layout?: OverlayLayout;
  onLayoutChange: (layout: OverlayLayout | undefined) => void;
  /** Project mode: the new defaults. Clip mode: the new override. */
  onChange: (next: OverlayDesignOverride) => void;
  mediaLibrary: MediaLibraryItem[];
  /** Hide the "project default" layout choice (quotes always store a placement). */
  layoutAlwaysSet?: boolean;
  /**
   * Project mode only: offer an "Auto" layout (lower third over video, full screen for audio) and
   * whether it is currently selected. onLayoutChange(undefined) means "Auto".
   */
  autoLayoutActive?: boolean;
  /**
   * Clip mode: the clip is marked "keep this design". Picking a style then changes only this clip;
   * otherwise picking a style changes the theme of every overlay in the project.
   */
  locked?: boolean;
}

export function OverlayDesignEditor({
  family,
  mode,
  defaults,
  override,
  layout,
  onLayoutChange,
  onChange,
  mediaLibrary,
  layoutAlwaysSet,
  autoLayoutActive,
  locked,
}: OverlayDesignEditorProps) {
  const applyThemePack = useProjectStore((s) => s.applyThemePack);
  const customs = useCustomThemes();
  const isClip = mode === 'clip';
  // The style is the project theme; only a kept ("locked") clip can have a style of its own
  const pickTheme = isClip && !locked;
  const current: OverlayDesignOverride = isClip ? override ?? {} : defaults;
  const effectiveStyle = current.style ?? defaults.style;
  const styleChanged = isClip && current.style !== undefined && current.style !== defaults.style;
  const effectiveColor =
    current.color ??
    (isClip && !styleChanged ? defaults.color : undefined) ??
    styleMeta(effectiveStyle).defaultColor;
  const effectiveLayout = layout ?? defaults.layout;
  const usesDefaultBg = isClip && current.background === undefined;
  const bg = current.background ?? defaults.background;
  const fallback =
    effectiveLayout === 'fullscreen' ? fullscreenFallbackColor(effectiveStyle, effectiveColor) : effectiveColor;

  const offersAuto = !isClip && autoLayoutActive !== undefined;
  const layoutValue =
    isClip && layout === undefined && !layoutAlwaysSet
      ? 'default'
      : offersAuto && autoLayoutActive
        ? 'auto'
        : effectiveLayout;
  const layoutName = effectiveLayout === 'fullscreen' ? 'full screen' : 'lower third';
  const layoutOptions: Array<{ value: string; label: string }> = [
    ...(isClip && !layoutAlwaysSet ? [{ value: 'default', label: 'Default' }] : []),
    ...(offersAuto ? [{ value: 'auto', label: 'Auto' }] : []),
    { value: 'fullscreen', label: 'Full screen' },
    { value: 'lower-third', label: 'Lower third' },
  ];

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <span className={labelCls}>Layout</span>
        <Segmented
          value={layoutValue}
          options={layoutOptions}
          onChange={(v) =>
            onLayoutChange(v === 'default' || v === 'auto' ? undefined : (v as OverlayLayout))
          }
        />
        {layoutValue === 'auto' && (
          <p className="text-[11px] text-[#8b8ea3]">
            Lower third when the sermon has video, full screen when it&apos;s audio only. Right now: {layoutName}.
          </p>
        )}
        {layoutValue === 'default' && (
          <p className="text-[11px] text-[#8b8ea3]">Following the project default ({layoutName}).</p>
        )}
      </div>

      {isClip && (
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className={labelCls}>{pickTheme ? 'Theme (all overlays)' : 'Style (this clip only)'}</span>
          {isClip && current.style !== undefined && (
            <button
              type="button"
              onClick={() => onChange({ ...current, style: undefined, color: undefined })}
              className="text-[11px] text-[#989ab0] hover:text-white"
            >
              Use project default
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {OVERLAY_STYLE_ORDER.map((id) => {
            const meta = OVERLAY_STYLES[id];
            const active = effectiveStyle === id;
            const swatchColor = active ? effectiveColor : meta.defaultColor;
            return (
              <button
                key={id}
                type="button"
                title={meta.description}
                onClick={() => {
                  if (pickTheme) {
                    if (id !== defaults.style || current.style !== undefined) applyThemePack(id);
                  } else {
                    onChange({ ...current, style: id, color: undefined });
                  }
                }}
                className={`rounded-lg p-1.5 text-left border transition-colors ${
                  active ? 'border-[#FF6B2B] bg-[#FF6B2B]/10' : 'border-white/10 hover:border-white/30'
                }`}
              >
                <StyleSwatch style={id} color={swatchColor} />
                <span className="block mt-1 text-[11px] font-medium text-[#E4E4E7]">{meta.label}</span>
              </button>
            );
          })}
          {customs.map((spec) => {
            const id = customStyleId(spec);
            const active = effectiveStyle === id;
            return (
              <button
                key={id}
                type="button"
                title={spec.description ?? spec.name}
                onClick={() => {
                  if (pickTheme) {
                    if (id !== defaults.style || current.style !== undefined) applyThemePack(id);
                  } else {
                    onChange({ ...current, style: id, color: undefined });
                  }
                }}
                className={`rounded-lg p-1.5 text-left border transition-colors ${
                  active ? 'border-[#FF6B2B] bg-[#FF6B2B]/10' : 'border-white/10 hover:border-white/30'
                }`}
              >
                <ThemeThumb style={id} width={256} />
                <span className="block mt-1 text-[11px] font-medium text-[#E4E4E7] truncate">{spec.name}</span>
              </button>
            );
          })}
        </div>
        <p className="text-[11px] text-[#8b8ea3]">
          {pickTheme
            ? 'Picking a style changes titles, now ministering, scriptures, quotes and points together. Tick “Keep this design” to give one clip its own style.'
            : `Kept clip: this style is for this clip only (theme: ${styleMeta(defaults.style).label}).`}
        </p>
      </div>
      )}

      {isClip && (
      <div className="space-y-1">
        <span className={labelCls}>Colour (this clip)</span>
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={safeHex(effectiveColor, styleMeta(effectiveStyle).defaultColor)}
            onChange={(e) => onChange({ ...current, color: e.target.value })}
            className="h-8 w-12 rounded bg-transparent border border-white/15 cursor-pointer"
          />
          <span className="font-mono text-[11px] text-[#b5b8cc]">{safeHex(effectiveColor, '#000000').toUpperCase()}</span>
          {current.color && (
            <button
              type="button"
              onClick={() => onChange({ ...current, color: undefined })}
              className="ml-auto text-[11px] text-[#989ab0] hover:text-white"
            >
              Reset
            </button>
          )}
        </div>
      </div>
      )}

      {effectiveLayout === 'lower-third' && (
        <LowerThirdControls
          value={current.lowerThird ?? (isClip ? defaults.lowerThird : undefined)}
          inherited={isClip && current.lowerThird === undefined && defaults.lowerThird !== undefined}
          onChange={(lowerThird) => onChange({ ...current, lowerThird })}
        />
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className={labelCls}>
            Background {effectiveLayout === 'lower-third' ? '(fills the card)' : '(fills the screen)'}
          </span>
        </div>
        {isClip && (
          <label className="flex items-center gap-2 cursor-pointer text-[11px] text-[#D4D4D8]">
            <input
              type="checkbox"
              checked={usesDefaultBg}
              onChange={(e) =>
                onChange({
                  ...current,
                  background: e.target.checked ? undefined : { ...defaults.background },
                })
              }
              className="accent-[#FF6B2B]"
            />
            Same as the project default for {FAMILY_LABELS[family].toLowerCase()}
          </label>
        )}
        {!usesDefaultBg && (
          <OverlayBackgroundPicker
            value={bg}
            onChange={(next) => onChange({ ...current, background: next })}
            mediaLibrary={mediaLibrary}
            fallbackColor={fallback}
            noneHint={
              effectiveLayout === 'lower-third'
                ? 'Lower thirds always keep a solid card, so this uses the style colour.'
                : 'The sermon video shows through behind the text.'
            }
          />
        )}
      </div>
    </div>
  );
}
