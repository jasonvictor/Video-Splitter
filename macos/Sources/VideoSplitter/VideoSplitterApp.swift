import AppKit
import SwiftUI

final class AppDelegate: NSObject, NSApplicationDelegate {
    var onOpenFiles: (([URL]) -> Void)?
    private var pendingURLs: [URL] = []

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        if !pendingURLs.isEmpty {
            let urls = pendingURLs
            pendingURLs.removeAll()
            onOpenFiles?(urls)
        }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        if let handler = onOpenFiles {
            handler(urls)
        } else {
            pendingURLs.append(contentsOf: urls)
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}

@main
struct VideoSplitterApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var viewModel = VideoSplitterViewModel()

    var body: some Scene {
        WindowGroup("Video Splitter") {
            ContentView(vm: viewModel)
                .onAppear {
                    appDelegate.onOpenFiles = { urls in
                        guard let first = urls.first(where: { $0.isFileURL }) else { return }
                        Task { @MainActor in
                            await viewModel.loadMedia(at: first.path)
                        }
                    }
                    // Also support passing a file path via command-line arguments
                    let args = CommandLine.arguments.dropFirst()
                    if let firstPath = args.first(where: { !$0.hasPrefix("-") && FileManager.default.fileExists(atPath: $0) }) {
                        Task { @MainActor in
                            await viewModel.loadMedia(at: firstPath)
                        }
                    }
                }
        }
        .defaultSize(width: 1320, height: 840)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("Open Media…") {
                    viewModel.browseSourceFile()
                }
                .keyboardShortcut("o", modifiers: .command)

                Divider()

                Button("Import Settings JSON…") {
                    viewModel.importSettingsJSON()
                }
                .keyboardShortcut("i", modifiers: [.command, .shift])

                Button("Export Settings JSON…") {
                    viewModel.exportSettingsJSON()
                }
                .keyboardShortcut("s", modifiers: [.command, .shift])

                Divider()

                Button("Export Track List (.txt)…") {
                    viewModel.exportTracklistFile()
                }
                .disabled(viewModel.media == nil || viewModel.exportSegments.isEmpty)

                Button("Split Media") {
                    viewModel.startSplit()
                }
                .keyboardShortcut("e", modifiers: [.command, .shift])
                .disabled(viewModel.media == nil || viewModel.exportSegments.isEmpty || viewModel.isSplitting)
            }

            CommandMenu("Playback") {
                Button(viewModel.isPlaying ? "Pause" : "Play") {
                    viewModel.togglePlayPause()
                }
                .disabled(viewModel.media == nil || viewModel.useFallbackFrames)

                Divider()

                Button("Add Splice at Playhead") {
                    viewModel.addSpliceAtCurrentTime()
                }
                .disabled(viewModel.media == nil)

                Button("Previous Splice") {
                    viewModel.jumpToPreviousSplice()
                }
                .disabled(!viewModel.hasPreviousSplice)

                Button("Next Splice") {
                    viewModel.jumpToNextSplice()
                }
                .disabled(!viewModel.hasNextSplice)

                Divider()

                Button("Step Back 5 Seconds") {
                    viewModel.stepSeconds(-5)
                }
                .disabled(viewModel.media == nil)

                Button("Step Forward 5 Seconds") {
                    viewModel.stepSeconds(5)
                }
                .disabled(viewModel.media == nil)
            }
        }
    }
}
