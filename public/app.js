(() => {
  // Application state
  const state = {
    video: null, // { path, name, extension, hash, size, duration, width, height, fps, videoCodec, audioCodec, browserPlayable }
    currentTime: 0,
    splices: [], // sorted array of cut timestamps in seconds (strictly inside (0, duration))
    trackNames: [], // parsed from textarea
    manualTrackOverrides: {}, // index -> custom edited name
    detectedTimestamps: [], // [{ time, name }] when pasted tracklist includes timestamps
    thumbJob: null,
    thumbPollTimer: null,
    waveformPeaks: [],
    waveformPollTimer: null,
    splitJob: null,
    splitPollTimer: null,
    zoom: 1,
    isScrubbing: false,
    isAudioStageScrubbing: false,
    draggingSpliceIndex: -1,
    useFallbackFrames: false,
    frameDebounceTimer: null,
    outputDirManuallySet: false,
    audioCtx: null,
    analyser: null,
    spectrumRaf: null,
    mode: 'local',
    authRequired: false,
    authenticated: true,
    sessionTtlHours: 6,
    maxUploadBytes: 0,
    activeUpload: null,
  };

  const SEGMENT_COLORS = [
    'rgba(91, 140, 255, 0.34)',
    'rgba(16, 185, 129, 0.34)',
    'rgba(168, 85, 247, 0.34)',
    'rgba(245, 158, 11, 0.34)',
    'rgba(236, 72, 153, 0.34)',
    'rgba(6, 182, 212, 0.34)',
  ];

  // DOM refs
  const el = {
    ffmpegBadge: document.getElementById('ffmpegBadge'),
    localSourceGroup: document.getElementById('localSourceGroup'),
    localOutputGroup: document.getElementById('localOutputGroup'),
    cloudUploadGroup: document.getElementById('cloudUploadGroup'),
    cloudFileInput: document.getElementById('cloudFileInput'),
    cloudUploadBtn: document.getElementById('cloudUploadBtn'),
    cloudFileLabel: document.getElementById('cloudFileLabel'),
    signOutBtn: document.getElementById('signOutBtn'),
    uploadProgressBar: document.getElementById('uploadProgressBar'),
    uploadProgressLabel: document.getElementById('uploadProgressLabel'),
    uploadProgressMeta: document.getElementById('uploadProgressMeta'),
    uploadProgressFill: document.getElementById('uploadProgressFill'),
    cancelUploadBtn: document.getElementById('cancelUploadBtn'),
    sourcePathInput: document.getElementById('sourcePathInput'),
    browseSourceBtn: document.getElementById('browseSourceBtn'),
    loadSourceBtn: document.getElementById('loadSourceBtn'),
    emptyBrowseBtn: document.getElementById('emptyBrowseBtn'),
    outputDirInput: document.getElementById('outputDirInput'),
    browseOutputBtn: document.getElementById('browseOutputBtn'),
    openOutputBtn: document.getElementById('openOutputBtn'),
    importSettingsBtn: document.getElementById('importSettingsBtn'),
    exportSettingsBtn: document.getElementById('exportSettingsBtn'),
    importSettingsFileInput: document.getElementById('importSettingsFileInput'),
    statusBanner: document.getElementById('statusBanner'),
    videoMetaBar: document.getElementById('videoMetaBar'),
    videoContainer: document.getElementById('videoContainer'),
    videoPlayer: document.getElementById('videoPlayer'),
    fallbackFrame: document.getElementById('fallbackFrame'),
    fallbackNotice: document.getElementById('fallbackNotice'),
    audioStage: document.getElementById('audioStage'),
    audioStageFilename: document.getElementById('audioStageFilename'),
    audioStageSegment: document.getElementById('audioStageSegment'),
    audioStageSpecs: document.getElementById('audioStageSpecs'),
    audioStageWaveWrap: document.getElementById('audioStageWaveWrap'),
    audioStageCanvas: document.getElementById('audioStageCanvas'),
    audioStageHover: document.getElementById('audioStageHover'),
    audioStageHoverTime: document.getElementById('audioStageHoverTime'),
    audioStageStatus: document.getElementById('audioStageStatus'),
    audioSpectrumCanvas: document.getElementById('audioSpectrumCanvas'),
    emptyState: document.getElementById('emptyState'),
    playPauseBtn: document.getElementById('playPauseBtn'),
    playIcon: document.getElementById('playIcon'),
    pauseIcon: document.getElementById('pauseIcon'),
    speedSelect: document.getElementById('speedSelect'),
    currentTimeLabel: document.getElementById('currentTimeLabel'),
    durationLabel: document.getElementById('durationLabel'),
    prevSpliceBtn: document.getElementById('prevSpliceBtn'),
    nextSpliceBtn: document.getElementById('nextSpliceBtn'),
    spliceBtn: document.getElementById('spliceBtn'),
    timelineHeading: document.getElementById('timelineHeading'),
    thumbStatusLabel: document.getElementById('thumbStatusLabel'),
    zoomSlider: document.getElementById('zoomSlider'),
    zoomValue: document.getElementById('zoomValue'),
    shiftMinusBtn: document.getElementById('shiftMinusBtn'),
    shiftAmountInput: document.getElementById('shiftAmountInput'),
    shiftPlusBtn: document.getElementById('shiftPlusBtn'),
    clearSplicesBtn: document.getElementById('clearSplicesBtn'),
    timelineViewport: document.getElementById('timelineViewport'),
    timelineTrack: document.getElementById('timelineTrack'),
    timeRuler: document.getElementById('timeRuler'),
    filmstrip: document.getElementById('filmstrip'),
    waveformStrip: document.getElementById('waveformStrip'),
    waveformCanvas: document.getElementById('waveformCanvas'),
    waveformLabel: document.getElementById('waveformLabel'),
    segmentsOverlay: document.getElementById('segmentsOverlay'),
    sidebarResizer: document.getElementById('sidebarResizer'),
    playerResizer: document.getElementById('playerResizer'),
    timelineResizer: document.getElementById('timelineResizer'),
    segmentsResizer: document.getElementById('segmentsResizer'),
    workspace: document.querySelector('.workspace'),
    markersLayer: document.getElementById('markersLayer'),
    hoverIndicator: document.getElementById('hoverIndicator'),
    hoverTooltip: document.getElementById('hoverTooltip'),
    playhead: document.getElementById('playhead'),
    spliceCountLabel: document.getElementById('spliceCountLabel'),
    prefixInput: document.getElementById('prefixInput'),
    conventionSelect: document.getElementById('conventionSelect'),
    customTemplateField: document.getElementById('customTemplateField'),
    customTemplateInput: document.getElementById('customTemplateInput'),
    paddingSelect: document.getElementById('paddingSelect'),
    spaceHandlingSelect: document.getElementById('spaceHandlingSelect'),
    filenamePreview: document.getElementById('filenamePreview'),
    trackListInput: document.getElementById('trackListInput'),
    trackCountBadge: document.getElementById('trackCountBadge'),
    stripLeadingNumbersCheckbox: document.getElementById('stripLeadingNumbersCheckbox'),
    importTimestampsBtn: document.getElementById('importTimestampsBtn'),
    ignoreFirstCheckbox: document.getElementById('ignoreFirstCheckbox'),
    ignoreLastCheckbox: document.getElementById('ignoreLastCheckbox'),
    copyTracklistBtn: document.getElementById('copyTracklistBtn'),
    exportTracklistBtn: document.getElementById('exportTracklistBtn'),
    segmentCountBadge: document.getElementById('segmentCountBadge'),
    segmentsList: document.getElementById('segmentsList'),
    accurateCutCheckbox: document.getElementById('accurateCutCheckbox'),
    overwriteOptionLabel: document.getElementById('overwriteOptionLabel'),
    overwriteCheckbox: document.getElementById('overwriteCheckbox'),
    exportProgressBox: document.getElementById('exportProgressBox'),
    exportProgressLabel: document.getElementById('exportProgressLabel'),
    exportProgressPct: document.getElementById('exportProgressPct'),
    exportProgressFill: document.getElementById('exportProgressFill'),
    splitVideoBtn: document.getElementById('splitVideoBtn'),
    cancelSplitBtn: document.getElementById('cancelSplitBtn'),
    downloadAllZipBtn: document.getElementById('downloadAllZipBtn'),
    confirmClearDialog: document.getElementById('confirmClearDialog'),
    confirmClearMessage: document.getElementById('confirmClearMessage'),
    authDialog: document.getElementById('authDialog'),
    authForm: document.getElementById('authForm'),
    authPassphraseInput: document.getElementById('authPassphraseInput'),
    authErrorText: document.getElementById('authErrorText'),
    authSubmitBtn: document.getElementById('authSubmitBtn'),
  };

  // --- Utilities ---
  function formatTime(sec, includeTenths = true) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const tenths = Math.floor((sec % 1) * 10);
    const base = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return includeTenths ? `${base}.${tenths}` : base;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const val = bytes / Math.pow(1024, exp);
    return `${val.toFixed(exp >= 2 ? 2 : 0)} ${units[exp]}`;
  }

  function sanitizeFilenamePart(text) {
    return String(text || '')
      .replace(/[\/\\:*?"<>|]/g, '-')
      .replace(/[\x00-\x1f\x7f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function showBanner(message, type = 'info') {
    el.statusBanner.textContent = message;
    el.statusBanner.className = `status-banner ${type}`;
  }

  function hideBanner() {
    el.statusBanner.className = 'status-banner hidden';
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data.authRequired) {
      state.authenticated = false;
      openAuthDialog();
      throw new Error(data.error || 'Passphrase required.');
    }
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function isCloudMode() {
    return state.mode === 'cloud';
  }

  function openAuthDialog(errorMsg = '') {
    if (!el.authDialog) return;
    if (errorMsg) {
      el.authErrorText.textContent = errorMsg;
      el.authErrorText.classList.remove('hidden');
    } else {
      el.authErrorText.classList.add('hidden');
    }
    if (!el.authDialog.open) {
      el.authDialog.showModal();
    }
    setTimeout(() => el.authPassphraseInput && el.authPassphraseInput.focus(), 20);
  }

  function sendXhrChunk({ method, url, blob, headers = {}, onProgress }) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      if (state.activeUpload) state.activeUpload.xhr = xhr;
      xhr.open(method, url, true);
      for (const [k, v] of Object.entries(headers)) {
        xhr.setRequestHeader(k, v);
      }
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) onProgress(ev.loaded);
      };
      xhr.onload = () => {
        // GCS resumable chunk returns 308 Resume Incomplete or 200/201 on final chunk
        if (xhr.status === 308 || (xhr.status >= 200 && xhr.status < 300)) {
          resolve({ status: xhr.status, responseText: xhr.responseText });
        } else {
          let msg = `Upload failed (HTTP ${xhr.status})`;
          try {
            const parsed = JSON.parse(xhr.responseText);
            if (parsed && parsed.error) msg = parsed.error;
          } catch (_) {}
          reject(new Error(msg));
        }
      };
      xhr.onerror = () => reject(new Error('Network error during upload.'));
      xhr.onabort = () => reject(new Error('Upload cancelled.'));
      xhr.send(blob);
    });
  }

  async function uploadCloudFile(file) {
    if (!file) return;
    if (state.activeUpload) {
      showBanner('An upload is already in progress.', 'info');
      return;
    }
    if (state.maxUploadBytes && file.size > state.maxUploadBytes) {
      showBanner(`File is too large (${formatBytes(file.size)}). Max allowed is ${formatBytes(state.maxUploadBytes)}.`, 'error');
      return;
    }

    hideBanner();
    el.cloudUploadBtn.disabled = true;
    el.uploadProgressBar.classList.remove('hidden');
    el.uploadProgressLabel.textContent = `Uploading "${file.name}"…`;
    el.uploadProgressMeta.textContent = `0% · 0 B / ${formatBytes(file.size)}`;
    el.uploadProgressFill.style.width = '0%';

    const startedAt = Date.now();
    const uploadCtx = { uploadId: null, cancelled: false, xhr: null };
    state.activeUpload = uploadCtx;

    const updateProgress = (loadedBytes) => {
      const clamped = Math.min(file.size, Math.max(0, loadedBytes));
      const pct = file.size > 0 ? Math.round((clamped / file.size) * 100) : 100;
      const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
      const speed = clamped / elapsedSec;
      el.uploadProgressFill.style.width = `${pct}%`;
      el.uploadProgressMeta.textContent = `${pct}% · ${formatBytes(clamped)} / ${formatBytes(file.size)} (${formatBytes(speed)}/s)`;
    };

    try {
      const initRes = await api('/api/cloud/upload/init', {
        method: 'POST',
        body: JSON.stringify({
          filename: file.name,
          size: file.size,
          contentType: file.type || 'application/octet-stream',
        }),
      });
      uploadCtx.uploadId = initRes.uploadId;
      const chunkSize = initRes.chunkSize || 8 * 1024 * 1024;
      let offset = 0;

      if (initRes.strategy === 'gcs' && initRes.uploadUrl) {
        if (file.size <= chunkSize) {
          await sendXhrChunk({
            method: 'PUT',
            url: initRes.uploadUrl,
            blob: file,
            headers: { 'Content-Type': file.type || 'application/octet-stream' },
            onProgress: (loaded) => updateProgress(loaded),
          });
        } else {
          while (offset < file.size) {
            if (uploadCtx.cancelled) throw new Error('Upload cancelled.');
            const end = Math.min(file.size, offset + chunkSize);
            const slice = file.slice(offset, end);
            await sendXhrChunk({
              method: 'PUT',
              url: initRes.uploadUrl,
              blob: slice,
              headers: {
                'Content-Range': `bytes ${offset}-${end - 1}/${file.size}`,
              },
              onProgress: (loaded) => updateProgress(offset + loaded),
            });
            offset = end;
            updateProgress(offset);
          }
        }
      } else {
        while (offset < file.size) {
          if (uploadCtx.cancelled) throw new Error('Upload cancelled.');
          const end = Math.min(file.size, offset + chunkSize);
          const slice = file.slice(offset, end);
          await sendXhrChunk({
            method: 'POST',
            url: `/api/cloud/upload/chunk?uploadId=${encodeURIComponent(initRes.uploadId)}&offset=${offset}`,
            blob: slice,
            headers: { 'Content-Type': 'application/octet-stream' },
            onProgress: (loaded) => updateProgress(offset + loaded),
          });
          offset = end;
          updateProgress(offset);
        }
      }

      if (uploadCtx.cancelled) throw new Error('Upload cancelled.');
      el.uploadProgressLabel.textContent = `Finalizing "${file.name}"…`;
      const completeRes = await api('/api/cloud/upload/complete', {
        method: 'POST',
        body: JSON.stringify({ uploadId: initRes.uploadId }),
      });

      el.uploadProgressBar.classList.add('hidden');
      el.cloudFileLabel.textContent = `${completeRes.filename} (${formatBytes(completeRes.size)})`;
      state.activeUpload = null;
      await loadSourceVideo(completeRes.path);
    } catch (err) {
      el.uploadProgressBar.classList.add('hidden');
      if (uploadCtx.uploadId) {
        api('/api/cloud/upload/cancel', {
          method: 'POST',
          body: JSON.stringify({ uploadId: uploadCtx.uploadId }),
        }).catch(() => {});
      }
      if (uploadCtx.cancelled) {
        showBanner('Upload cancelled.', 'info');
      } else {
        showBanner(`Upload failed: ${err.message}`, 'error');
      }
    } finally {
      state.activeUpload = null;
      el.cloudUploadBtn.disabled = false;
      el.cloudFileInput.value = '';
    }
  }

  // --- Track list parsing ---
  function parseTimestampToken(token) {
    const parts = token.split(':').map((p) => parseFloat(p));
    if (parts.some((n) => !Number.isFinite(n))) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return null;
  }

  function parseTrackList() {
    const rawLines = el.trackListInput.value.split(/\r?\n/);
    const stripLeading = el.stripLeadingNumbersCheckbox.checked;
    const tracks = [];
    const timestamps = [];

    for (const rawLine of rawLines) {
      let line = rawLine.trim();
      if (!line) continue;

      // Detect optional timestamp at start of line, e.g. "00:14:20 Song Name" or "[1:02:10] - Song Name"
      const tsMatch = line.match(/^\[?(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)\]?\s*(?:[-–—:|]\s*)?(.*)$/);
      let parsedTs = null;
      if (tsMatch) {
        parsedTs = parseTimestampToken(tsMatch[1]);
        const rest = tsMatch[2].trim();
        if (rest) {
          line = rest;
        }
      }

      if (stripLeading) {
        // Strip patterns like "01. ", "1) ", "01 - ", "- ", "• "
        line = line.replace(/^(?:\d{1,3}\s*[\.\)\-–—:]\s*|[•\-\*]\s+)/, '').trim();
      }

      const name = line || `Track ${tracks.length + 1}`;
      tracks.push(name);
      if (parsedTs !== null) {
        timestamps.push({ time: parsedTs, name });
      }
    }

    state.trackNames = tracks;
    state.detectedTimestamps = timestamps;
    el.trackCountBadge.textContent = `${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}`;

    if (timestamps.length >= 2 && state.video) {
      el.importTimestampsBtn.classList.remove('hidden');
      el.importTimestampsBtn.textContent = `Apply ${timestamps.length} timestamps as splices`;
    } else {
      el.importTimestampsBtn.classList.add('hidden');
    }

    updateFilenamePreview();
    renderSegments();
  }

  // --- Naming Convention ---
  function getNamingTemplate() {
    const val = el.conventionSelect.value;
    if (val === 'custom') {
      return el.customTemplateInput.value.trim() || '{num}-{prefix}-{track}';
    }
    return val;
  }

  function buildOutputFilename(index, totalCount, trackName, ext) {
    const padMode = el.paddingSelect.value;
    let padWidth = 2;
    if (padMode === '3') padWidth = 3;
    else if (padMode === 'auto') padWidth = Math.max(2, String(Math.max(totalCount, 1)).length);

    const numStr = String(index + 1).padStart(padWidth, '0');
    const prefix = sanitizeFilenamePart(el.prefixInput.value);
    const track = sanitizeFilenamePart(trackName || `Track ${index + 1}`);
    const template = getNamingTemplate();

    let result = template
      .replace(/\{num\}/gi, numStr)
      .replace(/\{prefix\}/gi, prefix)
      .replace(/\{track\}/gi, track);

    // Clean up empty prefix artifacts like "01--track" or "01 -  - track" or leading "-01"
    if (!prefix) {
      result = result
        .replace(/--+/g, '-')
        .replace(/__+/g, '_')
        .replace(/\s*-\s*-\s*/g, ' - ')
        .replace(/^[\s\-_]+/, '')
        .replace(/[\s\-_]+$/, '');
    }

    const spaceMode = el.spaceHandlingSelect.value;
    if (spaceMode === 'dash') {
      result = result.replace(/\s+/g, '-').replace(/--+/g, '-');
    } else if (spaceMode === 'underscore') {
      result = result.replace(/\s+/g, '_').replace(/__+/g, '_');
    }

    result = sanitizeFilenamePart(result) || `${numStr}-segment`;
    const extension = ext || (state.video ? state.video.extension : '.mp4');
    return `${result}${extension}`;
  }

  function updateFilenamePreview() {
    const sampleTrack = state.trackNames[0] || 'trackname';
    const exportCount = getSegments().filter((s) => !s.ignored).length;
    const total = Math.max(exportCount, state.trackNames.length, 1);
    const ext = state.video ? state.video.extension : '.mp4';
    el.filenamePreview.textContent = buildOutputFilename(0, total, sampleTrack, ext);
  }

  // --- Segments Computation ---
  function getSegments() {
    if (!state.video) return [];
    const duration = state.video.duration;
    const points = [0, ...state.splices, duration];
    const totalRaw = points.length - 1;
    const ignoreFirst = el.ignoreFirstCheckbox.checked;
    const ignoreLast = el.ignoreLastCheckbox.checked;

    const rawSegments = [];
    let exportTotal = 0;
    for (let i = 0; i < totalRaw; i++) {
      const ignored = (ignoreFirst && i === 0) || (ignoreLast && i === totalRaw - 1);
      if (!ignored) exportTotal++;
      rawSegments.push({
        index: i,
        start: points[i],
        end: points[i + 1],
        duration: Math.max(0, points[i + 1] - points[i]),
        ignored,
      });
    }

    let exportIdx = 0;
    return rawSegments.map((seg) => {
      if (seg.ignored) {
        return {
          ...seg,
          exportIndex: -1,
          trackName: '',
          filename: null,
          color: 'transparent',
        };
      }
      const curExportIdx = exportIdx++;
      const defaultName = state.trackNames[curExportIdx] || `Track ${String(curExportIdx + 1).padStart(2, '0')}`;
      const trackName =
        state.manualTrackOverrides[curExportIdx] !== undefined
          ? state.manualTrackOverrides[curExportIdx]
          : defaultName;
      const filename = buildOutputFilename(curExportIdx, exportTotal, trackName, state.video.extension);
      return {
        ...seg,
        exportIndex: curExportIdx,
        trackName,
        filename,
        color: SEGMENT_COLORS[curExportIdx % SEGMENT_COLORS.length],
      };
    });
  }

  // --- Video & Playback Controls ---
  function isAudioMode() {
    return Boolean(state.video && state.video.mediaType === 'audio');
  }

  function ensureAudioAnalyser() {
    if (state.analyser || !el.videoPlayer) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(el.videoPlayer);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.82;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      state.audioCtx = ctx;
      state.analyser = analyser;
    } catch (_) {
      // Gracefully skip live spectrum if browser restricts MediaElementSource
    }
  }

  function renderAudioSpectrum() {
    const canvas = el.audioSpectrumCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cssWidth = canvas.clientWidth || 600;
    const cssHeight = canvas.clientHeight || 52;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.max(1, Math.round(cssWidth * dpr));
    const bh = Math.max(1, Math.round(cssHeight * dpr));
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const barCount = 48;
    const gap = 3;
    const barW = Math.max(2, (cssWidth - gap * (barCount - 1)) / barCount);

    let bins = null;
    if (state.analyser && !el.videoPlayer.paused && !el.videoPlayer.ended) {
      bins = new Uint8Array(state.analyser.frequencyBinCount);
      state.analyser.getByteFrequencyData(bins);
    }

    const grad = ctx.createLinearGradient(0, cssHeight, 0, 0);
    grad.addColorStop(0, 'rgba(56, 189, 248, 0.35)');
    grad.addColorStop(0.6, 'rgba(91, 140, 255, 0.78)');
    grad.addColorStop(1, 'rgba(167, 139, 250, 0.95)');
    ctx.fillStyle = grad;

    for (let i = 0; i < barCount; i++) {
      let norm = 0.04;
      if (bins) {
        const binIdx = Math.min(bins.length - 1, Math.floor((i / barCount) * bins.length * 0.85));
        norm = Math.max(0.05, bins[binIdx] / 255);
      }
      const h = Math.max(2, norm * (cssHeight - 8));
      const x = i * (barW + gap);
      ctx.fillRect(x, cssHeight - h - 4, barW, h);
    }
  }

  function startSpectrumLoop() {
    if (state.spectrumRaf) return;
    const tick = () => {
      if (!isAudioMode()) {
        state.spectrumRaf = null;
        return;
      }
      renderAudioSpectrum();
      if (!el.videoPlayer.paused && !el.videoPlayer.ended) {
        state.spectrumRaf = requestAnimationFrame(tick);
      } else {
        state.spectrumRaf = null;
      }
    };
    state.spectrumRaf = requestAnimationFrame(tick);
  }

  function updateAudioStageActiveSegment() {
    if (!isAudioMode() || !el.audioStageSegment) return;
    const segments = getSegments();
    const cur = segments.find((s) => state.currentTime >= s.start && state.currentTime <= s.end) || segments[0];
    if (!cur) {
      el.audioStageSegment.textContent = '';
      return;
    }
    if (cur.ignored) {
      el.audioStageSegment.textContent = `Ignored segment (${formatTime(cur.start, false)} – ${formatTime(cur.end, false)})`;
    } else {
      el.audioStageSegment.textContent = `Segment #${String(cur.exportIndex + 1).padStart(2, '0')} · ${cur.trackName}`;
    }
  }

  function setPlayheadTime(sec, seekPlayer = true) {
    if (!state.video) return;
    const clamped = Math.max(0, Math.min(state.video.duration, sec));
    state.currentTime = clamped;
    el.currentTimeLabel.textContent = formatTime(clamped, true);

    const pct = state.video.duration > 0 ? (clamped / state.video.duration) * 100 : 0;
    el.playhead.style.left = `${pct}%`;
    updateSpliceNavButtons();
    if (isAudioMode()) {
      updateAudioStageActiveSegment();
      renderAudioStageWaveform();
    }

    if (seekPlayer) {
      if (state.useFallbackFrames) {
        scheduleFallbackFrame(clamped);
      } else if (Math.abs(el.videoPlayer.currentTime - clamped) > 0.04) {
        el.videoPlayer.currentTime = clamped;
      }
    }
  }

  function scheduleFallbackFrame(timeSec) {
    if (!state.video) return;
    clearTimeout(state.frameDebounceTimer);
    state.frameDebounceTimer = setTimeout(() => {
      const url = `/api/frame?path=${encodeURIComponent(state.video.path)}&time=${timeSec.toFixed(3)}`;
      el.fallbackFrame.src = url;
    }, 120);
  }

  function activateFallbackMode() {
    state.useFallbackFrames = true;
    el.videoPlayer.classList.add('hidden');
    el.fallbackFrame.classList.remove('hidden');
    el.fallbackNotice.classList.remove('hidden');
    scheduleFallbackFrame(state.currentTime);
  }

  function updatePlayButtonIcon() {
    const playing = !el.videoPlayer.paused && !el.videoPlayer.ended;
    el.playIcon.classList.toggle('hidden', playing);
    el.pauseIcon.classList.toggle('hidden', !playing);
  }

  function togglePlayPause() {
    if (!state.video || state.useFallbackFrames) return;
    if (el.videoPlayer.paused) {
      if (isAudioMode()) {
        ensureAudioAnalyser();
        if (state.audioCtx && state.audioCtx.state === 'suspended') {
          state.audioCtx.resume().catch(() => {});
        }
      }
      el.videoPlayer.play().catch(() => {});
    } else {
      el.videoPlayer.pause();
    }
  }

  // --- Splice Management ---
  function updateSpliceNavButtons() {
    if (!state.video || state.splices.length === 0) {
      el.prevSpliceBtn.disabled = true;
      el.nextSpliceBtn.disabled = true;
      return;
    }
    const eps = 0.2;
    const hasPrev = state.splices.some((t) => t < state.currentTime - eps);
    const hasNext = state.splices.some((t) => t > state.currentTime + eps);
    el.prevSpliceBtn.disabled = !hasPrev;
    el.nextSpliceBtn.disabled = !hasNext;
  }

  function jumpToPreviousSplice() {
    if (!state.video || state.splices.length === 0) return;
    const eps = 0.2;
    for (let i = state.splices.length - 1; i >= 0; i--) {
      if (state.splices[i] < state.currentTime - eps) {
        setPlayheadTime(state.splices[i], true);
        return;
      }
    }
  }

  function jumpToNextSplice() {
    if (!state.video || state.splices.length === 0) return;
    const eps = 0.2;
    for (let i = 0; i < state.splices.length; i++) {
      if (state.splices[i] > state.currentTime + eps) {
        setPlayheadTime(state.splices[i], true);
        return;
      }
    }
  }

  function addSpliceAt(timeSec) {
    if (!state.video) return;
    const dur = state.video.duration;
    const t = Math.max(0.2, Math.min(dur - 0.2, timeSec));
    // Avoid duplicate splices within 0.25s of an existing one
    if (state.splices.some((s) => Math.abs(s - t) < 0.25)) {
      showBanner(`A splice already exists near ${formatTime(t, true)}.`, 'info');
      return;
    }
    state.splices.push(t);
    state.splices.sort((a, b) => a - b);
    hideBanner();
    renderTimelineOverlays();
    renderSegments();
  }

  function removeSpliceAtIndex(idx) {
    if (idx < 0 || idx >= state.splices.length) return;
    state.splices.splice(idx, 1);
    renderTimelineOverlays();
    renderSegments();
  }

  function shiftAllSplices(deltaSec) {
    if (!state.video || state.splices.length === 0) return;
    if (!Number.isFinite(deltaSec) || deltaSec === 0) return;

    const dur = state.video.duration;
    const minT = 0.2;
    const maxT = Math.max(minT, dur - 0.2);

    let clampedCount = 0;
    const shifted = state.splices
      .map((t) => {
        const raw = Math.round((t + deltaSec) * 1000) / 1000;
        const clamped = Math.max(minT, Math.min(maxT, raw));
        if (clamped !== raw) clampedCount++;
        return clamped;
      })
      .sort((a, b) => a - b);

    // Deduplicate any splices that collided at the start/end boundary
    const deduped = [];
    for (const t of shifted) {
      if (deduped.length === 0 || t - deduped[deduped.length - 1] >= 0.25) {
        deduped.push(t);
      }
    }
    const droppedCount = shifted.length - deduped.length;

    state.splices = deduped;
    state.splitJob = null;
    renderTimelineOverlays();
    renderSegments();

    const sign = deltaSec > 0 ? '+' : '';
    const notes = [];
    if (clampedCount > 0) notes.push(`${clampedCount} clamped to video bounds`);
    if (droppedCount > 0) notes.push(`${droppedCount} merged at boundary`);
    const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';
    showBanner(
      `Shifted ${deduped.length} splice ${deduped.length === 1 ? 'point' : 'points'} by ${sign}${deltaSec}s${suffix}.`,
      notes.length > 0 ? 'error' : 'info'
    );
  }

  function clearAllSplices() {
    if (state.splices.length === 0) return;
    const count = state.splices.length;
    el.confirmClearMessage.textContent = `Are you sure you want to remove all ${count} splice ${count === 1 ? 'point' : 'points'}? This cannot be undone.`;
    el.confirmClearDialog.showModal();
  }

  el.confirmClearDialog.addEventListener('close', () => {
    if (el.confirmClearDialog.returnValue === 'confirm') {
      state.splices = [];
      state.manualTrackOverrides = {};
      state.splitJob = null;
      renderTimelineOverlays();
      renderSegments();
    }
  });

  // --- Timeline Rendering ---
  function renderTimeRuler() {
    el.timeRuler.innerHTML = '';
    if (!state.video) return;
    const duration = state.video.duration;
    const trackWidth = el.timelineTrack.clientWidth || 800;
    const minTickPx = 90;
    const maxTicks = Math.max(4, Math.floor(trackWidth / minTickPx));
    const rawStep = duration / maxTicks;

    // Snap step to nice intervals (seconds)
    const niceSteps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1200, 1800, 3600];
    const step = niceSteps.find((s) => s >= rawStep) || 3600;

    for (let t = 0; t <= duration; t += step) {
      const pct = (t / duration) * 100;
      const tick = document.createElement('div');
      tick.className = 'ruler-tick';
      tick.style.left = `${pct}%`;
      tick.textContent = formatTime(t, false);
      el.timeRuler.appendChild(tick);
    }
  }

  function renderFilmstrip(job) {
    if (!job || !job.items || job.items.length === 0) return;

    // Build slots once if count changed
    if (el.filmstrip.children.length !== job.items.length || el.filmstrip.querySelector('.filmstrip-empty')) {
      el.filmstrip.innerHTML = '';
      for (const item of job.items) {
        const slot = document.createElement('div');
        slot.className = 'thumb-slot loading';
        slot.dataset.index = String(item.index);
        el.filmstrip.appendChild(slot);
      }
    }

    for (const item of job.items) {
      const slot = el.filmstrip.children[item.index];
      if (!slot) continue;
      if (item.ready && !slot.dataset.loaded) {
        slot.dataset.loaded = '1';
        slot.classList.remove('loading');
        const img = document.createElement('img');
        img.src = item.url;
        img.alt = `Frame at ${formatTime(item.time, false)}`;
        img.loading = 'lazy';
        slot.appendChild(img);
      }
    }

    if (job.status === 'done') {
      el.thumbStatusLabel.textContent = `${job.total} thumbnails ready across full video`;
    } else {
      el.thumbStatusLabel.textContent = `Generating thumbnails: ${job.completed} / ${job.total}…`;
    }
  }

  function renderTimelineOverlays() {
    el.segmentsOverlay.innerHTML = '';
    el.markersLayer.innerHTML = '';

    if (!state.video) {
      el.spliceCountLabel.textContent = '0 splices · 0 segments';
      return;
    }

    const dur = state.video.duration;
    const segments = getSegments();

    for (const seg of segments) {
      const leftPct = (seg.start / dur) * 100;
      const widthPct = ((seg.end - seg.start) / dur) * 100;
      const band = document.createElement('div');
      band.className = seg.ignored ? 'segment-band ignored' : 'segment-band';
      band.style.left = `${leftPct}%`;
      band.style.width = `${widthPct}%`;
      if (!seg.ignored) {
        band.style.background = seg.color;
        band.title = `${seg.filename} (${formatTime(seg.start, false)} – ${formatTime(seg.end, false)})`;
        band.textContent = `${String(seg.exportIndex + 1).padStart(2, '0')} · ${seg.trackName}`;
      } else {
        band.title = `Ignored (${formatTime(seg.start, false)} – ${formatTime(seg.end, false)})`;
        band.textContent = 'Ignored';
      }
      band.addEventListener('click', (e) => {
        e.stopPropagation();
        setPlayheadTime(seg.start, true);
      });
      el.segmentsOverlay.appendChild(band);
    }

    state.splices.forEach((timeSec, idx) => {
      const pct = (timeSec / dur) * 100;
      const marker = document.createElement('div');
      marker.className = 'splice-marker';
      marker.style.left = `${pct}%`;
      marker.title = `Splice #${idx + 1} at ${formatTime(timeSec, true)} (drag to move, double-click to remove)`;

      const handle = document.createElement('div');
      handle.className = 'splice-marker-handle';
      marker.appendChild(handle);

      marker.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        state.draggingSpliceIndex = idx;
        marker.classList.add('dragging');
      });

      marker.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        removeSpliceAtIndex(idx);
      });

      el.markersLayer.appendChild(marker);
    });

    const exportCount = segments.filter((s) => !s.ignored).length;
    const ignoredCount = segments.length - exportCount;
    const ignoredText = ignoredCount > 0 ? ` (${ignoredCount} ignored)` : '';
    el.spliceCountLabel.textContent = `${state.splices.length} ${state.splices.length === 1 ? 'splice' : 'splices'} · ${exportCount} ${exportCount === 1 ? 'file' : 'files'}${ignoredText}`;
    const hasSplices = state.splices.length > 0;
    el.clearSplicesBtn.disabled = !hasSplices;
    el.shiftMinusBtn.disabled = !hasSplices;
    el.shiftAmountInput.disabled = !hasSplices;
    el.shiftPlusBtn.disabled = !hasSplices;
    updateSpliceNavButtons();
    if (isAudioMode()) {
      updateAudioStageActiveSegment();
      renderAudioStageWaveform();
    }
  }

  function renderSegments() {
    const segments = getSegments();
    const exportSegments = segments.filter((s) => !s.ignored);
    const ignoredCount = segments.length - exportSegments.length;

    el.segmentCountBadge.textContent =
      ignoredCount > 0
        ? `${exportSegments.length} ${exportSegments.length === 1 ? 'file' : 'files'} · ${ignoredCount} ignored`
        : `${exportSegments.length} ${exportSegments.length === 1 ? 'file' : 'files'}`;

    el.splitVideoBtn.disabled =
      !state.video ||
      exportSegments.length === 0 ||
      (state.splitJob && state.splitJob.status === 'running');
    el.copyTracklistBtn.disabled = !state.video || exportSegments.length === 0;
    el.exportTracklistBtn.disabled = !state.video || exportSegments.length === 0;
    const splitNoun = isAudioMode() ? 'Audio' : 'Video';
    el.splitVideoBtn.textContent =
      exportSegments.length > 0
        ? `Split ${splitNoun} (${exportSegments.length} ${exportSegments.length === 1 ? 'file' : 'files'})`
        : `Split ${splitNoun}`;

    if (segments.length === 0) {
      el.segmentsList.innerHTML = `<div class="segments-empty">Load a video and click <strong>Splice Here</strong> on the timeline to divide it into segments.</div>`;
      return;
    }

    const jobSegs = state.splitJob ? state.splitJob.segments : null;
    el.segmentsList.innerHTML = '';

    for (const seg of segments) {
      const item = document.createElement('div');
      item.className = seg.ignored ? 'segment-item ignored' : 'segment-item';

      const top = document.createElement('div');
      top.className = 'segment-top';

      const numTime = document.createElement('div');
      numTime.className = 'segment-num-time';
      if (seg.ignored) {
        numTime.innerHTML = `
          <span class="ignored-pill">Ignored</span>
          <span>${formatTime(seg.start, false)} → ${formatTime(seg.end, false)}</span>
          <span class="muted-text">(${formatTime(seg.duration, false)})</span>
        `;
      } else {
        numTime.innerHTML = `
          <span class="seg-swatch" style="background:${seg.color}"></span>
          <strong>#${String(seg.exportIndex + 1).padStart(2, '0')}</strong>
          <span>${formatTime(seg.start, false)} → ${formatTime(seg.end, false)}</span>
          <span class="muted-text">(${formatTime(seg.duration, false)})</span>
        `;
      }

      const actions = document.createElement('div');
      actions.className = 'segment-actions';

      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'btn btn-ghost btn-sm';
      jumpBtn.textContent = 'Jump';
      jumpBtn.title = 'Jump playhead to segment start';
      jumpBtn.addEventListener('click', () => setPlayheadTime(seg.start, true));
      actions.appendChild(jumpBtn);

      // Removing the splice at the end of this segment merges it with the next segment
      if (seg.index < state.splices.length) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-ghost btn-sm';
        delBtn.textContent = '×';
        delBtn.title = 'Remove splice at end of this segment';
        delBtn.addEventListener('click', () => removeSpliceAtIndex(seg.index));
        actions.appendChild(delBtn);
      }

      top.appendChild(numTime);
      top.appendChild(actions);
      item.appendChild(top);

      if (!seg.ignored) {
        const nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.className = 'segment-track-input';
        nameInput.value = seg.trackName;
        nameInput.placeholder = `Track ${seg.exportIndex + 1}`;
        nameInput.setAttribute('aria-label', `Track name for segment ${seg.exportIndex + 1}`);
        nameInput.addEventListener('input', (e) => {
          state.manualTrackOverrides[seg.exportIndex] = e.target.value;
          const updated = buildOutputFilename(
            seg.exportIndex,
            exportSegments.length,
            e.target.value,
            state.video.extension
          );
          filenameEl.textContent = updated;
          renderTimelineOverlays();
        });

        const filenameEl = document.createElement('div');
        filenameEl.className = 'segment-filename';
        filenameEl.textContent = seg.filename;

        item.appendChild(nameInput);
        item.appendChild(filenameEl);

        if (jobSegs && jobSegs[seg.exportIndex]) {
          const js = jobSegs[seg.exportIndex];
          const statusRow = document.createElement('div');
          statusRow.className = 'segment-status-row';

          const statusEl = document.createElement('div');
          statusEl.className = `segment-status ${js.status}`;
          if (js.status === 'done') {
            statusEl.textContent = isCloudMode()
              ? `Ready (${formatBytes(js.size)})`
              : `Saved (${formatBytes(js.size)})`;
          } else if (js.status === 'running') {
            statusEl.textContent = `Splitting… ${Math.round(js.progress * 100)}%`;
          } else if (js.status === 'error') {
            statusEl.textContent = `Error: ${js.error || 'Failed'}`;
          } else if (js.status === 'cancelled') {
            statusEl.textContent = 'Cancelled';
          }
          if (statusEl.textContent) {
            statusRow.appendChild(statusEl);
            if (isCloudMode() && js.status === 'done' && js.downloadUrl) {
              const dlLink = document.createElement('a');
              dlLink.className = 'btn btn-secondary btn-sm segment-download-link';
              dlLink.href = js.downloadUrl;
              dlLink.download = js.filename || seg.filename;
              dlLink.textContent = 'Download';
              statusRow.appendChild(dlLink);
            }
            item.appendChild(statusRow);
          }
        }
      }

      el.segmentsList.appendChild(item);
    }

    renderTimelineOverlays();
  }

  // --- Timeline Pointer Interaction ---
  function getTimeFromClientX(clientX) {
    if (!state.video) return 0;
    const rect = el.timelineTrack.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * state.video.duration;
  }

  el.timelineTrack.addEventListener('mousedown', (e) => {
    if (!state.video || state.draggingSpliceIndex !== -1) return;
    state.isScrubbing = true;
    setPlayheadTime(getTimeFromClientX(e.clientX), true);
  });

  window.addEventListener('mousemove', (e) => {
    if (!state.video) return;
    if (state.draggingSpliceIndex !== -1) {
      const t = Math.max(0.2, Math.min(state.video.duration - 0.2, getTimeFromClientX(e.clientX)));
      state.splices[state.draggingSpliceIndex] = t;
      setPlayheadTime(t, true);
      renderTimelineOverlays();
      return;
    }
    if (state.isScrubbing) {
      setPlayheadTime(getTimeFromClientX(e.clientX), true);
    }
    if (state.isAudioStageScrubbing) {
      setPlayheadTime(getTimeFromAudioStageX(e.clientX), true);
    }
  });

  window.addEventListener('mouseup', () => {
    if (state.draggingSpliceIndex !== -1) {
      state.splices.sort((a, b) => a - b);
      state.draggingSpliceIndex = -1;
      renderTimelineOverlays();
      renderSegments();
    }
    state.isScrubbing = false;
    state.isAudioStageScrubbing = false;
  });

  function getTimeFromAudioStageX(clientX) {
    if (!state.video || !el.audioStageWaveWrap) return 0;
    const rect = el.audioStageWaveWrap.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * state.video.duration;
  }

  if (el.audioStageWaveWrap) {
    el.audioStageWaveWrap.addEventListener('mousedown', (e) => {
      if (!isAudioMode()) return;
      state.isAudioStageScrubbing = true;
      setPlayheadTime(getTimeFromAudioStageX(e.clientX), true);
    });
    el.audioStageWaveWrap.addEventListener('mousemove', (e) => {
      if (!isAudioMode()) return;
      const rect = el.audioStageWaveWrap.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const t = (x / rect.width) * state.video.duration;
      el.audioStageHover.classList.remove('hidden');
      el.audioStageHover.style.left = `${x}px`;
      el.audioStageHoverTime.textContent = formatTime(t, true);
      if (x > rect.width - 96) {
        el.audioStageHoverTime.style.left = 'auto';
        el.audioStageHoverTime.style.right = '6px';
      } else {
        el.audioStageHoverTime.style.left = '6px';
        el.audioStageHoverTime.style.right = 'auto';
      }
    });
    el.audioStageWaveWrap.addEventListener('mouseleave', () => {
      el.audioStageHover.classList.add('hidden');
    });
  }

  el.timelineTrack.addEventListener('mousemove', (e) => {
    if (!state.video) return;
    const rect = el.timelineTrack.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const t = (x / rect.width) * state.video.duration;
    el.hoverIndicator.classList.remove('hidden');
    el.hoverIndicator.style.left = `${x}px`;
    el.hoverTooltip.textContent = formatTime(t, true);
    // Flip tooltip near right edge
    if (x > rect.width - 90) {
      el.hoverTooltip.style.left = 'auto';
      el.hoverTooltip.style.right = '6px';
    } else {
      el.hoverTooltip.style.left = '6px';
      el.hoverTooltip.style.right = 'auto';
    }
  });

  el.timelineTrack.addEventListener('mouseleave', () => {
    el.hoverIndicator.classList.add('hidden');
  });

  // Zoom control
  el.zoomSlider.addEventListener('input', () => {
    state.zoom = parseFloat(el.zoomSlider.value) || 1;
    el.zoomValue.textContent = `${state.zoom}x`;
    el.timelineTrack.style.width = `${state.zoom * 100}%`;
    renderTimeRuler();
    renderWaveform();
  });

  // --- Loading a Source Video ---
  async function loadSourceVideo(filePath) {
    if (!filePath || !filePath.trim()) {
      showBanner('Please select or enter a source video file path.', 'error');
      return;
    }

    hideBanner();
    showBanner('Analyzing video file…', 'info');
    el.loadSourceBtn.disabled = true;

    try {
      const info = await api('/api/probe', {
        method: 'POST',
        body: JSON.stringify({ path: filePath.trim() }),
      });

      state.video = info;
      state.currentTime = 0;
      state.splices = [];
      state.manualTrackOverrides = {};
      state.splitJob = null;
      state.useFallbackFrames = false;
      el.exportProgressBox.classList.add('hidden');
      if (el.downloadAllZipBtn) el.downloadAllZipBtn.classList.add('hidden');

      const audioOnly = info.mediaType === 'audio';
      if (!isCloudMode()) {
        el.sourcePathInput.value = info.path;
        if (info.defaultOutputDir && (!state.outputDirManuallySet || !el.outputDirInput.value.trim())) {
          el.outputDirInput.value = info.defaultOutputDir;
        }
      }
      el.emptyState.classList.add('hidden');
      el.fallbackFrame.classList.add('hidden');
      el.fallbackNotice.classList.add('hidden');

      el.videoContainer.classList.toggle('audio-mode', audioOnly);
      el.timelineTrack.classList.toggle('audio-mode', audioOnly);
      el.audioStage.classList.toggle('hidden', !audioOnly);
      el.videoPlayer.classList.toggle('hidden', audioOnly);
      el.timelineHeading.textContent = audioOnly ? 'Audio Timeline' : 'Thumbnail Timeline';

      // Update metadata strip
      if (audioOnly) {
        const sr = info.sampleRate ? `${(info.sampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz` : null;
        const ch = info.channelLayout || (info.channels ? `${info.channels}ch` : null);
        const kbps = info.bitRate ? `${Math.round(info.bitRate / 1000)} kbps` : null;
        const audioSpecPills = [info.audioCodec, sr, ch, kbps]
          .filter(Boolean)
          .map((v) => `<span class="meta-pill">${escapeHtml(v)}</span>`)
          .join('');
        el.videoMetaBar.innerHTML = `
          <strong>${escapeHtml(info.name)}</strong>
          <span class="meta-pill format">AUDIO · ${escapeHtml(info.extension.toUpperCase())}</span>
          <span class="meta-pill">${formatTime(info.duration, false)}</span>
          ${audioSpecPills}
          <span class="meta-pill">${formatBytes(info.size)}</span>
        `;
        el.audioStageFilename.textContent = info.name;
        el.audioStageSpecs.innerHTML = `
          <span class="meta-pill format">${escapeHtml(info.extension.replace('.', '').toUpperCase())}</span>
          ${audioSpecPills}
        `;
      } else {
        const resolution = info.width && info.height ? `${info.width}×${info.height}` : 'Unknown res';
        const codecs = [info.videoCodec, info.audioCodec].filter(Boolean).join(' / ') || 'unknown';
        el.videoMetaBar.innerHTML = `
          <strong>${escapeHtml(info.name)}</strong>
          <span class="meta-pill format">${escapeHtml(info.extension.toUpperCase())}</span>
          <span class="meta-pill">${formatTime(info.duration, false)}</span>
          <span class="meta-pill">${resolution}${info.fps ? ` @ ${info.fps}fps` : ''}</span>
          <span class="meta-pill">${escapeHtml(codecs)}</span>
          <span class="meta-pill">${formatBytes(info.size)}</span>
        `;
      }

      // Enable controls
      el.playPauseBtn.disabled = false;
      el.speedSelect.disabled = false;
      el.spliceBtn.disabled = false;
      el.zoomSlider.disabled = false;
      document.querySelectorAll('[data-seek]').forEach((btn) => (btn.disabled = false));

      el.durationLabel.textContent = formatTime(info.duration, true);
      el.currentTimeLabel.textContent = formatTime(0, true);
      el.playhead.style.left = '0%';
      el.zoomSlider.value = '1';
      el.zoomValue.textContent = '1x';
      el.timelineTrack.style.width = '100%';

      if (info.browserPlayable) {
        el.videoPlayer.src = `/api/stream?path=${encodeURIComponent(info.path)}`;
        el.videoPlayer.load();
      } else if (!audioOnly) {
        el.videoPlayer.removeAttribute('src');
        activateFallbackMode();
      } else {
        el.videoPlayer.src = `/api/stream?path=${encodeURIComponent(info.path)}`;
        el.videoPlayer.load();
      }

      renderTimeRuler();
      parseTrackList();
      updateFilenamePreview();
      renderSegments();
      if (audioOnly) {
        if (state.thumbPollTimer) {
          clearInterval(state.thumbPollTimer);
          state.thumbPollTimer = null;
        }
        el.thumbStatusLabel.textContent = 'Zoomable audio waveform';
        updateAudioStageActiveSegment();
        renderAudioSpectrum();
      } else {
        startThumbnails(info);
      }
      startWaveform(info);
      showBanner(`Loaded "${info.name}" (${formatTime(info.duration, false)}). Scrub the timeline and click Splice Here to mark cuts.`, 'success');
      return true;
    } catch (err) {
      showBanner(`Failed to load video: ${err.message}`, 'error');
      return false;
    } finally {
      el.loadSourceBtn.disabled = false;
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function startThumbnails(info) {
    if (state.thumbPollTimer) clearInterval(state.thumbPollTimer);
    el.thumbStatusLabel.textContent = 'Starting thumbnail generation…';
    el.filmstrip.innerHTML = '<div class="filmstrip-empty">Extracting video thumbnails…</div>';

    try {
      const job = await api('/api/thumbnails/start', {
        method: 'POST',
        body: JSON.stringify({
          path: info.path,
          hash: info.hash,
          duration: info.duration,
        }),
      });
      state.thumbJob = job;
      renderFilmstrip(job);

      if (job.status !== 'done') {
        state.thumbPollTimer = setInterval(async () => {
          try {
            const updated = await api(`/api/thumbnails/status/${encodeURIComponent(job.jobId)}`);
            state.thumbJob = updated;
            renderFilmstrip(updated);
            if (updated.status === 'done' || updated.status === 'error') {
              clearInterval(state.thumbPollTimer);
              state.thumbPollTimer = null;
            }
          } catch (_) {
            clearInterval(state.thumbPollTimer);
            state.thumbPollTimer = null;
          }
        }, 500);
      }
    } catch (err) {
      el.thumbStatusLabel.textContent = `Thumbnail error: ${err.message}`;
    }
  }

  // --- Audio Waveform ---
  function renderAudioStageWaveform() {
    if (!isAudioMode() || !el.audioStageCanvas) return;
    const canvas = el.audioStageCanvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cssWidth = canvas.clientWidth || 700;
    const cssHeight = canvas.clientHeight || 160;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.max(1, Math.round(cssWidth * dpr));
    const bh = Math.max(1, Math.round(cssHeight * dpr));
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const dur = state.video ? state.video.duration : 0;
    const segments = getSegments();

    // Soft segment background shading
    if (dur > 0) {
      for (const seg of segments) {
        const x0 = (seg.start / dur) * cssWidth;
        const w = ((seg.end - seg.start) / dur) * cssWidth;
        if (seg.ignored) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
        } else {
          ctx.fillStyle = seg.color.replace(/0\.34\)$/, '0.12)');
        }
        ctx.fillRect(x0, 0, w, cssHeight);
      }
    }

    const midY = cssHeight / 2;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(cssWidth, midY);
    ctx.stroke();

    // Waveform bars (played region highlighted vs unplayed)
    const peaks = state.waveformPeaks;
    const playX = dur > 0 ? (state.currentTime / dur) * cssWidth : 0;

    if (peaks && peaks.length > 0) {
      const maxHalfH = midY - 10;
      const numBars = Math.max(1, Math.floor(cssWidth / 2.5));
      const peaksPerBar = peaks.length / numBars;

      const playedGrad = ctx.createLinearGradient(0, 8, 0, cssHeight - 8);
      playedGrad.addColorStop(0, '#38bdf8');
      playedGrad.addColorStop(0.5, '#818cf8');
      playedGrad.addColorStop(1, '#38bdf8');

      const unplayedGrad = ctx.createLinearGradient(0, 8, 0, cssHeight - 8);
      unplayedGrad.addColorStop(0, 'rgba(91, 140, 255, 0.42)');
      unplayedGrad.addColorStop(0.5, 'rgba(148, 163, 184, 0.35)');
      unplayedGrad.addColorStop(1, 'rgba(91, 140, 255, 0.42)');

      for (let b = 0; b < numBars; b++) {
        const startIdx = Math.floor(b * peaksPerBar);
        const endIdx = Math.min(peaks.length, Math.max(startIdx + 1, Math.floor((b + 1) * peaksPerBar)));
        let peak = 0;
        for (let i = startIdx; i < endIdx; i++) {
          if (peaks[i] > peak) peak = peaks[i];
        }
        const x = b * 2.5;
        const halfH = Math.max(1.5, peak * maxHalfH);
        ctx.fillStyle = x <= playX ? playedGrad : unplayedGrad;
        ctx.fillRect(x, midY - halfH, 1.8, halfH * 2);
      }
    }

    // Splice markers
    if (dur > 0) {
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1.5;
      for (const t of state.splices) {
        const sx = (t / dur) * cssWidth;
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, cssHeight);
        ctx.stroke();
      }

      // Playhead
      ctx.strokeStyle = '#ff4d6d';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(playX, 0);
      ctx.lineTo(playX, cssHeight);
      ctx.stroke();
    }
  }

  function renderWaveform() {
    const canvas = el.waveformCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cssWidth = el.timelineTrack.clientWidth || 800;
    const cssHeight = (el.waveformStrip && el.waveformStrip.clientHeight) || (isAudioMode() ? 96 : 44);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxBackingWidth = 16000;
    const backingWidth = Math.max(1, Math.min(Math.round(cssWidth * dpr), maxBackingWidth));
    const backingHeight = Math.max(1, Math.round(cssHeight * dpr));

    if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
      canvas.width = backingWidth;
      canvas.height = backingHeight;
    }

    ctx.setTransform(backingWidth / cssWidth, 0, 0, backingHeight / cssHeight, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const midY = cssHeight / 2;
    // Subtle center baseline
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(cssWidth, midY);
    ctx.stroke();

    const peaks = state.waveformPeaks;
    if (!peaks || peaks.length === 0) return;

    const grad = ctx.createLinearGradient(0, 2, 0, cssHeight - 2);
    grad.addColorStop(0, '#38bdf8');
    grad.addColorStop(0.5, '#60a5fa');
    grad.addColorStop(1, '#38bdf8');
    ctx.fillStyle = grad;

    const maxHalfH = midY - 3;
    // Draw 1 bar per ~2 CSS pixels (downsampling or stretching smoothly across zoom levels)
    const barStep = cssWidth / peaks.length;
    if (barStep >= 1.5) {
      const barWidth = Math.max(1, barStep - 0.5);
      for (let i = 0; i < peaks.length; i++) {
        const amp = peaks[i];
        const halfH = Math.max(1, amp * maxHalfH);
        ctx.fillRect(i * barStep, midY - halfH, barWidth, halfH * 2);
      }
    } else {
      const numBars = Math.max(1, Math.floor(cssWidth / 2));
      const peaksPerBar = peaks.length / numBars;
      for (let b = 0; b < numBars; b++) {
        const startIdx = Math.floor(b * peaksPerBar);
        const endIdx = Math.min(peaks.length, Math.max(startIdx + 1, Math.floor((b + 1) * peaksPerBar)));
        let peak = 0;
        for (let i = startIdx; i < endIdx; i++) {
          if (peaks[i] > peak) peak = peaks[i];
        }
        const halfH = Math.max(1, peak * maxHalfH);
        ctx.fillRect(b * 2, midY - halfH, 1.5, halfH * 2);
      }
    }
  }

  async function startWaveform(info) {
    if (state.waveformPollTimer) {
      clearInterval(state.waveformPollTimer);
      state.waveformPollTimer = null;
    }
    state.waveformPeaks = [];
    renderWaveform();

    if (!info.audioCodec) {
      el.waveformLabel.textContent = 'No audio track detected';
      el.waveformLabel.classList.remove('hidden');
      return;
    }

    el.waveformLabel.textContent = 'Analyzing audio waveform…';
    el.waveformLabel.classList.remove('hidden');

    try {
      const job = await api('/api/waveform/start', {
        method: 'POST',
        body: JSON.stringify({
          path: info.path,
          hash: info.hash,
          duration: info.duration,
          hasAudio: Boolean(info.audioCodec),
        }),
      });

      const applyJob = (data) => {
        if (data.status === 'done') {
          state.waveformPeaks = data.peaks || [];
          el.waveformLabel.classList.add('hidden');
          if (el.audioStageStatus) el.audioStageStatus.classList.add('hidden');
          renderWaveform();
          renderAudioStageWaveform();
          return true;
        }
        if (data.status === 'no_audio') {
          el.waveformLabel.textContent = 'No audio track detected';
          el.waveformLabel.classList.remove('hidden');
          if (el.audioStageStatus) {
            el.audioStageStatus.textContent = 'No audio track detected';
            el.audioStageStatus.classList.remove('hidden');
          }
          return true;
        }
        if (data.status === 'error') {
          const msg = data.error
            ? `Audio waveform error: ${data.error}`
            : 'Audio waveform unavailable';
          el.waveformLabel.textContent = msg;
          el.waveformLabel.classList.remove('hidden');
          if (el.audioStageStatus) {
            el.audioStageStatus.textContent = msg;
            el.audioStageStatus.classList.remove('hidden');
          }
          return true;
        }
        const pct = Math.round((data.progress || 0) * 100);
        const progressMsg = `Analyzing audio waveform… ${pct}%`;
        el.waveformLabel.textContent = progressMsg;
        if (el.audioStageStatus && isAudioMode()) {
          el.audioStageStatus.textContent = progressMsg;
          el.audioStageStatus.classList.remove('hidden');
        }
        return false;
      };

      if (!applyJob(job)) {
        state.waveformPollTimer = setInterval(async () => {
          try {
            const updated = await api(`/api/waveform/status/${encodeURIComponent(job.jobId)}`);
            if (applyJob(updated)) {
              clearInterval(state.waveformPollTimer);
              state.waveformPollTimer = null;
            }
          } catch (err) {
            clearInterval(state.waveformPollTimer);
            state.waveformPollTimer = null;
            el.waveformLabel.textContent = `Audio waveform unavailable (${err.message})`;
          }
        }, 400);
      }
    } catch (err) {
      const needsRestart = /\b(404|405)\b/.test(err.message);
      el.waveformLabel.textContent = needsRestart
        ? 'Restart Video Splitter server to enable audio waveform'
        : `Audio waveform unavailable (${err.message})`;
      el.waveformLabel.classList.remove('hidden');
    }
  }

  // --- Splitting / Export ---
  async function startSplit() {
    if (!state.video) return;
    const segments = getSegments().filter((s) => !s.ignored);
    if (segments.length === 0) return;

    const outputDir = el.outputDirInput.value.trim();
    const mode = el.accurateCutCheckbox.checked ? 'accurate' : 'copy';
    const overwrite = el.overwriteCheckbox.checked;

    el.splitVideoBtn.disabled = true;
    el.cancelSplitBtn.classList.remove('hidden');
    if (el.downloadAllZipBtn) el.downloadAllZipBtn.classList.add('hidden');
    el.exportProgressBox.classList.remove('hidden');
    el.exportProgressLabel.textContent = `Starting split (0 / ${segments.length})…`;
    el.exportProgressPct.textContent = '0%';
    el.exportProgressFill.style.width = '0%';
    hideBanner();

    try {
      const job = await api('/api/split', {
        method: 'POST',
        body: JSON.stringify({
          sourcePath: state.video.path,
          outputDir,
          mode,
          overwrite,
          mediaType: state.video.mediaType || 'video',
          segments: segments.map((s) => ({
            start: s.start,
            end: s.end,
            filename: s.filename,
          })),
        }),
      });
      state.splitJob = job;
      renderSegments();

      if (state.splitPollTimer) clearInterval(state.splitPollTimer);
      state.splitPollTimer = setInterval(async () => {
        try {
          const updated = await api(`/api/split/status/${encodeURIComponent(job.jobId)}`);
          state.splitJob = updated;
          const pct = Math.round((updated.overallProgress || 0) * 100);
          el.exportProgressFill.style.width = `${pct}%`;
          el.exportProgressPct.textContent = `${pct}%`;

          if (updated.status === 'running') {
            const cur = updated.segments[updated.currentIndex];
            el.exportProgressLabel.textContent = `Splitting ${updated.currentIndex + 1} / ${updated.total}: ${cur ? cur.filename : ''}`;
          } else {
            clearInterval(state.splitPollTimer);
            state.splitPollTimer = null;
            el.cancelSplitBtn.classList.add('hidden');
            el.splitVideoBtn.disabled = false;

            if (updated.status === 'done') {
              if (isCloudMode()) {
                el.exportProgressLabel.textContent = `Done! ${updated.completedCount} clips ready to download.`;
                showBanner(`Successfully split ${updated.completedCount} clips. Download individually or as a ZIP.`, 'success');
                if (updated.zipUrl && el.downloadAllZipBtn) {
                  el.downloadAllZipBtn.href = updated.zipUrl;
                  el.downloadAllZipBtn.classList.remove('hidden');
                }
              } else {
                el.exportProgressLabel.textContent = `Done! ${updated.completedCount} files saved to ${updated.outputDir}`;
                showBanner(`Successfully created ${updated.completedCount} video files in ${updated.outputDir}`, 'success');
              }
            } else if (updated.status === 'cancelled') {
              el.exportProgressLabel.textContent = 'Split cancelled.';
              showBanner('Split job was cancelled.', 'info');
            } else {
              el.exportProgressLabel.textContent = 'Finished with some errors.';
              if (isCloudMode() && updated.zipUrl && el.downloadAllZipBtn) {
                el.downloadAllZipBtn.href = updated.zipUrl;
                el.downloadAllZipBtn.classList.remove('hidden');
              }
              showBanner('Split finished with errors. Check the segments list for details.', 'error');
            }
          }
          renderSegments();
        } catch (err) {
          clearInterval(state.splitPollTimer);
          state.splitPollTimer = null;
          el.cancelSplitBtn.classList.add('hidden');
          el.splitVideoBtn.disabled = false;
          showBanner(`Error checking split progress: ${err.message}`, 'error');
        }
      }, 350);
    } catch (err) {
      el.cancelSplitBtn.classList.add('hidden');
      el.splitVideoBtn.disabled = false;
      showBanner(`Split failed to start: ${err.message}`, 'error');
    }
  }

  async function cancelSplit() {
    if (!state.splitJob) return;
    try {
      await api(`/api/split/cancel/${encodeURIComponent(state.splitJob.jobId)}`, { method: 'POST' });
    } catch (_) {}
  }

  // --- Tracklist & Timecodes Export ---
  function buildTracklistExportText() {
    const exportSegments = getSegments().filter((s) => !s.ignored);
    return exportSegments
      .map((seg) => `${formatTime(seg.start, false)} ${seg.trackName}`)
      .join('\n');
  }

  async function copyTracklistExport() {
    const text = buildTracklistExportText();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      const original = el.copyTracklistBtn.textContent;
      el.copyTracklistBtn.textContent = 'Copied!';
      setTimeout(() => {
        el.copyTracklistBtn.textContent = original;
      }, 1500);
    } catch (err) {
      showBanner(`Could not copy to clipboard: ${err.message}`, 'error');
    }
  }

  function downloadTracklistExport() {
    const text = buildTracklistExportText();
    if (!text) return;
    const prefix = sanitizeFilenamePart(el.prefixInput.value);
    const sourceStem = state.video
      ? sanitizeFilenamePart(state.video.name.replace(/\.[^.]+$/, ''))
      : 'video';
    const filename = `${prefix || sourceStem}-tracklist.txt`;
    const blob = new Blob([text + '\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showBanner(`Exported timecodes & track list as "${filename}".`, 'success');
  }

  // --- Full Project / Settings JSON Export & Import ---
  function buildSettingsExportObject() {
    const segments = getSegments();
    const shiftVal = parseFloat(el.shiftAmountInput.value);

    return {
      app: 'video-splitter',
      version: 1,
      exportedAt: new Date().toISOString(),
      sourcePath: state.video ? state.video.path : el.sourcePathInput.value.trim(),
      outputDir: el.outputDirInput.value.trim(),
      naming: {
        prefix: el.prefixInput.value,
        convention: el.conventionSelect.value,
        customTemplate: el.customTemplateInput.value,
        padding: el.paddingSelect.value,
        spaceHandling: el.spaceHandlingSelect.value,
      },
      trackList: {
        rawText: el.trackListInput.value,
        stripLeadingNumbers: el.stripLeadingNumbersCheckbox.checked,
        manualOverrides: { ...state.manualTrackOverrides },
      },
      splices: [...state.splices],
      segments: segments.map((s) => ({
        index: s.index,
        exportIndex: s.exportIndex,
        start: s.start,
        end: s.end,
        duration: s.duration,
        startTimecode: formatTime(s.start, true),
        endTimecode: formatTime(s.end, true),
        ignored: s.ignored,
        trackName: s.trackName,
        filename: s.filename,
      })),
      options: {
        ignoreFirst: el.ignoreFirstCheckbox.checked,
        ignoreLast: el.ignoreLastCheckbox.checked,
        accurateCut: el.accurateCutCheckbox.checked,
        overwrite: el.overwriteCheckbox.checked,
      },
      timeline: {
        zoom: state.zoom,
        shiftAmount: Number.isFinite(shiftVal) && shiftVal > 0 ? shiftVal : 1,
      },
    };
  }

  function exportSettingsJson() {
    const payload = buildSettingsExportObject();
    const prefix = sanitizeFilenamePart(el.prefixInput.value);
    const sourceStem = state.video
      ? sanitizeFilenamePart(state.video.name.replace(/\.[^.]+$/, ''))
      : 'video-splitter';
    const filename = `${prefix || sourceStem}-settings.json`;
    const blob = new Blob([JSON.stringify(payload, null, 2) + '\n'], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showBanner(`Exported settings JSON as "${filename}".`, 'success');
  }

  function applySelectIfValid(selectEl, value) {
    if (value === undefined || value === null) return;
    const strVal = String(value);
    const hasOption = Array.from(selectEl.options || []).some((opt) => opt.value === strVal);
    if (hasOption) selectEl.value = strVal;
  }

  async function importSettingsObject(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Settings file must contain a JSON object.');
    }

    // 1. Load source video first if provided and different from currently loaded video (local mode only)
    let sourceWarning = null;
    if (!isCloudMode() && typeof data.sourcePath === 'string' && data.sourcePath.trim()) {
      const targetPath = data.sourcePath.trim();
      if (!state.video || state.video.path !== targetPath) {
        const loaded = await loadSourceVideo(targetPath);
        if (!loaded) {
          sourceWarning = `Source video could not be loaded from "${targetPath}" (settings were still restored).`;
        }
      }
    }

    // 2. Restore output directory
    if (typeof data.outputDir === 'string') {
      const trimmedOut = data.outputDir.trim();
      el.outputDirInput.value = trimmedOut;
      state.outputDirManuallySet = trimmedOut.length > 0;
    }

    // 3. Restore naming convention settings
    if (data.naming && typeof data.naming === 'object') {
      if (typeof data.naming.prefix === 'string') {
        el.prefixInput.value = data.naming.prefix;
      }
      applySelectIfValid(el.conventionSelect, data.naming.convention);
      if (typeof data.naming.customTemplate === 'string') {
        el.customTemplateInput.value = data.naming.customTemplate;
      }
      el.customTemplateField.classList.toggle('hidden', el.conventionSelect.value !== 'custom');
      applySelectIfValid(el.paddingSelect, data.naming.padding);
      applySelectIfValid(el.spaceHandlingSelect, data.naming.spaceHandling);
    }

    // 4. Restore options
    if (data.options && typeof data.options === 'object') {
      if (typeof data.options.ignoreFirst === 'boolean') {
        el.ignoreFirstCheckbox.checked = data.options.ignoreFirst;
      }
      if (typeof data.options.ignoreLast === 'boolean') {
        el.ignoreLastCheckbox.checked = data.options.ignoreLast;
      }
      if (typeof data.options.accurateCut === 'boolean') {
        el.accurateCutCheckbox.checked = data.options.accurateCut;
      }
      if (typeof data.options.overwrite === 'boolean') {
        el.overwriteCheckbox.checked = data.options.overwrite;
      }
    }

    // 5. Restore track list & manual overrides
    if (data.trackList && typeof data.trackList === 'object') {
      if (typeof data.trackList.rawText === 'string') {
        el.trackListInput.value = data.trackList.rawText;
      }
      if (typeof data.trackList.stripLeadingNumbers === 'boolean') {
        el.stripLeadingNumbersCheckbox.checked = data.trackList.stripLeadingNumbers;
      }
      if (data.trackList.manualOverrides && typeof data.trackList.manualOverrides === 'object') {
        const cleaned = {};
        for (const [k, v] of Object.entries(data.trackList.manualOverrides)) {
          if (typeof v === 'string') cleaned[k] = v;
        }
        state.manualTrackOverrides = cleaned;
      } else {
        state.manualTrackOverrides = {};
      }
    }

    // 6. Restore splice points (clamped to loaded video duration if a video is loaded)
    if (Array.isArray(data.splices)) {
      const validSplices = data.splices
        .map((n) => Number(n))
        .filter((n) => Number.isFinite(n) && n > 0);
      if (state.video) {
        const dur = state.video.duration;
        const clamped = validSplices
          .filter((t) => t > 0.2 && t < dur - 0.2)
          .sort((a, b) => a - b);
        const deduped = [];
        for (const t of clamped) {
          if (deduped.length === 0 || t - deduped[deduped.length - 1] >= 0.25) {
            deduped.push(t);
          }
        }
        state.splices = deduped;
      } else {
        state.splices = [...new Set(validSplices)].sort((a, b) => a - b);
      }
    }

    // 7. Restore timeline zoom & shift amount
    if (data.timeline && typeof data.timeline === 'object') {
      const z = parseFloat(data.timeline.zoom);
      if (Number.isFinite(z) && z >= 1 && z <= 20) {
        state.zoom = z;
        el.zoomSlider.value = String(z);
        el.zoomValue.textContent = `${z}x`;
        el.timelineTrack.style.width = `${z * 100}%`;
      }
      const sh = parseFloat(data.timeline.shiftAmount);
      if (Number.isFinite(sh) && sh > 0) {
        el.shiftAmountInput.value = String(sh);
      }
    }

    state.splitJob = null;
    parseTrackList();
    updateFilenamePreview();
    renderTimeRuler();
    renderWaveform();
    renderSegments();

    if (sourceWarning) {
      showBanner(sourceWarning, 'error');
    } else {
      const spliceCount = state.splices.length;
      showBanner(
        `Imported settings (${spliceCount} splice ${spliceCount === 1 ? 'point' : 'points'}, ${state.trackNames.length} ${state.trackNames.length === 1 ? 'track' : 'tracks'}).`,
        'success'
      );
    }
  }

  async function handleImportSettingsFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await importSettingsObject(parsed);
    } catch (err) {
      showBanner(`Failed to import settings JSON: ${err.message}`, 'error');
    } finally {
      el.importSettingsFileInput.value = '';
    }
  }

  // --- Event Wiring ---
  async function browseSourceFile() {
    if (isCloudMode()) {
      el.cloudFileInput.click();
      return;
    }
    try {
      el.browseSourceBtn.disabled = true;
      const res = await api('/api/pick-file', { method: 'POST', body: '{}' });
      if (res.path) {
        el.sourcePathInput.value = res.path;
        await loadSourceVideo(res.path);
      }
    } catch (err) {
      showBanner(err.message, 'error');
    } finally {
      el.browseSourceBtn.disabled = false;
    }
  }

  if (el.cloudUploadBtn) {
    el.cloudUploadBtn.addEventListener('click', () => el.cloudFileInput.click());
  }
  if (el.cloudFileInput) {
    el.cloudFileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) uploadCloudFile(file);
    });
  }
  if (el.cancelUploadBtn) {
    el.cancelUploadBtn.addEventListener('click', () => {
      if (state.activeUpload) {
        state.activeUpload.cancelled = true;
        if (state.activeUpload.xhr) state.activeUpload.xhr.abort();
      }
    });
  }

  // Drag & drop upload in Cloud Mode
  el.videoContainer.addEventListener('dragover', (e) => {
    if (!isCloudMode()) return;
    e.preventDefault();
    el.videoContainer.classList.add('drop-active');
  });
  el.videoContainer.addEventListener('dragleave', () => {
    el.videoContainer.classList.remove('drop-active');
  });
  el.videoContainer.addEventListener('drop', (e) => {
    el.videoContainer.classList.remove('drop-active');
    if (!isCloudMode()) return;
    e.preventDefault();
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) uploadCloudFile(file);
  });

  // Passphrase auth dialog wiring
  if (el.authDialog) {
    el.authDialog.addEventListener('cancel', (e) => {
      if (state.authRequired && !state.authenticated) e.preventDefault();
    });
  }
  if (el.authForm) {
    el.authForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const passphrase = el.authPassphraseInput.value;
      el.authSubmitBtn.disabled = true;
      el.authErrorText.classList.add('hidden');
      try {
        await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ passphrase }),
        });
        state.authenticated = true;
        el.authPassphraseInput.value = '';
        el.authDialog.close();
        if (el.signOutBtn) el.signOutBtn.classList.remove('hidden');
      } catch (err) {
        el.authErrorText.textContent = err.message || 'Incorrect passphrase.';
        el.authErrorText.classList.remove('hidden');
        el.authPassphraseInput.select();
      } finally {
        el.authSubmitBtn.disabled = false;
      }
    });
  }
  if (el.signOutBtn) {
    el.signOutBtn.addEventListener('click', async () => {
      try {
        await api('/api/auth/logout', { method: 'POST', body: '{}' });
      } catch (_) {}
      state.authenticated = false;
      el.signOutBtn.classList.add('hidden');
      openAuthDialog();
    });
  }

  async function browseOutputFolder() {
    try {
      el.browseOutputBtn.disabled = true;
      const res = await api('/api/pick-folder', {
        method: 'POST',
        body: JSON.stringify({ defaultDir: el.outputDirInput.value.trim() }),
      });
      if (res.path) {
        el.outputDirInput.value = res.path;
        state.outputDirManuallySet = true;
      }
    } catch (err) {
      showBanner(err.message, 'error');
    } finally {
      el.browseOutputBtn.disabled = false;
    }
  }

  el.browseSourceBtn.addEventListener('click', browseSourceFile);
  el.emptyBrowseBtn.addEventListener('click', browseSourceFile);
  el.loadSourceBtn.addEventListener('click', () => loadSourceVideo(el.sourcePathInput.value));
  el.sourcePathInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadSourceVideo(el.sourcePathInput.value);
  });

  el.browseOutputBtn.addEventListener('click', browseOutputFolder);
  el.outputDirInput.addEventListener('input', () => {
    state.outputDirManuallySet = el.outputDirInput.value.trim().length > 0;
  });
  el.openOutputBtn.addEventListener('click', async () => {
    try {
      await api('/api/open-folder', {
        method: 'POST',
        body: JSON.stringify({ path: el.outputDirInput.value.trim() }),
      });
    } catch (err) {
      showBanner(err.message, 'error');
    }
  });

  // Video player events
  el.videoPlayer.addEventListener('timeupdate', () => {
    if (!state.isScrubbing && state.draggingSpliceIndex === -1 && state.video) {
      setPlayheadTime(el.videoPlayer.currentTime, false);
    }
  });
  el.videoPlayer.addEventListener('play', () => {
    updatePlayButtonIcon();
    if (isAudioMode()) startSpectrumLoop();
  });
  el.videoPlayer.addEventListener('pause', () => {
    updatePlayButtonIcon();
    if (isAudioMode()) renderAudioSpectrum();
  });
  el.videoPlayer.addEventListener('ended', () => {
    updatePlayButtonIcon();
    if (isAudioMode()) renderAudioSpectrum();
  });
  el.videoPlayer.addEventListener('error', () => {
    if (state.video && !isAudioMode() && !state.useFallbackFrames) {
      activateFallbackMode();
    }
  });

  el.playPauseBtn.addEventListener('click', togglePlayPause);
  el.speedSelect.addEventListener('change', () => {
    el.videoPlayer.playbackRate = parseFloat(el.speedSelect.value) || 1;
  });

  document.querySelectorAll('[data-seek]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const delta = parseFloat(btn.dataset.seek);
      setPlayheadTime(state.currentTime + delta, true);
    });
  });

  function readShiftAmount() {
    const raw = el.shiftAmountInput.value.trim();
    const amount = Math.abs(parseFloat(raw));
    if (!Number.isFinite(amount) || amount <= 0) {
      showBanner('Enter a shift amount greater than 0 seconds.', 'error');
      return null;
    }
    return amount;
  }

  el.prevSpliceBtn.addEventListener('click', jumpToPreviousSplice);
  el.nextSpliceBtn.addEventListener('click', jumpToNextSplice);
  el.spliceBtn.addEventListener('click', () => addSpliceAt(state.currentTime));
  el.shiftMinusBtn.addEventListener('click', () => {
    const amount = readShiftAmount();
    if (amount !== null) shiftAllSplices(-amount);
  });
  el.shiftPlusBtn.addEventListener('click', () => {
    const amount = readShiftAmount();
    if (amount !== null) shiftAllSplices(amount);
  });
  el.clearSplicesBtn.addEventListener('click', clearAllSplices);

  // Naming & Track list events
  el.prefixInput.addEventListener('input', () => {
    updateFilenamePreview();
    renderSegments();
  });
  el.conventionSelect.addEventListener('change', () => {
    el.customTemplateField.classList.toggle('hidden', el.conventionSelect.value !== 'custom');
    updateFilenamePreview();
    renderSegments();
  });
  el.customTemplateInput.addEventListener('input', () => {
    updateFilenamePreview();
    renderSegments();
  });
  el.paddingSelect.addEventListener('change', () => {
    updateFilenamePreview();
    renderSegments();
  });
  el.spaceHandlingSelect.addEventListener('change', () => {
    updateFilenamePreview();
    renderSegments();
  });
  el.trackListInput.addEventListener('input', parseTrackList);
  el.stripLeadingNumbersCheckbox.addEventListener('change', parseTrackList);
  el.ignoreFirstCheckbox.addEventListener('change', () => {
    state.splitJob = null;
    updateFilenamePreview();
    renderSegments();
  });
  el.ignoreLastCheckbox.addEventListener('change', () => {
    state.splitJob = null;
    updateFilenamePreview();
    renderSegments();
  });

  el.importTimestampsBtn.addEventListener('click', () => {
    if (!state.video || state.detectedTimestamps.length === 0) return;
    const dur = state.video.duration;
    // Skip timestamp 0:00 (already start of video), keep valid interior timestamps
    const cuts = state.detectedTimestamps
      .map((t) => t.time)
      .filter((t) => t > 0.2 && t < dur - 0.2)
      .sort((a, b) => a - b);
    state.splices = [...new Set(cuts)];
    state.manualTrackOverrides = {};
    renderTimelineOverlays();
    renderSegments();
    showBanner(`Applied ${state.splices.length} splice points from pasted timestamps.`, 'success');
  });

  el.splitVideoBtn.addEventListener('click', startSplit);
  el.cancelSplitBtn.addEventListener('click', cancelSplit);
  el.copyTracklistBtn.addEventListener('click', copyTracklistExport);
  el.exportTracklistBtn.addEventListener('click', downloadTracklistExport);
  el.exportSettingsBtn.addEventListener('click', exportSettingsJson);
  el.importSettingsBtn.addEventListener('click', () => el.importSettingsFileInput.click());
  el.importSettingsFileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    handleImportSettingsFile(file);
  });

  // Keyboard shortcuts (ignored when typing in inputs/textareas)
  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (!state.video) return;

    if (e.code === 'Space') {
      e.preventDefault();
      togglePlayPause();
    } else if (e.key === 's' || e.key === 'S') {
      e.preventDefault();
      addSpliceAt(state.currentTime);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setPlayheadTime(state.currentTime - (e.shiftKey ? 5 : 1), true);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setPlayheadTime(state.currentTime + (e.shiftKey ? 5 : 1), true);
    } else if (e.key === ',') {
      e.preventDefault();
      const frame = state.video.fps ? 1 / state.video.fps : 1 / 30;
      setPlayheadTime(state.currentTime - frame, true);
    } else if (e.key === '.') {
      e.preventDefault();
      const frame = state.video.fps ? 1 / state.video.fps : 1 / 30;
      setPlayheadTime(state.currentTime + frame, true);
    } else if (e.key === '[') {
      e.preventDefault();
      jumpToPreviousSplice();
    } else if (e.key === ']') {
      e.preventDefault();
      jumpToNextSplice();
    }
  });

  // --- Resizable Panels (persisted to localStorage) ---
  const LAYOUT_STORAGE_KEY = 'videoSplitterLayout';
  let savedLayout = {};

  function loadSavedLayout() {
    try {
      const raw = window.localStorage && window.localStorage.getItem(LAYOUT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') savedLayout = parsed;
      }
    } catch (_) {}
  }

  function persistLayout() {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(savedLayout));
      }
    } catch (_) {}
  }

  function applySidebarWidth(widthPx) {
    if (!el.workspace) return;
    if (!widthPx) {
      el.workspace.style.removeProperty('--sidebar-width');
      delete savedLayout.sidebarWidth;
      return;
    }
    const maxSidebar = Math.max(320, Math.min(760, (el.workspace.clientWidth || window.innerWidth) - 420));
    const clamped = Math.round(Math.max(280, Math.min(maxSidebar, widthPx)));
    el.workspace.style.setProperty('--sidebar-width', `${clamped}px`);
    savedLayout.sidebarWidth = clamped;
  }

  function applyPlayerHeight(heightPx) {
    if (!el.videoContainer) return;
    if (!heightPx) {
      el.videoContainer.classList.remove('custom-height');
      el.videoContainer.style.removeProperty('height');
      delete savedLayout.playerHeight;
      return;
    }
    const maxH = Math.max(320, Math.min(820, Math.round(window.innerHeight * 0.85)));
    const clamped = Math.round(Math.max(180, Math.min(maxH, heightPx)));
    el.videoContainer.classList.add('custom-height');
    el.videoContainer.style.height = `${clamped}px`;
    savedLayout.playerHeight = clamped;
  }

  function applyTimelineHeight(heightPx) {
    if (!el.timelineTrack) return;
    if (!heightPx) {
      el.timelineTrack.style.removeProperty('height');
      delete savedLayout.timelineHeight;
      return;
    }
    const clamped = Math.round(Math.max(120, Math.min(440, heightPx)));
    el.timelineTrack.style.height = `${clamped}px`;
    savedLayout.timelineHeight = clamped;
  }

  function applySegmentsHeight(heightPx) {
    if (!el.segmentsList) return;
    if (!heightPx) {
      el.segmentsList.style.removeProperty('--segments-height');
      el.segmentsList.style.removeProperty('--segments-max-height');
      delete savedLayout.segmentsHeight;
      return;
    }
    const maxH = Math.max(260, Math.min(780, Math.round(window.innerHeight * 0.78)));
    const clamped = Math.round(Math.max(140, Math.min(maxH, heightPx)));
    el.segmentsList.style.setProperty('--segments-height', `${clamped}px`);
    el.segmentsList.style.setProperty('--segments-max-height', `${clamped}px`);
    savedLayout.segmentsHeight = clamped;
  }

  function refreshCanvasesAfterResize() {
    if (state.video) {
      renderTimeRuler();
      renderWaveform();
      if (isAudioMode()) {
        renderAudioStageWaveform();
        renderAudioSpectrum();
      }
    }
  }

  function bindResizer(handleEl, orientation, onStart, onMove, onReset) {
    if (!handleEl) return;
    const bodyClass = orientation === 'vertical' ? 'is-resizing-col' : 'is-resizing-row';

    handleEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      handleEl.classList.add('resizing');
      document.body.classList.add(bodyClass);
      const startCtx = onStart(e);

      const handleMove = (ev) => {
        onMove(ev, startCtx);
        refreshCanvasesAfterResize();
      };

      const handleUp = () => {
        handleEl.classList.remove('resizing');
        document.body.classList.remove(bodyClass);
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', handleUp);
        persistLayout();
        refreshCanvasesAfterResize();
      };

      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', handleUp);
    });

    handleEl.addEventListener('dblclick', () => {
      onReset();
      persistLayout();
      refreshCanvasesAfterResize();
    });
  }

  function initPanelResizers() {
    loadSavedLayout();
    if (savedLayout.sidebarWidth) applySidebarWidth(savedLayout.sidebarWidth);
    if (savedLayout.playerHeight) applyPlayerHeight(savedLayout.playerHeight);
    if (savedLayout.timelineHeight) applyTimelineHeight(savedLayout.timelineHeight);
    if (savedLayout.segmentsHeight) applySegmentsHeight(savedLayout.segmentsHeight);

    bindResizer(
      el.sidebarResizer,
      'vertical',
      (e) => {
        const sidebarEl = document.querySelector('.sidebar-column');
        return {
          startX: e.clientX,
          startWidth: sidebarEl ? sidebarEl.getBoundingClientRect().width : 400,
        };
      },
      (e, ctx) => {
        // Dragging left widens the right sidebar; dragging right narrows it
        applySidebarWidth(ctx.startWidth + (ctx.startX - e.clientX));
      },
      () => applySidebarWidth(null)
    );

    bindResizer(
      el.playerResizer,
      'horizontal',
      (e) => ({
        startY: e.clientY,
        startHeight: el.videoContainer ? el.videoContainer.getBoundingClientRect().height : 360,
      }),
      (e, ctx) => {
        applyPlayerHeight(ctx.startHeight + (e.clientY - ctx.startY));
      },
      () => applyPlayerHeight(null)
    );

    bindResizer(
      el.timelineResizer,
      'horizontal',
      (e) => ({
        startY: e.clientY,
        startHeight: el.timelineTrack ? el.timelineTrack.getBoundingClientRect().height : 172,
      }),
      (e, ctx) => {
        applyTimelineHeight(ctx.startHeight + (e.clientY - ctx.startY));
      },
      () => applyTimelineHeight(null)
    );

    bindResizer(
      el.segmentsResizer,
      'horizontal',
      (e) => ({
        startY: e.clientY,
        startHeight: el.segmentsList ? el.segmentsList.getBoundingClientRect().height : 280,
      }),
      (e, ctx) => {
        applySegmentsHeight(ctx.startHeight + (e.clientY - ctx.startY));
      },
      () => applySegmentsHeight(null)
    );
  }

  window.addEventListener('resize', () => {
    if (savedLayout.sidebarWidth) applySidebarWidth(savedLayout.sidebarWidth);
    refreshCanvasesAfterResize();
  });

  // --- Initial Boot ---
  async function init() {
    initPanelResizers();
    try {
      const cfg = await api('/api/config');
      state.mode = cfg.mode === 'cloud' ? 'cloud' : 'local';
      state.authRequired = Boolean(cfg.authRequired);
      state.authenticated = cfg.authenticated !== false;
      state.sessionTtlHours = cfg.sessionTtlHours || 6;
      state.maxUploadBytes = cfg.maxUploadBytes || 0;

      if (isCloudMode()) {
        el.localSourceGroup.classList.add('hidden');
        el.localOutputGroup.classList.add('hidden');
        el.cloudUploadGroup.classList.remove('hidden');
        if (el.overwriteOptionLabel) el.overwriteOptionLabel.classList.add('hidden');
        el.emptyBrowseBtn.textContent = 'Upload Video or Audio';
      }

      if (state.authRequired && state.authenticated && el.signOutBtn) {
        el.signOutBtn.classList.remove('hidden');
      }

      if (cfg.ffmpeg && cfg.ffmpeg.available) {
        el.ffmpegBadge.textContent = isCloudMode()
          ? `Cloud mode · Lossless split · Auto-deletes after ${state.sessionTtlHours}h`
          : 'FFmpeg ready · Lossless format-preserving split';
      } else {
        el.ffmpegBadge.textContent = 'FFmpeg not found!';
        showBanner('FFmpeg was not detected. Please install FFmpeg (e.g. brew install ffmpeg).', 'error');
      }

      updateFilenamePreview();

      if (state.authRequired && !state.authenticated) {
        openAuthDialog();
      }
    } catch (err) {
      showBanner(`Could not connect to server: ${err.message}`, 'error');
    }
  }

  init();
})();
