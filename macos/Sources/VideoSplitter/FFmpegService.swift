import AppKit
import CryptoKit
import Foundation

final class CancellableProcessBox: @unchecked Sendable {
    private let lock = NSLock()
    private var process: Process?
    private var isCancelled = false

    func set(_ proc: Process?) {
        lock.lock()
        process = proc
        let shouldTerminate = isCancelled
        lock.unlock()
        if shouldTerminate {
            proc?.terminate()
        }
    }

    func cancel() {
        lock.lock()
        isCancelled = true
        let proc = process
        lock.unlock()
        proc?.terminate()
    }

    var cancelled: Bool {
        lock.lock()
        defer { lock.unlock() }
        return isCancelled
    }
}

enum FFmpegError: LocalizedError {
    case binaryNotFound(String)
    case fileNotFound(String)
    case invalidMedia(String)
    case commandFailed(String)

    var errorDescription: String? {
        switch self {
        case .binaryNotFound(let name):
            return "\(name) was not found. Please install FFmpeg (e.g. brew install ffmpeg)."
        case .fileNotFound(let path):
            return "File not found: \(path)"
        case .invalidMedia(let msg):
            return msg
        case .commandFailed(let msg):
            return msg
        }
    }
}

struct FFmpegStatus: Sendable {
    let available: Bool
    let version: String?
    let ffmpegPath: String
    let ffprobePath: String
}

final class FFmpegService: Sendable {
    let ffmpegPath: String
    let ffprobePath: String
    let thumbsCacheDir: URL
    let waveformsCacheDir: URL

    init() {
        self.ffmpegPath = FFmpegService.findBinary("ffmpeg")
        self.ffprobePath = FFmpegService.findBinary("ffprobe")

        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let base = caches.appendingPathComponent("VideoSplitter", isDirectory: true)
        self.thumbsCacheDir = base.appendingPathComponent("thumbs", isDirectory: true)
        self.waveformsCacheDir = base.appendingPathComponent("waveforms", isDirectory: true)

        try? FileManager.default.createDirectory(at: thumbsCacheDir, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: waveformsCacheDir, withIntermediateDirectories: true)
    }

    private static func findBinary(_ name: String) -> String {
        let candidates = [
            "/opt/homebrew/bin/\(name)",
            "/usr/local/bin/\(name)",
            "/usr/bin/\(name)",
        ]
        for path in candidates where FileManager.default.isExecutableFile(atPath: path) {
            return path
        }
        return name
    }

    func checkAvailability() async -> FFmpegStatus {
        do {
            let (out, _, code) = try await runProcess(executable: ffmpegPath, arguments: ["-version"])
            if code == 0 {
                let firstLine = out.split(separator: "\n").first.map(String.init) ?? "FFmpeg"
                return FFmpegStatus(available: true, version: firstLine, ffmpegPath: ffmpegPath, ffprobePath: ffprobePath)
            }
        } catch {}
        return FFmpegStatus(available: false, version: nil, ffmpegPath: ffmpegPath, ffprobePath: ffprobePath)
    }

    func probeMedia(at filePath: String) async throws -> MediaInfo {
        let resolvedURL = URL(fileURLWithPath: filePath).standardizedFileURL
        let resolvedPath = resolvedURL.path
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: resolvedPath, isDirectory: &isDir), !isDir.boolValue else {
            throw FFmpegError.fileNotFound(resolvedPath)
        }

