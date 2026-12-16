# How to use Sermon Cutter

A step-by-step guide from a raw sermon recording to a finished video.

---

## Before you start (one time only)

1. **Install the app.** Run `Sermon-Cutter-Setup-0.1.0.exe` and follow the installer.
   Windows may show "Windows protected your PC" because the installer isn't signed yet: click
   **More info → Run anyway**.
2. **Get the keys you need.** They're optional, but they unlock the smart features:
   - **Deepgram** turns speech into a word-by-word transcript. Create a free account at
     [deepgram.com](https://deepgram.com) and copy an API key.
   - **Google Gemini** (free tier available at [aistudio.google.com](https://aistudio.google.com)) or
     **Anthropic Claude** handles AI analysis and the Chat assistant.
3. **Enter the keys.** Click **Settings** in the top bar and paste them:
   - Under **Deepgram API Key**: your Deepgram key. It is saved for all projects.
   - Under **Default Provider**: choose Gemini or Claude, then paste that key.
   - If you use the free Gemini tier, leave **Free-Tier Safe Windowing** turned on.

   Keys are stored only on your computer.

---

## Step 1: Create a project

1. Click **New project** (the **+** next to the project name at the top).
2. Click the pencil icon (**Edit project details and backdrop**) to give it a title, the speaker's
   name and other details. These fill in the Title and Now Ministering cards.
3. Use the project dropdown at the top to switch between projects later.

Everything saves automatically as you work. There is no Save button.

## Step 2: Bring in your sermon

1. Open the **Media** tab on the left.
2. Click **Import** and choose your files. You can pick:
   - sermon video or audio: MP4, MOV, MKV, WebM, MP3, WAV or M4A
   - images
   - an existing transcript: SRT, VTT or TXT
3. Leave **Auto-place** ticked so the sermon drops onto the timeline automatically.

## Step 3: Get the transcript

- **With Deepgram:** on the sermon in the Media tab, click **Transcribe** and wait until it shows
  **Transcribed ✓**.
- **Already have an SRT/VTT?** Import it in Step 2 instead.

The words appear in the **Transcript** tab:
- Click any timestamp to jump the video there.
- Use **Search transcript** to find a phrase.
- Keep **Follow** ticked to scroll along with playback.

## Step 4: Analyze the sermon

Click **Analyze** in the top bar.

1. **Run Offline Scan** (free, no key needed). It finds:
   - Bible references, timed to when each verse is actually read
   - quoted verses that weren't named
   - dates and announcements
   - a suggested start and end
2. **Auto-Fill Title & Now Ministering** adds the opening cards.
3. **Run AI Passes** (needs a Gemini or Claude key). Tick what you want:
   - **Scriptures**: allusions and misquotes
   - **Punchlines**: quotable lines
   - **Stories & B-Roll**: where to add footage
   - **Dated References**
   - **Points Checklists**: "5 ways to…" lists
   - **Start & End Finder**

   The dialog shows an estimate of the requests and time before you start. **Cancel** keeps
   whatever was already done.

You can run Analyze again at any time. Clips you added by hand are kept.

## Step 5: Review what was found

Open the **Review** tab on the right. Every suggestion is listed there.
- Click **Accept clip** or **Reject clip** for each one, or use **Accept High Confidence** /
  **Accept High/Med** to accept many at once.
- Click an item to jump to it and edit its details in the **View** tab.

> Scripture cards only appear while a verse is being read. If the speaker names a verse but
> moves on without reading it, it's hidden automatically.

## Step 6: Trim and tidy the sermon

All of this happens in the **Timeline** at the bottom:

- **Set where the video starts and ends:** move the playhead and press **I** (In point) and **O**
  (Out point), or use the buttons on the timeline toolbar.
- **Remove parts:**
  - **Review Cuts** goes through suggested cuts one by one.
  - **Toggle Cut Area Brush** lets you paint over a section to cut it.
- **Split a clip:** press **S** at the playhead.
- **Compare the edit with the full recording:** switch between **With Cuts** and **Original**.
- **Zoom:** use the mouse wheel over the timeline, the zoom slider, or **Center timeline on
  playhead**.
- **Undo / Redo:** the arrows at the top left, or **Ctrl+Z**.
- **See every shortcut:** press **?** (Keyboard shortcuts).

## Step 7: Add captions, graphics and effects

- **Captions:**
  1. Click **Auto-generate word-synced Captions** on the timeline toolbar.
  2. In the **Captions** tab on the right, change the style or turn them on/off.
- **Elements** (left): drag text, titles, shapes and other graphics onto a track.
- **Transitions** (left): drag a transition between two clips.
- **Effects** (left): drag an effect onto a clip, then adjust it in the inspector.
- **B-roll footage:**
  1. Double-click a B-roll clip (or click **Get AI prompt for footage** in the inspector).
  2. Copy the prompt into any AI chat. It gives you stock-footage search terms, plus prompts to
     generate images and animate them.
  3. Use **Replace**, **Use from Media Library** or **Remove footage** to set the clip.
- **Picture size:** choose 16:9, 9:16 (vertical), 1:1, 4:3 or a custom size above the preview.
- **Look and feel:** in **Settings**, choose the theme, fonts and the backdrop behind everything.
- **Chat:** the **Chat** tab on the right lets you ask the AI to find, cut or edit things, e.g.
  "find the part about Lazarus".

## Step 8: Export

Click **Export** in the top bar.

- **Overall speed:** speed the whole video up or slow it down. Voices keep their normal pitch.
- **Main Video Export:**
  1. Pick a resolution (including **Vertical 9:16**), frame rate and quality.
  2. The size estimate updates as you change them.
  3. Click **Export MP4**.
- **Audio Only Export:** MP3, M4A or WAV of the edited sermon, with a quality choice.
- **Transparent Background Export:** exports the overlays (scriptures, titles, punchlines…)
  without the video, for use in another editor. Choose true transparency (WebM) or green screen.
- **Data & Caption Exports:**
  - **Edited Retimed SRT** (captions)
  - **Scriptures CSV**, **Punchlines CSV**, **Cut List CSV** and **B-Roll Shot List CSV**
  - **Project JSON**

Exports follow your In/Out points, cuts and effects.

---

## Tips and troubleshooting

- **"Add your Deepgram API key in Settings":** paste a Deepgram key under Settings first.
- **AI passes are slow or fail on the free tier:** keep **Free-Tier Safe Windowing** on, or lower
  **Requests Per Minute** in Settings.
- **A media file shows as missing:** right-click it in the Media tab and choose **Relink missing
  file…**, then pick the original file. Your edits are kept.
- **Changed the transcript or cuts?** Run **Analyze** again so the cards line up with the new
  edit.
- **Free up space:** the app keeps its own copy of every file you import.
  1. In an old project, right-click each large file in the **Media** tab and choose **Remove from
     Library**. This deletes the app's copy; your original file is never touched.
  2. Then delete the project with the trash icon next to the project name. Deleting the project
     alone doesn't remove its media yet.
