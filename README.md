# Video Splitter

A native **macOS** app (SwiftUI + AVFoundation + FFmpeg) and zero-dependency web application for splitting large video and audio files (any length, including 3+ hour recordings) into sequentially numbered, named clips while preserving the original format. Run it as a native Mac app (`Video Splitter.app`), locally in your browser, or hosted on **Google Cloud Run** to share a link with friends.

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
- **Google Cloud Run mode (optional)**: Automatically activates on Cloud Run (or with `CLOUD_MODE=1`) while keeping local desktop mode completely intact:
  - **Multi-GB web uploads**: Drag-and-drop or browse to upload with live progress, speed, and cancel support—uses direct-to-Google Cloud Storage resumable uploads when `GCS_BUCKET` is configured, or 8 MB chunked uploads automatically as a fallback.
  - **One-click downloads**: Download individual split clips or click **Download All (.zip)** for a fast, zero-recompression streaming ZIP archive.
  - **Shared passphrase protection**: Optional `ACCESS_PASSPHRASE` gates the app behind a login dialog with signed `HttpOnly` session cookies and rate limiting.
  - **Session isolation & auto-cleanup**: Restricts cloud file access strictly to uploaded session directories and automatically deletes expired sessions/caches after `SESSION_TTL_HOURS` (default `6` hours) plus a 1-day GCS bucket lifecycle rule.

## Requirements

- **Native macOS app**: macOS 14+, **FFmpeg & FFprobe** (`brew install ffmpeg`), and Xcode (for building from source)
- **Local web app**: **Node.js** (v18+) and **FFmpeg & FFprobe** (e.g. `brew install ffmpeg`)
- **Google Cloud Run**: [Google Cloud CLI (`gcloud`)](https://cloud.google.com/sdk/docs/install) and a Google Cloud project with billing enabled

## Native macOS App (`Video Splitter.app`)

The native macOS app lives in `macos/` and uses **SwiftUI**, **AVFoundation (`AVPlayer`)** for hardware-accelerated playback (with automatic FFmpeg keyframe preview fallback for `.mkv`/`.avi`/`.webm`), native Finder panels, drag-and-drop media loading, native macOS menus, and 100% compatible Settings JSON import/export with the web app.

### Build & Run
```bash
./build-macos-app.sh
open "Video Splitter.app"
```
You can also drag `Video Splitter.app` into `/Applications` and drop video or audio files directly onto the app icon or window.

### Native Menu Shortcuts
- `⌘O` — Open Media…
- `⇧⌘I` / `⇧⌘S` — Import / Export Settings JSON…
- `⇧⌘E` — Split Media

## How to Run Locally (Web Mode)

### Option 1: Double-click launcher (macOS Finder)
Double-click `Start Video Splitter.command`. It starts the local server and automatically opens `http://127.0.0.1:3847` in your browser.

### Option 2: Terminal
```bash
npm start
```
Then open [http://127.0.0.1:3847](http://127.0.0.1:3847).

To preview **Cloud Mode** locally (with upload/download UI and passphrase gate):
```bash
CLOUD_MODE=1 ACCESS_PASSPHRASE=my-secret npm start
```
Then open [http://127.0.0.1:8080](http://127.0.0.1:8080).

## How to Host on Google Cloud Run

Run the included deployment script to enable the required APIs, create a Cloud Storage bucket (with CORS for direct multi-GB uploads and a 1-day auto-delete lifecycle policy), and deploy the container via Cloud Build (no local Docker needed):

```bash
gcloud auth login
./deploy-cloudrun.sh
```

The script prompts for your Google Cloud Project ID and a shared passphrase for your friends, then prints the live `https://...run.app` link. You can also pass overrides via environment variables:

```bash
PROJECT_ID=my-gcp-project REGION=us-central1 ACCESS_PASSPHRASE=my-friends-pass ./deploy-cloudrun.sh
```

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `CLOUD_MODE` | Auto (`1` on Cloud Run, `0` locally) | Set to `1` to enable web upload/download mode and session isolation |
| `PORT` | `3847` (local) / `8080` (cloud) | HTTP port |
| `HOST` | `127.0.0.1` (local) / `0.0.0.0` (cloud) | Bind address |
| `ACCESS_PASSPHRASE` | *(unset)* | Shared passphrase required to unlock the app when set |
| `SESSION_SECRET` | Derived from passphrase | Optional secret for signing session cookies |
| `GCS_BUCKET` | *(unset)* | Cloud Storage bucket name for direct resumable uploads |
| `CLOUD_WORK_DIR` | `/tmp/video-splitter` (cloud) | Working directory for uploaded media & split clips (mounted to `/mnt/gcs` on Cloud Run) |
| `SESSION_TTL_HOURS` | `6` | Hours before temporary cloud uploads, caches, and outputs are auto-deleted |
| `MAX_UPLOAD_MB` | `15360` (15 GB) | Maximum allowed upload file size in MB |

### Budget Kill Switch (`cloud-kill-switch/`)
To cap Google Cloud costs automatically, `cloud-kill-switch/` contains a Gen 2 Cloud Function (`stopBilling`) triggered by a Google Cloud Billing Budget Pub/Sub topic. When actual monthly spend reaches the budget threshold, it automatically:
1. Revokes public access on the Cloud Run service (`video-splitter`).
2. Unlinks billing from the project to stop all billable resources.

If the kill switch ever triggers and you want to turn the app back on later:
```bash
gcloud billing projects link <PROJECT_ID> --billing-account=<BILLING_ACCOUNT_ID>
gcloud run services add-iam-policy-binding video-splitter --project=<PROJECT_ID> --region=us-central1 --member=allUsers --role=roles/run.invoker
```

## Keyboard Shortcuts

- `Space` — Play / Pause
- `S` — Add splice point at current playhead
- `[` / `]` — Jump to previous / next splice point
- `←` / `→` — Step backward / forward 1 second (`Shift` for 5 seconds)
- `,` / `.` — Step backward / forward 1 frame

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
