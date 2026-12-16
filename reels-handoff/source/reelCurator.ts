import type {
  Project,
  ReelBeatRole,
  ReelDraft,
  ReelPillar,
  ReelSegment,
  TranscriptLine,
  WordToken,
} from '../types/project';
import { formatTimecode } from '../lib/timeMap';
import { callStructuredLlm } from './providers';
import { formatWindowTranscript } from './prompts';
import { LlmRateLimiter } from './rateLimiter';
import { ReelCuratorResponseSchema } from './schemas';

export interface ReelCurationParams {
  project: Project;
  sourceStart: number;
  sourceEnd: number;
  pillar: ReelPillar;
  maxDurationSec: number;
  allowReorder: boolean;
  apiKey?: string;
  signal?: AbortSignal;
  onStatus?: (msg: string) => void;
}

interface SentenceUnit {
  startWord: number;
  endWord: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  text: string;
  hookScore: number;
  climaxScore: number;
}

const HOOK_POWER_RE =
  /\b(never|always|every|secret|truth|stop|wait|listen|why|how|imagine|changed|miracle|breakthrough|promise|impossible|problem|solution|base|purpose|destiny|watch|remember|hear me|must)\b/i;

const CTA_DEFAULT_BY_PILLAR: Record<ReelPillar, string> = {
  sermon: 'Watch the full sermon on YouTube',
  testimony: 'Watch the full testimony service',
  worship: 'Join the full worship moment',
  prayer: 'Type AMEN and watch the full service',
};

function sliceSentenceUnits(
  words: WordToken[],
  sourceStart: number,
  sourceEnd: number,
): SentenceUnit[] {
  const inRange = words.filter(
    (w) => w.end > sourceStart && w.start < sourceEnd,
  );
  if (inRange.length === 0) return [];

  const units: SentenceUnit[] = [];
  let bucket: WordToken[] = [];

  const flush = () => {
    if (bucket.length === 0) return;
    const text = bucket.map((w) => w.text).join(' ').trim();
    const startSec = Math.max(sourceStart, bucket[0].start);
    const endSec = Math.min(sourceEnd, bucket[bucket.length - 1].end + 0.15);
    const dur = Math.max(0.8, endSec - startSec);
    const wc = bucket.length;
    const relPos =
      (startSec - sourceStart) / Math.max(1, sourceEnd - sourceStart);

    // Score punchy statements, questions, power vocabulary, and peak positioning
    let hookScore = 1;
    if (text.includes('?')) hookScore += 3.0;
    if (text.includes('!')) hookScore += 1.5;
    if (HOOK_POWER_RE.test(text)) hookScore += 2.2;
    if (wc >= 6 && wc <= 24) hookScore += 1.8;
    if (wc < 4) hookScore -= 1.2;

    let climaxScore = hookScore + (relPos > 0.55 ? 2.5 : 0);
    if (/\b(god|jesus|lord|grace|faith|glory|amen|power|victory)\b/i.test(text)) {
      climaxScore += 1.4;
    }

    units.push({
      startWord: bucket[0].index,
      endWord: bucket[bucket.length - 1].index,
      startSec: Number(startSec.toFixed(2)),
      endSec: Number(endSec.toFixed(2)),
      durationSec: Number(dur.toFixed(2)),
      text,
      hookScore,
      climaxScore,
    });
    bucket = [];
  };

  for (let i = 0; i < inRange.length; i++) {
    const w = inRange[i];
    bucket.push(w);
    const next = inRange[i + 1];
    const pauseAfter = next ? next.start - w.end : 1;
    const endsSentence = /[.!?]$/.test(w.text);
    const overChunk = bucket.length >= 26 && (pauseAfter > 0.35 || /[,;:]$/.test(w.text));
    if (endsSentence || pauseAfter > 1.1 || overChunk || bucket.length >= 36) {
      flush();
    }
  }
  flush();

  // Merge tiny < 2.5s fragments into neighbor when possible so cuts sound clean
  const merged: SentenceUnit[] = [];
  for (const u of units) {
    const prev = merged.at(-1);
    if (
      prev &&
      (u.durationSec < 2.5 || prev.durationSec < 2.5) &&
      prev.durationSec + u.durationSec <= 18
    ) {
      prev.endWord = u.endWord;
      prev.endSec = u.endSec;
      prev.durationSec = Number((prev.endSec - prev.startSec).toFixed(2));
      prev.text = `${prev.text} ${u.text}`.trim();
      prev.hookScore = Math.max(prev.hookScore, u.hookScore);
      prev.climaxScore = Math.max(prev.climaxScore, u.climaxScore);
    } else {
      merged.push({ ...u });
    }
  }

  return merged;
}

