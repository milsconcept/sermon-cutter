import { loadExportPrefs } from '../export/exportSettings';

/** App-wide keyboard nudge preferences (not per project). */
export interface NudgePrefs {
  /** Frames Shift + ←/→ moves the playhead. */
  shiftFrames: number;
}

const KEY = 'sermoncutter.nudgePrefs';
export const DEFAULT_NUDGE_PREFS: NudgePrefs = { shiftFrames: 10 };

export function clampShiftFrames(n: number): number {
  return Number.isFinite(n) ? Math.max(1, Math.min(600, Math.round(n))) : DEFAULT_NUDGE_PREFS.shiftFrames;
}

export function loadNudgePrefs(): NudgePrefs {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (!raw) return { ...DEFAULT_NUDGE_PREFS };
    const parsed = JSON.parse(raw) as Partial<NudgePrefs>;
    return { shiftFrames: clampShiftFrames(Number(parsed.shiftFrames ?? DEFAULT_NUDGE_PREFS.shiftFrames)) };
  } catch {
    return { ...DEFAULT_NUDGE_PREFS };
  }
}

export function saveNudgePrefs(prefs: NudgePrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ shiftFrames: clampShiftFrames(prefs.shiftFrames) }));
  } catch {
    // Storage unavailable: keep the default
  }
}

/** Frame rate the arrow keys step in: the export frame rate the user last picked (30 by default). */
export function nudgeFps(): number {
  try {
    const fps = loadExportPrefs().fps;
    return Number.isFinite(fps) && fps > 0 ? fps : 30;
  } catch {
    return 30;
  }
}

/**
 * Where an arrow press moves the playhead: one frame, or `shiftFrames` frames with Shift.
 * Lands on the frame grid so repeated presses never drift or stall, and stays inside [0, end].
 */
export function nudgedTime(fromSec: number, dir: 1 | -1, frames: number, fps: number, endSec: number): number {
  const frame = Math.round(fromSec * fps + 1e-6);
  // If the playhead sits between frames, the first step snaps to the neighbouring frame
  const onGrid = Math.abs(fromSec * fps - frame) < 1e-3;
  const base = onGrid ? frame : dir > 0 ? Math.floor(fromSec * fps) : Math.ceil(fromSec * fps);
  const target = (base + dir * frames) / fps;
  return Math.max(0, Math.min(Math.max(0, endSec), Number(target.toFixed(6))));
}
