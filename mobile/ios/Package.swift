// swift-tools-version: 6.0
import PackageDescription

// Local test scheme for the same files compiled into the App target.
let package = Package(
    name: "ArenaNative",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [.library(name: "ArenaNative", targets: ["ArenaNative"])],
    targets: [
        .target(name: "ArenaNative", path: "App/App",
                sources: ["RefreshVault.swift", "NativeSession.swift", "MobileAPI.swift", "Realtime.swift"]),
        .testTarget(name: "ArenaNativeTests", dependencies: ["ArenaNative"])
    ],
    swiftLanguageModes: [.v5]
)