        let attrs = try FileManager.default.attributesOfItem(atPath: resolvedPath)
        let fileSize = (attrs[.size] as? NSNumber)?.int64Value ?? 0
        let mtimeMs = ((attrs[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0) * 1000.0

        let (stdout, stderr, code) = try await runProcess(
            executable: ffprobePath,
            arguments: [
                "-v", "quiet",
                "-print_format", "json",
                "-show_format",
                "-show_streams",
                resolvedPath
            ]
        )

        guard code == 0, let data = stdout.data(using: .utf8) else {
            throw FFmpegError.commandFailed(stderr.isEmpty ? "ffprobe failed with exit code \(code)" : stderr)
        }

        guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw FFmpegError.invalidMedia("Could not parse ffprobe output.")
        }

        let format = json["format"] as? [String: Any] ?? [:]
        let streams = json["streams"] as? [[String: Any]] ?? []

        let videoStream = streams.first { stream in
            guard (stream["codec_type"] as? String) == "video" else { return false }
            if let disp = stream["disposition"] as? [String: Any],
               let attached = disp["attached_pic"] as? Int,
               attached == 1 {
                return false
            }
            return true
        }
        let audioStream = streams.first { ($0["codec_type"] as? String) == "audio" }

        let durationStr = (format["duration"] as? String)
            ?? (videoStream?["duration"] as? String)
            ?? (audioStream?["duration"] as? String)
            ?? "0"
        let duration = Double(durationStr) ?? 0
        guard duration.isFinite && duration > 0 else {
            throw FFmpegError.invalidMedia("Could not determine media duration. Is this a valid video or audio file?")
        }

        let ext = resolvedURL.pathExtension.isEmpty
            ? (videoStream != nil ? ".mp4" : ".mp3")
            : ".\(resolvedURL.pathExtension.lowercased())"
        let mediaType: MediaType = videoStream != nil ? .video : .audio
        let videoCodec = videoStream?["codec_name"] as? String
        let audioCodec = audioStream?["codec_name"] as? String

        let hashInput = "\(resolvedPath)|\(fileSize)|\(Int64(mtimeMs))"
        let digest = Insecure.SHA1.hash(data: Data(hashInput.utf8))
        let hash = digest.map { String(format: "%02x", $0) }.joined().prefix(16)

        let avVideoExts: Set<String> = [".mp4", ".m4v", ".mov"]
        let avAudioExts: Set<String> = [".mp3", ".wav", ".m4a", ".aac", ".flac", ".aiff", ".aif", ".caf"]
        let avVideoCodecs: Set<String> = ["h264", "hevc", "prores", "mpeg4", "mjpeg", "av1"]
        let nativePlayable: Bool
        if mediaType == .audio {
            nativePlayable = avAudioExts.contains(ext)
        } else {
            nativePlayable = avVideoExts.contains(ext) && (videoCodec == nil || avVideoCodecs.contains(videoCodec!))
        }

        let sampleRate = (audioStream?["sample_rate"] as? String).flatMap(Int.init)
        let channels = audioStream?["channels"] as? Int
        let channelLayout = audioStream?["channel_layout"] as? String
        let bitRate = (format["bit_rate"] as? String).flatMap(Int.init)
        let width = videoStream?["width"] as? Int
        let height = videoStream?["height"] as? Int
        let fps = Self.parseFrameRate((videoStream?["avg_frame_rate"] as? String) ?? (videoStream?["r_frame_rate"] as? String))
        let formatName = (format["format_long_name"] as? String) ?? (format["format_name"] as? String) ?? ext
        let defaultOutputDir = resolvedURL.deletingLastPathComponent().appendingPathComponent("output").path

        return MediaInfo(
            path: resolvedPath,
            name: resolvedURL.lastPathComponent,
            extensionName: ext,
            mediaType: mediaType,
            defaultOutputDir: defaultOutputDir,
            hash: String(hash),
            size: fileSize,
            duration: duration,
            formatName: formatName,
            videoCodec: videoCodec,
            audioCodec: audioCodec,
            sampleRate: sampleRate,
            channels: channels,
            channelLayout: channelLayout,
            bitRate: bitRate,
            width: width,
            height: height,
            fps: fps,
            nativePlayable: nativePlayable
        )
    }

    // MARK: - Parallel Keyframe Thumbnail Extraction

