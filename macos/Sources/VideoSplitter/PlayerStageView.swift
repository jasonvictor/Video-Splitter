import AppKit
import AVFoundation
import AVKit
import SwiftUI
import UniformTypeIdentifiers

struct NativeAVPlayerView: NSViewRepresentable {
    let player: AVPlayer

    func makeNSView(context: Context) -> AVPlayerView {
        let view = AVPlayerView()
        view.player = player
        view.controlsStyle = .none
        view.showsFullScreenToggleButton = false
        view.videoGravity = .resizeAspect
        return view
    }

    func updateNSView(_ nsView: AVPlayerView, context: Context) {
        if nsView.player !== player {
            nsView.player = player
        }
    }
}

struct PlayerStageView: View {
    @Bindable var vm: VideoSplitterViewModel
    @State private var isDropTargeted = false

    private let playbackRates: [Float] = [0.5, 1.0, 1.5, 2.0, 4.0]

    var body: some View {
        VStack(spacing: 0) {
            // Metadata strip
            metadataStrip
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(Color(nsColor: .controlBackgroundColor).opacity(0.65))

            Divider()

            // Main stage
            ZStack {
                Color.black

                if let media = vm.media {
                    if media.mediaType == .audio {
                        AudioStageView(vm: vm, media: media)
                    } else if vm.useFallbackFrames {
                        ZStack {
                            if let img = vm.fallbackFrameImage {
                                Image(nsImage: img)
                                    .resizable()
                                    .aspectRatio(contentMode: .fit)
                            } else {
                                ProgressView("Extracting frame…")
                                    .tint(.white)
                                    .foregroundStyle(.white)
                            }

                            VStack {
                                Spacer()
                                Text("Previewing keyframes via FFmpeg (original format will still be preserved on export)")
                                    .font(.caption)
                                    .foregroundStyle(.white.opacity(0.9))
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 5)
                                    .background(.black.opacity(0.72), in: Capsule())
                                    .padding(.bottom, 10)
                            }
                        }
                    } else {
                        NativeAVPlayerView(player: vm.player)
                    }
                } else {
                    emptyStateView
                }

                if vm.isLoadingMedia {
                    ZStack {
                        Color.black.opacity(0.55)
                        ProgressView("Loading media…")
                            .controlSize(.large)
                            .foregroundStyle(.white)
                    }
                }

                if isDropTargeted {
                    RoundedRectangle(cornerRadius: 10)
                        .strokeBorder(Color.accentColor, style: StrokeStyle(lineWidth: 3, dash: [8, 6]))
                        .background(Color.accentColor.opacity(0.14))
                        .overlay {
                            Label("Drop video or audio file to load", systemImage: "film.stack")
                                .font(.title3.weight(.semibold))
                                .foregroundStyle(.white)
                                .padding(14)
                                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 10))
                        }
                        .padding(8)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .onDrop(of: [.fileURL], isTargeted: $isDropTargeted) { providers in
                handleFileDrop(providers)
            }

            Divider()

            // Transport & Splice Controls
            transportBar
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Color(nsColor: .windowBackgroundColor))
        }
        .background(Color(nsColor: .controlBackgroundColor))
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .strokeBorder(Color(nsColor: .separatorColor), lineWidth: 1)
        )
    }

    @ViewBuilder
    private var metadataStrip: some View {
        HStack(spacing: 12) {
            if let media = vm.media {
                Label(media.name, systemImage: media.mediaType == .audio ? "music.note" : "film")
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                    .truncationMode(.middle)

                Spacer()

                HStack(spacing: 10) {
                    if let w = media.width, let h = media.height {
                        metaChip("\(w)×\(h)")
                    }
                    if let fps = media.fps {
                        metaChip(String(format: "%.2g fps", fps))
                    }
                    if let vc = media.videoCodec {
                        metaChip(vc.uppercased())
                    }
                    if let ac = media.audioCodec {
                        metaChip(ac.uppercased())
                    }
                    if let sr = media.sampleRate, media.mediaType == .audio {
                        metaChip("\(sr / 1000) kHz")
                    }
                    metaChip(Formatters.formatBytes(media.size))
                }
            } else {
                Text("Load or drop a video or audio file (any length, including 3+ hours) to begin splitting.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Spacer()
            }
        }
    }

    private func metaChip(_ text: String) -> some View {
        Text(text)
            .font(.caption.monospacedDigit())
            .foregroundStyle(.secondary)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(Color(nsColor: .quaternaryLabelColor).opacity(0.18), in: RoundedRectangle(cornerRadius: 4))
    }

    private var emptyStateView: some View {
        VStack(spacing: 12) {
            Image(systemName: "film.stack")
                .font(.system(size: 42, weight: .light))
                .foregroundStyle(.secondary)
            Text("No video or audio loaded yet")
                .font(.headline)
                .foregroundStyle(.white.opacity(0.85))
            Text("Drag & drop a media file here or choose one from Finder")
                .font(.caption)
                .foregroundStyle(.secondary)
            Button("Choose Source File…") {
                vm.browseSourceFile()
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.regular)
        }
    }

    private var transportBar: some View {
        HStack(spacing: 10) {
            // Left: Play/Pause, skip buttons, speed
            HStack(spacing: 6) {
                Button {
                    vm.togglePlayPause()
                } label: {
                    Image(systemName: vm.isPlaying ? "pause.fill" : "play.fill")
                        .frame(width: 18, height: 18)
                }
                .buttonStyle(.borderedProminent)
                .disabled(vm.media == nil || vm.useFallbackFrames)
                .help("Play / Pause (Space)")

                ControlGroup {
                    Button("-15s") { vm.stepSeconds(-15) }
                    Button("-5s") { vm.stepSeconds(-5) }
                    Button("+5s") { vm.stepSeconds(5) }
                    Button("+15s") { vm.stepSeconds(15) }
                }
                .controlSize(.small)
                .disabled(vm.media == nil)

                Picker("Speed", selection: Binding(
                    get: { vm.playbackRate },
                    set: { vm.setPlaybackRate($0) }
                )) {
                    ForEach(playbackRates, id: \.self) { rate in
                        Text(rate == floor(rate) ? "\(Int(rate))x" : String(format: "%.1fx", rate))
                            .tag(rate)
                    }
                }
                .labelsHidden()
                .frame(width: 64)
                .controlSize(.small)
                .disabled(vm.media == nil || vm.useFallbackFrames)
            }

            Spacer()

            // Center: Timecode
            HStack(spacing: 4) {
                Text(Formatters.formatTime(vm.currentTime, includeTenths: true))
                    .font(.system(.body, design: .monospaced).weight(.semibold))
                    .foregroundStyle(.primary)
                Text("/")
                    .foregroundStyle(.secondary)
                Text(Formatters.formatTime(vm.media?.duration ?? 0, includeTenths: true))
                    .font(.system(.body, design: .monospaced))
                    .foregroundStyle(.secondary)
            }

            Spacer()

            // Right: Prev/Next Splice & Splice Here
            HStack(spacing: 6) {
                ControlGroup {
                    Button {
                        vm.jumpToPreviousSplice()
                    } label: {
                        Label("Prev", systemImage: "backward.end.fill")
                    }
                    .disabled(!vm.hasPreviousSplice)
                    .help("Jump to previous splice ([)")

                    Button {
                        vm.jumpToNextSplice()
                    } label: {
                        Label("Next", systemImage: "forward.end.fill")
                    }
                    .disabled(!vm.hasNextSplice)
                    .help("Jump to next splice (])")
                }
                .controlSize(.small)

                Button {
                    vm.addSpliceAtCurrentTime()
                } label: {
                    Label("Splice Here", systemImage: "scissors")
                }
                .buttonStyle(.borderedProminent)
                .tint(.orange)
                .disabled(vm.media == nil)
                .help("Add splice point at current playhead (S)")
            }
        }
    }

    private func handleFileDrop(_ providers: [NSItemProvider]) -> Bool {
        guard let provider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) }) else {
            return false
        }
        provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { item, _ in
            let url: URL?
            if let data = item as? Data {
                url = URL(dataRepresentation: data, relativeTo: nil)
            } else {
                url = item as? URL
            }
            guard let fileURL = url, fileURL.isFileURL else { return }
            Task { @MainActor in
                await vm.loadMedia(at: fileURL.path)
            }
        }
        return true
    }
}

