import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Captions, Film, Mic, Scissors, Search, Sparkles } from 'lucide-react';
import type { TranscriptLine, WordToken } from '../types/project';
import { findActiveTranscriptWordIndex } from '../lib/srtParser';
import { buildEffectiveTimelineTranscript } from '../lib/timelineTranscript';
import { formatTimecode } from '../lib/timeMap';
import { useProjectStore } from '../store/useProjectStore';

interface TranscriptLineRowProps {
  line: TranscriptLine;
  words: WordToken[];
  onWordClick: (word: WordToken) => void;
}

const TranscriptLineRow = memo(function TranscriptLineRow({
  line,
  words,
  onWordClick,
}: TranscriptLineRowProps) {
  return (
    <div className="transcript-line-row group flex items-baseline gap-2.5 px-3 py-1.5 hover:bg-white/[0.03] rounded-md">
      <button
        type="button"
        onClick={() => onWordClick(words[line.startWord])}
        className="shrink-0 font-mono text-[11px] text-[#7c819a] group-hover:text-[#FF6B2B] tabular-nums select-none"
        aria-label={`Jump to ${formatTimecode(line.startTime)}`}
      >
        {formatTimecode(line.startTime)}
      </button>
      <p className="text-[13px] leading-relaxed text-[#d9dbe6]">
        {words.slice(line.startWord, line.endWord + 1).map((w) => (
          <span key={w.index}>
            <span
              data-word-index={w.index}
              data-active="false"
              className="transcript-word"
              onClick={() => onWordClick(w)}
            >
              {w.text}
            </span>{' '}
          </span>
        ))}
      </p>
    </div>
  );
});

interface SelectionMenuState {
  startWord: number;
  endWord: number;
  text: string;
  x: number;
  y: number;
}

interface TranscriptPanelProps {
  onSeek: (sourceSec: number) => void;
  onAddSelectionClip: (
    kind: 'punchline' | 'scripture' | 'broll' | 'cut' | 'caption',
    startWord: number,
    endWord: number,
    text: string,
  ) => void;
  onSetRangeStart?: (wordIdx: number) => void;
  onSetRangeEnd?: (wordIdx: number) => void;
}

