import Foundation
import SwiftUI

enum MediaType: String, Codable, Sendable {
    case video
    case audio
}

struct MediaInfo: Equatable, Sendable {
    let path: String
    let name: String
    let extensionName: String
    let mediaType: MediaType
    let defaultOutputDir: String
    let hash: String
    let size: Int64
    let duration: Double
    let formatName: String
    let videoCodec: String?
    let audioCodec: String?
    let sampleRate: Int?
    let channels: Int?
    let channelLayout: String?
    let bitRate: Int?
    let width: Int?
    let height: Int?
    let fps: Double?
    let nativePlayable: Bool

    var hasAudio: Bool {
        audioCodec != nil || mediaType == .audio
    }
}

struct ThumbnailItem: Identifiable, Sendable {
    let id: Int
    let index: Int
    let time: Double
    let fileURL: URL
    var ready: Bool
}

enum NamingConventionPreset: String, CaseIterable, Identifiable, Sendable {
    case numPrefixTrackDash = "{num}-{prefix}-{track}"
    case numPrefixTrackUnderscore = "{num}_{prefix}_{track}"
    case numPrefixTrackSpaced = "{num} - {prefix} - {track}"
    case prefixNumTrackDash = "{prefix}-{num}-{track}"
    case custom = "custom"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .numPrefixTrackDash: return "01-prefix-trackname"
        case .numPrefixTrackUnderscore: return "01_prefix_trackname"
        case .numPrefixTrackSpaced: return "01 - prefix - trackname"
        case .prefixNumTrackDash: return "prefix-01-trackname"
        case .custom: return "Custom template…"
        }
    }
}

enum NumberPaddingMode: String, CaseIterable, Identifiable, Sendable {
    case auto = "auto"
    case two = "2"
    case three = "3"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .auto: return "Auto (01, 02…)"
        case .two: return "2 digits (01)"
        case .three: return "3 digits (001)"
        }
    }
}

enum SpaceHandlingMode: String, CaseIterable, Identifiable, Sendable {
    case keep = "keep"
    case dash = "dash"
    case underscore = "underscore"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .keep: return "Keep spaces"
        case .dash: return "Replace with -"
        case .underscore: return "Replace with _"
        }
    }
}

struct DetectedTimestamp: Equatable, Sendable {
    let time: Double
    let name: String
}

struct MediaSegment: Identifiable, Equatable, Sendable {
    let id: Int
    let index: Int
    let exportIndex: Int
    let start: Double
    let end: Double
    let duration: Double
    let ignored: Bool
    let trackName: String
    let filename: String?
    let colorIndex: Int

    var displayColor: Color {
        guard !ignored else { return .clear }
        return SegmentPalette.color(at: colorIndex)
    }
}

enum SegmentPalette {
    static let colors: [Color] = [
        Color(red: 91/255, green: 140/255, blue: 255/255),
        Color(red: 16/255, green: 185/255, blue: 129/255),
        Color(red: 168/255, green: 85/255, blue: 247/255),
        Color(red: 245/255, green: 158/255, blue: 11/255),
        Color(red: 236/255, green: 72/255, blue: 153/255),
        Color(red: 6/255, green: 182/255, blue: 212/255),
    ]

    static func color(at index: Int) -> Color {
        colors[abs(index) % colors.count]
    }
}

enum SplitSegmentState: Equatable, Sendable {
    case pending
    case running(progress: Double)
    case done(size: Int64, outputPath: String)
    case skipped(reason: String)
    case cancelled
    case error(message: String)
}

enum BannerKind: Equatable, Sendable {
    case info
    case success
    case error
}

struct StatusBannerMessage: Equatable, Sendable {
    let text: String
    let kind: BannerKind
}

// MARK: - Settings JSON Schema (100% compatible with web app)

struct SettingsDocument: Codable {
    var app: String?
    var version: Int?
    var exportedAt: String?
    var sourcePath: String?
    var outputDir: String?
    var naming: SettingsNaming?
    var trackList: SettingsTrackList?
    var splices: [Double]?
    var segments: [SettingsSegmentSnapshot]?
    var options: SettingsOptions?
    var timeline: SettingsTimeline?
}

struct SettingsNaming: Codable {
    var prefix: String?
    var convention: String?
    var customTemplate: String?
    var padding: String?
    var spaceHandling: String?
}

struct SettingsTrackList: Codable {
    var rawText: String?
    var stripLeadingNumbers: Bool?
    var manualOverrides: [String: String]?
}

struct SettingsSegmentSnapshot: Codable {
    var index: Int
    var exportIndex: Int
    var start: Double
    var end: Double
    var duration: Double
    var startTimecode: String
    var endTimecode: String
    var ignored: Bool
    var trackName: String
    var filename: String?
}

struct SettingsOptions: Codable {
    var ignoreFirst: Bool?
    var ignoreLast: Bool?
    var accurateCut: Bool?
    var overwrite: Bool?
}

struct SettingsTimeline: Codable {
    var zoom: Double?
    var shiftAmount: Double?
}
