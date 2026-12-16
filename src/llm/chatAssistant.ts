import type {
  AiChatMessage,
  ChatEditorAction,
  InstalledBibleVersion,
  Project,
} from '../types/project';
import { formatTimecode } from '../lib/timeMap';
import { resolveScriptureVerses } from '../analysis/bibleLibrary';
import type { KjvIndex } from '../analysis/kjvIndex';
import { callStructuredLlm } from './providers';
import { LlmRateLimiter } from './rateLimiter';
import { ChatAssistantResponseSchema } from './schemas';

const CHAT_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'is', 'are', 'was', 'were',
  'it', 'he', 'she', 'they', 'we', 'you', 'i', 'for', 'from', 'that', 'this',
  'with', 'on', 'at', 'as', 'be', 'do', 'does', 'can', 'could', 'would', 'please',
  'find', 'where', 'when', 'make', 'cut', 'set', 'clip', 'add', 'remove', 'change',
  'what', 'about', 'around', 'minute', 'minutes', 'second', 'seconds', 'section',
]);

export function buildChatContextPacket(
  query: string,
  project: Project,
  playheadSec: number,
): string {
  const keywords = query
    .toLowerCase()
    .replace(/[^a-z0-9\s:]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !CHAT_STOPWORDS.has(w));

  const timeMentions = [...query.matchAll(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b/g)].map(
    (m) => {
      if (m[3] !== undefined) {
        return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
      }
      return Number(m[1]) * 60 + Number(m[2]);
    },
  );

  const pickedLineIndices = new Set<number>();

  // Always include opening lines and lines around playhead
  for (let i = 0; i < Math.min(8, project.lines.length); i++) pickedLineIndices.add(i);

  project.lines.forEach((line, idx) => {
    const low = line.text.toLowerCase();
    const keywordHit =
      keywords.length > 0 && keywords.some((kw) => low.includes(kw));
    const nearPlayhead = Math.abs(line.startTime - playheadSec) <= 35;
    const nearQueryTime = timeMentions.some((ts) => Math.abs(line.startTime - ts) <= 45);
    const periodicOutline = idx % 18 === 0;

    if (keywordHit || nearPlayhead || nearQueryTime) {
      for (let d = -3; d <= 5; d++) {
        const k = idx + d;
        if (k >= 0 && k < project.lines.length) pickedLineIndices.add(k);
      }
    } else if (periodicOutline && pickedLineIndices.size < 95) {
      pickedLineIndices.add(idx);
    }
  });

  const sortedLineIds = [...pickedLineIndices].toSorted((a, b) => a - b).slice(0, 110);
  const transcriptExcerpt = sortedLineIds
    .map((idx) => {
      const l = project.lines[idx];
      return `[${formatTimecode(l.startTime)} | ${l.startTime.toFixed(1)}s–${l.endTime.toFixed(1)}s] ${l.text}`;
    })
    .join('\n');

  const contentClips = project.clips
    .filter((c) => c.track === 'scripture' || c.track === 'punchline' || c.track === 'broll')
    .slice(0, 50)
    .map((c) => {
      const label =
        c.payload.type === 'scripture'
          ? c.payload.data.reference
          : c.payload.type === 'punchline'
            ? c.payload.data.displayText
            : c.payload.type === 'broll'
              ? c.payload.data.summary
              : c.track;
      return `- id=${c.id} [${c.track}/${c.status}] ${formatTimecode(c.start)} (${c.start.toFixed(1)}s..${c.end.toFixed(1)}s): ${label}`;
    })
    .join('\n');

  const cutsSummary =
    project.cuts.length > 0
      ? project.cuts
          .slice(0, 35)
          .map(
            (c) =>
              `- id=${c.id} applied=${c.applied} (${c.start.toFixed(1)}s..${c.end.toFixed(1)}s | ${formatTimecode(c.start)}): "${c.words}" [${c.reason}]`,
          )
          .join('\n')
      : 'None';

  return [
    `PROJECT: "${project.meta.title}" by ${project.meta.speakerName}`,
    `Audio Duration: ${(project.audio.duration || project.words.at(-1)?.end || 0).toFixed(1)}s`,
    `Active Clip Range: ${project.clipRange.start.toFixed(1)}s (${formatTimecode(project.clipRange.start)}) to ${project.clipRange.end.toFixed(1)}s (${formatTimecode(project.clipRange.end)})`,
    `Current Playhead: ${playheadSec.toFixed(1)}s (${formatTimecode(playheadSec)})`,
    `Target Clip Duration Preference: ${project.settings.targetClipMinutes?.min ?? 30}–${project.settings.targetClipMinutes?.max ?? 35} minutes`,
    '',
    'CUTS IN PROJECT:',
    cutsSummary,
    '',
    'CONTENT CLIPS (Scripture / Punchline / B-Roll):',
    contentClips || 'None yet',
    '',
    'RELEVANT TRANSCRIPT EXCERPTS (with exact timestamps in seconds):',
    transcriptExcerpt || '(No transcript loaded yet)',
  ].join('\n');
}

