# Reels feature — what Sermon Cutter's Reels tab could do

This is a handoff document for building a separate app focused only on making reels.
It describes everything the **Reels** tab in Sermon Cutter did before it was removed
(December 2026), how it worked inside, and the known gaps. A copy of the original
source files is in [`source/`](source/) so the new app can reuse code directly.

---

## 1. What the user could do

### Pick a source
- **Project:** use the word-level transcript already loaded in the current Sermon Cutter project.
- **YouTube:** paste a YouTube link and press **Extract**. The app pulled the video's captions
  (or auto-captions) as a word-level transcript **without downloading the video**. It showed the
  word count, duration and video title.

### Choose what part to cut from
- **Scope**
  - *Clip Range*: the project's In/Out range (project source only).
  - *Full Transcript*: the whole sermon.
  - *Custom Time*: a start and end time typed as `MM:SS`.
- **Pillar** (the kind of reel; it changes the story shape):

  | Pillar | Beat flow |
  |---|---|
  | Sermon Hook | 0–3s zero-warmup hook → 3–20s pivot / micro-story tension → 20–45s core reframe / climax → punchy ending or loop |
  | Testimony | in-medias-res hook (shocking pain or result) → struggle / turning point → miraculous payoff |
  | Worship | atmosphere → high point → cry / declare |
  | Prayer | prophetic tension / cry → collective agreement → breakthrough declaration |

- **Max length:** 1:00, 1:15 or 1:30 (hard cap 90s).
- **Pull hook first** (on by default): allowed the reel to be **non-chronological**, moving the
  strongest line from later in the sermon to the opening.

### Generate
- **Generate & Save Subprojects to Media** made 1–3 reel options ("Option 1 (0:52)", "Option 2 …").
- With an AI key (Gemini or Claude, whichever the project used) it asked the AI. With no key, or if
  the AI returned nothing usable, it used an **offline curator** (no internet, no cost).
- Each option was saved as a **Reel draft** and as a **Subproject** in the Media Library, so it could
  be dragged onto the main timeline like a clip, or opened in its own timeline tab.

### Edit a reel (storyboard)
For the selected option:
- Rename the reel title.
- Edit the **CTA pill** text (end card, e.g. "Watch the full sermon: Back to Base").
- Toggle **Show CTA Pill** and **Context Bridge Tags**.
- Each **beat** (segment) showed: number, role (HOOK / BUILD / CLIMAX / ATMOSPHERE / HIGH POINT /
  DECLARATION), source time range, length and the exact spoken quote. Per beat you could:
  - click it to jump the player there (in reel mode);
  - move it up or down (reorder);
  - delete it;
  - pick the **video transition in** (cut, crossfade and the other app transitions) and its length;
  - pick the **audio transition in** (equal-power crossfade, none, and others) and its length;
  - edit its **context bridge** text (on-screen text for muted viewers).
- On the timeline (reel mode) beats appeared as blocks; you could drag a beat's left or right edge
  to trim or extend it, and click to cycle its transition.
- In the Inspector (reel mode) a selected beat could be edited too (role, times, text, transitions,
  delete).

### Output
- **Export Reel:** a finished MP4 (H.264 + AAC via WebCodecs) or WebM, at 1080×1920 when the aspect
  ratio was 9:16, otherwise 1080p. All the project's overlays, captions and media were rendered at
  the right source times.
- **Overlays:** the same export with a transparent background (alpha WebM) for use in another editor.
- **Stream & Download YouTube MP4** (YouTube source): the local server fetched **only the selected
  sections** from YouTube, cropped/scaled them (9:16 → 1080×1920, 1:1 → 1080×1080, 16:9 → padded
  1920×1080, 30fps) and joined them into one MP4 for download.
- **Copy Social Caption:** copied the reel title and the generated caption to the clipboard.
- The main **Export** dialog also exported the open reel when the editor was in reel mode.

---

## 2. Data model