function buildContextBridge(
  segText: string,
  role: ReelBeatRole,
  movedOutOfOrder: boolean,
  topicTitle: string,
): string | undefined {
  const startsMidThought = /^(and|but|so|because|then|therefore|however|for)\b/i.test(
    segText.trim(),
  );
  if (role === 'hook' && movedOutOfOrder) {
    return topicTitle ? `${topicTitle} — Listen closely:` : 'Wait until you hear this...';
  }
  if (startsMidThought) {
    return topicTitle ? `Context · ${topicTitle}` : 'Here is why this matters:';
  }
  return undefined;
}

export function computeReelTotalDuration(segments: ReelSegment[]): number {
  return Number(
    segments
      .reduce((acc, s) => acc + Math.max(0.2, s.sourceEnd - s.sourceStart), 0)
      .toFixed(2),
  );
}

/**
 * Deterministic Church Content Matrix Reels curator (works 100% offline with zero API keys).
 * Produces a Hook -> Build -> Climax rearranged option and a chronological option under maxDurationSec (<= 90s).
 */
export function curateReelsDeterministic(params: {
  words: WordToken[];
  sourceStart: number;
  sourceEnd: number;
  pillar: ReelPillar;
  maxDurationSec: number;
  allowReorder: boolean;
  messageTitle: string;
}): ReelDraft[] {
  const { words, sourceStart, sourceEnd, pillar, allowReorder, messageTitle } = params;
  const maxDur = Math.max(20, Math.min(90, params.maxDurationSec || 90));
  const units = sliceSentenceUnits(words, sourceStart, sourceEnd);

  if (units.length === 0) {
    const fallbackEnd = Math.min(sourceEnd, sourceStart + Math.min(maxDur, 60));
    return [
      {
        id: crypto.randomUUID(),
        title: messageTitle || 'Sunday Highlight Reel',
        pillar,
        caption: `${messageTitle || 'Sunday Service'} — Watch the full sermon on YouTube.`,
        ctaOverlay: CTA_DEFAULT_BY_PILLAR[pillar],
        segments: [
          {
            id: crypto.randomUUID(),
            role: pillar === 'worship' ? 'high-point' : 'hook',
            sourceStart,
            sourceEnd: fallbackEnd,
            quoteText: 'Selected sermon clip highlight.',
          },
        ],
        totalDurationSec: Number((fallbackEnd - sourceStart).toFixed(2)),
        createdAt: Date.now(),
      },
    ];
  }

  // Fit units directly if total source clip is already <= maxDur while allowing reorder
  const selectHookAndArc = (forceReorder: boolean): ReelDraft => {
    const scored = units.map((u, idx) => ({ u, idx }));
    // Look for peak Hook candidate (often in second half or closing climax!)
    const bestHook = scored.toSorted((a, b) => b.u.hookScore - a.u.hookScore)[0];
    const hookIdx = forceReorder ? bestHook.idx : 0;
    const hookUnit = units[hookIdx];

    const pickedIndices = new Set<number>([hookIdx]);
    let usedDur = hookUnit.durationSec;

    // Reserve ~14s for climax if there are later high-impact segments
    const climaxCandidates = scored
      .filter((item) => !pickedIndices.has(item.idx))
      .toSorted((a, b) => b.u.climaxScore - a.u.climaxScore);
    const climaxItem =
      climaxCandidates.find(
        (c) => usedDur + c.u.durationSec <= maxDur,
      ) ?? null;

    if (climaxItem) {
      pickedIndices.add(climaxItem.idx);
      usedDur += climaxItem.u.durationSec;
    }

    // Fill Build slots up to maxDur (aiming ~55-85s or 5-7 beats cleanly)
    const buildOrder: number[] = [];
    for (let i = 0; i < units.length; i++) {
      if (pickedIndices.has(i)) continue;
      if (usedDur + units[i].durationSec <= maxDur) {
        buildOrder.push(i);
        pickedIndices.add(i);
        usedDur += units[i].durationSec;
      }
      if (buildOrder.length >= 5) break;
    }

    const orderedSeq: Array<{ unit: SentenceUnit; role: ReelBeatRole; moved: boolean }> = [];
    orderedSeq.push({
      unit: hookUnit,
      role: pillar === 'worship' ? 'atmosphere' : pillar === 'prayer' ? 'declaration' : 'hook',
      moved: hookIdx > 0,
    });

    for (const bi of buildOrder) {
      orderedSeq.push({
        unit: units[bi],
        role: pillar === 'worship' ? 'atmosphere' : 'build',
        moved: bi < hookIdx,
      });
    }

    if (climaxItem) {
      orderedSeq.push({
        unit: climaxItem.u,
        role:
          pillar === 'worship'
            ? 'high-point'
            : pillar === 'prayer'
              ? 'declaration'
              : 'climax',
        moved: false,
      });
    }

    const segments: ReelSegment[] = orderedSeq.map((entry, idx) => ({
      id: crypto.randomUUID(),
      role: entry.role,
      sourceStart: entry.unit.startSec,
      sourceEnd: entry.unit.endSec,
      startWord: entry.unit.startWord,
      endWord: entry.unit.endWord,
      quoteText: entry.unit.text,
      contextBridgeOverlay: buildContextBridge(
        entry.unit.text,
        entry.role,
        entry.moved && idx === 0,
        messageTitle,
      ),
      reason:
        entry.moved && idx === 0
          ? `Pulled high-hook moment from ${formatTimecode(entry.unit.startSec)} to open the Reel.`
          : entry.role === 'climax'
            ? 'Closing takeaway that points viewers to the full sermon.'
            : 'Builds narrative momentum.',
    }));

    const totalDurationSec = computeReelTotalDuration(segments);
    return {
      id: crypto.randomUUID(),
      title: forceReorder
        ? `${messageTitle || 'Sermon'} — Hook-First Cut`
        : `${messageTitle || 'Sermon'} — Core Sequence`,
      pillar,
      caption: `${hookUnit.text.slice(0, 120)}${hookUnit.text.length > 120 ? '…' : ''}\n\nWatch the full message "${messageTitle || 'Sunday Sermon'}" via the link in bio.`,
      ctaOverlay: `${CTA_DEFAULT_BY_PILLAR[pillar]}: ${messageTitle || 'Sunday Service'}`,
      segments,
      totalDurationSec,
      createdAt: Date.now(),
    };
  };

  if (allowReorder && units.length >= 2) {
    return [selectHookAndArc(true), selectHookAndArc(false)];
  }
  return [selectHookAndArc(false)];
}

