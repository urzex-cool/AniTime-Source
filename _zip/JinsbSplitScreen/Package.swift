// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "JinsbSplitScreen",
    platforms: [
        .iOS(.v17)
    ],
    products: [
        .library(name: "SplitScreenCore", targets: ["SplitScreenCore"]),
        .library(name: "AppHosting", targets: ["AppHosting"]),
        .library(name: "SplitScreenUI", targets: ["SplitScreenUI"]),
        .library(name: "JinsbAdapter", targets: ["JinsbAdapter"])
    ],
    targets: [
        .target(name: "SplitScreenCore"),
        .target(
            name: "AppHosting",
            dependencies: ["SplitScreenCore"]
        ),
        .target(
            name: "SplitScreenUI",
            dependencies: ["SplitScreenCore", "AppHosting"]
        ),
        .target(
            name: "JinsbAdapter",
            dependencies: ["SplitScreenCore", "AppHosting", "SplitScreenUI"]
        ),
        .testTarget(
            name: "SplitScreenCoreTests",
            dependencies: ["SplitScreenCore"]
        )
    ]
)