```ts
type ReelPillar = 'sermon' | 'testimony' | 'worship' | 'prayer';
type ReelBeatRole = 'hook' | 'build' | 'climax' | 'atmosphere' | 'high-point' | 'declaration';

interface ReelSegment {
  id: string;
  role: ReelBeatRole;
  sourceStart: number;            // seconds in the source; segments may be out of order
  sourceEnd: number;
  startWord?: number;             // word indices into the transcript
  endWord?: number;
  quoteText: string;
  contextBridgeOverlay?: string;  // 4–8 word on-screen text
  transitionIn?: { type: SegmentTransitionType; durationSec: number };
  audioTransitionIn?: { type: AudioTransitionType; durationSec: number };
  reason?: string;                // why this beat was picked
}

interface ReelDraft {
  id: string;
  title: string;
  pillar: ReelPillar;
  caption: string;                // social caption
  ctaOverlay?: string;            // end-card pill text
  showCta?: boolean;
  showContextBridge?: boolean;
  youtubeSourceUrl?: string;
  segments: ReelSegment[];
  totalDurationSec: number;
  createdAt: number;
}

// Saved copy that lives in the Media Library / timeline tabs
interface SubprojectDef {
  id: string;                     // `sub-${reel.id}`
  name: string;
  durationSec: number;
  reelDraftId: string;
  segments: ReelSegment[];
  title?: string; caption?: string; ctaOverlay?: string;
  showCta?: boolean; showContextBridge?: boolean;
  updatedAt: number;
}

interface WordToken { index: number; text: string; clean: string; start: number; end: number }
```

The project stored `reelDrafts: ReelDraft[]` and `subprojects: SubprojectDef[]`. The store had
`saveReelDraft`, `deleteReelDraft`, `setReelDrafts`, `saveReelsAsSubprojects`, `setActiveReelId`,
`setEditorMode('sermon' | 'reel')` (reel mode switched the preview to 9:16), `openSubprojectTab`.

---

## 3. How generation worked

### AI curator (`source/reelCurator.ts`, `buildReelCuratorPrompt`)
- Input: the transcript window formatted as `[MM:SS] wordIndex:word`, plus pillar, max length,
  reorder flag, message title and speaker name.
- The system prompt ("Church Content Matrix v4.0") asked for **2 options** and set these rules:
  1. Follow the pillar's beat flow (table above).
  2. Beat 1 uses a proven hook type: *Inversion* (subvert a belief), *Meeting people in pain*,
     *Curiosity gap*, or *In-medias-res cold open*.
  3. No fluff: cut greetings, filler, coughs, "let's read together". Stay under the max; aim for
     28–65s of dense signal.
  4. Reorder on: never open with greetings; if the sharpest thesis/question/climax is mid or late,
     pull it to beat 1. Reorder off: keep order, just trim throat-clearing.
  5. Context bridge text (4–8 words) on beat 1 and on any beat moved out of order.
  6. End right on the insight/climax (or a loop setup) so viewers rewatch or go to the full sermon;
     don't select spoken "like and subscribe".
  7. Grounded timestamps only: return exact word indices, never invent words.
  - Includes a short worked example (inversion + cold open, ~34s).
- Output JSON (validated with zod, `ReelCuratorResponseSchema`):
  ```json
  {"options":[{"title":"…","caption":"…","ctaOverlay":"…",
    "segments":[{"role":"hook","startWord":120,"endWord":145,"quoteText":"…",
                 "contextBridgeOverlay":"…","reason":"…"}]}]}
  ```
- After the AI replied, word indices were clamped to the window, turned into times
  (`word.start` → `word.end + 0.15s`), beats shorter than 0.8s were dropped, and the total was capped
  at the max length (the last beat was trimmed if at least 3s of room remained).
- Requests went through a rate limiter (project RPM setting, default 10).

### Offline curator (`curateReelsDeterministic`)
1. Split the words into sentence units at `.`/`!`/`?`, pauses over 1.1s, or long runs
   (26+ words at a comma/pause, hard stop at 36).
2. Score each unit:
   - **hook score:** base 1; +3 for a question, +1.5 for `!`, +2.2 for power words (never, always,
     secret, truth, stop, wait, listen, why, how, imagine, miracle, breakthrough, promise, purpose,
     destiny, remember, "hear me", must…), +1.8 for 6–24 words, −1.2 for under 4 words;
   - **climax score:** hook score, +2.5 if in the later 45% of the range, +1.4 for faith words
     (God, Jesus, Lord, grace, faith, glory, amen, power, victory).
3. Merge fragments under 2.5s into a neighbour (merged unit up to 18s).
4. Build a reel: hook (best hook score if reordering, else the first unit) → up to 5 build units in
   order → the best climax unit that still fits. Roles adapt to the pillar (worship = atmosphere /
   high point, prayer = declaration).
5. Return two options when reordering ("Hook-First Cut" and "Core Sequence"), else one.
6. Context bridge text was added automatically when the hook was moved ("{title} — Listen closely:")
   or a beat started mid-thought with and/but/so/because… ("Context · {title}").
7. Default CTA per pillar, e.g. sermon "Watch the full sermon on YouTube", prayer "Type AMEN and
   watch the full service". Caption = first 120 chars of the hook + "Watch the full message … via
   the link in bio."

