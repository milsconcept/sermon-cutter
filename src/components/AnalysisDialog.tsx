import { useMemo, useRef, useState } from 'react';
import { Cpu, Sparkles, X } from 'lucide-react';
import { useDialogLightDismiss } from '../hooks/useDialogLightDismiss';
import { estimateLlmBudget } from '../llm/rateLimiter';
import type { AnalysisPassName } from '../llm/orchestrator';
import { useProjectStore } from '../store/useProjectStore';

interface AnalysisDialogProps {
  open: boolean;
  onClose: () => void;
  onRunOffline: () => Promise<void>;
  onAutoFill?: () => void;
  onRunLlm: (
    passes: AnalysisPassName[],
    signal: AbortSignal,
    onProgress: (done: number, total: number) => void,
    onLog: (msg: string) => void,
  ) => Promise<void>;
}

const ALL_PASSES: Array<{ id: AnalysisPassName; label: string; desc: string }> = [
  { id: 'scriptures', label: 'Scriptures', desc: 'Unreferenced quotes, callbacks, allusions, misattributions' },
  { id: 'punchlines', label: 'Punchlines', desc: 'Dense quotable statements with score & star flags' },
  { id: 'stories', label: 'Stories & B-Roll', desc: 'Where B-roll is needed, what it is about, and the storyline' },
  { id: 'dated', label: 'Dated References', desc: 'Years, relative time, trends/brands, announcements' },
  { id: 'points', label: 'Points Checklists', desc: '"5 ways to…" lists, each point timed to when it is said' },
  { id: 'startEnd', label: 'Start & End Finder', desc: 'Topic opening + top 3 clean endings in window' },
];

