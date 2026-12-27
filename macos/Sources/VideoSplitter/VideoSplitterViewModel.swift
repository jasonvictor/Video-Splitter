import AppKit
import AVFoundation
import CoreMedia
import Foundation
import Observation
import UniformTypeIdentifiers

@MainActor
@Observable
final class VideoSplitterViewModel {
    // Services
    let ffmpeg = FFmpegService()

    // FFmpeg status
    var ffmpegAvailable = false
    var ffmpegBadgeText = "Checking FFmpeg…"

    // Media & Playback
    var media: MediaInfo?
    var sourcePathInput = ""
    var outputDirInput = ""
    var outputDirManuallySet = false

    let player = AVPlayer()
    var isPlaying = false
    var playbackRate: Float = 1.0
    var currentTime: Double = 0
    var useFallbackFrames = false
    var fallbackFrameImage: NSImage?
    var isLoadingMedia = false

    // Timeline & Splices
    var splices: [Double] = []
    var thumbnails: [ThumbnailItem] = []
    var thumbCompleted = 0
    var thumbTotal = 0
    var waveformPeaks: [Float] = []
    var waveformProgress: Double = 0
    var waveformHasAudio = true
    var zoom: Double = 1.0
    var shiftAmountText = "1"
    var showClearConfirmation = false

    // Naming Convention
    var prefix = ""
    var namingConvention: NamingConventionPreset = .numPrefixTrackDash
    var customTemplate = "{num}-{prefix}-{track}"
    var paddingMode: NumberPaddingMode = .auto
    var spaceHandling: SpaceHandlingMode = .keep

    // Track List
    var trackListRawText = ""
    var stripLeadingNumbers = true
    var manualTrackOverrides: [Int: String] = [:]

    // Export Options & Progress
    var ignoreFirst = false
    var ignoreLast = false
    var accurateCut = false
    var overwriteExisting = false

    var isSplitting = false
    var splitOverallProgress: Double = 0
    var splitProgressLabel = ""
    var segmentSplitStates: [Int: SplitSegmentState] = [:]

    // Banner
    var banner: StatusBannerMessage?
    var copyTracklistFeedback = false

    // Internal tasks / observers
    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    private var thumbTask: Task<Void, Never>?
    private var waveformTask: Task<Void, Never>?
    private var fallbackFrameTask: Task<Void, Never>?
    private var splitTask: Task<Void, Never>?
    private var splitProcessBox: CancellableProcessBox?

    init() {
        setupPlayerObservers()
        Task {
            await checkFFmpeg()
        }
    }

    // MARK: - Derived State

    var isAudioMode: Bool {
        media?.mediaType == .audio
    }

    var parsedTrackList: (tracks: [String], timestamps: [DetectedTimestamp]) {
        TrackListParser.parse(rawText: trackListRawText, stripLeadingNumbers: stripLeadingNumbers)
    }

    var trackNames: [String] {
        parsedTrackList.tracks
    }

    var detectedTimestamps: [DetectedTimestamp] {
        parsedTrackList.timestamps
    }

    var segments: [MediaSegment] {
        guard let media else { return [] }
        let points = [0.0] + splices + [media.duration]
        let totalRaw = points.count - 1

        var exportTotal = 0
        var rawSegments: [(index: Int, start: Double, end: Double, duration: Double, ignored: Bool)] = []
        rawSegments.reserveCapacity(totalRaw)

        for i in 0..<totalRaw {
            let ignored = (ignoreFirst && i == 0) || (ignoreLast && i == totalRaw - 1)
            if !ignored { exportTotal += 1 }
            rawSegments.append((i, points[i], points[i + 1], max(0, points[i + 1] - points[i]), ignored))
        }

        var exportIdx = 0
        let tracks = trackNames
        return rawSegments.map { raw in
            if raw.ignored {
                return MediaSegment(
                    id: raw.index,
                    index: raw.index,
                    exportIndex: -1,
                    start: raw.start,
                    end: raw.end,
                    duration: raw.duration,
                    ignored: true,
                    trackName: "",
                    filename: nil,
                    colorIndex: 0
                )
            }
            let curIdx = exportIdx
            exportIdx += 1
            let defaultName = curIdx < tracks.count
                ? tracks[curIdx]
                : String(format: "Track %02d", curIdx + 1)
            let name = manualTrackOverrides[curIdx] ?? defaultName
            let filename = Formatters.buildOutputFilename(
                index: curIdx,
                totalCount: exportTotal,
                trackName: name,
                ext: media.extensionName,
                prefix: prefix,
                convention: namingConvention,
                customTemplate: customTemplate,
                padding: paddingMode,
                spaceHandling: spaceHandling
            )
            return MediaSegment(
                id: raw.index,
                index: raw.index,
                exportIndex: curIdx,
                start: raw.start,
                end: raw.end,
                duration: raw.duration,
                ignored: false,
                trackName: name,
                filename: filename,
                colorIndex: curIdx
            )
        }
    }