    func generateThumbnails(
        for media: MediaInfo,
        onUpdate: @escaping @Sendable ([ThumbnailItem], Int, Int) -> Void
    ) async {
        let count: Int
        if media.duration <= 60 { count = 24 }
        else if media.duration <= 600 { count = 48 }
        else if media.duration <= 3600 { count = 72 }
        else { count = 96 }

        let thumbDir = thumbsCacheDir.appendingPathComponent("\(media.hash)_\(count)", isDirectory: true)
        try? FileManager.default.createDirectory(at: thumbDir, withIntermediateDirectories: true)

        var items: [ThumbnailItem] = []
        items.reserveCapacity(count)
        for i in 0..<count {
            let time = min(max(0, ((Double(i) + 0.5) / Double(count)) * media.duration), max(0, media.duration - 0.1))
            let fileURL = thumbDir.appendingPathComponent(String(format: "thumb_%04d.jpg", i))
            let exists = FileManager.default.fileExists(atPath: fileURL.path)
                && (((try? FileManager.default.attributesOfItem(atPath: fileURL.path)[.size] as? NSNumber)?.intValue ?? 0) > 0)
            items.append(ThumbnailItem(id: i, index: i, time: time, fileURL: fileURL, ready: exists))
        }

        let initialCompleted = items.filter(\.ready).count
        onUpdate(items, initialCompleted, count)

        let pending = items.filter { !$0.ready }
        if pending.isEmpty { return }

        let concurrency = 4
        let state = ThumbnailProgressState(items: items, completed: initialCompleted)
        let ffmpeg = self.ffmpegPath
        let sourcePath = media.path

        await withTaskGroup(of: Void.self) { group in
            let nextIndex = LockedCounter()
            for _ in 0..<min(concurrency, pending.count) {
                group.addTask {
                    while !Task.isCancelled {
                        let idx = nextIndex.next()
                        if idx >= pending.count { break }
                        let item = pending[idx]
                        _ = try? await self.runProcess(
                            executable: ffmpeg,
                            arguments: [
                                "-hide_banner",
                                "-loglevel", "error",
                                "-y",
                                "-ss", String(format: "%.3f", item.time),
                                "-i", sourcePath,
                                "-frames:v", "1",
                                "-vf", "scale=160:-2",
                                "-q:v", "6",
                                item.fileURL.path
                            ]
                        )
                        let ok = FileManager.default.fileExists(atPath: item.fileURL.path)
                            && (((try? FileManager.default.attributesOfItem(atPath: item.fileURL.path)[.size] as? NSNumber)?.intValue ?? 0) > 0)
                        let snapshot = state.markFinished(index: item.index, ready: ok)
                        if !Task.isCancelled {
                            onUpdate(snapshot.items, snapshot.completed, count)
                        }
                    }
                }
            }
        }
    }

    // MARK: - Streaming Waveform Peak Extraction