export interface ChatTurnResult {
  reply: string;
  jumpSec: number | null;
  actions: ChatEditorAction[];
}

export async function runAiEditorChatTurn(opts: {
  query: string;
  history: AiChatMessage[];
  project: Project;
  playheadSec: number;
  apiKey: string;
  kjv: KjvIndex | null;
  bibleVersions: InstalledBibleVersion[];
  signal?: AbortSignal;
}): Promise<ChatTurnResult> {
  const { query, history, project, playheadSec, apiKey, kjv, bibleVersions, signal } = opts;
  const provider = project.settings.llmProvider;
  const model =
    provider === 'gemini' ? project.settings.geminiModel : project.settings.claudeModel;

  const contextPacket = buildChatContextPacket(query, project, playheadSec);
  const recentHistory = history
    .slice(-4)
    .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
    .join('\n');

  const systemPrompt = `You are SermonCutter's interactive video-editor AI assistant helping Tobi edit a sermon based on the transcript, timeline clips, and cuts.
Return STRICT JSON ONLY matching:
{"reply":"Clear friendly answer referencing HH:MM:SS timestamps","jumpSec":123.4,"actions":[...]}

Supported "actions" entries:
- {"type":"set_clip_range","startSec":1437,"endSec":3250,"reason":"..."}
- {"type":"add_cut","startSec":600,"endSec":618,"reason":"...","applyImmediately":true}
- {"type":"remove_cut","cutId":"..."} or {"type":"remove_cut","aroundSec":605}
- {"type":"expand_cut","cutId":"...","startSec":598,"endSec":622}
- {"type":"add_clip","track":"punchline|scripture|broll|title|nowMinistering","startSec":1500,"endSec":1506,"text":"...","reference":"John 1:12","book":"John","chapter":1,"verseStart":12,"verseEnd":12,"version":"KJV","summary":"..."}
- {"type":"update_clip","clipId":"...","startSec":...,"endSec":...,"status":"accepted|suggested|rejected","text":"..."}
- {"type":"reject_clip","clipId":"..."} or {"type":"reject_clip","track":"punchline","aroundSec":1520}
- {"type":"seek_to","timeSec":1500}

Rules:
1. Only cite timestamps grounded in the transcript excerpts or clip list below.
2. When adding a scripture clip, provide book/chapter/verseStart/verseEnd/version and leave exact canonical wording to our Bible Library.
3. If the user asks a pure question ("where did he talk about..."), return actions:[] or [{"type":"seek_to","timeSec":...}] and put the answer + timestamp in "reply".`;

  const userPrompt = `${contextPacket}\n\n${recentHistory ? `RECENT CHAT:\n${recentHistory}\n\n` : ''}USER REQUEST: ${query}`;

  const limiter = new LlmRateLimiter({
    rpmLimit: project.settings.rpmLimit,
  });

  const raw = await callStructuredLlm(
    {
      provider,
      apiKey,
      model,
      systemPrompt,
      userPrompt,
      estimatedTokens: Math.ceil((systemPrompt.length + userPrompt.length) / 4),
      limiter,
      signal,
    },
    ChatAssistantResponseSchema,
  );

  // Enrich scripture add_clip actions with authoritative verses from Bible Library / KJV
  const enrichedActions: ChatEditorAction[] = raw.actions.map((act) => {
    if (act.type !== 'add_clip' || act.track !== 'scripture') return act;
    if (!act.book || !act.chapter || !act.verseStart) return act;
    const resolved = resolveScriptureVerses({
      kjv,
      installedBibles: bibleVersions,
      preferredVersion: act.version ?? 'KJV',
      book: act.book,
      chapter: act.chapter,
      verseStart: act.verseStart,
      verseEnd: act.verseEnd ?? act.verseStart,
      spokenFallbackText: act.text,
    });
    return {
      ...act,
      version: resolved.resolvedVersion,
      verses: resolved.verses,
      text: resolved.verses.map((v) => v.text).join(' ') || act.text,
    };
  });

  return {
    reply: raw.reply,
    jumpSec: raw.jumpSec ?? null,
    actions: enrichedActions,
  };
}
