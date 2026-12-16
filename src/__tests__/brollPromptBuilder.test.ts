import { describe, expect, it } from 'vitest';
import type { BrollPayload } from '../types/project';
import { BROLL_VISUAL_STYLES, buildBrollPrompt, suggestedShotCount } from '../lib/brollPromptBuilder';

const data: BrollPayload = {
  summary: 'Meeting a discouraged graduate riding a motorcycle taxi',
  storyline: 'The preacher meets him at a junction, hears his story, and speaks hope.',
  storyType: 'personal',
  brollNeeded: true,
  optional: false,
  shots: [
    { id: 'a', start: 100, end: 120, startWord: 0, endWord: 5, summary: 'At the junction' },
    { id: 'b', start: 120, end: 140, startWord: 6, endWord: 9, summary: 'The conversation' },
  ],
  transition: 'crossfade',
  startWord: 0,
  endWord: 9,
};

describe('buildBrollPrompt', () => {
  it('includes the story, words, timing, frame, style and every section', () => {
    const p = buildBrollPrompt({
      data,
      start: 100,
      end: 140,
      spokenText: 'I met a graduate in Lagos still riding an Okada',
      aspectRatio: '16:9',
      styleId: 'cartoon-2d',
      styleNotes: 'warm evening light',
      sermonTitle: 'Back to Base',
    });
    expect(p).toContain('Meeting a discouraged graduate');
    expect(p).toContain('I met a graduate in Lagos still riding an Okada');
    expect(p).toContain('Length to cover: 40 seconds');
    expect(p).toContain('Aspect ratio 16:9');
    expect(p).toContain('Hand-drawn 2D cartoon');
    expect(p).toContain('warm evening light');
    expect(p).toContain('0:00–0:20 of the clip: At the junction');
    expect(p).toContain(`Plan about ${suggestedShotCount(40)} shots`);
    for (const section of ['SHOT LIST', 'FIND IT', 'CONTINUITY BIBLE', 'IMAGE PROMPTS', 'ANIMATION PROMPTS']) {
      expect(p).toContain(section);
    }
  });

  it('falls back to letting the AI choose the style', () => {
    const p = buildBrollPrompt({ data, start: 0, end: 10, spokenText: '', aspectRatio: '9:16', styleId: 'nope' });
    expect(p).toContain(BROLL_VISUAL_STYLES[0].description);
    expect(p).toContain('(no transcript for this stretch)');
  });

  it('plans about one shot per five seconds, 2 to 14', () => {
    expect(suggestedShotCount(4)).toBe(2);
    expect(suggestedShotCount(30)).toBe(6);
    expect(suggestedShotCount(600)).toBe(14);
  });
});
