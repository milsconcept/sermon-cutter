import { z } from 'zod';

/**
 * An enum that tolerates how models actually answer: any case, spaces/underscores for hyphens,
 * and near-synonyms ("testimony" -> "personal"). Values that still don't match fall back to
 * `fallback` instead of failing the whole response; with no fallback they become undefined.
 */
function normaliseEnum<T extends readonly [string, ...string[]]>(
  raw: unknown,
  values: T,
  synonyms: Array<[RegExp, T[number]]>,
  fallback?: T[number],
): unknown {
  if (typeof raw !== 'string') return raw ?? fallback;
  const norm = raw.trim().toLowerCase().replace(/[\s_]+/g, '-');
  if ((values as readonly string[]).includes(norm)) return norm;
  for (const [pattern, value] of synonyms) if (pattern.test(norm)) return value;
  return fallback;
}

function lenientEnum<const T extends readonly [string, ...string[]]>(
  values: T,
  synonyms: Array<[RegExp, T[number]]>,
  fallback: T[number],
) {
  return z.preprocess((raw) => normaliseEnum(raw, values, synonyms, fallback), z.enum(values));
}

const STORY_TYPES = ['personal', 'imagined', 'bible-retelling', 'analogy'] as const;
export const StoryTypeSchema = lenientEnum(
  STORY_TYPES,
  [
    [/bibl|scriptur|retell|gospel|parable-of-jesus|old-testament|new-testament/, 'bible-retelling'],
    [/personal|testimon|anecdot|experience|memory|life|family|true/, 'personal'],
    [/imagin|hypothet|scenario|parable|fiction|pretend|picture/, 'imagined'],
    [/analog|illustrat|metaphor|example|comparison|object|simile|story/, 'analogy'],
  ],
  'analogy',
);

export const LlmVerseSpanSchema = z.object({
  verse: z.number().int().positive(),
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
});

export const LlmReadSpanSchema = z.object({
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  verses: z.array(LlmVerseSpanSchema).default([]),
});

export const LlmWordRangeSchema = z.object({
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  evidence: z.string().optional(),
});

export const ScriptureLlmItemSchema = z.object({
  reference: z.string().min(1),
  book: z.string().min(1),
  chapter: z.number().int().positive(),
  verseStart: z.number().int().positive(),
  verseEnd: z.number().int().positive(),
  version: z.string().nullable().default(null),
  namedAtWordIndex: z.number().int().nonnegative().nullable().default(null),
  readSpans: z.array(LlmReadSpanSchema).default([]),
  callbacks: z.array(LlmWordRangeSchema).default([]),
  allusions: z.array(LlmWordRangeSchema).default([]),
  type: lenientEnum(
    ['read', 'quoted', 'allusion'] as const,
    [
      [/allu|refer|mention|echo/, 'allusion'],
      [/quot|cite|recit/, 'quoted'],
    ],
    'read',
  ),
  warning: z.string().nullable().default(null),
  confidence: z.number().min(0).max(1).default(0.85),
});

export const ScripturePassResponseSchema = z.object({
  items: z.array(ScriptureLlmItemSchema).default([]),
});

export const PunchlineLlmItemSchema = z.object({
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  displayText: z.string().min(1),
  score: z.number().min(1).max(5),
  star: z.boolean().default(false),
  evidence: z.string().min(1),
});

export const PunchlinePassResponseSchema = z.object({
  items: z.array(PunchlineLlmItemSchema).default([]),
});

export const StoryShotSchema = z.object({
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  summary: z.string().optional(),
});

export const StoryLlmItemSchema = z.object({
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  summary: z.string().min(1),
  storyline: z.string().optional(),
  type: StoryTypeSchema,
  brollNeeded: z.boolean().default(true),
  replacesScripturePause: z.boolean().optional(),
  shots: z.array(StoryShotSchema).default([]),
});

export const StoryPassResponseSchema = z.object({
  items: z.array(StoryLlmItemSchema).default([]),
});