    func extractWaveform(
        for media: MediaInfo,
        onProgress: @escaping @Sendable (Double) -> Void
    ) async -> [Float] {
        guard media.hasAudio else { return [] }

        let buckets = 3000
        let sampleRate = 8000
        let cacheURL = waveformsCacheDir.appendingPathComponent("\(media.hash)_\(buckets).json")

        if let data = try? Data(contentsOf: cacheURL),
           let cached = try? JSONDecoder().decode(WaveformCachePayload.self, from: data),
           !cached.peaks.isEmpty {
            onProgress(1.0)
            return cached.peaks
        }

        let expectedSamples = max(1, Int(round(media.duration * Double(sampleRate))))
        let samplesPerBucket = Double(expectedSamples) / Double(buckets)
        let ffmpeg = self.ffmpegPath
        let sourcePath = media.path

        return await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                let proc = Process()
                proc.executableURL = URL(fileURLWithPath: ffmpeg)
                proc.arguments = [
                    "-hide_banner",
                    "-loglevel", "error",
                    "-i", sourcePath,
                    "-vn",
                    "-map", "0:a:0",
                    "-ac", "1",
                    "-ar", "\(sampleRate)",
                    "-f", "s16le",
                    "pipe:1"
                ]

                let outPipe = Pipe()
                let errPipe = Pipe()
                proc.standardOutput = outPipe
                proc.standardError = errPipe

                do {
                    try proc.run()
                } catch {
                    continuation.resume(returning: [])
                    return
                }

                var rawPeaks = [Float](repeating: 0, count: buckets)
                var sampleIndex = 0
                var leftoverByte: UInt8? = nil
                var lastReport = Date.distantPast

                let handle = outPipe.fileHandleForReading
                while true {
                    let chunk = handle.availableData
                    if chunk.isEmpty { break }

                    var bytes = [UInt8]()
                    if let leftover = leftoverByte {
                        bytes.reserveCapacity(chunk.count + 1)
                        bytes.append(leftover)
                        leftoverByte = nil
                    }
                    bytes.append(contentsOf: chunk)

                    if bytes.count % 2 == 1 {
                        leftoverByte = bytes.removeLast()
                    }

                    var i = 0
                    let count = bytes.count
                    while i < count {
                        let lo = UInt16(bytes[i])
                        let hi = UInt16(bytes[i + 1]) << 8
                        let sample = Int16(bitPattern: lo | hi)
                        let val = Float(abs(Int32(sample))) / 32768.0
                        let bucket = min(buckets - 1, Int(Double(sampleIndex) / samplesPerBucket))
                        if val > rawPeaks[bucket] {
                            rawPeaks[bucket] = val
                        }
                        sampleIndex += 1
                        i += 2
                    }

                    let now = Date()
                    if now.timeIntervalSince(lastReport) > 0.15 {
                        lastReport = now
                        let prog = min(0.99, Double(sampleIndex) / Double(expectedSamples))
                        onProgress(prog)
                    }
                }

                proc.waitUntilExit()
                guard sampleIndex > 0 else {
                    continuation.resume(returning: [])
                    return
                }

                let maxPeak = rawPeaks.max() ?? 0
                let scale: Float = maxPeak > 0.001 ? (1.0 / maxPeak) : 1.0
                let normalized = rawPeaks.map { (round($0 * scale * 1000) / 1000) }

                if let encoded = try? JSONEncoder().encode(WaveformCachePayload(peaks: normalized)) {
                    try? encoded.write(to: cacheURL, options: .atomic)
                }

                onProgress(1.0)
                continuation.resume(returning: normalized)
            }
        }
    }

    // MARK: - Single Frame Preview (Fallback for MKV/AVI/WebM)

    func extractPreviewFrame(filePath: String, timeSeconds: Double) async -> NSImage? {
        let safeTime = max(0, timeSeconds)
        let ffmpeg = self.ffmpegPath

        return await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                let proc = Process()
                proc.executableURL = URL(fileURLWithPath: ffmpeg)
                proc.arguments = [
                    "-hide_banner",
                    "-loglevel", "error",
                    "-ss", String(format: "%.3f", safeTime),
                    "-i", filePath,
                    "-frames:v", "1",
                    "-vf", "scale=720:-2",
                    "-f", "image2pipe",
                    "-vcodec", "mjpeg",
                    "-q:v", "5",
                    "pipe:1"
                ]

                let outPipe = Pipe()
                proc.standardOutput = outPipe
                proc.standardError = FileHandle.nullDevice

                do {
                    try proc.run()
                    let data = outPipe.fileHandleForReading.readDataToEndOfFile()
                    proc.waitUntilExit()
                    if proc.terminationStatus == 0, !data.isEmpty, let img = NSImage(data: data) {
                        continuation.resume(returning: img)
                    } else {
                        continuation.resume(returning: nil)
                    }
                } catch {
                    continuation.resume(returning: nil)
                }
            }
        }
    }

    // MARK: - Split Segment Execution

    func splitSegment(
        sourcePath: String,
        outputPath: String,
        start: Double,
        duration: Double,
        isAudioOnly: Bool,
        accurateCut: Bool,
        processBox: CancellableProcessBox,
        onProgress: @escaping @Sendable (Double) -> Void
    ) async -> Result<Int64, Error> {
        var args = ["-hide_banner", "-y"]
        if isAudioOnly {
            args.append(contentsOf: [
                "-ss", String(format: "%.3f", start),
                "-i", sourcePath,
                "-t", String(format: "%.3f", duration),
                "-vn",
                "-map", "0:a:0"
            ])
            if !accurateCut {
                args.append(contentsOf: ["-c:a", "copy"])
            }
            args.append(contentsOf: ["-avoid_negative_ts", "make_zero", outputPath])
        } else if !accurateCut {
            args.append(contentsOf: [
                "-ss", String(format: "%.3f", start),
                "-i", sourcePath,
                "-t", String(format: "%.3f", duration),
                "-map", "0:v?",
                "-map", "0:a?",
                "-c", "copy",
                "-avoid_negative_ts", "make_zero",
                outputPath
            ])
        } else {
            args.append(contentsOf: [
                "-ss", String(format: "%.3f", start),
                "-i", sourcePath,
                "-t", String(format: "%.3f", duration),
                "-map", "0:v?",
                "-map", "0:a?",
                "-avoid_negative_ts", "make_zero",
                outputPath
            ])
        }

        let ffmpeg = self.ffmpegPath

        return await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                if processBox.cancelled {
                    continuation.resume(returning: .failure(CancellationError()))
                    return
                }

                let proc = Process()
                proc.executableURL = URL(fileURLWithPath: ffmpeg)
                proc.arguments = args

                let errPipe = Pipe()
                proc.standardOutput = FileHandle.nullDevice
                proc.standardError = errPipe

                processBox.set(proc)

                do {
                    try proc.run()
                } catch {
                    processBox.set(nil)
                    continuation.resume(returning: .failure(error))
                    return
                }

                var stderrTail = ""
                let handle = errPipe.fileHandleForReading
                while true {
                    let data = handle.availableData
                    if data.isEmpty { break }
                    if let text = String(data: data, encoding: .utf8) {
                        stderrTail = String((stderrTail + text).suffix(2000))
                        if let t = Self.parseFfmpegTime(text), duration > 0 {
                            let pct = min(0.99, max(0, t / duration))
                            onProgress(pct)
                        }
                    }
                }

                proc.waitUntilExit()
                processBox.set(nil)

                if processBox.cancelled {
                    try? FileManager.default.removeItem(atPath: outputPath)
                    continuation.resume(returning: .failure(CancellationError()))
                    return
                }

                if proc.terminationStatus == 0,
                   FileManager.default.fileExists(atPath: outputPath),
                   let attrs = try? FileManager.default.attributesOfItem(atPath: outputPath),
                   let size = (attrs[.size] as? NSNumber)?.int64Value {
                    onProgress(1.0)
                    continuation.resume(returning: .success(size))
                } else {
                    let lines = stderrTail.split(separator: "\n").map(String.init).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
                    let msg = lines.last ?? "ffmpeg exited with code \(proc.terminationStatus)"
                    continuation.resume(returning: .failure(FFmpegError.commandFailed(msg)))
                }
            }
        }
    }

    // MARK: - Helpers

    private func runProcess(executable: String, arguments: [String]) async throws -> (stdout: String, stderr: String, exitCode: Int32) {
        try await withCheckedThrowingContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                let proc = Process()
                proc.executableURL = URL(fileURLWithPath: executable)
                proc.arguments = arguments

                let outPipe = Pipe()
                let errPipe = Pipe()
                proc.standardOutput = outPipe
                proc.standardError = errPipe

                do {
                    try proc.run()
                } catch {
                    continuation.resume(throwing: error)
                    return
                }

                let outData = outPipe.fileHandleForReading.readDataToEndOfFile()
                let errData = errPipe.fileHandleForReading.readDataToEndOfFile()
                proc.waitUntilExit()

                let stdout = String(data: outData, encoding: .utf8) ?? ""
                let stderr = String(data: errData, encoding: .utf8) ?? ""
                continuation.resume(returning: (stdout, stderr, proc.terminationStatus))
            }
        }
    }

    private static func parseFrameRate(_ rateStr: String?) -> Double? {
        guard let rateStr, !rateStr.isEmpty, rateStr != "0/0" else { return nil }
        let parts = rateStr.split(separator: "/")
        if parts.count == 2, let num = Double(parts[0]), let den = Double(parts[1]), den > 0 {
            return (num / den * 1000).rounded() / 1000
        }
        return Double(rateStr)
    }

    private static func parseFfmpegTime(_ text: String) -> Double? {
        guard let regex = try? NSRegularExpression(pattern: #"time=(\d+):(\d+):(\d+(?:\.\d+)?)"#) else {
            return nil
        }
        let matches = regex.matches(in: text, range: NSRange(text.startIndex..., in: text))
        guard let match = matches.last,
              let hRange = Range(match.range(at: 1), in: text),
              let mRange = Range(match.range(at: 2), in: text),
              let sRange = Range(match.range(at: 3), in: text),
              let h = Double(text[hRange]),
              let m = Double(text[mRange]),
              let s = Double(text[sRange]) else {
            return nil
        }
        return h * 3600 + m * 60 + s
    }
}

private struct WaveformCachePayload: Codable {
    let peaks: [Float]
}

private final class LockedCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0

    func next() -> Int {
        lock.lock()
        defer { lock.unlock() }
        let current = value
        value += 1
        return current
    }
}

private final class ThumbnailProgressState: @unchecked Sendable {
    private let lock = NSLock()
    private var items: [ThumbnailItem]
    private var completed: Int

    init(items: [ThumbnailItem], completed: Int) {
        self.items = items
        self.completed = completed
    }

    func markFinished(index: Int, ready: Bool) -> (items: [ThumbnailItem], completed: Int) {
        lock.lock()
        defer { lock.unlock() }
        if index >= 0 && index < items.count {
            items[index].ready = ready
        }
        completed += 1
        return (items, completed)
    }
}
