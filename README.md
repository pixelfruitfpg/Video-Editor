# PixelFruitFPG Video Editor

A personal, locally-run video editor built for my YouTube workflow. Runs in the browser via a local Python server — no cloud, no accounts, just open and edit.

---

## Stack

| Layer | What it is |
|---|---|
| `server.py` | Python (Flask) — serves the app and runs Kokoro TTS locally |
| `index.html` | Single-page app, no bundler, no framework |
| `scripts/` | Plain JS files sharing one global scope, loaded in order |
| `styles.css` | All styling, including subtitle and watermark CSS variables |

---

## Running it

```bash
python server.py
```

Then open `http://localhost:5000` in Chrome or Edge (Firefox has weaker MediaRecorder support).

The pixel font for the watermark goes in `assets/fonts/pixel.ttf`.

---

## Scripts load order (must stay this order in index.html)

```
app.js       → els, state, constants, shared helpers, init()
video.js     → clip model, import, trim, split, mix, delete
timeline.js  → ruler, blocks, playhead, auto-scroll
playback.js  → drawFrame, play/pause loop, audio sync
watermark.js → drawOverlays() — called from drawFrame
subtitle.js  → text overlays, word colors, canvas renderer
tts.js       → Kokoro TTS generation, TTS lane
music.js     → music tracks, smart fit/loop logic
export.js    → MediaRecorder export
toolbar.js   → buttons, file import, keyboard shortcuts
```

---

## Keyboard shortcuts

| Key | Action |
|---|---|
| `Space` | Play / Pause |
| `Ctrl+B` | Split selected clip at playhead |
| `Ctrl+←` | Split at playhead, select the left portion |
| `J` | Step back 1 second |
| `K` | Pause |
| `L` | Play |
| `Ctrl+A` | Select all clips |
| `Delete / Backspace` | Delete selected clip, text, or music |

---

## Features

### Video
- Import any browser-supported video (mp4, webm, mov)
- Drag to reorder clips on the timeline
- Trim clip edges by dragging the handles
- Split at playhead (`Ctrl+B`)
- Split and select left portion (`Ctrl+←`) — then `Delete` to remove it
- Mix transition: 0.5s crossfade overlap between clips (Mix button applies to all cuts)
- End fade: last clip fades out over 0.5s automatically

### Text / Subtitles
- Add text at the playhead from the Settings panel
- Words fade in one by one (0.3s per word, 0.1s stagger)
- Whole text fades out over its last 0.5s
- Color individual words: type the word → pick color → Apply. Colors survive text edits.
- Default color applies to all uncolored words
- Glow matches the word color; sharp black shadow underneath
- Drag to move, drag handles to trim, snaps to clip/TTS edges

### TTS (Text-to-Speech)
- Powered by Kokoro running locally through `server.py`
- Generates speech for the selected text block
- Text block stretches to match audio length
- Playhead jumps to the start of the text so you can hear it immediately
- TTS clip appears on its own lane, can be moved independently
- "Delete text" keeps TTS on the lane; "Delete text + TTS" removes both

### Music
- **♫ Music** button in toolbar — picks any audio file
- **Smart fit logic:**
  - Music longer than video → trimmed to video length
  - Music shorter than video → looped, copies overlap by the fade-out duration so loops crossfade seamlessly
- Drag music blocks to reposition, trim handles on each end
- Volume fades out over the last 10s of each clip, max volume 35%

### Watermark
- Centered on the frame, every frame, including export
- White pixel font, screen-blend mode — picks up the video's colour underneath
- Hard black shadow via canvas `shadowOffsetX/Y` (not a copy of the text)
- Customise in `styles.css` via `--watermark-*` variables

### Export
- Records the canvas + mixed audio (video, music, TTS) via `MediaRecorder`
- Output: `.webm` (VP9+Opus where supported, VP8+Opus fallback)
- **Why it takes as long as the video:** `captureStream()` and `MediaRecorder` are real-time browser APIs — there is no way to go faster while keeping audio sync. The browser has to render and encode every frame at playback speed. This is a hard browser API constraint, not something that can be fixed in JS.
- Cancel button aborts without saving

---

## Styling subtitle appearance

All in `styles.css` on `:root`:

```css
--text-font: 700 56px "Segoe UI", system-ui, Arial, sans-serif;
--text-color: #ffffff;        /* default word color */
--text-x: 50%;                /* horizontal anchor */
--text-y: 82%;                /* vertical anchor */
--text-align: center;
--text-max-width: 80%;
--text-shadow-color: #000000;
--text-shadow-x: 2px;
--text-shadow-y: 2px;
```

## Styling the watermark

```css
--watermark-font: 700 32px "PixelWatermark";
--watermark-opacity: .82;
--watermark-shadow-sharp-x: 4px;
--watermark-shadow-sharp-y: 5px;
```