    var exportSegments: [MediaSegment] {
        segments.filter { !$0.ignored }
    }

    var filenamePreview: String {
        let sampleTrack = trackNames.first ?? "trackname"
        let total = max(exportSegments.count, trackNames.count, 1)
        let ext = media?.extensionName ?? ".mp4"
        return Formatters.buildOutputFilename(
            index: 0,
            totalCount: total,
            trackName: sampleTrack,
            ext: ext,
            prefix: prefix,
            convention: namingConvention,
            customTemplate: customTemplate,
            padding: paddingMode,
            spaceHandling: spaceHandling
        )
    }

    var hasPreviousSplice: Bool {
        guard media != nil else { return false }
        return splices.contains { $0 < currentTime - 0.2 }
    }

    var hasNextSplice: Bool {
        guard media != nil else { return false }
        return splices.contains { $0 > currentTime + 0.2 }
    }

    var activeSegmentDescription: String {
        let segs = segments
        guard let cur = segs.first(where: { currentTime >= $0.start && currentTime <= $0.end }) ?? segs.first else {
            return ""
        }
        if cur.ignored {
            return "Ignored segment (\(Formatters.formatTime(cur.start, includeTenths: false)) – \(Formatters.formatTime(cur.end, includeTenths: false)))"
        }
        return String(format: "Segment #%02d · %@", cur.exportIndex + 1, cur.trackName)
    }

    var thumbStatusText: String {
        guard let media else {
            return "Load a video or audio file to generate timeline"
        }
        if media.mediaType == .audio {
            if waveformPeaks.isEmpty {
                return "Analyzing audio waveform (\(Int(waveformProgress * 100))%)…"
            }
            return "Audio waveform ready"
        }
        if thumbTotal == 0 {
            return "Preparing thumbnails…"
        }
        if thumbCompleted >= thumbTotal {
            return "\(thumbTotal) thumbnails ready across full video"
        }
        return "Generating thumbnails: \(thumbCompleted) / \(thumbTotal)…"
    }

    // MARK: - Setup & FFmpeg Check

