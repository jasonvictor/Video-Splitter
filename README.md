# Video Splitter

A local macOS/desktop web application for splitting large video files (any length, including 3+ hour recordings) into sequentially numbered, named clips while preserving the original video format.

## Features

- **Handles huge videos (3+ hours)**: Streams video locally via HTTP Range requests (no memory bloat) and extracts an interactive thumbnail filmstrip across the full duration using fast keyframe seeking.
- **Native source & output pickers**: Browse for any source video file and choose an output folder using native macOS dialogs (or paste paths directly). Defaults to `./output`.
- **Track list & naming conventions**:
  - Paste a multi-line track list (automatically strips leading numbers/bullets if desired, and detects timestamps like `00:14:20 Track Name` for one-click splice import).
  - Customize prefix, separator/pattern (`01-prefix-trackname`, `01_prefix_trackname`, `01 - prefix - trackname`, `prefix-01-trackname`, or custom `{num}/{prefix}/{track}` template), zero-padding, and space handling.
  - Sequential numbering is maintained automatically (`01`, `02`, `03`…).
- **Interactive thumbnail timeline**:
  - Scrub across thumbnails of the entire video, zoom in (`1x`–`20x`) for precision, click **Splice Here** (`S`), drag splice markers to fine-tune, or double-click a marker to remove it.
- **Preserves original format**: Uses `ffmpeg -c copy` (lossless stream copy) by default to split in seconds while keeping the exact original codecs and container extension. Optional frame-accurate re-encode mode is also available.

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
- `←` / `→` — Step backward / forward 1 second (`Shift` for 5 seconds)
- `,` / `.` — Step backward / forward 1 frame
