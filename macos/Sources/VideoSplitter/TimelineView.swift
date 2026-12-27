import AppKit
import SwiftUI

struct TimelineCardView: View {
    @Bindable var vm: VideoSplitterViewModel
    @State private var hoverRatio: Double? = nil
    @State private var draggingSpliceIndex: Int? = nil

    var body: some View {
        VStack(spacing: 0) {
            // Header
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(vm.isAudioMode ? "Audio Timeline" : "Thumbnail Timeline")
                        .font(.headline)
                    Text(vm.thumbStatusText)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                Spacer()

                // Zoom
                HStack(spacing: 6) {
                    Text("Zoom")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Slider(value: $vm.zoom, in: 1...20, step: 0.5)
                        .frame(width: 100)
                        .disabled(vm.media == nil)
                    Text(vm.zoom == floor(vm.zoom) ? "\(Int(vm.zoom))x" : String(format: "%.1fx", vm.zoom))
                        .font(.caption.monospacedDigit())
                        .frame(width: 34, alignment: .leading)
                }

                Divider()
                    .frame(height: 18)

                // Shift all splices
                HStack(spacing: 4) {
                    Text("Shift")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Button("−") {
                        vm.shiftAllSplices(direction: -1)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                    .disabled(vm.splices.isEmpty)
                    .help("Subtract seconds from all splice points")

                    TextField("1", text: $vm.shiftAmountText)
                        .textFieldStyle(.roundedBorder)
                        .controlSize(.small)
                        .frame(width: 46)
                        .multilineTextAlignment(.center)
                        .disabled(vm.splices.isEmpty)

                    Text("s")
                        .font(.caption)
                        .foregroundStyle(.secondary)

                    Button("+") {
                        vm.shiftAllSplices(direction: 1)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                    .disabled(vm.splices.isEmpty)
                    .help("Add seconds to all splice points")
                }

                Button("Clear Splices") {
                    vm.showClearConfirmation = true
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(vm.splices.isEmpty)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Color(nsColor: .controlBackgroundColor).opacity(0.65))

            Divider()

            // Scrollable Zoomable Track
            GeometryReader { outerGeo in
                let baseWidth = max(300, outerGeo.size.width - 2)
                let trackWidth = baseWidth * vm.zoom
                let trackHeight = max(130, outerGeo.size.height)

                ScrollView(.horizontal, showsIndicators: true) {
                    ZStack(alignment: .topLeading) {
                        VStack(spacing: 0) {
                            // 1. Time ruler
                            TimeRulerView(duration: vm.media?.duration ?? 0, trackWidth: trackWidth)
                                .frame(width: trackWidth, height: 22)

                            // 2. Filmstrip (hidden in audio-only mode)
                            if !vm.isAudioMode {
                                FilmstripRowView(
                                    thumbnails: vm.thumbnails,
                                    hasMedia: vm.media != nil,
                                    trackWidth: trackWidth
                                )
                                .frame(width: trackWidth, height: max(54, (trackHeight - 22) * 0.56))
                            }

                            // 3. Waveform strip
                            WaveformStripView(
                                peaks: vm.waveformPeaks,
                                hasAudio: vm.waveformHasAudio,
                                progress: vm.waveformProgress,
                                hasMedia: vm.media != nil
                            )
                            .frame(
                                width: trackWidth,
                                height: vm.isAudioMode
                                    ? max(80, trackHeight - 22)
                                    : max(40, (trackHeight - 22) * 0.44)
                            )
                        }
                        .frame(width: trackWidth, height: trackHeight)

                        // 4. Segment overlay bands
                        if let media = vm.media {
                            let dur = max(0.001, media.duration)
                            ForEach(vm.segments) { seg in
                                let leftX = CGFloat(seg.start / dur) * trackWidth
                                let bandW = max(2, CGFloat((seg.end - seg.start) / dur) * trackWidth)
                                ZStack(alignment: .topLeading) {
                                    Rectangle()
                                        .fill(seg.ignored ? Color.gray.opacity(0.28) : seg.displayColor.opacity(0.26))
                                        .overlay(
                                            Rectangle()
                                                .strokeBorder(
                                                    seg.ignored ? Color.gray.opacity(0.45) : seg.displayColor.opacity(0.55),
                                                    lineWidth: 0.5
                                                )
                                        )

                                    if bandW > 42 {
                                        Text(seg.ignored ? "Ignored" : String(format: "%02d · %@", seg.exportIndex + 1, seg.trackName))
                                            .font(.caption2.weight(.semibold))
                                            .foregroundStyle(.white)
                                            .shadow(color: .black.opacity(0.8), radius: 2, x: 0, y: 1)
                                            .lineLimit(1)
                                            .padding(.horizontal, 5)
                                            .padding(.top, 3)
                                    }
                                }
                                .frame(width: bandW, height: trackHeight - 22)
                                .offset(x: leftX, y: 22)
                                .allowsHitTesting(false)
                            }
                        }

                        // 5. Hover indicator
                        if let media = vm.media, let ratio = hoverRatio {
                            let hx = CGFloat(ratio) * trackWidth
                            Rectangle()
                                .fill(Color.white.opacity(0.5))
                                .frame(width: 1, height: trackHeight)
                                .offset(x: hx)
                                .allowsHitTesting(false)

                            Text(Formatters.formatTime(ratio * media.duration, includeTenths: true))
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.white)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(Color.black.opacity(0.82), in: RoundedRectangle(cornerRadius: 4))
                                .offset(x: min(max(4, hx + 6), max(4, trackWidth - 82)), y: 24)
                                .allowsHitTesting(false)
                        }

                        // 6. Playhead
                        if let media = vm.media {
                            let px = CGFloat(vm.currentTime / max(0.001, media.duration)) * trackWidth
                            VStack(spacing: 0) {
                                RoundedRectangle(cornerRadius: 2)
                                    .fill(Color.red)
                                    .frame(width: 10, height: 10)
                                Rectangle()
                                    .fill(Color.red)
                                    .frame(width: 2, height: max(10, trackHeight - 10))
                            }
                            .offset(x: px - 5, y: 0)
                            .allowsHitTesting(false)
                        }

                        // 7. Splice markers (interactive drag + double-click to remove)
                        if let media = vm.media {
                            let dur = max(0.001, media.duration)
                            ForEach(Array(vm.splices.enumerated()), id: \.offset) { idx, spliceTime in
                                let mx = CGFloat(spliceTime / dur) * trackWidth
                                SpliceMarkerView(
                                    index: idx,
                                    time: spliceTime,
                                    height: trackHeight,
                                    isDragging: draggingSpliceIndex == idx
                                )
                                .offset(x: mx - 8, y: 0)
                                .gesture(
                                    DragGesture(minimumDistance: 1, coordinateSpace: .named("timelineTrack"))
                                        .onChanged { value in
                                            draggingSpliceIndex = idx
                                            let ratio = min(1, max(0, value.location.x / max(1, trackWidth)))
                                            vm.updateSplice(at: idx, to: ratio * dur)
                                        }
                                        .onEnded { _ in
                                            draggingSpliceIndex = nil
                                            vm.finishDraggingSplice()
                                        }
                                )
                                .onTapGesture(count: 2) {
                                    vm.removeSplice(at: idx)
                                }
                                .contextMenu {
                                    Button("Jump to Splice") {
                                        vm.seek(to: spliceTime)
                                    }
                                    Button("Remove Splice", role: .destructive) {
                                        vm.removeSplice(at: idx)
                                    }
                                }
                            }
                        }
                    }
                    .coordinateSpace(name: "timelineTrack")
                    .frame(width: trackWidth, height: trackHeight)
                    .contentShape(Rectangle())
                    .gesture(
                        DragGesture(minimumDistance: 0)
                            .onChanged { value in
                                guard let media = vm.media, draggingSpliceIndex == nil else { return }
                                let ratio = min(1, max(0, value.location.x / max(1, trackWidth)))
                                vm.seek(to: ratio * media.duration)
                            }
                    )
                    .onContinuousHover { phase in
                        guard vm.media != nil else {
                            hoverRatio = nil
                            return
                        }
                        switch phase {
                        case .active(let loc):
                            hoverRatio = min(1, max(0, loc.x / max(1, trackWidth)))
                        case .ended:
                            hoverRatio = nil
                        }
                    }
                }
            }
            .frame(minHeight: 135)
            .background(Color(red: 16/255, green: 18/255, blue: 24/255))

            Divider()

            // Footer
            HStack {
                Text("Click or drag timeline to scrub · Drag orange markers to fine-tune · Double-click marker to remove · Space play/pause · S splice")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                Spacer()
                let exportCount = vm.exportSegments.count
                let ignoredCount = vm.segments.count - exportCount
                let ignoredSuffix = ignoredCount > 0 ? " (\(ignoredCount) ignored)" : ""
                Text("\(vm.splices.count) \(vm.splices.count == 1 ? "splice" : "splices") · \(exportCount) \(exportCount == 1 ? "file" : "files")\(ignoredSuffix)")
                    .font(.caption2.monospacedDigit().weight(.medium))
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(Color(nsColor: .windowBackgroundColor))
        }
        .background(Color(nsColor: .controlBackgroundColor))
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .strokeBorder(Color(nsColor: .separatorColor), lineWidth: 1)
        )
        .confirmationDialog(
            "Clear all splice points?",
            isPresented: $vm.showClearConfirmation,
            titleVisibility: .visible
        ) {
            Button("Clear All Splices", role: .destructive) {
                vm.confirmClearAllSplices()
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Are you sure you want to remove all \(vm.splices.count) splice \(vm.splices.count == 1 ? "point" : "points")? This cannot be undone.")
        }
    }
}

private struct TimeRulerView: View {
    let duration: Double
    let trackWidth: CGFloat

    private static let niceSteps: [Double] = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1200, 1800, 3600]

    var body: some View {
        Canvas { ctx, size in
            ctx.fill(Path(CGRect(origin: .zero, size: size)), with: .color(Color.white.opacity(0.04)))
            guard duration > 0 else { return }

            let maxTicks = max(4, Int(trackWidth / 90))
            let rawStep = duration / Double(maxTicks)
            let step = Self.niceSteps.first(where: { $0 >= rawStep }) ?? 3600

            var t: Double = 0
            while t <= duration {
                let x = CGFloat(t / duration) * size.width
                var tick = Path()
                tick.move(to: CGPoint(x: x, y: size.height - 6))
                tick.addLine(to: CGPoint(x: x, y: size.height))
                ctx.stroke(tick, with: .color(Color.white.opacity(0.3)), lineWidth: 1)

                let label = Text(Formatters.formatTime(t, includeTenths: false))
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundColor(.white.opacity(0.65))
                ctx.draw(label, at: CGPoint(x: x + 4, y: 9), anchor: .leading)
                t += step
            }
        }
    }
}

private struct FilmstripRowView: View {
    let thumbnails: [ThumbnailItem]
    let hasMedia: Bool
    let trackWidth: CGFloat