export function TranscriptPanel({
  onSeek,
  onAddSelectionClip,
  onSetRangeStart,
  onSetRangeEnd,
}: TranscriptPanelProps) {
  const project = useProjectStore((s) => s.project);
  const { words, lines, syncedFromTimeline } = useMemo(
    () => buildEffectiveTimelineTranscript(project),
    [project],
  );
  const cuts = project.cuts;
  const hasTimelineAudio = useProjectStore(
    (s) =>
      (s.project.mediaClips?.length ?? 0) > 0 ||
      Boolean(s.project.audio.blobRef) ||
      (s.project.sourceVideoClips?.length ?? 0) > 0,
  );
  const deepgramKey = useProjectStore((s) => s.apiKeys.deepgramKey);
  const transcribeTimelineEdit = useProjectStore((s) => s.transcribeTimelineEdit);
  const playheadSec = useProjectStore((s) => s.playheadSec);
  const seekNonce = useProjectStore((s) => s.seekNonce);
  const viewMode = useProjectStore((s) => s.viewMode);

  const [query, setQuery] = useState('');
  const [autoFollow, setAutoFollow] = useState(true);
  const [transcribing, setTranscribing] = useState(false);
  const [transcribeNote, setTranscribeNote] = useState<string | null>(null);
  const [transcribeErr, setTranscribeErr] = useState<string | null>(null);
  const [selectionMenu, setSelectionMenu] = useState<SelectionMenuState | null>(null);

  const handleTranscribeEdit = async () => {
    if (!deepgramKey.trim()) {
      setTranscribeErr('Paste your Deepgram API key in Media Library or Settings first.');
      return;
    }
    setTranscribeErr(null);
    setTranscribing(true);
    setTranscribeNote('Exporting edited timeline audio…');
    try {
      await transcribeTimelineEdit({
        onProgress: (_p, msg) => setTranscribeNote(msg),
      });
      setTranscribeNote(null);
    } catch (e) {
      setTranscribeErr((e as Error).message || 'Timeline transcription failed.');
    } finally {
      setTranscribing(false);
    }
  };
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const prevActiveWordRef = useRef<number>(-1);
  const prevSeekNonceRef = useRef<number>(-1);
  const prevViewModeRef = useRef<string>(viewMode);
  const prevCutsSigRef = useRef<string>('');
  const prevAutoFollowRef = useRef<boolean>(autoFollow);
  const prevLinesLenRef = useRef<number>(lines.length);

  const filteredLines = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return lines;
    return lines.filter((l) => l.text.toLowerCase().includes(q));
  }, [lines, query]);

  const appliedCutsSig = useMemo(
    () =>
      cuts
        .filter((c) => c.applied)
        .map((c) => `${c.id}:${c.start.toFixed(2)}:${c.end.toFixed(2)}`)
        .join('|'),
    [cuts],
  );

  // Imperatively highlight active word (skipping cut words in With Cuts mode) and sync scroll accurately
  useEffect(() => {
    const container = containerRef.current;
    if (!container || words.length === 0) return;

    const activeIdx = findActiveTranscriptWordIndex(words, playheadSec, cuts, viewMode);
    const seekChanged = seekNonce !== prevSeekNonceRef.current;
    const modeOrCutsChanged =
      viewMode !== prevViewModeRef.current || appliedCutsSig !== prevCutsSigRef.current;
    const autoFollowTurnedOn = autoFollow && !prevAutoFollowRef.current;
    const linesChanged = prevLinesLenRef.current !== filteredLines.length;
    const activeChanged = activeIdx !== prevActiveWordRef.current;

    if (activeChanged && prevActiveWordRef.current >= 0) {
      const prevEl = container.querySelector<HTMLElement>(
        `[data-word-index="${prevActiveWordRef.current}"]`,
      );
      if (prevEl) prevEl.dataset.active = 'false';
    }

    const nextEl = container.querySelector<HTMLElement>(
      `[data-word-index="${activeIdx}"]`,
    );
    if (nextEl) {
      nextEl.dataset.active = 'true';
      if (
        autoFollow &&
        (activeChanged || seekChanged || modeOrCutsChanged || autoFollowTurnedOn || linesChanged)
      ) {
        const rect = nextEl.getBoundingClientRect();
        const cRect = container.getBoundingClientRect();
        const outOfView = rect.top < cRect.top + 32 || rect.bottom > cRect.bottom - 32;
        const targetTop = Math.max(
          0,
          container.scrollTop + (rect.top - cRect.top) - container.clientHeight * 0.34,
        );
        const jumpDist = Math.abs(targetTop - container.scrollTop);
        const largeOrExplicitJump =
          jumpDist > container.clientHeight * 0.35 ||
          seekChanged ||
          modeOrCutsChanged ||
          linesChanged;

        if (outOfView || (largeOrExplicitJump && jumpDist > 24)) {
          if (largeOrExplicitJump) {
            container.scrollTop = targetTop;
          } else {
            container.scrollTo({
              top: targetTop,
              behavior: 'smooth',
            });
          }
        }
      }
    }

    prevActiveWordRef.current = activeIdx;
    prevSeekNonceRef.current = seekNonce;
    prevViewModeRef.current = viewMode;
    prevCutsSigRef.current = appliedCutsSig;
    prevAutoFollowRef.current = autoFollow;
    prevLinesLenRef.current = filteredLines.length;
  }, [playheadSec, words, cuts, viewMode, autoFollow, seekNonce, appliedCutsSig, filteredLines]);

  // Imperatively reflect applied & pending cuts across transcript words without full-tree re-renders
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const els = container.querySelectorAll<HTMLElement>('[data-word-index]');
    for (const el of els) {
      const idx = Number(el.dataset.wordIndex);
      const word = words[idx];
      const cut = cuts.find(
        (c) =>
          (c.startWord !== undefined &&
            c.endWord !== undefined &&
            !syncedFromTimeline &&
            idx >= c.startWord &&
            idx <= c.endWord) ||
          (word !== undefined && word.end > c.start + 0.04 && word.start < c.end - 0.04),
      );
      if (cut?.applied) el.dataset.cut = 'applied';
      else if (cut?.status === 'suggested') el.dataset.cut = 'suggested';
      else delete el.dataset.cut;
    }
  }, [cuts, words, syncedFromTimeline, filteredLines]);

  const handleMouseUp = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      return;
    }
    const range = sel.getRangeAt(0);
    const container = containerRef.current;
    if (!container || !container.contains(range.commonAncestorContainer)) return;

    const findWordEl = (node: Node | null): HTMLElement | null => {
      let cur: Node | null = node;
      while (cur && cur !== container) {
        if (cur instanceof HTMLElement && cur.dataset.wordIndex !== undefined) {
          return cur;
        }
        cur = cur.parentNode;
      }
      return null;
    };

    let startEl = findWordEl(range.startContainer);
    let endEl = findWordEl(range.endContainer);
    if (!startEl || !endEl) {
      const intersecting = [...container.querySelectorAll<HTMLElement>('[data-word-index]')].filter(
        (el) => range.intersectsNode(el),
      );
      if (intersecting.length > 0) {
        startEl = startEl ?? intersecting[0];
        endEl = endEl ?? intersecting[intersecting.length - 1];
      }
    }
    if (!startEl || !endEl) return;

    const i0 = Number(startEl.dataset.wordIndex);
    const i1 = Number(endEl.dataset.wordIndex);
    const startWord = Math.min(i0, i1);
    const endWord = Math.max(i0, i1);
    const text = words
      .slice(startWord, endWord + 1)
      .map((w) => w.text)
      .join(' ');
    if (!text.trim()) return;

    const r = range.getBoundingClientRect();
    setSelectionMenu({
      startWord,
      endWord,
      text,
      x: Math.max(12, Math.min(window.innerWidth - 360, r.left)),
      y: Math.max(12, r.bottom + 8),
    });

    const pop = popoverRef.current as (HTMLDivElement & { showPopover?: () => void }) | null;
    if (pop && typeof pop.showPopover === 'function') {
      try {
        pop.showPopover();
      } catch {
        // Ignore if already open
      }
    }
  };

  const closePopover = () => {
    window.getSelection()?.removeAllRanges();
    const pop = popoverRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
    if (pop && typeof pop.hidePopover === 'function') {
      try {
        pop.hidePopover();
      } catch {
        // Ignore
      }
    }
    setSelectionMenu(null);
  };

  const triggerAdd = (kind: 'punchline' | 'scripture' | 'broll' | 'cut' | 'caption') => {
    if (!selectionMenu) return;
    onAddSelectionClip(
      kind,
      selectionMenu.startWord,
      selectionMenu.endWord,
      selectionMenu.text,
    );
    closePopover();
  };

  return (
    <aside
      aria-label="Transcript"
      className="flex flex-col h-full min-h-0 overflow-hidden bg-[#131316] min-w-0"
    >
      <div className="shrink-0 px-3 py-2.5 border-b border-white/[0.06] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#A1A1AA] truncate">
              Transcript ({words.length.toLocaleString()}w)
            </h2>
            {syncedFromTimeline && (
              <span
                title="Synced live with timeline clips, captions & cuts"
                className="shrink-0 rounded-full bg-emerald-500/15 border border-emerald-400/35 px-1.5 py-0.5 text-[9px] font-medium text-emerald-200"
              >
                Timeline Sync
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {hasTimelineAudio && (
              <button
                type="button"
                onClick={() => void handleTranscribeEdit()}
                disabled={transcribing}
                title="Export current edited timeline audio and transcribe via Deepgram"
                className="inline-flex items-center gap-1 rounded-full bg-[#FF6B2B]/15 hover:bg-[#FF6B2B]/30 border border-[#FF6B2B]/40 px-2 py-0.5 text-[10px] font-semibold text-[#FFD4BD] disabled:opacity-50"
              >
                <Mic className="w-2.5 h-2.5" aria-hidden="true" />
                {transcribing
                  ? 'Transcribing…'
                  : words.length > 0
                    ? 'Sync Edit'
                    : 'Transcribe Edit'}
              </button>
            )}
            <label className="flex items-center gap-1.5 text-[11px] text-[#A1A1AA] hover:text-white cursor-pointer transition-colors">
              <input
                type="checkbox"
                checked={autoFollow}
                onChange={(e) => setAutoFollow(e.target.checked)}
                className="rounded accent-[#FF6B2B]"
              />
              Follow
            </label>
          </div>
        </div>

        {(transcribeNote || transcribeErr) && (
          <div
            className={`rounded-lg px-2.5 py-1.5 text-[10px] ${
              transcribeErr
                ? 'bg-rose-500/15 border border-rose-400/40 text-rose-200'
                : 'bg-indigo-500/15 border border-indigo-400/35 text-indigo-100'
            }`}
          >
            {transcribeErr || transcribeNote}
          </div>
        )}

        <search>
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search transcript…"
              aria-label="Search transcript"
              className="w-full rounded-full bg-[#0B0B0D] border border-white/[0.07] pl-8 pr-3 py-1.5 text-xs text-[#F4F4F5] placeholder:text-[#71717A] focus:outline-none focus:border-white/25"
            />
          </div>
        </search>
      </div>

      <div
        ref={containerRef}
        onMouseUp={handleMouseUp}
        className="flex-1 overflow-y-auto py-2 px-1.5 space-y-0.5 sc-scroll"
      >
        {filteredLines.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#71717A] space-y-3">
            <p>
              {words.length === 0
                ? 'No transcript loaded yet. Import an .srt/.vtt or transcribe your current timeline edit.'
                : 'No matching lines found.'}
            </p>
            {words.length === 0 && hasTimelineAudio && (
              <button
                type="button"
                onClick={() => void handleTranscribeEdit()}
                disabled={transcribing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF6B2B] hover:bg-[#FF8552] text-[#09090B] font-semibold px-3 py-1.5 text-xs disabled:opacity-50"
              >
                <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                {transcribing
                  ? 'Exporting & Transcribing…'
                  : 'Transcribe Current Timeline Edit (Deepgram)'}
              </button>
            )}
          </div>
        ) : (
          filteredLines.map((line) => (
            <TranscriptLineRow
              key={line.id}
              line={line}
              words={words}
              onWordClick={(w) => onSeek(w.start)}
            />
          ))
        )}
      </div>

      {/* Native Popover action bar for drag-selected transcript phrases */}
      <div
        ref={popoverRef}
        id="transcript-selection-popover"
        popover="auto"
        style={
          selectionMenu
            ? {
                position: 'fixed',
                inset: 'auto',
                margin: 0,
                left: `${selectionMenu.x}px`,
                top: `${selectionMenu.y}px`,
              }
            : undefined
        }
        className="flex-wrap items-center gap-1.5 rounded-xl bg-[#181b26] border border-white/20 p-1.5 shadow-2xl text-xs"
      >
        <button
          type="button"
          onClick={() => triggerAdd('caption')}
          className="inline-flex items-center gap-1 rounded-lg bg-[#FF6B2B]/20 text-[#FFD4BD] hover:bg-[#FF6B2B]/35 px-2.5 py-1.5 font-medium"
        >
          <Captions className="w-3.5 h-3.5" aria-hidden="true" />
          + Caption
        </button>
        <button
          type="button"
          onClick={() => triggerAdd('punchline')}
          className="inline-flex items-center gap-1 rounded-lg bg-[#FF6B2B]/20 text-[#FFD4BD] hover:bg-[#FF6B2B]/30 px-2.5 py-1.5 font-medium"
        >
          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
          + Punchline
        </button>
        <button
          type="button"
          onClick={() => triggerAdd('scripture')}
          className="inline-flex items-center gap-1 rounded-lg bg-teal-500/20 text-teal-200 hover:bg-teal-500/30 px-2.5 py-1.5 font-medium"
        >
          <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
          + Scripture
        </button>
        <button
          type="button"
          onClick={() => triggerAdd('broll')}
          className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 text-indigo-200 hover:bg-indigo-500/30 px-2.5 py-1.5 font-medium"
        >
          <Film className="w-3.5 h-3.5" aria-hidden="true" />
          + B-Roll
        </button>
        <button
          type="button"
          onClick={() => triggerAdd('cut')}
          className="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 px-2.5 py-1.5 font-medium"
        >
          <Scissors className="w-3.5 h-3.5" aria-hidden="true" />
          + Cut
        </button>
        {onSetRangeStart && selectionMenu && (
          <button
            type="button"
            onClick={() => {
              onSetRangeStart(selectionMenu.startWord);
              closePopover();
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-[#FF6B2B]/20 text-[#FFD4BD] hover:bg-[#FF6B2B]/35 px-2.5 py-1.5 font-medium"
          >
            Set Start
          </button>
        )}
        {onSetRangeEnd && selectionMenu && (
          <button
            type="button"
            onClick={() => {
              onSetRangeEnd(selectionMenu.endWord);
              closePopover();
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-[#FF6B2B]/20 text-[#FFD4BD] hover:bg-[#FF6B2B]/35 px-2.5 py-1.5 font-medium"
          >
            Set End
          </button>
        )}
      </div>
    </aside>
  );
}
