# Video Splitter

A zero-dependency local web application for splitting large video and audio files (any length, including 3+ hour recordings) into sequentially numbered, named clips while preserving the original format.

## Features

- **Video & Audio support**:
  - **Large videos (3+ hours)**: Streams video locally via HTTP `206` Range requests (no memory bloat), extracts an interactive thumbnail filmstrip across the full duration using parallel keyframe seeking, and renders a synchronized audio waveform strip right in the timeline.
  - **Audio-only mode**: Load `.mp3`, `.wav`, `.m4a`, `.flac`, `.aac`, `.ogg`, `.opus`, `.aiff`, or `.wma` files to automatically switch to a large interactive audio visualization stage (full-width scrubbable waveform overview with segment shading, splice lines, and a live Web Audio spectrum visualizer) plus an expanded zoomable **Audio Timeline**.
- **Native source & output pickers**: Browse for any source video or audio file and choose an output folder using native macOS dialogs (or paste paths directly). Output automatically defaults to `<source-folder>/output`.
- **Track list & naming conventions**:
  - Paste a multi-line track list (optionally strips leading numbers/bullets, and detects timestamps like `00:14:20 Track Name` for one-click splice import).
  - Customize prefix, separator/pattern (`01-prefix-trackname`, `01_prefix_trackname`, `01 - prefix - trackname`, `prefix-01-trackname`, or custom `{num}`/`{prefix}`/`{track}` template), zero-padding, and space handling.
  - Sequential numbering is maintained automatically (`01`, `02`, `03`…).
- **Interactive timeline & splice tools**:
  - Scrub across thumbnails and the audio waveform, zoom in (`1x`–`20x`) for precision, click **Splice Here** (`S`), jump between cuts with **Prev** / **Next** splice buttons (`[` / `]`), drag splice markers to fine-tune, or double-click a marker to remove it.
  - **Resizable workspace panels**: Drag the dividers between the preview stage, sidebar, timeline, and segments list to fit any monitor size (double-click any divider to reset; sizes are saved automatically).
  - Quick `-15s` / `-5s` / `+5s` / `+15s` transport skip buttons and `0.5x`–`4x` playback speed control.
  - **Shift all splices** forward or backward by any number of seconds.
  - **Ignore first / last segment** checkboxes to trim off pre-roll or trailing media without shifting your track numbering.
  - Confirmation prompt before clearing all splice points.
- **Export & Settings JSON**:
  - **Export / Import Settings JSON**: Save your entire session (source file, output folder, naming convention, track list, inline overrides, splice points, ignore/export options, and timeline zoom/shift) as a `.json` file and reload it anytime.
  - **Export or copy timecodes & track list** in `HH:MM:SS Track Name` format (compatible with YouTube chapters and re-importing back into Video Splitter).
- **Preserves original format**: Uses `ffmpeg -c copy` (lossless stream copy) by default to split in seconds while keeping the exact original codecs and container extension. Optional frame-accurate re-encode mode is also available, and existing files are protected from accidental overwrite by default.

## Requirements

- **Node.js** (v18+)
- **FFmpeg & FFprobe** (e.g. `brew install ffmpeg`)

## How to Run

### Option 1: Double-click launcher (macOS Finder)
Double-click `Start Video Splitter.command`. It starts the local server and automatically opens `http://127.0.0.1:3847` in your browser.

### Option 2: Terminal
```bash
npm start
```
Then open [http://127.0.0.1:3847](http://127.0.0.1:3847).

## Keyboard Shortcuts

- `Space` — Play / Pause
- `S` — Add splice point at current playhead
- `[` / `]` — Jump to previous / next splice point
- `←` / `→` — Step backward / forward 1 second (`Shift` for 5 seconds)
- `,` / `.` — Step backward / forward 1 frame

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
