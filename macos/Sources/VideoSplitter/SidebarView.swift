import AppKit
import SwiftUI

struct SidebarView: View {
    @Bindable var vm: VideoSplitterViewModel

    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                namingConventionCard
                trackListCard
                segmentsCard
            }
            .padding(2)
        }
    }

    // MARK: - Naming Convention Card

    private var namingConventionCard: some View {
        GroupBox {
            VStack(alignment: .leading, spacing: 10) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Prefix")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    TextField("e.g. concert, show, album", text: $vm.prefix)
                        .textFieldStyle(.roundedBorder)
                }

                VStack(alignment: .leading, spacing: 4) {
                    Text("Pattern")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Picker("Pattern", selection: $vm.namingConvention) {
                        ForEach(NamingConventionPreset.allCases) { preset in
                            Text(preset.label).tag(preset)
                        }
                    }
                    .labelsHidden()
                    .frame(maxWidth: .infinity)
                }

                if vm.namingConvention == .custom {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Custom Template ({num}, {prefix}, {track})")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        TextField("{num}-{prefix}-{track}", text: $vm.customTemplate)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(.body, design: .monospaced))
                    }
                }

                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Numbering")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Picker("Numbering", selection: $vm.paddingMode) {
                            ForEach(NumberPaddingMode.allCases) { mode in
                                Text(mode.label).tag(mode)
                            }
                        }
                        .labelsHidden()
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        Text("Spaces")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Picker("Spaces", selection: $vm.spaceHandling) {
                            ForEach(SpaceHandlingMode.allCases) { mode in
                                Text(mode.label).tag(mode)
                            }
                        }
                        .labelsHidden()
                    }
                }

                HStack(spacing: 6) {
                    Text("Preview:")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Text(vm.filenamePreview)
                        .font(.system(.caption, design: .monospaced))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(nsColor: .textBackgroundColor).opacity(0.7), in: RoundedRectangle(cornerRadius: 6))
            }
            .padding(.top, 4)
        } label: {
            Text("Naming Convention")
                .font(.headline)
        }
    }

    // MARK: - Track List Card

    private var trackListCard: some View {
        GroupBox {
            VStack(alignment: .leading, spacing: 8) {
                ZStack(alignment: .topLeading) {
                    TextEditor(text: $vm.trackListRawText)
                        .font(.system(.body, design: .monospaced))
                        .frame(minHeight: 105, maxHeight: 160)
                        .scrollContentBackground(.hidden)
                        .padding(6)
                        .background(Color(nsColor: .textBackgroundColor), in: RoundedRectangle(cornerRadius: 6))
                        .overlay(
                            RoundedRectangle(cornerRadius: 6)
                                .strokeBorder(Color(nsColor: .separatorColor), lineWidth: 1)
                        )

                    if vm.trackListRawText.isEmpty {
                        Text("Paste track names here, one per line:\nOpening Overture\nMidnight Groove\n\nTip: Timestamps like \"00:14:20 Song Name\" are also detected!")
                            .font(.caption)
                            .foregroundStyle(.tertiary)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .allowsHitTesting(false)
                    }
                }

                Toggle("Strip leading numbers/bullets (e.g. 1. )", isOn: $vm.stripLeadingNumbers)
                    .font(.caption)

                if vm.detectedTimestamps.count >= 2 && vm.media != nil {
                    Button {
                        vm.applyDetectedTimestamps()
                    } label: {
                        Label("Apply \(vm.detectedTimestamps.count) timestamps as splices", systemImage: "clock.arrow.circlepath")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                }
            }
            .padding(.top, 4)
        } label: {
            HStack {
                Text("Track List")
                    .font(.headline)
                Spacer()
                let count = vm.trackNames.count
                Text("\(count) \(count == 1 ? "track" : "tracks")")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(Color(nsColor: .quaternaryLabelColor).opacity(0.2), in: Capsule())
            }
        }
    }

    // MARK: - Segments & Export Card

    private var segmentsCard: some View {
        GroupBox {
            VStack(alignment: .leading, spacing: 10) {
                // Ignore first / last
                HStack(spacing: 14) {
                    Toggle("Ignore first segment", isOn: $vm.ignoreFirst)
                        .font(.caption)
                    Toggle("Ignore last segment", isOn: $vm.ignoreLast)
                        .font(.caption)
                }

                Divider()

                // Segments list
                if vm.segments.isEmpty {
                    Text("Load a media file and click Splice Here (S) on the timeline to divide it into segments.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .center)
                        .padding(.vertical, 20)
                } else {
                    LazyVStack(spacing: 8) {
                        ForEach(vm.segments) { seg in
                            SegmentRowView(vm: vm, segment: seg)
                        }
                    }
                }

                Divider()

                // Export options
                VStack(alignment: .leading, spacing: 6) {
                    Toggle("Frame-accurate re-encode (slower)", isOn: $vm.accurateCut)
                        .font(.caption)
                        .help("Unchecked uses lossless stream copy (-c copy) at maximum speed while preserving exact original codecs")
                    Toggle("Overwrite existing files", isOn: $vm.overwriteExisting)
                        .font(.caption)
                }

                // Export progress
                if vm.isSplitting || !vm.splitProgressLabel.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(vm.splitProgressLabel)
                                .font(.caption)
                                .lineLimit(1)
                                .truncationMode(.middle)
                            Spacer()
                            Text("\(Int(round(vm.splitOverallProgress * 100)))%")
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                        ProgressView(value: vm.splitOverallProgress, total: 1.0)
                            .progressViewStyle(.linear)
                    }
                    .padding(8)
                    .background(Color(nsColor: .textBackgroundColor).opacity(0.6), in: RoundedRectangle(cornerRadius: 6))
                }

                // Action buttons
                HStack(spacing: 8) {
                    let exportCount = vm.exportSegments.count
                    let noun = vm.isAudioMode ? "Audio" : "Video"
                    Button {
                        vm.startSplit()
                    } label: {
                        Text(exportCount > 0 ? "Split \(noun) (\(exportCount) \(exportCount == 1 ? "file" : "files"))" : "Split \(noun)")
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 4)
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(vm.media == nil || exportCount == 0 || vm.isSplitting || !vm.ffmpegAvailable)

                    if vm.isSplitting {
                        Button("Cancel", role: .destructive) {
                            vm.cancelSplit()
                        }
                        .buttonStyle(.bordered)
                    }
                }
            }
            .padding(.top, 4)
        } label: {
            HStack(spacing: 6) {
                Text("Segments & Output")
                    .font(.headline)
                Spacer()
                Button(vm.copyTracklistFeedback ? "Copied!" : "Copy") {
                    vm.copyTracklistToClipboard()
                }
                .buttonStyle(.borderless)
                .font(.caption)
                .disabled(vm.media == nil || vm.exportSegments.isEmpty)
                .help("Copy timecodes and track list to clipboard")

                Button("Export .txt") {
                    vm.exportTracklistFile()
                }
                .buttonStyle(.bordered)
                .controlSize(.mini)
                .disabled(vm.media == nil || vm.exportSegments.isEmpty)

                let exportCount = vm.exportSegments.count
                Text("\(exportCount) \(exportCount == 1 ? "file" : "files")")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(Color(nsColor: .quaternaryLabelColor).opacity(0.2), in: Capsule())
            }
        }
    }
}

