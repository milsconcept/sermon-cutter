import { describe, expect, it } from 'vitest';
import {
  DatedLlmItemSchema,
  ScriptureLlmItemSchema,
  StoryPassResponseSchema,
  StoryTypeSchema,
} from '../schemas';

const story = (type: unknown, storyline?: string) => ({
  startWord: 10,
  endWord: 90,
  summary: 'He told a story.',
  type,
  ...(storyline !== undefined ? { storyline } : {}),
});

describe('lenient LLM enums', () => {
  it('maps the story types models actually return', () => {
    const cases: Array<[unknown, string]> = [
      ['personal', 'personal'],
      ['Personal', 'personal'],
      ['testimony', 'personal'],
      ['Personal Anecdote', 'personal'],
      ['Bible story', 'bible-retelling'],
      ['bible_retelling', 'bible-retelling'],
      ['Biblical narrative', 'bible-retelling'],
      ['hypothetical', 'imagined'],
      ['imagined scene', 'imagined'],
      ['illustration', 'analogy'],
      ['metaphor', 'analogy'],
      ['something unexpected', 'analogy'],
      [undefined, 'analogy'],
    ];
    for (const [input, expected] of cases) {
      expect(StoryTypeSchema.parse(input)).toBe(expected);
    }
  });

  it('accepts a whole story response with off-list types (the reported failure)', () => {
    const res = StoryPassResponseSchema.parse({
      items: [
        story('testimony'),
        story('Bible story', 'David runs to meet Goliath.'),
        // Older cached answers still carry prompts / motion scenes: ignored, not a failure
        { ...story('illustration'), imagePrompt: 'x', motionScene: { archetype: 'mystery' } },
      ],
    });
    expect(res.items.map((i) => i.type)).toEqual(['personal', 'bible-retelling', 'analogy']);
    expect(res.items[1].storyline).toBe('David runs to meet Goliath.');
    expect(res.items[0].storyline).toBeUndefined();
    expect(res.items[0].shots).toEqual([]);
  });

  it('normalises dated-content risk and suggestion', () => {
    const item = DatedLlmItemSchema.parse({
      startWord: 1,
      endWord: 2,
      words: 'last Sunday',
      category: 'relative-time',
      risk: 'Moderate',
      suggestion: 'remove',
      reason: 'dated',
    });
    expect(item.risk).toBe('medium');
    expect(item.suggestion).toBe('cut');
  });

  it('keeps scripture type defaulting to read', () => {
    const base = { reference: 'John 3:16', book: 'John', chapter: 3, verseStart: 16, verseEnd: 16 };
    expect(ScriptureLlmItemSchema.parse(base).type).toBe('read');
    expect(ScriptureLlmItemSchema.parse({ ...base, type: 'Quotation' }).type).toBe('quoted');
    expect(ScriptureLlmItemSchema.parse({ ...base, type: 'reference' }).type).toBe('allusion');
  });
});
