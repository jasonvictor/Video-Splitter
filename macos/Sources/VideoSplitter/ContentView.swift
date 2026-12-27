import AppKit
import SwiftUI

struct ContentView: View {
    @Bindable var vm: VideoSplitterViewModel
    @State private var keyMonitor: Any?
    @State private var mouseMonitor: Any?

    var body: some View {
        VStack(spacing: 0) {
            topBar
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(Color(nsColor: .windowBackgroundColor))

            Divider()

            if let banner = vm.banner {
                bannerView(banner)
            }

            HSplitView {
                // Left column: Resizable Preview Stage + Timeline
                VSplitView {
                    PlayerStageView(vm: vm)
                        .frame(minHeight: 240, maxHeight: .infinity)
                        .padding([.top, .leading, .trailing], 10)
                        .padding(.bottom, 6)

                    TimelineCardView(vm: vm)
                        .frame(minHeight: 210, idealHeight: 250, maxHeight: 460)
                        .padding([.bottom, .leading, .trailing], 10)
                        .padding(.top, 6)
                }
                .frame(minWidth: 560, maxWidth: .infinity, maxHeight: .infinity)

                // Right sidebar: Naming, Track List, Segments & Export
                SidebarView(vm: vm)
                    .frame(minWidth: 330, idealWidth: 400, maxWidth: 620, maxHeight: .infinity)
                    .padding(10)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .frame(minWidth: 960, minHeight: 680)
        .onAppear {
            installInputMonitors()
            // Prevent macOS from auto-focusing the first TextField on launch so shortcuts work immediately
            DispatchQueue.main.async {
                NSApp.keyWindow?.makeFirstResponder(nil)
            }
        }
        .onDisappear {
            removeInputMonitors()
        }
    }

    // MARK: - Top Bar

    private var topBar: some View {
        HStack(spacing: 14) {
            // Brand
            HStack(spacing: 10) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(LinearGradient(colors: [Color(red: 79/255, green: 129/255, blue: 255/255), Color(red: 130/255, green: 82/255, blue: 245/255)], startPoint: .topLeading, endPoint: .bottomTrailing))
                        .frame(width: 34, height: 34)
                    Image(systemName: "scissors")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(.white)
                }

                VStack(alignment: .leading, spacing: 1) {
                    Text("Video Splitter")
                        .font(.headline)
                    HStack(spacing: 5) {
                        Circle()
                            .fill(vm.ffmpegAvailable ? Color.green : Color.orange)
                            .frame(width: 7, height: 7)
                        Text(vm.ffmpegBadgeText)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
            }
            .fixedSize()

            Divider()
                .frame(height: 30)

            // Source Media picker
            VStack(alignment: .leading, spacing: 3) {
                Text("Source Media")
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(.secondary)
                HStack(spacing: 6) {
                    TextField("Choose or paste path to video or audio file…", text: $vm.sourcePathInput)
                        .textFieldStyle(.roundedBorder)
                        .controlSize(.small)
                        .onSubmit {
                            Task { await vm.loadMedia(at: vm.sourcePathInput) }
                        }
                    Button("Browse…") {
                        vm.browseSourceFile()
                    }
                    .controlSize(.small)
                    Button("Load") {
                        Task { await vm.loadMedia(at: vm.sourcePathInput) }
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                }
            }
            .frame(maxWidth: .infinity)

            // Output Folder picker
            VStack(alignment: .leading, spacing: 3) {
                Text("Output Folder")
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(.secondary)
                HStack(spacing: 6) {
                    TextField("<source folder>/output", text: Binding(
                        get: { vm.outputDirInput },
                        set: { newVal in
                            vm.outputDirInput = newVal
                            vm.outputDirManuallySet = !newVal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        }
                    ))
                    .textFieldStyle(.roundedBorder)
                    .controlSize(.small)
                    Button("Browse…") {
                        vm.browseOutputFolder()
                    }
                    .controlSize(.small)
                    Button("Open") {
                        vm.openOutputFolderInFinder()
                    }
                    .controlSize(.small)
                    .help("Open output folder in Finder")
                }
            }
            .frame(maxWidth: .infinity)

            // Settings JSON
            VStack(alignment: .leading, spacing: 3) {
                Text("Settings JSON")
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(.secondary)
                HStack(spacing: 6) {
                    Button("Import…") {
                        vm.importSettingsJSON()
                    }
                    .controlSize(.small)
                    .help("Load a saved settings JSON file")

                    Button("Export…") {
                        vm.exportSettingsJSON()
                    }
                    .controlSize(.small)
                    .help("Save all current settings, track list, and splices as JSON")
                }
            }
            .fixedSize()
        }
    }

    // MARK: - Banner

    private func bannerView(_ banner: StatusBannerMessage) -> some View {
        let color: Color
        let icon: String
        switch banner.kind {
        case .info:
            color = .blue
            icon = "info.circle.fill"
        case .success:
            color = .green
            icon = "checkmark.circle.fill"
        case .error:
            color = .red
            icon = "exclamationmark.triangle.fill"
        }

        return HStack(spacing: 8) {
            Image(systemName: icon)
                .foregroundStyle(color)
            Text(banner.text)
                .font(.caption)
                .lineLimit(2)
            Spacer()
            Button {
                vm.dismissBanner()
            } label: {
                Image(systemName: "xmark")
                    .font(.caption2)
            }
            .buttonStyle(.borderless)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 7)
        .background(color.opacity(0.14))
        .overlay(alignment: .bottom) {
            Divider()
        }
    }

    // MARK: - Keyboard Shortcuts & Focus Management

    private static func isTextInputView(_ view: NSView?) -> Bool {
        var current = view
        while let v = current {
            if let tv = v as? NSTextView, tv.isEditable {
                return true
            }
            if let tf = v as? NSTextField, tf.isEditable {
                return true
            }
            current = v.superview
        }
        return false
    }

    private static func isTextInputResponder(_ responder: NSResponder?) -> Bool {
        if let tv = responder as? NSTextView {
            return tv.isEditable
        }
        if let tf = responder as? NSTextField {
            return tf.isEditable
        }
        return false
    }

    private func installInputMonitors() {
        removeInputMonitors()

        // Clicking anywhere outside an editable text field resigns text focus (matching browser behavior)
        mouseMonitor = NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { event in
            guard let window = event.window, !(window is NSPanel) else {
                return event
            }
            if Self.isTextInputResponder(window.firstResponder) {
                let hitView = window.contentView?.hitTest(event.locationInWindow)
                if !Self.isTextInputView(hitView) {
                    window.makeFirstResponder(nil)
                }
            }
            return event
        }

        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            // Don't intercept keys in Open/Save panels or sheets
            guard let window = event.window ?? NSApp.keyWindow, !(window is NSPanel) else {
                return event
            }

            // Ignore when Command, Control, or Option is held
            let mods = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
            if mods.contains(.command) || mods.contains(.control) || mods.contains(.option) {
                return event
            }

            // When typing inside an editable text field / text editor, allow Escape to exit focus; otherwise let typing through
            if Self.isTextInputResponder(window.firstResponder) {
                if event.keyCode == 53 { // Escape
                    window.makeFirstResponder(nil)
                    return nil
                }
                return event
            }

            guard vm.media != nil else { return event }

            switch event.keyCode {
            case 49: // Space
                vm.togglePlayPause()
                return nil
            case 123: // Left arrow
                vm.stepSeconds(mods.contains(.shift) ? -5 : -1)
                return nil
            case 124: // Right arrow
                vm.stepSeconds(mods.contains(.shift) ? 5 : 1)
                return nil
            default:
                break
            }

            guard let chars = event.charactersIgnoringModifiers?.lowercased() else {
                return event
            }
            switch chars {
            case "s":
                vm.addSpliceAtCurrentTime()
                return nil
            case "[":
                vm.jumpToPreviousSplice()
                return nil
            case "]":
                vm.jumpToNextSplice()
                return nil
            case ",":
                vm.stepFrames(-1)
                return nil
            case ".":
                vm.stepFrames(1)
                return nil
            default:
                return event
            }
        }
    }

    private func removeInputMonitors() {
        if let monitor = keyMonitor {
            NSEvent.removeMonitor(monitor)
            keyMonitor = nil
        }
        if let monitor = mouseMonitor {
            NSEvent.removeMonitor(monitor)
            mouseMonitor = nil
        }
    }
}