// MARK: - Audio-Only Visualization Stage

struct AudioStageView: View {
    @Bindable var vm: VideoSplitterViewModel
    let media: MediaInfo
    @State private var hoverRatio: Double? = nil

    var body: some View {
        VStack(spacing: 12) {
            // Audio header
            HStack(spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 10)
                        .fill(LinearGradient(colors: [.blue, .purple], startPoint: .topLeading, endPoint: .bottomTrailing))
                        .frame(width: 40, height: 40)
                    Image(systemName: "music.note")
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(.white)
                }

                VStack(alignment: .leading, spacing: 2) {
                    Text(media.name)
                        .font(.headline)
                        .foregroundStyle(.white)
                        .lineLimit(1)
                    Text(vm.activeSegmentDescription)
                        .font(.caption)
                        .foregroundStyle(.white.opacity(0.72))
                        .lineLimit(1)
                }

                Spacer()

                HStack(spacing: 8) {
                    if let ac = media.audioCodec {
                        audioSpecChip(ac.uppercased())
                    }
                    if let sr = media.sampleRate {
                        audioSpecChip("\(sr) Hz")
                    }
                    if let ch = media.channels {
                        audioSpecChip(ch == 2 ? "Stereo" : (ch == 1 ? "Mono" : "\(ch)ch"))
                    }
                    if let br = media.bitRate {
                        audioSpecChip("\(br / 1000) kbps")
                    }
                }
            }

