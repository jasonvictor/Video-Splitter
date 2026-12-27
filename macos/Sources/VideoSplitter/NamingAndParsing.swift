import Foundation

enum Formatters {
    static func formatTime(_ seconds: Double, includeTenths: Bool = true) -> String {
        let safe = seconds.isFinite && seconds >= 0 ? seconds : 0
        let totalSeconds = Int(floor(safe))
        let h = totalSeconds / 3600
        let m = (totalSeconds % 3600) / 60
        let s = totalSeconds % 60
        let base = String(format: "%02d:%02d:%02d", h, m, s)
        if includeTenths {
            let tenths = Int(floor((safe - floor(safe)) * 10.0))
            return "\(base).\(max(0, min(9, tenths)))"
        }
        return base
    }

    static func formatBytes(_ bytes: Int64) -> String {
        guard bytes > 0 else { return "0 B" }
        let units = ["B", "KB", "MB", "GB", "TB"]
        let exp = min(Int(floor(log(Double(bytes)) / log(1024.0))), units.count - 1)
        let val = Double(bytes) / pow(1024.0, Double(exp))
        if exp >= 2 {
            return String(format: "%.2f %@", val, units[exp])
        }
        return String(format: "%.0f %@", val, units[exp])
    }

    static func sanitizeFilenamePart(_ text: String) -> String {
        var out = text
        let forbidden = CharacterSet(charactersIn: "/\\:*?\"<>|")
        out = out.components(separatedBy: forbidden).joined(separator: "-")
        out = out.unicodeScalars.filter { scalar in
            scalar.value >= 0x20 && scalar.value != 0x7F
        }.map(String.init).joined()
        out = out.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        return out.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func buildOutputFilename(
        index: Int,
        totalCount: Int,
        trackName: String,
        ext: String,
        prefix: String,
        convention: NamingConventionPreset,
        customTemplate: String,
        padding: NumberPaddingMode,
        spaceHandling: SpaceHandlingMode
    ) -> String {
        let padWidth: Int
        switch padding {
        case .three:
            padWidth = 3
        case .two:
            padWidth = 2
        case .auto:
            padWidth = max(2, String(max(totalCount, 1)).count)
        }

        let numStr = String(format: "%0*d", padWidth, index + 1)
        let cleanPrefix = sanitizeFilenamePart(prefix)
        let cleanTrack = sanitizeFilenamePart(trackName.isEmpty ? "Track \(index + 1)" : trackName)

        let template: String
        if convention == .custom {
            let trimmed = customTemplate.trimmingCharacters(in: .whitespacesAndNewlines)
            template = trimmed.isEmpty ? "{num}-{prefix}-{track}" : trimmed
        } else {
            template = convention.rawValue
        }

        var result = template
            .replacingOccurrences(of: "{num}", with: numStr, options: .caseInsensitive)
            .replacingOccurrences(of: "{prefix}", with: cleanPrefix, options: .caseInsensitive)
            .replacingOccurrences(of: "{track}", with: cleanTrack, options: .caseInsensitive)

        if cleanPrefix.isEmpty {
            result = result
                .replacingOccurrences(of: "--+", with: "-", options: .regularExpression)
                .replacingOccurrences(of: "__+", with: "_", options: .regularExpression)
                .replacingOccurrences(of: "\\s*-\\s*-\\s*", with: " - ", options: .regularExpression)
                .replacingOccurrences(of: "^[\\s\\-_]+", with: "", options: .regularExpression)
                .replacingOccurrences(of: "[\\s\\-_]+$", with: "", options: .regularExpression)
        }

        switch spaceHandling {
        case .dash:
            result = result
                .replacingOccurrences(of: "\\s+", with: "-", options: .regularExpression)
                .replacingOccurrences(of: "--+", with: "-", options: .regularExpression)
        case .underscore:
            result = result
                .replacingOccurrences(of: "\\s+", with: "_", options: .regularExpression)
                .replacingOccurrences(of: "__+", with: "_", options: .regularExpression)
        case .keep:
            break
        }

        let sanitized = sanitizeFilenamePart(result)
        let finalStem = sanitized.isEmpty ? "\(numStr)-segment" : sanitized
        let finalExt = ext.isEmpty ? ".mp4" : ext
        return "\(finalStem)\(finalExt)"
    }
}

enum TrackListParser {
    static func parseTimestampToken(_ token: String) -> Double? {
        let parts = token.split(separator: ":").compactMap { Double($0) }
        guard parts.count == 2 || parts.count == 3 else { return nil }
        if parts.count == 2 {
            return parts[0] * 60 + parts[1]
        }
        return parts[0] * 3600 + parts[1] * 60 + parts[2]
    }

    static func parse(rawText: String, stripLeadingNumbers: Bool) -> (tracks: [String], timestamps: [DetectedTimestamp]) {
        let lines = rawText.components(separatedBy: .newlines)
        var tracks: [String] = []
        var timestamps: [DetectedTimestamp] = []

        let tsRegex = try? NSRegularExpression(
            pattern: #"^\[?(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)\]?\s*(?:[-–—:|]\s*)?(.*)$"#
        )
        let leadingRegex = try? NSRegularExpression(
            pattern: #"^(?:\d{1,3}\s*[\.\)\-–—:]\s*|[•\-\*]\s+)"#
        )

        for rawLine in lines {
            var line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { continue }

            var parsedTs: Double? = nil
            if let regex = tsRegex {
                let range = NSRange(line.startIndex..., in: line)
                if let match = regex.firstMatch(in: line, range: range),
                   let tokenRange = Range(match.range(at: 1), in: line),
                   let restRange = Range(match.range(at: 2), in: line) {
                    parsedTs = parseTimestampToken(String(line[tokenRange]))
                    let rest = String(line[restRange]).trimmingCharacters(in: .whitespacesAndNewlines)
                    if !rest.isEmpty {
                        line = rest
                    }
                }
            }

            if stripLeadingNumbers, let regex = leadingRegex {
                let range = NSRange(line.startIndex..., in: line)
                line = regex.stringByReplacingMatches(in: line, range: range, withTemplate: "")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
            }

            let name = line.isEmpty ? "Track \(tracks.count + 1)" : line
            tracks.append(name)
            if let ts = parsedTs {
                timestamps.append(DetectedTimestamp(time: ts, name: name))
            }
        }

        return (tracks, timestamps)
    }
}
