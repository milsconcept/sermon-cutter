import { useEffect } from 'react';
import type { WordToken } from '../types/project';
import { findWordIndexAtTime } from '../lib/srtParser';
import { loadNudgePrefs, nudgeFps, nudgedTime } from '../lib/nudgePrefs';

interface KeyboardShortcutsOptions {
  words: WordToken[];
  playheadSec: number;
  /** Live playhead (avoids stepping from a stale value on fast key repeats). */
  getPlayheadSec?: () => number;
  /** End of the timeline content, for End and to stop → at the end. */
  getTimelineEnd?: () => number;
  isPlaying: boolean;
  playbackRate: number;
  selectedClipId: string | null;
  hasCustomSelection?: boolean;
  pointerPlayMode?: boolean;
  getSkimHoverSec?: () => number | null;
  onTogglePointerPlay?: () => void;
  /** Commits a pending P-mode skim; returns the new playhead time, or null if none was pending. */
  onCommitSkim?: () => number | null;
  onTogglePlay: () => void;
  onSetPlaying: (playing: boolean) => void;
  onSetPlaybackRate: (rate: number) => void;
  onSeek: (sourceSec: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSplitClip: (id: string, sec: number) => void;
  onDeleteClip: (id: string) => void;
  onSetClipIn?: () => void;
  onSetClipOut?: () => void;
  onDeselect?: () => void;
  onOpenShortcuts: () => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type?.toLowerCase();
    return (
      type !== 'range' &&
      type !== 'checkbox' &&
      type !== 'radio' &&
      type !== 'color' &&
      type !== 'button'
    );
  }
  return false;
}

/**
 * Global NLE keyboard shortcuts for playback, word-by-word nudging, clip splitting/deletion, and undo/redo.
 */
export function useKeyboardShortcuts(opts: KeyboardShortcutsOptions): void {
  const {
    words,
    playheadSec,
    getPlayheadSec,
    getTimelineEnd,
    isPlaying,
    playbackRate,
    selectedClipId,
    hasCustomSelection,
    pointerPlayMode,
    getSkimHoverSec,
    onTogglePointerPlay,
    onCommitSkim,
    onTogglePlay,
    onSetPlaying,
    onSetPlaybackRate,
    onSeek,
    onUndo,
    onRedo,
    onSplitClip,
    onDeleteClip,
    onSetClipIn,
    onSetClipOut,
    onDeselect,
    onOpenShortcuts,
  } = opts;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableElement(e.target)) return;
      if (document.querySelector('dialog[open]')) return;

      if (e.key === 'Escape') {
        if (onDeselect) {
          e.preventDefault();
          onDeselect();
        }
        return;
      }

      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) onRedo();
        else onUndo();
        return;
      }

      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        onRedo();
        return;
      }

      if (mod) return;
      const isNav = e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End';
      if (e.altKey && !isNav) return;

      if (e.key === '?') {
        e.preventDefault();
        onOpenShortcuts();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        if (pointerPlayMode && !isPlaying) {
          const skimSec = getSkimHoverSec?.();
          if (skimSec !== null && skimSec !== undefined) {
            onSeek(skimSec);
            onSetPlaying(true);
            return;
          }
        }
        onTogglePlay();
        return;
      }

      const lower = e.key.toLowerCase();

      if (lower === 'p') {
        e.preventDefault();
        onTogglePointerPlay?.();
        return;
      }

      if (lower === 'j') {
        e.preventDefault();
        if (playbackRate > 1) {
          onSetPlaybackRate(1);
        } else {
          onSeek(Math.max(0, playheadSec - 5));
        }
        return;
      }

      if (lower === 'k') {
        e.preventDefault();
        onSetPlaying(false);
        onSetPlaybackRate(1);
        return;
      }

      if (lower === 'l') {
        e.preventDefault();
        if (!isPlaying) {
          onSetPlaybackRate(1);
          onSetPlaying(true);
        } else {
          const next = playbackRate < 1.5 ? 1.5 : playbackRate < 2 ? 2 : 1;
          onSetPlaybackRate(next);
        }
        return;
      }

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        // P-mode skim pending: the playhead first jumps to the dashed line, then steps from there.
        // Read the live playhead so held-down / fast repeats never step from a stale position.
        const from = onCommitSkim?.() ?? getPlayheadSec?.() ?? playheadSec;
        const end = getTimelineEnd?.() ?? Number.MAX_SAFE_INTEGER;
        if (isPlaying) onSetPlaying(false);
        // Alt + ←/→: previous / next transcript word
        if (e.altKey && words.length > 0) {
          const curIdx = findWordIndexAtTime(words, from);
          const cur = words[curIdx];
          let targetIdx = curIdx + dir;
          // Inside or before a word going back: go to that word's start first
          if (dir < 0 && cur && from > cur.start + 0.02) targetIdx = curIdx;
          if (dir > 0 && cur && from < cur.start - 0.02) targetIdx = curIdx;
          targetIdx = Math.max(0, Math.min(words.length - 1, targetIdx));
          onSeek(Math.min(end, words[targetIdx].start));
          return;
        }
        // ←/→ one frame, Shift + ←/→ the number of frames set in Settings
        const frames = e.shiftKey ? loadNudgePrefs().shiftFrames : 1;
        onSeek(nudgedTime(from, dir, frames, nudgeFps(), end));
        return;
      }

      if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        if (isPlaying) onSetPlaying(false);
        onCommitSkim?.();
        onSeek(e.key === 'Home' ? 0 : Math.max(0, getTimelineEnd?.() ?? playheadSec));
        return;
      }

      if (lower === 'i') {
        e.preventDefault();
        onSetClipIn?.();
        return;
      }

      if (lower === 'o') {
        e.preventDefault();
        onSetClipOut?.();
        return;
      }

      if (lower === 's') {
        e.preventDefault();
        onSplitClip(selectedClipId ?? '', playheadSec);
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && (selectedClipId || hasCustomSelection)) {
        e.preventDefault();
        onDeleteClip(selectedClipId ?? '');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    words,
    playheadSec,
    getPlayheadSec,
    getTimelineEnd,
    isPlaying,
    playbackRate,
    selectedClipId,
    hasCustomSelection,
    pointerPlayMode,
    getSkimHoverSec,
    onTogglePointerPlay,
    onCommitSkim,
    onTogglePlay,
    onSetPlaying,
    onSetPlaybackRate,
    onSeek,
    onUndo,
    onRedo,
    onSplitClip,
    onDeleteClip,
    onSetClipIn,
    onSetClipOut,
    onDeselect,
    onOpenShortcuts,
  ]);
}
