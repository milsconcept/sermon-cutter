import type { ProjectSettings, TranscriptLine, WordToken } from '../types/project';
import { formatTimecode } from '../lib/timeMap';

export function formatWindowTranscript(
  words: WordToken[],
  lines: TranscriptLine[],
  startWord: number,
  endWord: number,
): string {
  const relevantLines = lines.filter(
    (l) => l.endWord >= startWord && l.startWord <= endWord,
  );
  return relevantLines
    .map((line) => {
      const slice = words
        .slice(Math.max(startWord, line.startWord), Math.min(endWord, line.endWord) + 1)
        .map((w) => `${w.index}:${w.text}`)
        .join(' ');
      return `[${formatTimecode(line.startTime)}] ${slice}`;
    })
    .join('\n');
}

export function buildScripturePrompt(chunkText: string) {
  return {
    systemPrompt: `You are an expert sermon Bible-reference and quotation detector.
Analyze the indexed word transcript (format: [HH:MM:SS] wordIndex:word) and return STRICT JSON ONLY matching:
{"items":[{"reference":"Book C:V","book":"Book","chapter":1,"verseStart":1,"verseEnd":1,"version":null,"namedAtWordIndex":12,"readSpans":[{"startWord":20,"endWord":45,"verses":[{"verse":1,"startWord":20,"endWord":45}]}],"callbacks":[{"startWord":80,"endWord":95}],"allusions":[{"startWord":110,"endWord":120}],"type":"read","warning":null,"confidence":0.92}]}
Rules:
1. Return exact integer word indices (startWord, endWord, namedAtWordIndex) from the transcript, NEVER timestamps.
2. NEVER invent or write Bible verse text in the JSON — our offline Bible Library resolves authoritative verse wording from "book", "chapter", "verseStart", "verseEnd", and "version". Set "version" ONLY when explicitly stated aloud (e.g., "NIV", "NKJV", "NLT", "AMP", "ASV", "BBE", "KJV"), otherwise null.
3. Catch both named citations and UNREFERENCED Bible quotations/paraphrases (e.g. Genesis 2:24, Numbers 23:19). If the speaker pauses to comment mid-passage and resumes reading later, put all continuation spans inside "readSpans".
4. Detect ASR/speaker misattributions (e.g. says Philippians 3:8 while quoting Philippians 2:9) and put the discrepancy in "warning" without silently changing the spoken reference.
5. Flag if a speaker names a passage without reading it aloud.
6. Ignore ambiguous names (job, mark, acts, may, james, titus, judges, numbers, joel, amos) unless clearly biblical in context.`,
    userPrompt: `Detect every Bible reference, read span, callback, and allusion in this sermon transcript window:\n\n${chunkText}`,
  };
}

export function buildPunchlinePrompt(chunkText: string) {
  return {
    systemPrompt: `You are a sermon video editor selecting ONLY high-value quotable take-home punchlines for kinetic typography.
Return STRICT JSON ONLY matching:
{"items":[{"startWord":10,"endWord":22,"displayText":"Clean concise punchline text.","score":4,"star":true,"evidence":"exact spoken snippet"}]}
Rules:
1. Select standalone, insightful take-home statements (~1 every 45-75 seconds): memorable epigrams, doctrinal truths, vivid principles, poetic contrasts, and core sermon takeaways that stand alone cleanly on screen.
2. STRICTLY EXCLUDE stage banter, crowd instructions, filler transitions, or bare title echoes:
   - NO "tell your neighbor...", "turn to your neighbor...", "tap somebody..."
   - NO "open your Bible...", "look at verse...", "say amen", "clap your hands", "be seated"
   - NO standalone title phrases like "Back to base" without a full insightful claim.
3. Lightly clean false starts/ASR typos in "displayText" without changing meaning.
4. Score 1..5 (5 = unforgettable core takeaway) and set "star": true only on top 25% takeaways.
5. NEVER include Bible quotations or close scripture paraphrases (those belong on the Scripture track).
6. Exclude announcements, birthdays, local jokes, and dated references.
7. Return exact integer word indices from the transcript.`,
    userPrompt: `Extract only genuine quotable take-home punchlines in this sermon transcript window:\n\n${chunkText}`,
  };
}