After generating, every beat after the first got a default 0.3s crossfade.

---

## 4. Playback and export internals (`source/reelExporter.ts`)

- `buildReelTimelineMap(segments)` → each beat's start/end on the reel timeline and the total.
- `reelTimeToSourceTime(reelSec, segments)` → source time, active beat and time into it. Preview,
  timeline and export all used this to show the right source frame for a reel time.
- `spliceOrderedSegmentsFromPcm(...)` → builds the reel's audio from the source audio in beat order,
  applying each beat's audio transition at the joins (default 120ms equal-power crossfade, capped at
  45% of either beat) and a 1s cosine fade-out at the end.
- `renderReelFrame(...)` draws one frame:
  - the video transition between beats (rendering the outgoing and incoming source frames);
  - the source project's full frame (video, captions, overlays);
  - the **context bridge banner**: dark rounded box with a brand-colour outline near the top, shown
    for the first 3.6s of a beat (0.35s fade in, 0.5s fade out);
  - the **CTA pill**: brand-colour pill near the bottom for the last 3.5s (only if the reel is
    over 4s).
- `exportReelVideo(...)` renders every frame at 30fps and muxes MP4 (mp4-muxer, WebCodecs H.264 +
  AAC 48kHz stereo) or falls back to WebM; transparent mode gives alpha WebM. It also prepared Auto
  Human masks and speaker cut-outs per frame.

---

## 5. YouTube endpoints (local server, `source/localStudioPlugin.ts`)

- `POST /api/youtube/transcript` `{url}` → `{videoId, title, channel, durationSec, words, lines}`.
  - Validates the URL (youtube.com, youtu.be, /live/, /shorts/; rejects look-alike hosts).
  - Fast path: YouTube's player API (Android/iOS clients) for caption tracks, json3 auto-captions
    parsed into word tokens (rolling auto-caption echo words removed). Fallback: `yt-dlp` metadata
    and subtitles.
- `POST /api/youtube/assemble-reel` `{url, aspectRatio, title, segments:[{start,end}]}`
  - 1–15 segments, total at most 4 minutes.
  - `yt-dlp -g` resolves direct stream URLs once; `ffmpeg` seeks each section by byte range
    (`-ss` before `-i`), scales/crops to the target size, then concatenates. Falls back to per-clip
    `yt-dlp` downloads if needed. Output saved under the data folder's `reels/`.
- `GET /api/youtube/reel-file/:name` serves the finished MP4.
- Needs `yt-dlp` and `ffmpeg` binaries (bundled/resolved by the app).

---

## 6. Known gaps (what the new app should do better)

The user's own research spec, `Downloads\SKILL (1).md` ("sermon-reels"), should be the main spec
for the new app. Compared with it, the old Reels tab:
- did **not classify clips by type** (punchline, reframe, confrontation, exposition, declaration,
  illustration story);
- did **not score clips** on the spec's 8 dimensions or apply its quality gates;
- had **no rejection rules** beyond "no greetings" (dated references, altar calls and lines that need
  earlier context were not filtered);
- capped every reel at **90s**, so no extended story tier (90–180s) or series;
- **reordered** beats freely, while the spec prefers hook-first cuts that land on the last word and
  story beats (hook, before, build, turn, after, landing);
- placed bridge/CTA text without the spec's **1080×1920 caption safe zones**;
- the offline curator is keyword-based and fairly crude; the AI path was never tuned against real
  results.

Things worth keeping:
- word-index grounding (the AI returns word numbers, never invented text or times);
- the offline fallback so the app works without a key;
- YouTube transcript extraction without downloading, and section-only streaming for export;
- per-beat video and audio transitions, context bridge text and end-card CTA;
- the beat storyboard (reorder, trim, delete) and the clean reel timeline mapping.

---

## 7. Files in `source/`

| File | What it is |
|---|---|
| `ReelsTab.tsx` | The whole Reels panel UI (React + Tailwind) |
| `reelCurator.ts` | AI prompt, offline curator, AI result clean-up |
| `reelsEngine.test.ts.txt` | Tests for the curator (renamed so this app's test runner skips it) |
| `reelExporter.ts` | Reel timeline mapping, audio splicing, frame rendering, MP4/WebM export |
| `schemas.ts` | zod schemas, including `ReelCuratorResponseSchema` |
| `subprojects.ts` | Subproject helpers (reel saved as a timeline clip) |
| `localStudioPlugin.ts` | Local server, including the YouTube transcript and section-streaming endpoints |

These files import other Sermon Cutter modules (renderer, transitions, audio engine, store, LLM
providers), so they are a reference, not a drop-in package.
