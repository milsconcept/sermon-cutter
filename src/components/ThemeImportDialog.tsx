import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Copy, FileUp, Palette, Trash2, X } from 'lucide-react';
import type { CustomThemeSpec } from '../types/customTheme';
import type { OverlayDesignStyle, OverlayLayout } from '../types/project';
import { useDialogLightDismiss } from '../hooks/useDialogLightDismiss';
import {
  addToThemeLibrary,
  buildThemePrompt,
  loadThemeLibrary,
  parseThemeText,
  removeFromThemeLibrary,
  uniqueThemeId,
  usedCustomStyles,
} from '../lib/customThemes';
import { drawThemePreview, type PreviewCard } from '../lib/themePreview';
import {
  PREVIEW_STYLE,
  customStyleId,
  customThemesVersion,
  registerCustomThemes,
  setPreviewTheme,
  subscribeCustomThemes,
  unregisterCustomTheme,
} from '../render/customThemeRegistry';
import { ensureFontsLoaded } from '../render/fontLoader';
import { useProjectStore } from '../store/useProjectStore';

/** Fonts that ship with the app; others fall back to a similar system font unless installed. */
const BUNDLED_FONTS = new Set(['DM Sans', 'Syne', 'Anton', 'Playfair Display', 'JetBrains Mono', 'Georgia']);

/**
 * A still frame of a theme drawn by the real renderer (so it matches the preview and export).
 * `spec` draws an un-imported theme through the preview slot.
 */
export function ThemeThumb({
  style,
  spec,
  card = 'scripture',
  layout = 'fullscreen',
  width = 384,
  className = '',
}: {
  style?: OverlayDesignStyle;
  spec?: CustomThemeSpec;
  card?: PreviewCard;
  layout?: OverlayLayout;
  width?: number;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const version = useSyncExternalStore(subscribeCustomThemes, customThemesVersion);
  const height = Math.round((width * 9) / 16);
  useEffect(() => {
    let alive = true;
    const draw = () => {
      const canvas = ref.current;
      const ctx = canvas?.getContext('2d');
      if (!alive || !canvas || !ctx) return;
      ctx.clearRect(0, 0, width, height);
      try {
        if (spec) setPreviewTheme(spec);
        drawThemePreview(ctx, width, height, spec ? PREVIEW_STYLE : (style ?? 'editorial'), card, layout);
      } catch (err) {
        console.warn('[SermonCutter] theme preview failed', err);
      } finally {
        if (spec) setPreviewTheme(undefined);
      }
    };
    draw();
    void ensureFontsLoaded().then(draw);
    return () => {
      alive = false;
    };
  }, [style, spec, card, layout, width, height, version]);
  return (
    <canvas
      ref={ref}
      width={width}
      height={height}
      className={`block w-full aspect-video rounded bg-[#0b0c12] ${className}`}
    />
  );
}

const CARDS: Array<{ value: PreviewCard; label: string }> = [
  { value: 'scripture', label: 'Scripture' },
  { value: 'quote', label: 'Quote' },
  { value: 'title', label: 'Title' },
  { value: 'nowMinistering', label: 'Speaker' },
];

function Tabs<T extends string>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div className="flex rounded-lg bg-[#090a0f] border border-white/10 p-0.5 gap-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`flex-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
            value === o.value ? 'bg-[#FF6B2B] text-[#1a0a03]' : 'text-[#b5b8cc] hover:bg-white/10'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

interface ThemeImportDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called with the new theme's style id when the user picks "Add and apply". */
  onApply: (style: OverlayDesignStyle) => void;
}