    var body: some View {
        if thumbnails.isEmpty {
            ZStack {
                Color.white.opacity(0.03)
                Text(hasMedia ? "Extracting video thumbnails…" : "Thumbnails will appear here across the entire video duration")
                    .font(.caption)
                    .foregroundStyle(.white.opacity(0.45))
            }
        } else {
            HStack(spacing: 0) {
                let slotWidth = trackWidth / CGFloat(max(1, thumbnails.count))
                ForEach(thumbnails) { item in
                    ThumbnailSlotView(item: item)
                        .frame(width: slotWidth)
                        .clipped()
                }
            }
        }
    }
}

private struct ThumbnailSlotView: View {
    let item: ThumbnailItem

    var body: some View {
        if item.ready, let nsImage = NSImage(contentsOf: item.fileURL) {
            Image(nsImage: nsImage)
                .resizable()
                .aspectRatio(contentMode: .fill)
        } else {
            Color.white.opacity(0.05)
                .overlay(
                    Rectangle()
                        .strokeBorder(Color.white.opacity(0.04), lineWidth: 0.5)
                )
        }
    }
}

private struct WaveformStripView: View {
    let peaks: [Float]
    let hasAudio: Bool
    let progress: Double
    let hasMedia: Bool

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color(red: 12/255, green: 16/255, blue: 26/255)

