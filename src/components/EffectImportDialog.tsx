import { useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, Check, Copy, FileUp, Film, Wand2, X } from 'lucide-react';
import type { EffectSpec } from '../types/effect';
import { useDialogLightDismiss } from '../hooks/useDialogLightDismiss';
import { addToEffectLibrary, buildEffectPrompt, parseEffectText } from '../lib/effects';
import { EffectThumb, ListenButton, audioChainSummary, visualLayerSummary } from './EffectPreview';

interface EffectImportDialogProps {
  open: boolean;
  onClose: () => void;
  initialKind: 'visual' | 'audio';
  /** Adds the effect to the timeline at the playhead. */
  onAdd: (spec: EffectSpec) => void;
}

export function EffectImportDialog({ open, onClose, initialKind, onAdd }: EffectImportDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<'visual' | 'audio'>(initialKind);
  const [text, setText] = useState('');
  const [picked, setPicked] = useState(0);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (open) setKind(initialKind);
  }, [open, initialKind]);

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

  const prompt = useMemo(() => buildEffectPrompt(kind), [kind]);
  const result = useMemo(() => (text.trim() ? parseEffectText(text) : undefined), [text]);
  const effects = result && 'effects' in result ? result.effects : [];
  const spec = effects[Math.min(picked, effects.length - 1)] as EffectSpec | undefined;

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice('Could not copy automatically. Open "Show the prompt" and copy it with Ctrl+C.');
    }
  };

  const openFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 512 * 1024) {
      setNotice('That file is too big to be an effect (effects are a few KB).');
      return;
    }
    setText(await file.text());
    setPicked(0);
    setNotice('');
  };

  const save = (alsoAdd: boolean) => {
    if (!effects.length) return;
    const added = addToEffectLibrary(effects);
    const chosen = added[Math.min(picked, added.length - 1)];
    if (alsoAdd && chosen) {
      onAdd(chosen);
      dialogRef.current?.close();
      close();
      return;
    }
    reset();
    setNotice(
      added.length === 1
        ? `Added “${added[0].name}” to the Effects tab (under Mine).`
        : `Added ${added.length} effects to the Effects tab (under Mine).`,
    );
  };

  const closeBtn = () => {
    dialogRef.current?.close();
    close();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="effect-import-title"
      onClose={(e) => {
        e.stopPropagation();
        if (dialogRef.current) dialogRef.current.returnValue = '';
        close();
      }}
      onCancel={(e) => e.stopPropagation()}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-full max-w-2xl bg-[#131316] text-[#F4F4F5] border border-white/10 rounded-2xl shadow-2xl open:flex open:flex-col overflow-hidden max-h-[90vh]"
      style={{ overflow: 'hidden' }}
    >
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.06] shrink-0">
        <div className="flex items-center gap-2">
          <Wand2 className="w-4 h-4 text-[#FF6B2B]" aria-hidden="true" />
          <div>
            <h1 id="effect-import-title" className="text-sm font-semibold">
              Make an effect with AI
            </h1>
            <p className="text-[11px] text-[#A1A1AA]">Describe a look or sound to any AI, then paste its reply here.</p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={closeBtn}
          className="rounded-md p-1.5 text-[#A1A1AA] hover:text-white hover:bg-white/10"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="overflow-y-auto px-5 py-4 space-y-5 text-xs sc-scroll">
        <section className="space-y-2">
          <h2 className="text-[13px] font-semibold">1. Copy the prompt</h2>
          <div className="grid grid-cols-2 max-w-xs rounded-lg bg-[#0B0B0D] border border-white/[0.07] p-0.5 text-[11px] font-medium">
            {(
              [
                ['visual', 'Visual effect', Film, 'bg-[#FF6B2B]'],
                ['audio', 'Audio effect', AudioLines, 'bg-sky-400'],
              ] as const
            ).map(([value, label, Icon, active]) => (
              <button
                key={value}
                type="button"
                onClick={() => setKind(value)}
                className={`inline-flex items-center justify-center gap-1 rounded-md py-1 transition-colors ${
                  kind === value ? `${active} text-[#09090B] font-semibold` : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                <Icon className="w-3 h-3" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          <p className="text-[#A1A1AA] leading-relaxed">
            {kind === 'visual'
              ? 'Paste it into ChatGPT, Claude or Gemini, then describe the look (“gentle golden light rays for an altar call”) or attach a picture of it.'
              : 'Paste it into ChatGPT, Claude or Gemini, then describe the sound (“voice in a big stone church”, “old radio broadcast”).'}
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void copyPrompt()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF6B2B] px-3 py-1.5 text-[12px] font-semibold text-[#09090B] hover:bg-[#FF8C5A]"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy AI prompt'}
            </button>
            <details className="text-[#A1A1AA] flex-1">
              <summary className="cursor-pointer hover:text-white">Show the prompt</summary>
              <textarea
                readOnly
                value={prompt}
                className="mt-2 w-full h-36 rounded-lg bg-[#0B0B0D] border border-white/10 p-2 font-mono text-[10px] text-[#D4D4D8]"
                onFocus={(e) => e.currentTarget.select()}
              />
            </details>
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-semibold">2. Paste the AI&apos;s reply</h2>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 text-[11px] text-[#A1A1AA] hover:text-white"
            >
              <FileUp className="w-3.5 h-3.5" />
              Open an effect file (.json)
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
            placeholder='Paste the whole reply here. It should contain something like { "format": "sermon-cutter-effect@1", ... }'
            className="w-full h-24 rounded-lg bg-[#0B0B0D] border border-white/10 p-2 font-mono text-[11px] text-[#F4F4F5] placeholder:text-[#52525B] focus:outline-none focus:border-[#FF6B2B]"
            spellCheck={false}
          />
          {result && 'error' in result && <p className="text-[#ff9b7a]">{result.error}</p>}
        </section>

        {spec && (
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[13px] font-semibold">3. Check it</h2>
              {effects.length > 1 && (
                <select
                  value={picked}
                  onChange={(e) => setPicked(Number(e.target.value))}
                  className="rounded bg-[#0B0B0D] border border-white/10 px-2 py-1 text-[11px]"
                >
                  {effects.map((x, i) => (
                    <option key={`${x.id}-${i}`} value={i}>
                      {x.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="grid sm:grid-cols-[1fr_200px] gap-3 items-start">
              {spec.kind === 'visual' ? (
                <EffectThumb spec={spec} width={640} animate className="border border-white/10" />
              ) : (
                <div className="rounded-lg border border-white/10 bg-[#0B0B0D] p-4 flex items-center gap-3">
                  <span className="w-10 h-10 rounded-xl bg-sky-500/15 text-sky-300 flex items-center justify-center">
                    <AudioLines className="w-5 h-5" />
                  </span>
                  <div className="space-y-1">
                    <p className="text-[#D4D4D8]">{audioChainSummary(spec)}</p>
                    <ListenButton spec={spec} />
                    <p className="text-[10px] text-[#71717A]">Plays 6 seconds of your sermon from the playhead.</p>
                  </div>
                </div>
              )}
              <div className="space-y-1.5">
                <div className="text-[13px] font-semibold">{spec.name}</div>
                {spec.description && <div className="text-[#A1A1AA] leading-snug">{spec.description}</div>}
                <div className="text-[#71717A]">
                  {spec.kind === 'visual' ? `Visual · ${visualLayerSummary(spec)}` : 'Audio effect'}
                </div>
              </div>
            </div>
          </section>
        )}

        {notice && <p className="text-[#9be3b4]">{notice}</p>}
      </div>

      <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-white/[0.06] shrink-0">
        <button type="button" onClick={closeBtn} className="rounded-lg px-3 py-1.5 text-[12px] text-[#A1A1AA] hover:bg-white/10">
          Close
        </button>
        <button
          type="button"
          disabled={!effects.length}
          onClick={() => save(false)}
          className="rounded-lg border border-white/15 px-3 py-1.5 text-[12px] font-medium hover:bg-white/10 disabled:opacity-40 disabled:pointer-events-none"
        >
          {effects.length > 1 ? `Save ${effects.length} effects` : 'Save to my effects'}
        </button>
        <button
          type="button"
          disabled={!effects.length}
          onClick={() => save(true)}
          className="rounded-lg bg-[#FF6B2B] px-3 py-1.5 text-[12px] font-semibold text-[#09090B] hover:bg-[#FF8C5A] disabled:opacity-40 disabled:pointer-events-none"
        >
          Save and add at playhead
        </button>
      </div>
    </dialog>
  );
}
