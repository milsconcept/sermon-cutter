import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Film, ImagePlus, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { useDialogLightDismiss } from '../hooks/useDialogLightDismiss';
import { useProjectStore } from '../store/useProjectStore';
import { BROLL_VISUAL_STYLES, buildBrollPrompt, suggestedShotCount } from '../lib/brollPromptBuilder';
import { formatTimecode } from '../lib/timeMap';

/** Window event that opens the dialog for a B-roll clip: `detail` is the clip id. */
export const OPEN_BROLL_PROMPT_EVENT = 'sermon-cutter:open-broll-prompt';

export function openBrollPrompt(clipId: string) {
  window.dispatchEvent(new CustomEvent(OPEN_BROLL_PROMPT_EVENT, { detail: clipId }));
}

const STYLE_KEY = 'sermon-cutter.brollStyle';

function loadStyle(): { styleId: string; notes: string } {
  try {
    const raw = JSON.parse(localStorage.getItem(STYLE_KEY) ?? 'null') as { styleId?: string; notes?: string } | null;
    const styleId = BROLL_VISUAL_STYLES.some((s) => s.id === raw?.styleId) ? raw!.styleId! : 'auto';
    return { styleId, notes: raw?.notes ?? '' };
  } catch {
    return { styleId: 'auto', notes: '' };
  }
}

/**
 * B-roll helper: builds a detailed prompt to paste into any AI chat (stock/GIF search terms,
 * image prompts and animation prompts with shot types and continuity), and lets the user put
 * the footage they found or made onto the clip.
 */