export function AnalysisDialog({
  open,
  onClose,
  onRunOffline,
  onAutoFill,
  onRunLlm,
}: AnalysisDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const project = useProjectStore((s) => s.project);
  const apiKeys = useProjectStore((s) => s.apiKeys);

  const [selectedPasses, setSelectedPasses] = useState<AnalysisPassName[]>([
    'scriptures',
    'punchlines',
    'stories',
    'dated',
    'startEnd',
  ]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [logMsg, setLogMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useDialogLightDismiss(dialogRef, open, onClose);

  const budget = useMemo(
    () =>
      estimateLlmBudget(
        project.words,
        project.clipRange,
        project.settings,
        selectedPasses,
      ),
    [project.words, project.clipRange, project.settings, selectedPasses],
  );

  const activeKey =
    project.settings.llmProvider === 'gemini'
      ? apiKeys.geminiKey
      : apiKeys.claudeKey;

  const togglePass = (id: AnalysisPassName) => {
    setSelectedPasses((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );
  };

  const handleOffline = async () => {
    setErrorMsg(null);
    setRunning(true);
    setLogMsg('Running offline KJV scripture, dated-reference, story, points & Start/End scan…');
    try {
      await onRunOffline();
      setLogMsg('Offline scan complete!');
      onClose();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const handleLlm = async () => {
    if (!activeKey.trim()) {
      setErrorMsg(`Paste a ${project.settings.llmProvider.toUpperCase()} API key in Settings first.`);
      return;
    }
    if (selectedPasses.length === 0) return;
    setErrorMsg(null);
    setRunning(true);
    setProgress({ done: 0, total: budget.totalRequests });
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await onRunLlm(
        selectedPasses,
        controller.signal,
        (done, total) => setProgress({ done, total }),
        (msg) => setLogMsg(msg),
      );
      setLogMsg('AI analysis complete & auto-filled!');
      onClose();
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        setLogMsg('Cancelled — completed windows are cached in IndexedDB.');
      } else {
        setErrorMsg((err as Error).message);
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="analyze-dialog-title"
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-full max-w-xl bg-[#12141e] text-[#f4f2eb] border border-white/15 rounded-2xl shadow-2xl open:flex open:flex-col overflow-hidden max-h-[88vh]"
      style={{ overflow: 'hidden' }}
    >
      <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 shrink-0">
        <div>
          <h1 id="analyze-dialog-title" className="text-lg font-semibold">
            Analyze Sermon Transcript
          </h1>
          <p className="text-xs text-[#989ab0]">
            Run deterministic offline scan anytime, or layer AI passes over your clip range.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close analysis dialog"
          className="p-2 rounded-lg text-[#989ab0] hover:text-white hover:bg-white/10"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-6 space-y-5 text-xs overflow-y-auto flex-1 min-h-0 sc-scroll">
        {errorMsg && (
          <div
            role="alert"
            className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-rose-200"
          >
            {errorMsg}
          </div>
        )}

        <div className="rounded-xl border border-white/10 bg-[#090a0f] p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-sm flex items-center gap-2">
              <Cpu className="w-4 h-4 text-teal-300" aria-hidden="true" />
              1. Offline Deterministic Scan (No API Key)
            </h2>
            <div className="flex items-center gap-2">
              {onAutoFill && (
                <button
                  type="button"
                  disabled={running}
                  onClick={() => {
                    onAutoFill();
                    onClose();
                  }}
                  className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[#f4f2eb] px-3 py-1.5 font-medium disabled:opacity-40"
                >
                  Auto-Fill Title &amp; Now Ministering
                </button>
              )}
              <button
                type="button"
                disabled={running || project.words.length === 0}
                onClick={() => void handleOffline()}
                className="rounded-lg bg-teal-500/20 border border-teal-400/50 text-teal-100 px-3 py-1.5 font-semibold hover:bg-teal-500/30 disabled:opacity-40"
              >
                Run Offline Scan
              </button>
            </div>
          </div>
          <p className="text-[#989ab0]">
            Detects Bible citations, misattributions, KJV unreferenced quotes, dated phrases/announcements, key stories, Start/End points, and auto-fills Title &amp; Now Ministering.
          </p>
        </div>

        <div className="rounded-xl border border-[#FF6B2B]/30 bg-[#090a0f] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-sm flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#FF6B2B]" aria-hidden="true" />
              2. AI Smart Analysis ({project.settings.llmProvider === 'gemini' ? project.settings.geminiModel : project.settings.claudeModel})
            </h2>
            <span className="font-mono text-[11px] text-[#FF6B2B]">
              {project.settings.geminiFreeTierSafe ? 'Free-Tier Safe' : '6m Standard'}
            </span>
          </div>

          <div className="space-y-1.5">
            {ALL_PASSES.map((p) => (
              <label
                key={p.id}
                className="flex items-start gap-2.5 rounded-lg bg-white/[0.03] px-3 py-2 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={selectedPasses.includes(p.id)}
                  onChange={() => togglePass(p.id)}
                  className="mt-0.5"
                />
                <span>
                  <strong className="text-[#f4f2eb]">{p.label}</strong>
                  <span className="block text-[#8e93ab]">{p.desc}</span>
                </span>
              </label>
            ))}
          </div>

          <div className="rounded-lg bg-white/[0.04] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#b5b8cc]">
            <span>
              Est: {budget.totalRequests} requests ({budget.windowsCount} windows)
            </span>
            <span>
              ~{(budget.estimatedTokens / 1000).toFixed(1)}k tokens • ~{budget.estimatedMinutes}m @ {project.settings.rpmLimit} RPM
            </span>
          </div>

          {running && progress && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px]">
                <span className="truncate">{logMsg}</span>
                <span>
                  {progress.done}/{progress.total}
                </span>
              </div>
              <progress
                className="w-full h-2"
                value={progress.done}
                max={Math.max(1, progress.total)}
              />
            </div>
          )}

          {!running && logMsg && <p className="text-teal-300">{logMsg}</p>}

          <div className="flex justify-end gap-2 pt-1">
            {running && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="rounded-lg border border-rose-400/50 text-rose-200 px-3 py-2 font-semibold"
              >
                Cancel (Save Cache)
              </button>
            )}
            <button
              type="button"
              disabled={running || project.words.length === 0 || selectedPasses.length === 0}
              onClick={() => void handleLlm()}
              className="rounded-lg bg-[#FF6B2B] text-[#090a0f] px-4 py-2 font-semibold hover:bg-[#FF8552] disabled:opacity-40"
            >
              Run AI Passes
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