            if !peaks.isEmpty {
                Canvas { ctx, size in
                    let barCount = max(1, Int(size.width / 2))
                    let step = Double(peaks.count) / Double(barCount)
                    let midY = size.height / 2

                    var path = Path()
                    for i in 0..<barCount {
                        let startIdx = Int(Double(i) * step)
                        let endIdx = min(peaks.count, max(startIdx + 1, Int(Double(i + 1) * step)))
                        var peak: Float = 0
                        for j in startIdx..<endIdx {
                            if peaks[j] > peak { peak = peaks[j] }
                        }
                        let barH = max(1.5, CGFloat(peak) * (size.height * 0.85))
                        let x = (CGFloat(i) / CGFloat(barCount)) * size.width
                        path.addRect(CGRect(x: x, y: midY - barH / 2, width: 1.4, height: barH))
                    }
                    ctx.fill(path, with: .color(Color(red: 56/255, green: 189/255, blue: 248/255).opacity(0.78)))
                }
            } else if hasMedia {
                HStack {
                    Spacer()
                    Text(hasAudio ? "Extracting audio waveform (\(Int(progress * 100))%)…" : "No audio stream detected")
                        .font(.caption2)
                        .foregroundStyle(.white.opacity(0.5))
                    Spacer()
                }
                .frame(maxHeight: .infinity)
            } else {
                Text("Audio waveform")
                    .font(.caption2)
                    .foregroundStyle(.white.opacity(0.35))
                    .padding(6)
            }
        }
    }
}

private struct SpliceMarkerView: View {
    let index: Int
    let time: Double
    let height: CGFloat
    let isDragging: Bool

    var body: some View {
        VStack(spacing: 0) {
            Circle()
                .fill(isDragging ? Color.yellow : Color.orange)
                .frame(width: 12, height: 12)
                .overlay(Circle().strokeBorder(.white, lineWidth: 1.5))
                .shadow(color: .black.opacity(0.5), radius: 2)
            Rectangle()
                .fill(isDragging ? Color.yellow : Color.orange)
                .frame(width: 2, height: max(10, height - 12))
        }
        .frame(width: 16, height: height)
        .contentShape(Rectangle())
        .help("Splice #\(index + 1) at \(Formatters.formatTime(time, includeTenths: true)) (drag to move, double-click to remove)")
    }
}