export function BrollPromptDialog() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [clipId, setClipId] = useState<string | null>(null);
  const [{ styleId, notes }, setStyle] = useState(loadStyle);
  const [copied, setCopied] = useState(false);

  const project = useProjectStore((s) => s.project);
  const aspectRatio = useProjectStore((s) => s.aspectRatio);
  const attachBrollMedia = useProjectStore((s) => s.attachBrollMedia);
  const setBrollFromLibrary = useProjectStore((s) => s.setBrollFromLibrary);
  const clearBrollMedia = useProjectStore((s) => s.clearBrollMedia);

  useEffect(() => {
    const onOpen = (e: Event) => {
      setClipId((e as CustomEvent<string>).detail);
      setCopied(false);
    };
    window.addEventListener(OPEN_BROLL_PROMPT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_BROLL_PROMPT_EVENT, onOpen);
  }, []);

  const clip = project.clips.find((c) => c.id === clipId && c.payload.type === 'broll');
  const open = Boolean(clip);
  useDialogLightDismiss(dialogRef, open, () => setClipId(null));

  const data = clip?.payload.type === 'broll' ? clip.payload.data : null;
  const spokenText = useMemo(() => {
    if (!data) return '';
    const { startWord, endWord } = data;
    if (endWord < startWord || project.words.length <= startWord) return '';
    return project.words
      .slice(startWord, Math.min(project.words.length, endWord + 1))
      .map((w) => w.text)
      .join(' ');
  }, [data, project.words]);

  const prompt = useMemo(
    () =>
      clip && data
        ? buildBrollPrompt({
            data,
            start: clip.start,
            end: clip.end,
            spokenText,
            aspectRatio,
            styleId,
            styleNotes: notes,
            sermonTitle: project.meta.title,
          })
        : '',
    [clip, data, spokenText, aspectRatio, styleId, notes, project.meta.title],
  );

  const setStyleAndSave = (next: { styleId: string; notes: string }) => {
    setStyle(next);
    setCopied(false);
    try {
      localStorage.setItem(STYLE_KEY, JSON.stringify(next));
    } catch {
      // Not remembered; fine
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const libraryMedia = (project.mediaLibrary ?? []).filter((m) => m.kind === 'image' || m.kind === 'video');
  const fieldCls =
    'w-full rounded-lg bg-[#0B0B0D] border border-white/[0.08] px-2.5 py-1.5 text-[12px] text-[#E4E4E7] focus:border-[#FF6B2B]/60 outline-none';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="broll-prompt-title"
      onClose={() => setClipId(null)}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-full max-w-3xl bg-[#131316] text-[#E4E4E7] border border-white/[0.08] rounded-2xl shadow-2xl open:flex open:flex-col overflow-hidden max-h-[90vh] p-0"
    >
      {clip && data && (
        <>
          <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-white/[0.06] shrink-0">
            <div className="min-w-0">
              <h1 id="broll-prompt-title" className="text-base font-semibold flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#FF6B2B]" aria-hidden="true" />
                B-roll prompt
              </h1>
              <p className="text-[11px] text-[#A1A1AA] truncate">
                {formatTimecode(clip.start)}–{formatTimecode(clip.end)} · {Math.round(clip.end - clip.start)}s · about{' '}
                {suggestedShotCount(clip.end - clip.start)} shots · {data.summary}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setClipId(null)}
              aria-label="Close B-roll prompt"
              className="p-1.5 rounded-lg text-[#A1A1AA] hover:text-white hover:bg-white/10"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="p-5 space-y-4 overflow-y-auto sc-scroll flex-1 min-h-0 text-[12px]">
            <p className="text-[#A1A1AA] leading-relaxed">
              Copy this prompt into any AI chat (ChatGPT, Gemini, Claude…). It returns a shot list using camera angles
              to tell the story, search terms for stock video, GIF and archive sites, and detailed image prompts plus
              animation prompts that keep characters and places consistent from shot to shot.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-[220px_1fr] gap-3">
              <label className="space-y-1">
                <span className="text-[11px] text-[#A1A1AA]">Visual style</span>
                <select
                  aria-label="Visual style"
                  value={styleId}
                  onChange={(e) => setStyleAndSave({ styleId: e.target.value, notes })}
                  className={fieldCls}
                >
                  {BROLL_VISUAL_STYLES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[#A1A1AA]">Your own style notes (optional)</span>
                <input
                  type="text"
                  value={notes}
                  placeholder="e.g. Lagos street in the 2010s, warm evening light, hopeful"
                  onChange={(e) => setStyleAndSave({ styleId, notes: e.target.value })}
                  className={fieldCls}
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-[#A1A1AA]">Prompt ({prompt.length.toLocaleString()} characters)</span>
                <button
                  type="button"
                  onClick={() => void copy()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF6B2B] text-[#0B0B0D] px-3 py-1.5 font-semibold hover:bg-[#FF8552]"
                >
                  {copied ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                  {copied ? 'Copied' : 'Copy prompt'}
                </button>
              </div>
              <textarea
                readOnly
                aria-label="B-roll prompt"
                value={prompt}
                rows={12}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full rounded-lg bg-[#0B0B0D] border border-white/[0.08] px-3 py-2 font-mono text-[11px] leading-relaxed text-[#D4D4D8] resize-y sc-scroll"
              />
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[#A1A1AA] flex items-center gap-1.5">
                  <Film className="w-3.5 h-3.5" aria-hidden="true" />
                  Footage for this B-roll
                </span>
                <span className="text-[11px] text-[#A1A1AA] truncate">
                  {data.mediaName ? `Now: ${data.mediaName}` : 'None yet: the speaker stays on screen'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 cursor-pointer hover:border-[#FF6B2B]/60 hover:text-white">
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  {data.mediaName ? 'Replace with a file…' : 'Add a video or image…'}
                  <input
                    type="file"
                    accept="image/*,video/mp4,video/webm,image/gif"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void attachBrollMedia(clip.id, f);
                      e.target.value = '';
                    }}
                  />
                </label>
                {libraryMedia.length > 0 && (
                  <label className="inline-flex items-center gap-1.5">
                    <ImagePlus className="w-3.5 h-3.5 text-[#A1A1AA]" aria-hidden="true" />
                    <select
                      aria-label="Use from Media Library"
                      value=""
                      onChange={(e) => {
                        if (e.target.value) setBrollFromLibrary(clip.id, e.target.value);
                      }}
                      className="rounded-lg bg-[#131316] border border-white/[0.12] px-2 py-1.5 text-[12px]"
                    >
                      <option value="">Use from Media Library…</option>
                      {libraryMedia.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.kind === 'video' ? 'Video' : 'Image'}: {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {data.mediaBlobRef && (
                  <button
                    type="button"
                    onClick={() => clearBrollMedia(clip.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] px-3 py-1.5 text-[#A1A1AA] hover:text-white hover:border-rose-400/50"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Remove footage
                  </button>
                )}
              </div>
              {data.shots.length > 0 && (
                <p className="text-[11px] text-[#A1A1AA]">
                  This story has {data.shots.length} beats; you can give each beat its own footage in the Inspector.
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </dialog>
  );
}
