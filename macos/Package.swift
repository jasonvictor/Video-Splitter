// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "VideoSplitter",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .executable(name: "VideoSplitter", targets: ["VideoSplitter"])
    ],
    targets: [
        .executableTarget(
            name: "VideoSplitter",
            path: "Sources/VideoSplitter",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("AVFoundation"),
                .linkedFramework("AVKit"),
                .linkedFramework("CoreMedia"),
                .linkedFramework("UniformTypeIdentifiers")
            ]
        )
    ]
)