export const DatedLlmItemSchema = z.object({
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  words: z.string().min(1),
  category: z.string().min(1),
  risk: lenientEnum(
    ['high', 'medium', 'low'] as const,
    [
      [/very|critical|severe|strong/, 'high'],
      [/moder|mid|some/, 'medium'],
      [/minor|slight|none|minimal/, 'low'],
    ],
    'medium',
  ),
  suggestion: lenientEnum(
    ['cut', 'trim', 'keep'] as const,
    [
      [/remov|delet|drop|omit/, 'cut'],
      [/shorten|edit|reword|partial/, 'trim'],
      [/leave|retain|ok|fine|ignore/, 'keep'],
    ],
    'keep',
  ),
  reason: z.string().min(1),
});

export const DatedPassResponseSchema = z.object({
  items: z.array(DatedLlmItemSchema).default([]),
});

export const PointsLlmItemSchema = z.object({
  title: z.string().min(1),
  titleWord: z.number().int().nonnegative().nullable().default(null),
  points: z
    .array(
      z.object({
        text: z.string().min(1),
        startWord: z.number().int().nonnegative(),
      }),
    )
    .default([]),
});

export const PointsPassResponseSchema = z.object({
  items: z.array(PointsLlmItemSchema).default([]),
});

export const StartEndPassResponseSchema = z.object({
  startCandidate: z
    .object({
      wordIndex: z.number().int().nonnegative(),
      reason: z.string().min(1),
    })
    .nullable()
    .default(null),
  endCandidates: z
    .array(
      z.object({
        wordIndex: z.number().int().nonnegative(),
        reason: z.string().min(1),
      }),
    )
    .default([]),
});

export const ChatEditorActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('set_clip_range'),
    startSec: z.number().nonnegative().optional(),
    endSec: z.number().nonnegative().optional(),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal('add_cut'),
    startSec: z.number().nonnegative(),
    endSec: z.number().nonnegative(),
    reason: z.string().default('AI Assistant cut'),
    applyImmediately: z.boolean().default(true),
  }),
  z.object({
    type: z.literal('remove_cut'),
    cutId: z.string().optional(),
    aroundSec: z.number().nonnegative().optional(),
  }),
  z.object({
    type: z.literal('expand_cut'),
    cutId: z.string().optional(),
    startSec: z.number().nonnegative().optional(),
    endSec: z.number().nonnegative().optional(),
  }),
  z.object({
    type: z.literal('add_clip'),
    track: z.enum(['title', 'nowMinistering', 'scripture', 'punchline', 'broll']),
    startSec: z.number().nonnegative(),
    endSec: z.number().nonnegative(),
    text: z.string().optional(),
    reference: z.string().optional(),
    book: z.string().optional(),
    chapter: z.number().int().positive().optional(),
    verseStart: z.number().int().positive().optional(),
    verseEnd: z.number().int().positive().optional(),
    version: z.string().optional(),
    summary: z.string().optional(),
  }),
  z.object({
    type: z.literal('update_clip'),
    clipId: z.string(),
    startSec: z.number().nonnegative().optional(),
    endSec: z.number().nonnegative().optional(),
    status: z.enum(['suggested', 'accepted', 'rejected']).optional(),
    text: z.string().optional(),
  }),
  z.object({
    type: z.literal('reject_clip'),
    clipId: z.string().optional(),
    track: z.enum(['title', 'nowMinistering', 'scripture', 'punchline', 'broll']).optional(),
    aroundSec: z.number().nonnegative().optional(),
  }),
  z.object({
    type: z.literal('seek_to'),
    timeSec: z.number().nonnegative(),
  }),
]);

export const ChatAssistantResponseSchema = z.object({
  reply: z.string().min(1),
  jumpSec: z.number().nonnegative().nullable().optional().default(null),
  actions: z.array(ChatEditorActionSchema).default([]),
});

export const ReelSegmentLlmSchema = z.object({
  role: z
    .enum(['hook', 'build', 'climax', 'atmosphere', 'high-point', 'declaration'])
    .default('build'),
  startWord: z.number().int().nonnegative(),
  endWord: z.number().int().nonnegative(),
  quoteText: z.string().min(1),
  contextBridgeOverlay: z.string().optional(),
  reason: z.string().optional(),
});

export const ReelOptionLlmSchema = z.object({
  title: z.string().min(1),
  caption: z.string().default(''),
  ctaOverlay: z.string().default('Watch the full sermon on YouTube'),
  segments: z.array(ReelSegmentLlmSchema).min(1),
});

export const ReelCuratorResponseSchema = z.object({
  options: z.array(ReelOptionLlmSchema).min(1),
});
