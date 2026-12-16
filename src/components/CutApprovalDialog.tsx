import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Play, Scissors, X } from 'lucide-react';
import type { Cut } from '../types/project';
import { useDialogLightDismiss } from '../hooks/useDialogLightDismiss';
import { expandCutSentenceBounds } from '../lib/cutHelpers';
import { formatTimecode, getEditedDuration } from '../lib/timeMap';
import { useProjectStore } from '../store/useProjectStore';

interface CutApprovalDialogProps {
  open: boolean;
  onClose: () => void;
  onSeek: (sourceSec: number) => void;
}

/**
 * Interactive verdict dialog requiring explicit user approval before applying detected cuts
 * that shift final edited audio timing and video export duration.
 */
export function CutApprovalDialog({ open, onClose, onSeek }: CutApprovalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const project = useProjectStore((s) => s.project);
  const updateCut = useProjectStore((s) => s.updateCut);
  const applyCutVerdicts = useProjectStore((s) => s.applyCutVerdicts);
  const setViewMode = useProjectStore((s) => s.setViewMode);
  const setIsPlaying = useProjectStore((s) => s.setIsPlaying);
  const setStatusMessage = useProjectStore((s) => s.setStatusMessage);

  const [inRangeOnly, setInRangeOnly] = useState(true);
  const [draftVerdicts, setDraftVerdicts] = useState<Record<string, boolean>>({});

  useDialogLightDismiss(dialogRef, open, onClose);

  // Initialize draft decisions when dialog opens (never mutating project until confirmed)
  useEffect(() => {
    if (!open) return;
    const next: Record<string, boolean> = {};
    for (const c of project.cuts) {
      if (c.status === 'accepted') next[c.id] = true;
      else if (c.status === 'rejected') next[c.id] = false;
      else next[c.id] = c.inClipRange && c.risk === 'high';
    }
    setDraftVerdicts(next);
  }, [open, project.cuts]);

  const sortedCuts = useMemo(() => {
    return project.cuts
      .filter((c) => !inRangeOnly || c.inClipRange)
      .toSorted((a, b) => a.start - b.start);
  }, [project.cuts, inRangeOnly]);

  const previewCuts: Cut[] = useMemo(
    () =>
      project.cuts.map((c) => ({
        ...c,
        applied: Boolean(draftVerdicts[c.id]),
      })),
    [project.cuts, draftVerdicts],
  );

  const rawDuration = Math.max(0, project.clipRange.end - project.clipRange.start);
  const editedAfterVerdict = getEditedDuration(previewCuts, project.clipRange);
  const totalRemovedSec = Math.max(0, rawDuration - editedAfterVerdict);
  const approvedCount = project.cuts.filter((c) => draftVerdicts[c.id]).length;
  const approvedInRangeCount = project.cuts.filter(
    (c) => c.inClipRange && draftVerdicts[c.id],
  ).length;

  const getContextSnippet = (cut: Cut) => {
    const sw = cut.startWord;
    const ew = cut.endWord;
    if (project.words.length === 0 || sw === undefined || ew === undefined) {
      return { before: '', hit: cut.words, after: '' };
    }
    const b = project.words
      .slice(Math.max(0, sw - 6), sw)
      .map((w) => w.text)
      .join(' ');
    const hit =
      project.words
        .slice(sw, Math.min(project.words.length, ew + 1))
        .map((w) => w.text)
        .join(' ') || cut.words;
    const a = project.words
      .slice(ew + 1, Math.min(project.words.length, ew + 7))
      .map((w) => w.text)
      .join(' ');
    return { before: b, hit, after: a };
  };

  const applyPreset = (mode: 'high' | 'high-med' | 'none') => {
    const next: Record<string, boolean> = {};
    for (const c of project.cuts) {
      if (mode === 'none') next[c.id] = false;
      else if (mode === 'high') next[c.id] = c.inClipRange && c.risk === 'high';
      else next[c.id] = c.inClipRange && (c.risk === 'high' || c.risk === 'medium');
    }
    setDraftVerdicts(next);
  };

  const handleConfirmVerdict = () => {
    applyCutVerdicts(draftVerdicts);
    if (approvedInRangeCount > 0) {
      setViewMode('withCuts');
      const curPlayhead = useProjectStore.getState().playheadSec;
      const hitCut = project.cuts.find(
        (c) => draftVerdicts[c.id] && curPlayhead >= c.start && curPlayhead < c.end,
      );
      if (hitCut) {
        onSeek(hitCut.end);
      }
    }
    setStatusMessage(
      `Cut verdict saved: cutting ${approvedInRangeCount} item(s) (${totalRemovedSec.toFixed(1)}s removed; edited duration ${formatTimecode(editedAfterVerdict)}).`,
    );
    onClose();
  };

  const handleKeepAll = () => {
    const allFalse: Record<string, boolean> = {};
    for (const c of project.cuts) allFalse[c.id] = false;
    applyCutVerdicts(allFalse);
    setStatusMessage('Cut verdict saved: keeping all audio intact (0 cuts applied).');
    onClose();
  };

  const handleAudition = (cut: Cut) => {
    setViewMode('original');
    onSeek(Math.max(0, cut.start - 2));
    setIsPlaying(true);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="cut-verdict-title"
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-full max-w-3xl bg-[#12141e] text-[#f4f2eb] border border-white/15 rounded-2xl shadow-2xl open:flex open:flex-col overflow-hidden max-h-[88vh]"
      style={{ overflow: 'hidden' }}
    >
      <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 shrink-0">
        <div>
          <h1 id="cut-verdict-title" className="text-base sm:text-lg font-semibold flex items-center gap-2">
            <Scissors className="w-4 h-4 text-rose-300" aria-hidden="true" />
            Approve Audio Cuts (Final Verdict)
          </h1>
          <p className="text-xs text-[#989ab0]">
            Nothing is cut until you approve below. Overlays stay locked to source timing; approved cuts skip cleanly with 120ms crossfades.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close cut verdict dialog"
          className="p-2 rounded-lg text-[#989ab0] hover:text-white hover:bg-white/10"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Live Timing Impact Summary */}
      <div className="px-6 py-3 bg-[#090a0f] border-b border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
        <div className="flex flex-wrap items-center gap-4 font-mono">
          <span>
            Range: <strong className="text-white">{formatTimecode(rawDuration)}</strong>
          </span>
          <span>
            After Verdict:{' '}
            <strong className="text-[#FF6B2B]">{formatTimecode(editedAfterVerdict)}</strong>
          </span>
          <span className="text-rose-300">
            −{totalRemovedSec.toFixed(1)}s ({approvedInRangeCount} cut{approvedInRangeCount === 1 ? '' : 's'} in range)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => applyPreset('high')}
            className="rounded-md border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 px-2.5 py-1 text-[11px] font-medium text-rose-100"
          >
            High Risk Only
          </button>
          <button
            type="button"
            onClick={() => applyPreset('high-med')}
            className="rounded-md border border-[#FF6B2B]/40 bg-[#FF6B2B]/15 hover:bg-[#FF6B2B]/25 px-2.5 py-1 text-[11px] font-medium text-[#FFE8DB]"
          >
            High & Med
          </button>
          <button
            type="button"
            onClick={() => applyPreset('none')}
            className="rounded-md border border-white/15 bg-white/5 hover:bg-white/10 px-2.5 py-1 text-[11px] font-medium"
          >
            Select None
          </button>
          <label className="flex items-center gap-1.5 ml-2 text-[11px] text-[#b5b8cc] cursor-pointer">
            <input
              type="checkbox"
              checked={inRangeOnly}
              onChange={(e) => setInRangeOnly(e.target.checked)}
            />
            In range only
          </label>
        </div>
      </div>

      <div className="p-5 space-y-2.5 overflow-y-auto flex-1 min-h-0 sc-scroll text-xs">
        {sortedCuts.length === 0 ? (
          <div className="py-10 text-center text-[#8e93ab]">
            No cut candidates found in the selected scope.
          </div>
        ) : (
          sortedCuts.map((cut) => {
            const approved = Boolean(draftVerdicts[cut.id]);
            const ctx = getContextSnippet(cut);
            const dur = Math.max(0.1, cut.end - cut.start);
            return (
              <div
                key={cut.id}
                className={`rounded-xl border p-3 transition-colors ${
                  approved
                    ? 'border-rose-400/50 bg-rose-500/10'
                    : 'border-white/10 bg-[#0a0c12]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-[#FF6B2B]">
                      {formatTimecode(cut.start)} – {formatTimecode(cut.end)}
                    </span>
                    <span className="font-mono text-[11px] text-[#989ab0]">
                      (−{dur.toFixed(1)}s)
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                        cut.risk === 'high'
                          ? 'bg-rose-500/30 text-rose-100'
                          : cut.risk === 'medium'
                            ? 'bg-[#FF6B2B]/25 text-[#FFE8DB]'
                            : 'bg-white/10 text-[#c4c7da]'
                      }`}
                    >
                      {cut.risk} risk
                    </span>
                    <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-[#989ab0]">
                      {cut.category}
                    </span>
                    {!cut.inClipRange && (
                      <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-[#7c819a]">
                        outside clip range
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        ['contain', 'Sentence'],
                        ['prev', '+ Prev'],
                        ['next', '+ Next'],
                      ] as const
                    ).map(([dir, lbl]) => (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => {
                          const patch = expandCutSentenceBounds(
                            cut,
                            project.words,
                            dir,
                            project.clipRange,
                          );
                          if (patch) updateCut(cut.id, patch);
                        }}
                        title="Expand this cut range cleanly to surrounding sentence pause"
                        className="rounded-md border border-white/10 bg-white/[0.04] hover:bg-white/10 px-2 py-1 text-[10px] text-[#c4c7da]"
                      >
                        {lbl}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => handleAudition(cut)}
                      className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 hover:bg-white/15 px-2.5 py-1 text-[11px]"
                      title="Hear raw original audio 2s before this phrase"
                    >
                      <Play className="w-3 h-3 text-[#FF6B2B]" aria-hidden="true" />
                      Audition
                    </button>
                    <button
                      type="button"
                      aria-pressed={!approved}
                      onClick={() =>
                        setDraftVerdicts((prev) => ({ ...prev, [cut.id]: false }))
                      }
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold border ${
                        !approved
                          ? 'border-teal-400 bg-teal-500/25 text-teal-100'
                          : 'border-white/15 bg-white/5 text-[#989ab0] hover:text-white'
                      }`}
                    >
                      Keep Audio
                    </button>
                    <button
                      type="button"
                      aria-pressed={approved}
                      onClick={() =>
                        setDraftVerdicts((prev) => ({ ...prev, [cut.id]: true }))
                      }
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold border ${
                        approved
                          ? 'border-rose-400 bg-rose-500/35 text-white'
                          : 'border-white/15 bg-white/5 text-[#989ab0] hover:text-white'
                      }`}
                    >
                      Cut Audio
                    </button>
                  </div>
                </div>

                <p className="mt-2 text-[#c9ccdc] leading-relaxed">
                  {ctx.before && <span className="text-[#7c819a]">…{ctx.before} </span>}
                  <mark className="rounded bg-rose-500/30 text-rose-100 px-1 py-0.5 font-medium">
                    {ctx.hit}
                  </mark>
                  {ctx.after && <span className="text-[#7c819a]"> {ctx.after}…</span>}
                </p>
                <p className="mt-1 text-[11px] text-[#989ab0] flex items-center gap-1.5">
                  <AlertTriangle className="w-3 h-3 shrink-0 text-[#FF8C5A]" aria-hidden="true" />
                  {cut.reason}
                </p>
              </div>
            );
          })
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-white/10 bg-[#0d0f17] rounded-b-2xl text-xs">
        <button
          type="button"
          onClick={handleKeepAll}
          className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2 font-medium text-[#d4d6e4]"
        >
          Keep All Audio (Skip Cuts)
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-white/15 px-3.5 py-2 text-[#b5b8cc] hover:bg-white/5"
          >
            Decide Later
          </button>
          <button
            type="button"
            onClick={handleConfirmVerdict}
            className="inline-flex items-center gap-2 rounded-lg bg-[#FF6B2B] text-[#090a0f] hover:bg-[#FF8552] px-4 py-2 font-semibold"
          >
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            Confirm Final Verdict ({approvedCount} Cut{approvedCount === 1 ? '' : 's'})
          </button>
        </div>
      </div>
    </dialog>
  );
}