            // Full-width interactive waveform overview
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(Color.white.opacity(0.05))

                    Canvas { ctx, size in
                        let dur = max(0.001, media.duration)
                        // Segment shading
                        for seg in vm.segments {
                            let x1 = CGFloat(seg.start / dur) * size.width
                            let x2 = CGFloat(seg.end / dur) * size.width
                            let rect = CGRect(x: x1, y: 0, width: max(1, x2 - x1), height: size.height)
                            if seg.ignored {
                                ctx.fill(Path(rect), with: .color(.white.opacity(0.04)))
                            } else {
                                ctx.fill(Path(rect), with: .color(seg.displayColor.opacity(0.18)))
                            }
                        }

                        // Waveform bars
                        let peaks = vm.waveformPeaks
                        if !peaks.isEmpty {
                            let barCount = max(1, Int(size.width / 2.5))
                            let step = Double(peaks.count) / Double(barCount)
                            let midY = size.height / 2
                            let playRatio = vm.currentTime / dur

                            for i in 0..<barCount {
                                let startIdx = Int(Double(i) * step)
                                let endIdx = min(peaks.count, max(startIdx + 1, Int(Double(i + 1) * step)))
                                var peak: Float = 0
                                for j in startIdx..<endIdx {
                                    if peaks[j] > peak { peak = peaks[j] }
                                }
                                let barH = max(2, CGFloat(peak) * (size.height * 0.86))
                                let x = (CGFloat(i) / CGFloat(barCount)) * size.width
                                let isPast = (Double(i) / Double(barCount)) <= playRatio
                                let color = isPast
                                    ? Color(red: 91/255, green: 140/255, blue: 255/255)
                                    : Color.white.opacity(0.38)
                                let barRect = CGRect(x: x, y: midY - barH / 2, width: 1.8, height: barH)
                                ctx.fill(Path(barRect), with: .color(color))
                            }
                        }

                        // Splice lines
                        for t in vm.splices {
                            let x = CGFloat(t / dur) * size.width
                            var line = Path()
                            line.move(to: CGPoint(x: x, y: 0))
                            line.addLine(to: CGPoint(x: x, y: size.height))
                            ctx.stroke(line, with: .color(.orange), lineWidth: 1.5)
                        }

                        // Playhead
                        let px = CGFloat(vm.currentTime / dur) * size.width
                        var playLine = Path()
                        playLine.move(to: CGPoint(x: px, y: 0))
                        playLine.addLine(to: CGPoint(x: px, y: size.height))
                        ctx.stroke(playLine, with: .color(.white), lineWidth: 2)
                    }

