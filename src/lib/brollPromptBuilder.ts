import type { BrollPayload } from '../types/project';

/**
 * Builds the prompt a user pastes into any AI chat (ChatGPT, Gemini, Claude…) to plan B-roll for
 * one stretch of a sermon: what to search for in stock / GIF / archive libraries, and detailed
 * image prompts plus image-to-video (animation) prompts that keep characters and places
 * consistent from shot to shot.
 */

export interface BrollVisualStyle {
  id: string;
  label: string;
  /** How the style is described to the AI (and repeated in every prompt it writes). */
  description: string;
}

export const BROLL_VISUAL_STYLES: BrollVisualStyle[] = [
  {
    id: 'auto',
    label: 'Let the AI choose',
    description:
      'Choose the one style that best serves this story and its emotion, say which you chose and why, then use it for every shot.',
  },
  {
    id: 'photoreal',
    label: 'Realistic photo',
    description:
      'Photorealistic, like real documentary photography: natural skin texture, real-world lighting, shot on a full-frame camera with a 35mm or 50mm lens, shallow depth of field, no stylisation.',
  },
  {
    id: 'cinematic',
    label: 'Cinematic film',
    description:
      'Cinematic live-action film still: anamorphic widescreen feel, motivated dramatic lighting, rich colour grade, subtle film grain, the look of a feature film.',
  },
  {
    id: 'animated-3d',
    label: '3D animated film',
    description:
      'Stylised 3D animated feature look: appealing characters with soft, expressive faces, warm global illumination, clean shapes, family-friendly.',
  },
  {
    id: 'cartoon-2d',
    label: '2D cartoon',
    description:
      'Hand-drawn 2D cartoon: bold clean outlines, flat colour with simple shading, expressive poses, simple readable backgrounds.',
  },
  {
    id: 'illustrated',
    label: 'Painted illustration',
    description:
      'Rich painted storybook illustration: visible brush texture, painterly light, warm muted palette, like a classic illustrated Bible.',
  },
  {
    id: 'watercolor',
    label: 'Watercolour',
    description: 'Soft watercolour painting: loose washes, paper texture, gentle edges, calm and reflective mood.',
  },
  {
    id: 'claymation',
    label: 'Clay / stop-motion',
    description:
      'Handmade clay stop-motion look: sculpted characters with fingerprint texture, miniature sets, soft studio lighting.',
  },
  {
    id: 'silhouette',
    label: 'Silhouette & light',
    description:
      'Minimal silhouettes against glowing skies and strong backlight: faces never shown in detail, symbolic and reverent.',
  },
];

export interface BrollPromptInput {
  data: BrollPayload;
  /** Timeline seconds */
  start: number;
  end: number;
  /** The words the preacher says over this stretch */
  spokenText: string;
  /** e.g. '16:9' */
  aspectRatio: string;
  styleId: string;
  /** Free text the user typed to refine the style (optional) */
  styleNotes?: string;
  sermonTitle?: string;
}

const STORY_TYPE_HINT: Record<BrollPayload['storyType'], string> = {
  personal:
    'a personal story the preacher lived through. Make it feel real and specific to them; infer the setting (country, city, era, culture) from clues in the transcript.',
  imagined:
    'an imagined or hypothetical scenario the preacher paints for the congregation. It can be more symbolic, but must still be concrete enough to film.',
  'bible-retelling':
    'a retelling of a Bible story. Keep it historically grounded (ancient Near Eastern setting, clothing, architecture and landscape of the time), reverent, and never show the face of God; show God’s presence through light, wind, fire or cloud instead.',
  analogy:
    'an analogy or illustration used to explain an idea. Visualise the comparison clearly so the viewer “gets it” without words.',
};