export function buildStoryPrompt(
  chunkText: string,
  settings: ProjectSettings,
) {
  const shotIntervalLabel =
    settings.brollCoverage === 'heavy'
      ? '12-16 seconds'
      : settings.brollCoverage === 'key-moments'
        ? '30-40 seconds'
        : '20-25 seconds';

  return {
    systemPrompt: `You are a sermon video editor marking where B-roll footage is needed.
Return STRICT JSON ONLY matching:
{"items":[{"startWord":10,"endWord":95,"summary":"What the B-roll should show, one sentence.","storyline":"2-3 short sentences: what happens in the story, in order.","type":"personal","brollNeeded":true,"replacesScripturePause":false,"shots":[{"startWord":10,"endWord":50,"summary":"What this part should show"}]}]}
Rules:
1. Detect every personal anecdote, testimony, imagined scene, retold Bible story, or vivid analogy. "type" MUST be exactly one of: "personal" (anecdotes, testimonies), "imagined" (hypothetical scenes), "bible-retelling" (retold Bible stories), "analogy" (illustrations, metaphors, examples). Set "replacesScripturePause": true if he pauses a scripture reading to tell a story.
2. "summary" says what the footage should be about; "storyline" retells the story briefly so someone can make the footage. Plain language, no camera directions, no image or video prompts.
3. Only for stories longer than 25 seconds, add "shots": storyline beats roughly every ${shotIntervalLabel}, each with startWord, endWord and a one-line summary. Otherwise "shots": [].
4. Keep it brief. Return exact integer word indices from the transcript.`,
    userPrompt: `Mark every story, testimony, or illustration in this transcript window that needs B-roll:\n\n${chunkText}`,
  };
}

export function buildDatedPrompt(chunkText: string) {
  return {
    systemPrompt: `You are auditing a legacy sermon to remove anything that dates the recording when re-released today.
Return STRICT JSON ONLY matching:
{"items":[{"startWord":10,"endWord":15,"words":"exact phrase","category":"year|date|relative-time|event|trend|travel|announcement","risk":"high|medium|low","suggestion":"cut|trim|keep","reason":"brief context reason"}]}
Rules:
1. Catch years (2012, 2016), dates, holidays, relative time (last month, next week, this morning, today when service-specific), current trends/brands/YouTubers (e.g. Mister Beast, Tantalizer), travel ("when I went to"), birthdays, fasting/eating announcements, addresses, foundation class, previous/next service.
2. Judge in context: generic evergreen theology like "we feel the impact today" is safe (DO NOT flag or mark low/keep); "today is sister Yutunde's birthday" is high/cut.
3. Expand dated references to the FULL natural cuttable sentence or section (clean pause before to clean pause after) whenever removing just 1–2 words would leave awkward grammar (e.g. "I met a graduate last month on Okada. He finished service 2012." rather than only "last month").
4. Return exact integer word indices.`,
    userPrompt: `Scan this transcript window for dated references and local announcements:\n\n${chunkText}`,
  };
}

export function buildPointsPrompt(chunkText: string) {
  return {
    systemPrompt: `You are a sermon video editor building on-screen checklists of the preacher's numbered points.
Return STRICT JSON ONLY matching:
{"items":[{"title":"5 ways to be favoured by God and men","titleWord":120,"points":[{"text":"Walk in humility","startWord":160},{"text":"Honour those over you","startWord":402}]}]}
Rules:
1. Only lists the preacher actually counts through out loud: an announced list ("five ways to…", "three keys…") and/or spoken markers ("number one", "firstly", "the second thing is", "point three"). Do NOT invent lists from ordinary teaching.
2. "title" is the announced heading, cleaned up and short (max 10 words), e.g. "5 ways to be favoured by God and men". If no heading is announced, write a short heading that sums up the list.
3. "titleWord" is the word index where the heading is said (null if none). Each point's "startWord" is the word index where that point is introduced (the marker word, e.g. "number" in "number one").
4. Point "text" is the point itself in 2-8 words, title-case free, no numbering, no trailing punctuation, lightly cleaned of filler and ASR typos without changing meaning.
5. A list needs at least 2 points. Keep points in spoken order. Return exact integer word indices, NEVER timestamps.
6. If a list continues past this window, return the points you can see; the editor merges windows.`,
    userPrompt: `Find every numbered list of sermon points in this transcript window:\n\n${chunkText}`,
  };
}

export function buildStartEndPrompt(
  introSnippet: string,
  endWindowSnippet: string,
  endWindowLabel: string,
) {
  return {
    systemPrompt: `You select the ideal start and end boundaries for a sermon clip release.
Return STRICT JSON ONLY matching:
{"startCandidate":{"wordIndex":500,"reason":"..."},"endCandidates":[{"wordIndex":2400,"reason":"..."}]}
Rules:
1. Start: choose the exact wordIndex where the speaker first states the sermon topic/title, skipping worship, prayer, greetings, and announcements.
2. End: inside the target window (${endWindowLabel}), rank the top 3 exact ending wordIndices at sentence boundaries right after a complete, quotable thought and natural pause. NEVER end inside a scripture reading, inside a story, or on a transitional phrase ("look at the next verse"). If a story straddles the window, prefer ending cleanly right before it starts.`,
    userPrompt: `=== OPENING SECTION (find topic start) ===\n${introSnippet}\n\n=== END CANDIDATE WINDOW (${endWindowLabel}) ===\n${endWindowSnippet}`,
  };
}