                    if vm.waveformPeaks.isEmpty {
                        HStack {
                            Spacer()
                            Text("Analyzing audio waveform (\(Int(vm.waveformProgress * 100))%)…")
                                .font(.caption)
                                .foregroundStyle(.white.opacity(0.7))
                            Spacer()
                        }
                    }

                    if let ratio = hoverRatio {
                        let x = CGFloat(ratio) * geo.size.width
                        Rectangle()
                            .fill(Color.white.opacity(0.45))
                            .frame(width: 1)
                            .offset(x: x)

                        Text(Formatters.formatTime(ratio * media.duration, includeTenths: true))
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.white)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(.black.opacity(0.8), in: RoundedRectangle(cornerRadius: 4))
                            .offset(x: min(max(4, x - 34), max(4, geo.size.width - 78)), y: -geo.size.height / 2 + 14)
                    }
                }
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 0)
                        .onChanged { value in
                            let ratio = min(1, max(0, value.location.x / max(1, geo.size.width)))
                            vm.seek(to: ratio * media.duration)
                        }
                )
                .onContinuousHover { phase in
                    switch phase {
                    case .active(let loc):
                        hoverRatio = min(1, max(0, loc.x / max(1, geo.size.width)))
                    case .ended:
                        hoverRatio = nil
                    }
                }
            }
            .frame(minHeight: 110)

            // Live spectrum bar visualizer (driven by waveform neighborhood + playhead when playing)
            TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !vm.isPlaying)) { timeline in
                Canvas { ctx, size in
                    let barCount = 48
                    let gap: CGFloat = 3
                    let barW = max(2, (size.width - gap * CGFloat(barCount - 1)) / CGFloat(barCount))
                    let t = timeline.date.timeIntervalSinceReferenceDate
                    let peaks = vm.waveformPeaks
                    let dur = max(0.001, media.duration)
                    let centerBucket = peaks.isEmpty ? 0 : min(peaks.count - 1, max(0, Int((vm.currentTime / dur) * Double(peaks.count))))

                    for i in 0..<barCount {
                        let norm: CGFloat
                        if vm.isPlaying {
                            let localPeak: Double
                            if !peaks.isEmpty {
                                let offset = i - (barCount / 2)
                                let idx = min(peaks.count - 1, max(0, centerBucket + offset))
                                localPeak = Double(peaks[idx])
                            } else {
                                localPeak = 0.5
                            }
                            let wave = 0.55 + 0.45 * sin(t * 9.0 + Double(i) * 0.45)
                            let harmonic = 0.7 + 0.3 * cos(t * 5.3 - Double(i) * 0.25)
                            norm = CGFloat(max(0.06, min(1.0, localPeak * wave * harmonic * 1.15)))
                        } else {
                            norm = 0.05
                        }
                        let h = max(3, norm * (size.height - 6))
                        let x = CGFloat(i) * (barW + gap)
                        let rect = CGRect(x: x, y: size.height - h - 2, width: barW, height: h)
                        let frac = CGFloat(i) / CGFloat(barCount)
                        let color = Color(
                            red: 0.25 + 0.45 * frac,
                            green: 0.55 - 0.1 * frac,
                            blue: 0.98
                        ).opacity(vm.isPlaying ? 0.85 : 0.32)
                        ctx.fill(Path(roundedRect: rect, cornerRadius: 1.5), with: .color(color))
                    }
                }
            }
            .frame(height: 46)
            .padding(.horizontal, 4)
            .background(Color.white.opacity(0.04), in: RoundedRectangle(cornerRadius: 6))
        }
        .padding(16)
        .background(
            LinearGradient(
                colors: [Color(red: 15/255, green: 20/255, blue: 34/255), Color(red: 10/255, green: 13/255, blue: 22/255)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
        )
    }

    private func audioSpecChip(_ text: String) -> some View {
        Text(text)
            .font(.caption2.monospacedDigit())
            .foregroundStyle(.white.opacity(0.85))
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(Color.white.opacity(0.1), in: Capsule())
    }
}