function fmt(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** About one shot per 4–6 seconds (what image-to-video models produce per clip), 2–14 shots. */
export function suggestedShotCount(durationSec: number): number {
  return Math.max(2, Math.min(14, Math.round(durationSec / 5)));
}

export function buildBrollPrompt(input: BrollPromptInput): string {
  const { data, start, end, aspectRatio } = input;
  const duration = Math.max(1, end - start);
  const shots = suggestedShotCount(duration);
  const style = BROLL_VISUAL_STYLES.find((s) => s.id === input.styleId) ?? BROLL_VISUAL_STYLES[0];
  const spoken = input.spokenText.trim();
  const spokenClip = spoken.length > 4000 ? `${spoken.slice(0, 4000)}…` : spoken;
  const beats = data.shots.length
    ? data.shots
        .map((b, i) => `  ${i + 1}. ${fmt(b.start - start)}–${fmt(b.end - start)} of the clip: ${b.summary}`)
        .join('\n')
    : '';

  return `You are a film director, cinematographer and AI-video prompt engineer making B-roll for a church sermon video. B-roll plays over the preacher's voice to help the congregation SEE the story as it is told. Your job is to plan it so it moves people: wonder, empathy, conviction, hope.

=== THE STORY ===
Sermon: ${input.sermonTitle?.trim() || '(untitled)'}
Length to cover: ${Math.round(duration)} seconds (${fmt(start)}–${fmt(end)} in the sermon)
Frame: ${aspectRatio} (compose every shot for this shape)
Kind of story: ${STORY_TYPE_HINT[data.storyType]}
What it is about: ${data.summary}
${data.storyline ? `Storyline: ${data.storyline}\n` : ''}${beats ? `Beats the story already breaks into:\n${beats}\n` : ''}${data.replacesScripturePause ? 'Note: the preacher pauses a scripture reading to tell this story; the B-roll should carry the moment and hand back to the scripture.\n' : ''}
What the preacher says over this stretch (word for word):
"""
${spokenClip || '(no transcript for this stretch)'}
"""

=== VISUAL STYLE ===
${style.label}: ${style.description}${input.styleNotes?.trim() ? `\nExtra direction from the editor: ${input.styleNotes.trim()}` : ''}
Use this exact style wording at the start of EVERY image prompt so all shots match.

=== HOW TO TELL IT WITH THE CAMERA ===
Plan about ${shots} shots (each 4–6 seconds) that together run ${Math.round(duration)} seconds and follow the words in order, so each picture lands as the preacher says the matching line.
Use shot sizes and angles on purpose, as a storyteller:
- Extreme wide / establishing: where and when we are; a person small in a big world (loneliness, awe, God's bigness).
- Wide: the whole action and who is in it.
- Medium: body language and relationships between people.
- Close-up: emotion in a face; the turning point of the story.
- Extreme close-up / insert: one telling detail (hands, eyes, a coin, a tear, a door handle) that says more than words.
- Low angle: strength, authority, hope rising. High angle: smallness, vulnerability, being watched over. Eye level: honesty, "this could be you". Over-the-shoulder: we stand with someone. Point of view: we become them. Bird's-eye: God's perspective, order, destiny.
- Movement: slow push-in = growing realisation or intensity; pull-out = isolation or revealing the bigger picture; tracking alongside = journey; handheld = urgency or chaos; static = stillness, reverence; tilt up = hope, heaven, revelation.
- Light and colour: let them carry the emotional arc (e.g. cold and dim in the struggle, warm and golden at the breakthrough).
Build an arc: establish → tension or need → turning point → resolution or meaning. Vary shot sizes (never three wides or three close-ups in a row) and include at least one detail insert and one emotional close-up.

=== CONTINUITY (work around AI image/video model limits) ===
AI models forget people and places between generations, so:
1. First write a CONTINUITY BIBLE: every recurring character (age, build, skin tone, face, hair, exact clothing with colours, any prop they carry), every location (place, era, time of day, weather, key landmarks), the colour palette and the lens/look. Keep the setting culturally accurate to the story.
2. Paste the relevant character and location descriptions WORD FOR WORD into every image prompt that shows them. Never re-describe them differently.
3. Start with a character reference image prompt (each main character, neutral pose, full body, plain background) the editor can generate first and then use as an image reference for every later shot.
4. Keep it to at most two characters per shot, one clear action per shot, no readable text or signs, no crowds of detailed faces, hands kept simple and visible, and avoid anything that needs exact logos or real public figures.
5. Animation prompts describe MOTION ONLY (camera move, what moves in the scene, ambient motion like wind, dust, light flicker); keep motion gentle and physically plausible so faces don't morph, no one new enters the frame, and the shot ends close to how the next shot begins (match cuts on action, eyeline or shape).
6. Keep the same time of day and weather across a scene unless the story moves on, and say so when it does.

=== WHAT TO GIVE ME ===
Reply in these sections, in this order:

1. EMOTIONAL CORE: one sentence on what the viewer should feel, and the single image that sums up the story.

2. SHOT LIST: a table with: shot number, time range in the clip, the words being said at that moment, shot size, camera angle, camera movement, what we see, and why this shot (the feeling it creates).

3. FIND IT (stock, GIF and archive search): for each shot give
   - 3–5 stock video search phrases (for sites like Pexels, Pixabay, Storyblocks, Artgrid, Shutterstock, Pond5), from specific to broad,
   - 2 GIF search phrases (GIPHY, Tenor) where a GIF could work,
   - 1–2 archive search phrases (Internet Archive, Wikimedia Commons, public-domain Bible art) where they fit,
   - what to avoid in results (wrong era, wrong culture, watermarks, cheesy stock poses).
   Then add a short note on licences: prefer footage that is free for commercial use or properly licensed.

4. CONTINUITY BIBLE: as described above.

5. CHARACTER REFERENCE PROMPTS: one image prompt per main character.

6. IMAGE PROMPTS: one per shot, each a single self-contained paragraph of at least 80 words, in this order: style wording, shot size and angle, subject (with the character bible text pasted in), action and expression, setting (with the location text pasted in), lighting and time of day, colour palette, lens and depth of field, mood, then "Aspect ratio ${aspectRatio}". Follow each with a short NEGATIVE line (things to avoid: text, watermarks, extra limbs, distorted hands or faces, modern objects in period scenes, and so on).

7. ANIMATION PROMPTS: one per shot for image-to-video tools (Runway, Kling, Luma, Pika, Veo, Sora and similar): the camera move with speed, the subject motion, the ambient motion, the clip length in seconds, and how the shot should end to cut into the next one.

8. EDIT NOTES: suggested order, where to hold longer, and transitions between shots (straight cut, crossfade, match cut).

Be specific and visual; never vague words like "beautiful scene". Write the prompts so they can be copied straight into the tools.`;
}
