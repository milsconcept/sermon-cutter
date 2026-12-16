# Sermon Cutter

Turn sermon audio and video into edited videos: word-by-word transcripts, automatic scripture cards
timed to when each verse is read, titles, punchlines, B-roll suggestions, captions, effects, and MP4 or
audio-only export. Runs in the browser (Vite + React) or as a Windows desktop app (Electron).

**New here? Read the step-by-step [User Guide](USER_GUIDE.md).**

## Getting started (for developers)

Requires [Node.js](https://nodejs.org) 20 or newer.

```sh
npm install        # install dependencies
npm run dev        # run in the browser at http://localhost:5175
npm test           # run the tests
npm run dist:win   # build the Windows installer into release/
```

Your projects, media, Bible versions and API keys are stored locally in `.sermoncutter-data/` and are
never committed.

## License

Released under the [MIT License](LICENSE). Copyright (c) 2026 Tobi Emmanuel Orisakiya.

You may use, change, share and sell this software, as long as you keep the copyright notice and the
license text in your copies.

### Third-party software

Sermon Cutter uses open-source libraries under their own licenses (see each package in `node_modules`).
Notably, MP3 export uses [@breezystack/lamejs](https://www.npmjs.com/package/@breezystack/lamejs), which is licensed under the
LGPL-3.0; it is used unmodified as a separate library. The bundled King James Version text is in the
public domain.
