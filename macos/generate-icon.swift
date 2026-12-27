import AppKit
import Foundation

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: generate-icon.swift <output.icns>\n", stderr)
    exit(1)
}

let outputURL = URL(fileURLWithPath: CommandLine.arguments[1])

func renderIconPNG(size: Int) -> Data? {
    let s = CGFloat(size)
    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: size,
        pixelsHigh: size,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    ) else {
        return nil
    }
    rep.size = NSSize(width: s, height: s)

    NSGraphicsContext.saveGraphicsState()
    guard let nsCtx = NSGraphicsContext(bitmapImageRep: rep) else {
        NSGraphicsContext.restoreGraphicsState()
        return nil
    }
    NSGraphicsContext.current = nsCtx
    let ctx = nsCtx.cgContext

    ctx.setAllowsAntialiasing(true)
    ctx.setShouldAntialias(true)

    // macOS squircle-like rounded background
    let inset = s * 0.08
    let rect = CGRect(x: inset, y: inset, width: s - inset * 2, height: s - inset * 2)
    let cornerRadius = rect.width * 0.225
    let bgPath = CGPath(roundedRect: rect, cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil)

    ctx.saveGState()
    ctx.addPath(bgPath)
    ctx.clip()

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let colors = [
        CGColor(colorSpace: colorSpace, components: [0.16, 0.34, 0.96, 1.0])!,
        CGColor(colorSpace: colorSpace, components: [0.46, 0.22, 0.92, 1.0])!,
        CGColor(colorSpace: colorSpace, components: [0.09, 0.11, 0.22, 1.0])!,
    ] as CFArray
    let locations: [CGFloat] = [0.0, 0.55, 1.0]
    if let gradient = CGGradient(colorsSpace: colorSpace, colors: colors, locations: locations) {
        ctx.drawLinearGradient(
            gradient,
            start: CGPoint(x: rect.minX, y: rect.maxY),
            end: CGPoint(x: rect.maxX, y: rect.minY),
            options: []
        )
    }

    // Subtle filmstrip bar
    let stripH = rect.height * 0.14
    ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.10))
    ctx.fill(CGRect(x: rect.minX, y: rect.minY + rect.height * 0.16, width: rect.width, height: stripH))

    // Colored segment blocks inside the timeline bar
    let segColors: [CGColor] = [
        CGColor(red: 0.36, green: 0.55, blue: 1.0, alpha: 0.85),
        CGColor(red: 0.06, green: 0.73, blue: 0.51, alpha: 0.85),
        CGColor(red: 0.96, green: 0.62, blue: 0.04, alpha: 0.85),
    ]
    let barY = rect.minY + rect.height * 0.18
    let barH = rect.height * 0.10
    let padX = rect.width * 0.10
    let usableW = rect.width - padX * 2
    let gap = rect.width * 0.025
    let segW = (usableW - gap * 2) / 3.0
    for i in 0..<3 {
        let sx = rect.minX + padX + CGFloat(i) * (segW + gap)
        let segRect = CGRect(x: sx, y: barY, width: segW, height: barH)
        let segPath = CGPath(roundedRect: segRect, cornerWidth: barH * 0.3, cornerHeight: barH * 0.3, transform: nil)
        ctx.setFillColor(segColors[i])
        ctx.addPath(segPath)
        ctx.fillPath()
    }

    // Orange splice cut line
    let cutX = rect.midX + rect.width * 0.02
    ctx.setStrokeColor(CGColor(red: 1.0, green: 0.62, blue: 0.14, alpha: 0.95))
    ctx.setLineWidth(max(1.5, s * 0.018))
    ctx.move(to: CGPoint(x: cutX, y: rect.minY + rect.height * 0.12))
    ctx.addLine(to: CGPoint(x: cutX, y: rect.maxY - rect.height * 0.12))
    ctx.strokePath()

    // Scissors SF Symbol centered in upper-middle area
    let symbolSize = rect.width * 0.44
    let config = NSImage.SymbolConfiguration(pointSize: symbolSize, weight: .semibold)
    if let scissors = NSImage(systemSymbolName: "scissors", accessibilityDescription: nil)?.withSymbolConfiguration(config) {
        let repSize = scissors.size
        let drawRect = CGRect(
            x: rect.midX - repSize.width / 2,
            y: rect.midY - repSize.height / 2 + rect.height * 0.08,
            width: repSize.width,
            height: repSize.height
        )
        ctx.setShadow(offset: CGSize(width: 0, height: -s * 0.015), blur: s * 0.04, color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.45))
        let tinted = NSImage(size: repSize)
        tinted.lockFocus()
        NSColor.white.set()
        scissors.draw(in: NSRect(origin: .zero, size: repSize))
        NSRect(origin: .zero, size: repSize).fill(using: .sourceAtop)
        tinted.unlockFocus()
        tinted.draw(in: drawRect)
    }

    ctx.restoreGState()

    // Crisp subtle inner border
    ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.18))
    ctx.setLineWidth(max(1, s * 0.01))
    ctx.addPath(bgPath)
    ctx.strokePath()

    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])
}

let entries: [(ostype: String, px: Int)] = [
    ("icp4", 16),
    ("icp5", 32),
    ("ic11", 32),
    ("icp6", 64),
    ("ic12", 64),
    ("ic07", 128),
    ("ic13", 256),
    ("ic08", 256),
    ("ic14", 512),
    ("ic09", 512),
    ("ic10", 1024),
]

var chunks = Data()
for entry in entries {
    guard let png = renderIconPNG(size: entry.px) else { continue }
    let typeBytes = Array(entry.ostype.utf8)
    chunks.append(contentsOf: typeBytes)
    var len = UInt32(8 + png.count).bigEndian
    chunks.append(Data(bytes: &len, count: 4))
    chunks.append(png)
}

var icns = Data()
icns.append(contentsOf: Array("icns".utf8))
var totalLen = UInt32(8 + chunks.count).bigEndian
icns.append(Data(bytes: &totalLen, count: 4))
icns.append(chunks)

try icns.write(to: outputURL, options: .atomic)
