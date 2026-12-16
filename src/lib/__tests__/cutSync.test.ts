import { describe, expect, it } from 'vitest';
import type { Cut, WordToken } from '../../types/project';
import { findActiveTranscriptWordIndex } from '../srtParser';
import {
  buildCutsScheduleSignature,
  resolveKeptPlaybackTime,
} from '../mp3PlaybackEngine';

const sampleWords: WordToken[] = [
  { index: 0, start: 10.0, end: 10.4, text: 'Keep', clean: 'keep' },
  { index: 1, start: 10.4, end: 10.9, text: 'before.', clean: 'before' },
  { index: 2, start: 12.0, end: 12.5, text: 'Cut', clean: 'cut' },
  { index: 3, start: 12.5, end: 13.0, text: 'out', clean: 'out' },
  { index: 4, start: 13.0, end: 13.4, text: 'problem.', clean: 'problem' },
  // 4-second silence pause before next kept word at 17.5s
  { index: 5, start: 17.5, end: 18.0, text: 'Jesus', clean: 'jesus' },
  { index: 6, start: 18.0, end: 18.4, text: 'spake.', clean: 'spake' },
];

const appliedCut: Cut = {
  id: 'cut-1',
  start: 11.95,
  end: 13.45,
  startWord: 2,
  endWord: 4,
  words: 'Cut out problem.',
  category: 'banter',
  risk: 'high',
  suggestion: 'cut',
  reason: 'test',
  status: 'accepted',
  applied: true,
  inClipRange: true,
};

describe('Cut-jump audio & transcript synchronization helpers', () => {
  it('never leaves transcript highlight stranded on crossed-out cut words during post-cut pauses', () => {
    // Before cut: highlights "before." (index 1)
    expect(findActiveTranscriptWordIndex(sampleWords, 10.5, [appliedCut], 'withCuts')).toBe(1);

    // Just after jumping past cut.end (13.45 -> 14.0s during pause before word 5 at 17.5s):
    // In original mode raw lookup returns trailing word 4 ("problem.")
    expect(findActiveTranscriptWordIndex(sampleWords, 14.0, [appliedCut], 'original')).toBe(4);
    // In withCuts mode it skips cut words straight to the first kept post-cut word 5 ("Jesus")
    expect(findActiveTranscriptWordIndex(sampleWords, 14.0, [appliedCut], 'withCuts')).toBe(5);
    expect(findActiveTranscriptWordIndex(sampleWords, 12.6, [appliedCut], 'withCuts')).toBe(5);
  });

  it('resolves kept playback time out of single or adjacent applied cuts only in withCuts mode', () => {
    const secondCut: Cut = {
      ...appliedCut,
      id: 'cut-2',
      start: 13.45,
      end: 16.0,
      startWord: 4,
      endWord: 4,
    };
    const range = { start: 0, end: 30 };

    expect(resolveKeptPlaybackTime(12.2, [appliedCut, secondCut], range, 'withCuts')).toBe(16.0);
    expect(resolveKeptPlaybackTime(12.2, [appliedCut, secondCut], range, 'original')).toBe(12.2);
    expect(resolveKeptPlaybackTime(10.5, [appliedCut], range, 'withCuts')).toBe(10.5);
  });

  it('produces deterministic schedule signatures across mode & cut toggles', () => {
    const range = { start: 0, end: 30 };
    const sigWith = buildCutsScheduleSignature([appliedCut], range, 'withCuts');
    const sigOrig = buildCutsScheduleSignature([appliedCut], range, 'original');
    const sigUnapplied = buildCutsScheduleSignature(
      [{ ...appliedCut, applied: false }],
      range,
      'withCuts',
    );
    expect(sigWith).not.toBe(sigOrig);
    expect(sigUnapplied).toBe('0.000:30.000:withCuts|');
  });
});