export function buildReelCuratorPrompt(params: {
  chunkText: string;
  pillar: ReelPillar;
  maxDurationSec: number;
  allowReorder: boolean;
  messageTitle: string;
  speakerName: string;
}) {
  const { chunkText, pillar, maxDurationSec, allowReorder, messageTitle, speakerName } = params;

  const flowRule =
    pillar === 'worship'
      ? "Worship Reels MUST follow 'Atmosphere -> High Point -> Cry/Declare' focused on Immersion, Lyrics, and Peak Anointed Moment."
      : pillar === 'prayer'
        ? "Prayer Reels MUST follow 'Prophetic Tension / Cry -> Collective Agreement -> Breakthrough Declaration'."
        : pillar === 'testimony'
          ? "Testimony Reels MUST follow 'In-Medias-Res Hook (Shocking Pain/Result) -> Struggle/Turning Point -> Miraculous Payoff'."
          : "Sermon Reels MUST follow '0-3s Zero-Warmup Hook -> 3-20s Pivot / Micro-Story Tension -> 20-45s Core Reframe / Climax -> Punchy Ending or Loop'. Tight 25s-65s clips outperform padded 90s clips; stay strictly <= maxDurationSec.";

  const reorderRule = allowReorder
    ? 'NON-CHRONOLOGICAL COLD OPEN REQUIRED WHEN STRONGER: NEVER start with greetings ("Good morning church", "Welcome", "Turn to..."). Scan the entire clip—if the sharpest thesis, question, or climax sentence occurs near the middle or ending, pull that [startWord, endWord] segment to beat #1 as the HOOK, then assemble the Build + Climax beats into a seamless micro-story.'
    : 'Keep selected segments in chronological order, trimming any throat-clearing intros at the start.';

  return {
    systemPrompt: `You are an elite short-form Viral Church & Podcast Reels Editor and Strategist implementing "Church Content Matrix v4.0".
Your mission is to engineer 2 ultra-high-retention Reels options (for Instagram Reels / TikTok / YouTube Shorts) from an indexed transcript (format: [MM:SS] wordIndex:word) that maximize 3-second hold rate, completion, and rewatches—pushing viewers to watch the full sermon.

RESEARCH-BACKED VIRAL REEL RULES:
1. ${flowRule}
2. PROVEN HOOK TAXONOMY (Use one of these for Beat #1 [0–3s]):
   - **The Inversion**: Subvert a common belief ("The reason your anxiety won't leave isn't what you think...").
   - **Meeting People in Pain**: Speak directly to silent struggle ("If you feel like God went silent while everything collapsed, watch this...").
   - **Curiosity / Missing Information Gap**: Open a question the brain must close ("There is one hidden mistake breaking faithful people right before breakthrough...").
   - **In-Medias-Res Cold Open (Podcast Story Style)**: Drop dead-center into tension/dialogue ("And that's the exact night I realized everything I built was wrong...").
3. STRICT PACING & ZERO FLUFF:
   - Cut greetings, filler words, coughing, and "let's read together" announcements.
   - Total duration MUST be <= ${maxDurationSec}s (strictly <= 90s; aim for 28s–65s of pure high-density signal unless the micro-story needs up to ${maxDurationSec}s).
4. ${reorderRule}
5. ON-SCREEN TEXT (OST) CONTEXT BRIDGING:
   - Include a crisp, scroll-stopping "contextBridgeOverlay" (4–8 words, plain bold readable English like "Wait until he explains why" or "The hidden trap in waiting") for mute viewers on Beat #1 AND whenever a segment was moved out of chronological order so context is instantly clear.
6. LOOP / FULL-SERMON CTA:
   - End cleanly right on the insight/climax (or a looping setup sentence) so viewers rewatch or click the full sermon ("${messageTitle || 'Full Sermon'}" by ${speakerName || 'the pastor'}). Do NOT select spoken "subscribe/like" ramblings.
7. GROUNDED TIMESTAMPS ONLY: Return exact integer word indices (startWord, endWord) from the transcript—NEVER invent words.

FEW-SHOT WORKING STRUCTURE EXAMPLE (Model your beat pacing after this):
Example Output Idea (Inversion + Cold Open, ~34s total):
- Beat 1 [HOOK, pulled from 04:12]: "The silence of God isn't punishment—it's preparation in the dark." | contextBridgeOverlay: "When God goes completely quiet"
- Beat 2 [BUILD, 01:45]: "We think if heaven wanted us to move, every door would stay open..." | contextBridgeOverlay: "What most believers miss"
- Beat 3 [CLIMAX, 04:40]: "He is building capacity inside you before you carry what you prayed for."

Return STRICT JSON ONLY matching:
{"options":[{"title":"Scroll-Stopping Title","caption":"Emotional IG/Shorts caption with reflective question + Watch full sermon CTA","ctaOverlay":"Watch full sermon: Back to Base","segments":[{"role":"hook","startWord":120,"endWord":145,"quoteText":"Exact spoken quote","contextBridgeOverlay":"Crisp 4-8 word on-screen hook/setup","reason":"Hook taxonomy + retention reason"}]}]}`,
    userPrompt: `Pillar: ${pillar.toUpperCase()} | Message: "${messageTitle}" | Speaker: ${speakerName}\n\nIndexed Transcript Window:\n${chunkText}`,
  };
}