private struct SegmentRowView: View {
    @Bindable var vm: VideoSplitterViewModel
    let segment: MediaSegment

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                if segment.ignored {
                    Text("Ignored")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Color.secondary.opacity(0.18), in: Capsule())
                } else {
                    Circle()
                        .fill(segment.displayColor)
                        .frame(width: 9, height: 9)
                    Text(String(format: "#%02d", segment.exportIndex + 1))
                        .font(.caption.monospacedDigit().weight(.bold))
                }

                Text("\(Formatters.formatTime(segment.start, includeTenths: false)) → \(Formatters.formatTime(segment.end, includeTenths: false))")
                    .font(.caption.monospacedDigit())
                Text("(\(Formatters.formatTime(segment.duration, includeTenths: false)))")
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)

                Spacer()

                Button("Jump") {
                    vm.seek(to: segment.start)
                }
                .buttonStyle(.borderless)
                .font(.caption)

                if segment.index < vm.splices.count {
                    Button {
                        vm.removeSplice(at: segment.index)
                    } label: {
                        Image(systemName: "xmark")
                            .font(.caption2)
                    }
                    .buttonStyle(.borderless)
                    .help("Remove splice at end of this segment")
                }
            }

            if !segment.ignored {
                TextField(
                    "Track \(segment.exportIndex + 1)",
                    text: Binding(
                        get: { segment.trackName },
                        set: { vm.setManualTrackName(exportIndex: segment.exportIndex, name: $0) }
                    )
                )
                .textFieldStyle(.roundedBorder)
                .controlSize(.small)

                if let filename = segment.filename {
                    Text(filename)
                        .font(.system(.caption2, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }

                if let state = vm.segmentSplitStates[segment.exportIndex] {
                    splitStatusView(state)
                }
            }
        }
        .padding(8)
        .background(
            Color(nsColor: .textBackgroundColor).opacity(segment.ignored ? 0.35 : 0.75),
            in: RoundedRectangle(cornerRadius: 7)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 7)
                .strokeBorder(Color(nsColor: .separatorColor).opacity(0.7), lineWidth: 0.5)
        )
        .opacity(segment.ignored ? 0.7 : 1.0)
    }

    @ViewBuilder
    private func splitStatusView(_ state: SplitSegmentState) -> some View {
        switch state {
        case .pending:
            Text("Queued")
                .font(.caption2)
                .foregroundStyle(.secondary)
        case .running(let progress):
            HStack(spacing: 6) {
                ProgressView(value: progress, total: 1.0)
                    .controlSize(.mini)
                Text("\(Int(round(progress * 100)))%")
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.blue)
            }
        case .done(let size, let outputPath):
            HStack {
                Label("Saved (\(Formatters.formatBytes(size)))", systemImage: "checkmark.circle.fill")
                    .font(.caption2)
                    .foregroundStyle(.green)
                Spacer()
                Button("Reveal") {
                    NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: outputPath)])
                }
                .buttonStyle(.borderless)
                .font(.caption2)
            }
        case .skipped(let reason):
            Text("Skipped: \(reason)")
                .font(.caption2)
                .foregroundStyle(.orange)
        case .cancelled:
            Text("Cancelled")
                .font(.caption2)
                .foregroundStyle(.secondary)
        case .error(let message):
            Text("Error: \(message)")
                .font(.caption2)
                .foregroundStyle(.red)
                .lineLimit(2)
        }
    }
}