    private func setupPlayerObservers() {
        let interval = CMTime(seconds: 0.05, preferredTimescale: 600)
        timeObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
            MainActor.assumeIsolated {
                guard let self, self.media != nil else { return }
                let sec = time.seconds
                if sec.isFinite && sec >= 0 {
                    self.currentTime = min(self.media?.duration ?? sec, sec)
                }
                self.isPlaying = self.player.timeControlStatus == .playing
            }
        }

        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.isPlaying = false
            }
        }
    }

    func checkFFmpeg() async {
        let status = await ffmpeg.checkAvailability()
        ffmpegAvailable = status.available
        if status.available {
            ffmpegBadgeText = "FFmpeg ready · Lossless format-preserving split"
        } else {
            ffmpegBadgeText = "FFmpeg not found!"
            showBanner("FFmpeg was not detected. Please install FFmpeg (e.g. brew install ffmpeg).", kind: .error)
        }
    }

    // MARK: - Native File / Folder Pickers

    func browseSourceFile() {
        let panel = NSOpenPanel()
        panel.title = "Select Source Video or Audio"
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.allowedContentTypes = [.movie, .audiovisualContent, .audio, .mpeg4Movie, .quickTimeMovie, .mp3, .wav, .aiff]
        panel.allowsOtherFileTypes = true

        if panel.runModal() == .OK, let url = panel.url {
            sourcePathInput = url.path
            Task {
                await loadMedia(at: url.path)
            }
        }
    }

    func browseOutputFolder() {
        let panel = NSOpenPanel()
        panel.title = "Select Output Folder"
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        if !outputDirInput.isEmpty {
            panel.directoryURL = URL(fileURLWithPath: outputDirInput)
        }
        if panel.runModal() == .OK, let url = panel.url {
            outputDirInput = url.path
            outputDirManuallySet = true
        }
    }

    func openOutputFolderInFinder() {
        let dirPath = outputDirInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !dirPath.isEmpty else {
            showBanner("No output folder selected yet.", kind: .info)
            return
        }
        let url = URL(fileURLWithPath: dirPath, isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        NSWorkspace.shared.open(url)
    }

    // MARK: - Load Media

    @discardableResult
    func loadMedia(at rawPath: String) async -> Bool {
        let trimmed = rawPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            showBanner("Please enter or browse for a video or audio file path.", kind: .error)
            return false
        }

        isLoadingMedia = true
        banner = nil
        thumbTask?.cancel()
        waveformTask?.cancel()
        fallbackFrameTask?.cancel()
        player.pause()
        isPlaying = false

        do {
            let info = try await ffmpeg.probeMedia(at: trimmed)
            self.media = info
            self.sourcePathInput = info.path
            if !outputDirManuallySet || outputDirInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                self.outputDirInput = info.defaultOutputDir
            }

            self.currentTime = 0
            self.splices = []
            self.manualTrackOverrides = [:]
            self.segmentSplitStates = [:]
            self.splitOverallProgress = 0
            self.splitProgressLabel = ""
            self.thumbnails = []
            self.thumbCompleted = 0
            self.thumbTotal = 0
            self.waveformPeaks = []
            self.waveformProgress = 0
            self.waveformHasAudio = info.hasAudio
            self.fallbackFrameImage = nil

            if info.nativePlayable {
                self.useFallbackFrames = false
                let item = AVPlayerItem(url: URL(fileURLWithPath: info.path))
                player.replaceCurrentItem(with: item)
            } else {
                self.useFallbackFrames = true
                player.replaceCurrentItem(with: nil)
                requestFallbackFrame(at: 0)
            }

            if info.mediaType == .video {
                startThumbnailGeneration(for: info)
            }
            if info.hasAudio {
                startWaveformExtraction(for: info)
            }

            isLoadingMedia = false
            // Clear text field focus so playback & splice shortcuts work immediately
            NSApp.keyWindow?.makeFirstResponder(nil)
            return true
        } catch {
            isLoadingMedia = false
            showBanner("Could not load media: \(error.localizedDescription)", kind: .error)
            return false
        }
    }

    private func startThumbnailGeneration(for info: MediaInfo) {
        thumbTask?.cancel()
        thumbTask = Task { [weak self] in
            guard let self else { return }
            await self.ffmpeg.generateThumbnails(for: info) { [weak self] items, completed, total in
                Task { @MainActor in
                    guard let self, self.media?.hash == info.hash else { return }
                    self.thumbnails = items
                    self.thumbCompleted = completed
                    self.thumbTotal = total
                }
            }
        }
    }

    private func startWaveformExtraction(for info: MediaInfo) {
        waveformTask?.cancel()
        waveformTask = Task { [weak self] in
            guard let self else { return }
            let peaks = await self.ffmpeg.extractWaveform(for: info) { [weak self] prog in
                Task { @MainActor in
                    guard let self, self.media?.hash == info.hash else { return }
                    self.waveformProgress = prog
                }
            }
            guard !Task.isCancelled, self.media?.hash == info.hash else { return }
            self.waveformPeaks = peaks
            self.waveformProgress = 1.0
            self.waveformHasAudio = !peaks.isEmpty
        }
    }

    private func requestFallbackFrame(at time: Double) {
        guard let media, useFallbackFrames, media.mediaType == .video else { return }
        fallbackFrameTask?.cancel()
        let path = media.path
        fallbackFrameTask = Task {
            try? await Task.sleep(for: .milliseconds(90))
            guard !Task.isCancelled else { return }
            let img = await ffmpeg.extractPreviewFrame(filePath: path, timeSeconds: time)
            guard !Task.isCancelled else { return }
            self.fallbackFrameImage = img
        }
    }

    // MARK: - Playback Controls

    func togglePlayPause() {
        guard media != nil, !useFallbackFrames else { return }
        if isPlaying {
            player.pause()
            isPlaying = false
        } else {
            if let dur = media?.duration, currentTime >= dur - 0.1 {
                seek(to: 0)
            }
            player.playImmediately(atRate: playbackRate)
            isPlaying = true
        }
    }

    func setPlaybackRate(_ rate: Float) {
        playbackRate = rate
        if isPlaying {
            player.rate = rate
        }
    }

    func seek(to seconds: Double) {
        guard let media else { return }
        let clamped = max(0, min(media.duration, seconds))
        currentTime = clamped

        if useFallbackFrames {
            requestFallbackFrame(at: clamped)
        } else {
            let target = CMTime(seconds: clamped, preferredTimescale: 600)
            player.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero)
        }
    }

    func stepSeconds(_ delta: Double) {
        seek(to: currentTime + delta)
    }

    func stepFrames(_ frames: Int) {
        let fps = media?.fps ?? 30.0
        let frameDur = 1.0 / max(1.0, fps)
        seek(to: currentTime + Double(frames) * frameDur)
    }

    // MARK: - Splice Controls

    func addSpliceAtCurrentTime() {
        addSplice(at: currentTime)
    }

    func addSplice(at timeSec: Double) {
        guard let media else { return }
        let t = max(0.2, min(media.duration - 0.2, timeSec))
        if splices.contains(where: { abs($0 - t) < 0.25 }) {
            showBanner("A splice already exists near \(Formatters.formatTime(t, includeTenths: true)).", kind: .info)
            return
        }
        splices.append(t)
        splices.sort()
        banner = nil
    }

    func updateSplice(at index: Int, to timeSec: Double) {
        guard let media, index >= 0 && index < splices.count else { return }
        let t = max(0.2, min(media.duration - 0.2, timeSec))
        splices[index] = t
        seek(to: t)
    }

    func finishDraggingSplice() {
        splices.sort()
    }

    func removeSplice(at index: Int) {
        guard index >= 0 && index < splices.count else { return }
        splices.remove(at: index)
    }

    func jumpToPreviousSplice() {
        guard media != nil else { return }
        for t in splices.reversed() where t < currentTime - 0.2 {
            seek(to: t)
            return
        }
    }

    func jumpToNextSplice() {
        guard media != nil else { return }
        for t in splices where t > currentTime + 0.2 {
            seek(to: t)
            return
        }
    }

    func shiftAllSplices(direction: Double) {
        guard let media, !splices.isEmpty else { return }
        guard let rawAmount = Double(shiftAmountText.trimmingCharacters(in: .whitespacesAndNewlines)),
              rawAmount.isFinite, rawAmount > 0 else {
            showBanner("Enter a shift amount greater than 0 seconds.", kind: .error)
            return
        }
        let delta = abs(rawAmount) * (direction < 0 ? -1.0 : 1.0)
        let minT = 0.2
        let maxT = max(minT, media.duration - 0.2)

        var clampedCount = 0
        let shifted = splices.map { t -> Double in
            let raw = ((t + delta) * 1000).rounded() / 1000
            let clamped = max(minT, min(maxT, raw))
            if clamped != raw { clampedCount += 1 }
            return clamped
        }.sorted()

        var deduped: [Double] = []
        for t in shifted {
            if let last = deduped.last, t - last < 0.25 {
                continue
            }
            deduped.append(t)
        }
        let droppedCount = shifted.count - deduped.count

        splices = deduped
        segmentSplitStates = [:]

        let sign = delta > 0 ? "+" : ""
        var notes: [String] = []
        if clampedCount > 0 { notes.append("\(clampedCount) clamped to bounds") }
        if droppedCount > 0 { notes.append("\(droppedCount) merged at boundary") }
        let suffix = notes.isEmpty ? "" : " (\(notes.joined(separator: ", ")))"
        showBanner(
            "Shifted \(deduped.count) splice \(deduped.count == 1 ? "point" : "points") by \(sign)\(delta)s\(suffix).",
            kind: notes.isEmpty ? .info : .error
        )
    }

    func confirmClearAllSplices() {
        splices = []
        manualTrackOverrides = [:]
        segmentSplitStates = [:]
    }

    func applyDetectedTimestamps() {
        guard let media else { return }
        let cuts = detectedTimestamps
            .map(\.time)
            .filter { $0 > 0.2 && $0 < media.duration - 0.2 }
            .sorted()
        var unique: [Double] = []
        for t in cuts {
            if let last = unique.last, abs(t - last) < 0.25 { continue }
            unique.append(t)
        }
        splices = unique
        manualTrackOverrides = [:]
        showBanner("Applied \(unique.count) splice points from pasted timestamps.", kind: .success)
    }

    func setManualTrackName(exportIndex: Int, name: String) {
        manualTrackOverrides[exportIndex] = name
    }

    // MARK: - Split Execution

    func startSplit() {
        guard let media, !isSplitting else { return }
        let toExport = exportSegments
        guard !toExport.isEmpty else {
            showBanner("No segments to export.", kind: .error)
            return
        }

        let outDirRaw = outputDirInput.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedOutDir = outDirRaw.isEmpty ? media.defaultOutputDir : outDirRaw
        do {
            try FileManager.default.createDirectory(atPath: resolvedOutDir, withIntermediateDirectories: true)
        } catch {
            showBanner("Could not create output folder: \(error.localizedDescription)", kind: .error)
            return
        }

        let box = CancellableProcessBox()
        splitProcessBox = box
        isSplitting = true
        splitOverallProgress = 0
        splitProgressLabel = "Splitting 1 / \(toExport.count)…"
        segmentSplitStates = Dictionary(uniqueKeysWithValues: toExport.map { ($0.exportIndex, .pending) })
        banner = nil

        let sourcePath = media.path
        let sourceExt = media.extensionName
        let isAudioOnly = media.mediaType == .audio
        let accurate = accurateCut
        let overwrite = overwriteExisting

        splitTask = Task { [weak self] in
            guard let self else { return }
            var completedCount = 0
            var hadErrors = false

            for (idx, seg) in toExport.enumerated() {
                if box.cancelled || Task.isCancelled {
                    segmentSplitStates[seg.exportIndex] = .cancelled
                    continue
                }

                segmentSplitStates[seg.exportIndex] = .running(progress: 0)
                splitProgressLabel = "Splitting \(idx + 1) / \(toExport.count): \(seg.filename ?? seg.trackName)"

                if seg.duration <= 0.05 {
                    segmentSplitStates[seg.exportIndex] = .skipped(reason: "Segment too short")
                    completedCount += 1
                    splitOverallProgress = Double(completedCount) / Double(toExport.count)
                    continue
                }

                var baseName = Formatters.sanitizeFilenamePart(seg.filename ?? "segment_\(idx + 1)")
                if baseName.isEmpty { baseName = "segment_\(idx + 1)" }
                if !baseName.lowercased().hasSuffix(sourceExt.lowercased()) {
                    baseName += sourceExt
                }

                var outURL = URL(fileURLWithPath: resolvedOutDir).appendingPathComponent(baseName)
                if !overwrite && FileManager.default.fileExists(atPath: outURL.path) {
                    let stem = String(baseName.dropLast(sourceExt.count))
                    var suffix = 1
                    while FileManager.default.fileExists(
                        atPath: URL(fileURLWithPath: resolvedOutDir).appendingPathComponent("\(stem) (\(suffix))\(sourceExt)").path
                    ) {
                        suffix += 1
                    }
                    outURL = URL(fileURLWithPath: resolvedOutDir).appendingPathComponent("\(stem) (\(suffix))\(sourceExt)")
                }

                let result = await ffmpeg.splitSegment(
                    sourcePath: sourcePath,
                    outputPath: outURL.path,
                    start: seg.start,
                    duration: seg.duration,
                    isAudioOnly: isAudioOnly,
                    accurateCut: accurate,
                    processBox: box
                ) { [weak self] segProgress in
                    Task { @MainActor in
                        guard let self else { return }
                        self.segmentSplitStates[seg.exportIndex] = .running(progress: segProgress)
                        self.splitOverallProgress = (Double(completedCount) + segProgress) / Double(toExport.count)
                    }
                }

                switch result {
                case .success(let size):
                    segmentSplitStates[seg.exportIndex] = .done(size: size, outputPath: outURL.path)
                    completedCount += 1
                case .failure(let err):
                    if err is CancellationError || box.cancelled {
                        segmentSplitStates[seg.exportIndex] = .cancelled
                    } else {
                        hadErrors = true
                        segmentSplitStates[seg.exportIndex] = .error(message: err.localizedDescription)
                    }
                }
                splitOverallProgress = Double(completedCount) / Double(toExport.count)
            }

            isSplitting = false
            splitProcessBox = nil

            if box.cancelled {
                splitProgressLabel = "Split cancelled."
                showBanner("Split job was cancelled.", kind: .info)
            } else if hadErrors {
                splitProgressLabel = "Finished with some errors."
                showBanner("Split finished with errors. Check the segments list for details.", kind: .error)
            } else {
                splitOverallProgress = 1.0
                splitProgressLabel = "Done! \(completedCount) files saved to \(resolvedOutDir)"
                showBanner("Successfully created \(completedCount) files in \(resolvedOutDir)", kind: .success)
            }
        }
    }

    func cancelSplit() {
        splitProcessBox?.cancel()
        splitTask?.cancel()
    }

    // MARK: - Tracklist & Timecodes Export

    func buildTracklistExportText() -> String {
        exportSegments
            .map { "\(Formatters.formatTime($0.start, includeTenths: false)) \($0.trackName)" }
            .joined(separator: "\n")
    }

    func copyTracklistToClipboard() {
        let text = buildTracklistExportText()
        guard !text.isEmpty else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        copyTracklistFeedback = true
        Task {
            try? await Task.sleep(for: .milliseconds(1500))
            copyTracklistFeedback = false
        }
    }

    func exportTracklistFile() {
        let text = buildTracklistExportText()
        guard !text.isEmpty else { return }

        let cleanPrefix = Formatters.sanitizeFilenamePart(prefix)
        let sourceStem = media.map {
            Formatters.sanitizeFilenamePart(URL(fileURLWithPath: $0.name).deletingPathExtension().lastPathComponent)
        } ?? "video"
        let defaultName = "\(cleanPrefix.isEmpty ? sourceStem : cleanPrefix)-tracklist.txt"

        let panel = NSSavePanel()
        panel.title = "Export Track List & Timecodes"
        panel.nameFieldStringValue = defaultName
        panel.allowedContentTypes = [.plainText]

        if panel.runModal() == .OK, let url = panel.url {
            do {
                try (text + "\n").write(to: url, atomically: true, encoding: .utf8)
                showBanner("Exported timecodes & track list as \"\(url.lastPathComponent)\".", kind: .success)
            } catch {
                showBanner("Failed to save tracklist: \(error.localizedDescription)", kind: .error)
            }
        }
    }

    // MARK: - Settings JSON Export & Import

    func exportSettingsJSON() {
        let shiftVal = Double(shiftAmountText) ?? 1.0
        var overridesStringKeyed: [String: String] = [:]
        for (k, v) in manualTrackOverrides {
            overridesStringKeyed[String(k)] = v
        }

        let doc = SettingsDocument(
            app: "video-splitter",
            version: 1,
            exportedAt: ISO8601DateFormatter().string(from: Date()),
            sourcePath: media?.path ?? sourcePathInput.trimmingCharacters(in: .whitespacesAndNewlines),
            outputDir: outputDirInput.trimmingCharacters(in: .whitespacesAndNewlines),
            naming: SettingsNaming(
                prefix: prefix,
                convention: namingConvention.rawValue,
                customTemplate: customTemplate,
                padding: paddingMode.rawValue,
                spaceHandling: spaceHandling.rawValue
            ),
            trackList: SettingsTrackList(
                rawText: trackListRawText,
                stripLeadingNumbers: stripLeadingNumbers,
                manualOverrides: overridesStringKeyed
            ),
            splices: splices,
            segments: segments.map {
                SettingsSegmentSnapshot(
                    index: $0.index,
                    exportIndex: $0.exportIndex,
                    start: $0.start,
                    end: $0.end,
                    duration: $0.duration,
                    startTimecode: Formatters.formatTime($0.start, includeTenths: true),
                    endTimecode: Formatters.formatTime($0.end, includeTenths: true),
                    ignored: $0.ignored,
                    trackName: $0.trackName,
                    filename: $0.filename
                )
            },
            options: SettingsOptions(
                ignoreFirst: ignoreFirst,
                ignoreLast: ignoreLast,
                accurateCut: accurateCut,
                overwrite: overwriteExisting
            ),
            timeline: SettingsTimeline(
                zoom: zoom,
                shiftAmount: shiftVal > 0 ? shiftVal : 1.0
            )
        )

        let cleanPrefix = Formatters.sanitizeFilenamePart(prefix)
        let sourceStem = media.map {
            Formatters.sanitizeFilenamePart(URL(fileURLWithPath: $0.name).deletingPathExtension().lastPathComponent)
        } ?? "video-splitter"

        let panel = NSSavePanel()
        panel.title = "Export Settings JSON"
        panel.nameFieldStringValue = "\(cleanPrefix.isEmpty ? sourceStem : cleanPrefix)-settings.json"
        panel.allowedContentTypes = [.json]

        if panel.runModal() == .OK, let url = panel.url {
            do {
                let encoder = JSONEncoder()
                encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
                let data = try encoder.encode(doc)
                try data.write(to: url, options: .atomic)
                showBanner("Exported settings JSON as \"\(url.lastPathComponent)\".", kind: .success)
            } catch {
                showBanner("Failed to export settings: \(error.localizedDescription)", kind: .error)
            }
        }
    }

    func importSettingsJSON() {
        let panel = NSOpenPanel()
        panel.title = "Import Settings JSON"
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.allowedContentTypes = [.json]

        guard panel.runModal() == .OK, let url = panel.url else { return }

        Task {
            do {
                let data = try Data(contentsOf: url)
                let doc = try JSONDecoder().decode(SettingsDocument.self, from: data)
                await applySettingsDocument(doc)
            } catch {
                showBanner("Failed to import settings JSON: \(error.localizedDescription)", kind: .error)
            }
        }
    }

    private func applySettingsDocument(_ doc: SettingsDocument) async {
        var sourceWarning: String? = nil

        if let targetPath = doc.sourcePath?.trimmingCharacters(in: .whitespacesAndNewlines),
           !targetPath.isEmpty {
            if media?.path != targetPath {
                let loaded = await loadMedia(at: targetPath)
                if !loaded {
                    sourceWarning = "Source media could not be loaded from \"\(targetPath)\" (settings were still restored)."
                }
            }
        }

        if let outDir = doc.outputDir {
            let trimmed = outDir.trimmingCharacters(in: .whitespacesAndNewlines)
            outputDirInput = trimmed
            outputDirManuallySet = !trimmed.isEmpty
        }

        if let naming = doc.naming {
            if let p = naming.prefix { prefix = p }
            if let conv = naming.convention, let preset = NamingConventionPreset(rawValue: conv) {
                namingConvention = preset
            }
            if let ct = naming.customTemplate { customTemplate = ct }
            if let pad = naming.padding, let mode = NumberPaddingMode(rawValue: pad) {
                paddingMode = mode
            }
            if let sp = naming.spaceHandling, let mode = SpaceHandlingMode(rawValue: sp) {
                spaceHandling = mode
            }
        }

        if let opts = doc.options {
            if let v = opts.ignoreFirst { ignoreFirst = v }
            if let v = opts.ignoreLast { ignoreLast = v }
            if let v = opts.accurateCut { accurateCut = v }
            if let v = opts.overwrite { overwriteExisting = v }
        }

        if let tl = doc.trackList {
            if let raw = tl.rawText { trackListRawText = raw }
            if let strip = tl.stripLeadingNumbers { stripLeadingNumbers = strip }
            var overrides: [Int: String] = [:]
            if let rawOverrides = tl.manualOverrides {
                for (k, v) in rawOverrides {
                    if let idx = Int(k) {
                        overrides[idx] = v
                    }
                }
            }
            manualTrackOverrides = overrides
        }

        if let rawSplices = doc.splices {
            let valid = rawSplices.filter { $0.isFinite && $0 > 0 }
            if let dur = media?.duration {
                let clamped = valid.filter { $0 > 0.2 && $0 < dur - 0.2 }.sorted()
                var deduped: [Double] = []
                for t in clamped {
                    if let last = deduped.last, t - last < 0.25 { continue }
                    deduped.append(t)
                }
                splices = deduped
            } else {
                splices = Array(Set(valid)).sorted()
            }
        }

        if let timeline = doc.timeline {
            if let z = timeline.zoom, z >= 1, z <= 20 {
                zoom = z
            }
            if let sh = timeline.shiftAmount, sh > 0 {
                shiftAmountText = sh.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(sh)) : String(sh)
            }
        }

        segmentSplitStates = [:]

        if let sourceWarning {
            showBanner(sourceWarning, kind: .error)
        } else {
            showBanner(
                "Imported settings (\(splices.count) splice \(splices.count == 1 ? "point" : "points"), \(trackNames.count) \(trackNames.count == 1 ? "track" : "tracks")).",
                kind: .success
            )
        }
    }

    // MARK: - Helpers

    func showBanner(_ text: String, kind: BannerKind) {
        banner = StatusBannerMessage(text: text, kind: kind)
    }

    func dismissBanner() {
        banner = nil
    }
}