/**
 * Curates 1-3 Reel drafts using Gemini/Claude (Church Content Matrix v4.0 Reels Engine)
 * or falls back cleanly to offline deterministic curation when no API key is configured.
 */
export async function curateReels(params: ReelCurationParams): Promise<{
  reels: ReelDraft[];
  mode: 'gemini' | 'claude' | 'deterministic';
}> {
  const {
    project,
    sourceStart,
    sourceEnd,
    pillar,
    maxDurationSec,
    allowReorder,
    apiKey,
    signal,
    onStatus,
  } = params;

  const words = project.words;
  const lines: TranscriptLine[] = project.lines;
  const firstWord = words.find((w) => w.end > sourceStart)?.index ?? 0;
  const lastWord =
    words.findLast((w) => w.start < sourceEnd)?.index ?? Math.max(0, words.length - 1);

  if (!apiKey?.trim() || words.length === 0) {
    onStatus?.('Curating non-chronological Reel beats offline…');
    return {
      reels: curateReelsDeterministic({
        words,
        sourceStart,
        sourceEnd,
        pillar,
        maxDurationSec,
        allowReorder,
        messageTitle: project.meta.title,
      }),
      mode: 'deterministic',
    };
  }

  const chunkText = formatWindowTranscript(words, lines, firstWord, lastWord);
  const prompt = buildReelCuratorPrompt({
    chunkText,
    pillar,
    maxDurationSec,
    allowReorder,
    messageTitle: project.meta.title,
    speakerName: project.meta.speakerName,
  });

  const provider = project.settings.llmProvider;
  const model =
    provider === 'gemini' ? project.settings.geminiModel : project.settings.claudeModel;
  const limiter = new LlmRateLimiter({
    rpmLimit: project.settings.rpmLimit || 10,
    onStatus,
  });

  onStatus?.(`Curating ${pillar} Reels via ${provider.toUpperCase()}…`);
  const parsed = await callStructuredLlm(
    {
      provider,
      apiKey,
      model,
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      estimatedTokens: Math.ceil(chunkText.length / 4) + 1000,
      limiter,
      signal,
      onStatus,
    },
    ReelCuratorResponseSchema,
  );

  const cappedMax = Math.max(20, Math.min(90, maxDurationSec || 90));
  const reels: ReelDraft[] = parsed.options
    .map((opt): ReelDraft | null => {
      const resolvedSegs: ReelSegment[] = [];
      let accum = 0;

      for (const raw of opt.segments) {
        const sw = Math.max(firstWord, Math.min(lastWord, raw.startWord));
        const ew = Math.max(sw, Math.min(lastWord, raw.endWord));
        const wStart = words[sw];
        const wEnd = words[ew];
        if (!wStart || !wEnd) continue;

        const segStart = Math.max(sourceStart, wStart.start);
        const segEnd = Math.min(sourceEnd, wEnd.end + 0.15);
        const dur = segEnd - segStart;
        if (dur < 0.8) continue;
        if (accum + dur > cappedMax && resolvedSegs.length > 0) {
          // Trim cleanly if enough headroom remains (>= 3s), otherwise stop adding segments
          const remain = cappedMax - accum;
          if (remain >= 3.0) {
            resolvedSegs.push({
              id: crypto.randomUUID(),
              role: raw.role,
              sourceStart: Number(segStart.toFixed(2)),
              sourceEnd: Number((segStart + remain).toFixed(2)),
              startWord: sw,
              endWord: ew,
              quoteText: raw.quoteText,
              contextBridgeOverlay: raw.contextBridgeOverlay,
              reason: raw.reason,
            });
            accum += remain;
          }
          break;
        }

        resolvedSegs.push({
          id: crypto.randomUUID(),
          role: raw.role,
          sourceStart: Number(segStart.toFixed(2)),
          sourceEnd: Number(segEnd.toFixed(2)),
          startWord: sw,
          endWord: ew,
          quoteText: raw.quoteText,
          contextBridgeOverlay: raw.contextBridgeOverlay,
          reason: raw.reason,
        });
        accum += dur;
      }

      if (resolvedSegs.length === 0) return null;
      return {
        id: crypto.randomUUID(),
        title: opt.title,
        pillar,
        caption: opt.caption,
        ctaOverlay: opt.ctaOverlay,
        segments: resolvedSegs,
        totalDurationSec: computeReelTotalDuration(resolvedSegs),
        createdAt: Date.now(),
      } satisfies ReelDraft;
    })
    .filter((r): r is ReelDraft => r !== null);

  if (reels.length === 0) {
    return {
      reels: curateReelsDeterministic({
        words,
        sourceStart,
        sourceEnd,
        pillar,
        maxDurationSec,
        allowReorder,
        messageTitle: project.meta.title,
      }),
      mode: 'deterministic',
    };
  }

  return { reels, mode: provider };
}