export function ThemeImportDialog({ open, onClose, onApply }: ThemeImportDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const project = useProjectStore((s) => s.project);
  const [text, setText] = useState('');
  const [picked, setPicked] = useState(0);
  const [card, setCard] = useState<PreviewCard>('scripture');
  const [layout, setLayout] = useState<OverlayLayout>('fullscreen');
  const [copied, setCopied] = useState(false);
  const [library, setLibrary] = useState<CustomThemeSpec[]>(() => loadThemeLibrary());
  const [notice, setNotice] = useState('');

  const reset = () => {
    setText('');
    setPicked(0);
    setNotice('');
  };
  const close = () => {
    reset();
    onClose();
  };
  useDialogLightDismiss(dialogRef, open, close);

  useEffect(() => {
    if (open) setLibrary(loadThemeLibrary());
  }, [open]);

  const result = useMemo(() => (text.trim() ? parseThemeText(text) : undefined), [text]);
  const themes = result && 'themes' in result ? result.themes : [];
  const spec = themes[Math.min(picked, themes.length - 1)] as CustomThemeSpec | undefined;
  const missingFonts = spec
    ? [...new Set([spec.type.heading, spec.type.body])].filter((f) => !BUNDLED_FONTS.has(f))
    : [];

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(buildThemePrompt());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice('Could not copy automatically. Select the prompt below and copy it with Ctrl+C.');
    }
  };

  const openFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 512 * 1024) {
      setNotice('That file is too big to be a theme (themes are a few KB).');
      return;
    }
    setText(await file.text());
    setPicked(0);
    setNotice('');
  };

  const add = (apply: boolean) => {
    if (!themes.length) return;
    let taken = loadThemeLibrary();
    const added: CustomThemeSpec[] = [];
    for (const t of themes) {
      const u = uniqueThemeId(t, taken);
      added.push(u);
      taken = [...taken.filter((x) => x.id !== u.id), u];
    }
    setLibrary(addToThemeLibrary(added));
    registerCustomThemes(added);
    const chosen = added[Math.min(picked, added.length - 1)];
    if (apply && chosen) {
      onApply(customStyleId(chosen));
      close();
      return;
    }
    reset();
    setNotice(
      added.length === 1
        ? `Added “${added[0].name}”. It is now in the theme list.`
        : `Added ${added.length} themes. They are now in the theme list.`,
    );
  };

  const remove = (t: CustomThemeSpec) => {
    setLibrary(removeFromThemeLibrary(t.id));
    // A theme the open project uses stays available (a copy is saved with the project)
    if (!usedCustomStyles(project).has(customStyleId(t))) unregisterCustomTheme(t.id);
    setNotice(`Removed “${t.name}” from your themes.`);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="theme-import-title"
      onClose={(e) => {
        // This dialog opens on top of Settings: React would pass "close" on to it too
        e.stopPropagation();
        if (dialogRef.current) dialogRef.current.returnValue = '';
        close();
      }}
      onCancel={(e) => e.stopPropagation()}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-full max-w-3xl bg-[#12141e] text-[#f4f2eb] border border-white/15 rounded-2xl shadow-2xl open:flex open:flex-col overflow-hidden max-h-[90vh]"
      style={{ overflow: 'hidden' }}
    >
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-2">
          <Palette className="w-4 h-4 text-[#FF6B2B]" aria-hidden="true" />
          <div>
            <h1 id="theme-import-title" className="text-sm font-semibold">
              Import a theme
            </h1>
            <p className="text-[11px] text-[#989ab0]">
              Turn any design you like into a theme for scriptures, quotes, titles, speaker cards and points.
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={() => {
            dialogRef.current?.close();
            close();
          }}
          className="rounded-md p-1.5 text-[#989ab0] hover:text-white hover:bg-white/10"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="overflow-y-auto px-5 py-4 space-y-5 text-xs">
        <section className="space-y-2">
          <h2 className="text-[13px] font-semibold text-[#E4E4E7]">1. Ask an AI to design it</h2>
          <p className="text-[#a3a6bb] leading-relaxed">
            Copy the prompt, paste it into ChatGPT, Claude or Gemini, and attach a screenshot of a design you like
            (a poster, another church&apos;s slides, a brand guide). The AI replies with a short theme file.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void copyPrompt()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF6B2B] px-3 py-1.5 text-[12px] font-semibold text-[#1a0a03] hover:bg-[#ff8248]"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy AI prompt'}
            </button>
            <details className="text-[#989ab0]">
              <summary className="cursor-pointer hover:text-white">Show the prompt</summary>
              <textarea
                readOnly
                value={buildThemePrompt()}
                className="mt-2 w-full h-40 rounded bg-[#090a0f] border border-white/15 p-2 font-mono text-[10px] text-[#c9cbdb]"
                onFocus={(e) => e.currentTarget.select()}
              />
            </details>
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-semibold text-[#E4E4E7]">2. Paste the AI&apos;s reply</h2>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 text-[11px] text-[#989ab0] hover:text-white"
            >
              <FileUp className="w-3.5 h-3.5" />
              Open a theme file (.json)
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json,text/plain"
              className="hidden"
              onChange={(e) => {
                void openFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setPicked(0);
              setNotice('');
            }}
            placeholder='Paste the whole reply here. It should contain something like { "format": "sermon-cutter-theme@1", ... }'
            className="w-full h-28 rounded bg-[#090a0f] border border-white/15 p-2 font-mono text-[11px] text-[#E4E4E7] placeholder:text-[#5d6075]"
            spellCheck={false}
          />
          {result && 'error' in result && <p className="text-[#ff9b7a]">{result.error}</p>}
        </section>

        {spec && (
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[13px] font-semibold text-[#E4E4E7]">3. Check the preview</h2>
              {themes.length > 1 && (
                <select
                  value={picked}
                  onChange={(e) => setPicked(Number(e.target.value))}
                  className="rounded bg-[#090a0f] border border-white/15 px-2 py-1 text-[11px]"
                >
                  {themes.map((t, i) => (
                    <option key={`${t.id}-${i}`} value={i}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="grid sm:grid-cols-[1fr_200px] gap-3 items-start">
              <ThemeThumb spec={spec} card={card} layout={layout} width={960} className="border border-white/10" />
              <div className="space-y-2">
                <div>
                  <div className="text-[13px] font-semibold">{spec.name}</div>
                  {spec.description && <div className="text-[#a3a6bb] leading-snug">{spec.description}</div>}
                </div>
                <div className="flex gap-1" aria-label="Theme colours">
                  {Object.entries(spec.colors).map(([k, c]) => (
                    <span key={k} title={`${k} ${c}`} className="w-6 h-6 rounded border border-white/20" style={{ background: c }} />
                  ))}
                </div>
                <div className="text-[#a3a6bb]">
                  {spec.type.heading} / {spec.type.body}
                </div>
                {missingFonts.length > 0 && (
                  <p className="text-[#e9c46a] leading-snug">
                    {missingFonts.join(' and ')} {missingFonts.length === 1 ? 'is' : 'are'} not built in. If it isn&apos;t
                    installed on this computer, a similar font is used instead.
                  </p>
                )}
                <Tabs value={layout} options={[{ value: 'fullscreen', label: 'Full screen' }, { value: 'lower-third', label: 'Lower third' }]} onChange={setLayout} />
                <div className="grid grid-cols-2 gap-1">
                  {CARDS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      onClick={() => setCard(c.value)}
                      className={`rounded-md px-2 py-1 text-[11px] border ${
                        card === c.value ? 'border-[#FF6B2B] bg-[#FF6B2B]/10 text-white' : 'border-white/10 text-[#b5b8cc] hover:border-white/30'
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}

        {notice && <p className="text-[#9be3b4]">{notice}</p>}

        <section className="space-y-2 border-t border-white/10 pt-4">
          <h2 className="text-[13px] font-semibold text-[#E4E4E7]">My themes</h2>
          {library.length === 0 ? (
            <p className="text-[#8b8ea3]">No imported themes yet.</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {library.map((t) => (
                <div key={t.id} className="rounded-lg border border-white/10 p-1.5">
                  <ThemeThumb style={customStyleId(t)} width={256} />
                  <div className="mt-1 flex items-center gap-1">
                    <span className="truncate text-[11px] font-medium flex-1" title={t.description}>
                      {t.name}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${t.name}`}
                      title="Remove from my themes"
                      onClick={() => remove(t)}
                      className="rounded p-1 text-[#8b8ea3] hover:text-[#ff9b7a] hover:bg-white/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-white/10 shrink-0">
        <button
          type="button"
          onClick={() => {
            dialogRef.current?.close();
            close();
          }}
          className="rounded-lg px-3 py-1.5 text-[12px] text-[#b5b8cc] hover:bg-white/10"
        >
          Close
        </button>
        <button
          type="button"
          disabled={!themes.length}
          onClick={() => add(false)}
          className="rounded-lg border border-white/20 px-3 py-1.5 text-[12px] font-medium text-[#E4E4E7] hover:bg-white/10 disabled:opacity-40 disabled:pointer-events-none"
        >
          {themes.length > 1 ? `Add ${themes.length} themes` : 'Add to my themes'}
        </button>
        <button
          type="button"
          disabled={!themes.length}
          onClick={() => add(true)}
          className="rounded-lg bg-[#FF6B2B] px-3 py-1.5 text-[12px] font-semibold text-[#1a0a03] hover:bg-[#ff8248] disabled:opacity-40 disabled:pointer-events-none"
        >
          Add and apply
        </button>
      </div>
    </dialog>
  );
}
