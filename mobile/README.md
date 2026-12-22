# Royal Arena native testing

Testing gate only. The provisional identifier is `com.royalarena.chess`, with a separate `.debug` suffix. The owner must approve names, artwork, signing identities and identifiers before signing for distribution or registering with stores. Production endpoints, release signing and account bridge registration are disabled. Only the instrumented loopback test attaches an Android exchange.

## Toolchains

This directory is a standalone npm project. Keep the existing shared web and server build on Node 22. Use Node 24 and npm 11 here (tested 24.17.0 and 11.13.0). The lock pins Capacitor core, CLI, Android and iOS 9.2.0, TypeScript 5.9.3, Node types 24.19.5 and resvg-js 2.6.2. No extra runtime plugins. Use the local CLI via npm scripts.

- [Capacitor 9 support matrix](https://capacitorjs.com/docs/main/reference/support-policy) and [environment setup](https://capacitorjs.com/docs/getting-started/environment-setup). Official Android and Swift Package Manager templates generated via cap add.
- Android Studio 2026.1.4 or later, JDK 21 (tested Temurin 21.0.13.1), Gradle 9.8.2 wrapper, Android Gradle Plugin 9.4.1, SDK and target 37, Build Tools 37.0.0, minimum API 26. Install platform-tools and an emulator image. Accept licenses locally. Android Studio is optional for CLI builds.
- macOS with [Xcode 27 or later](https://developer.apple.com/support/xcode/), command-line tools and a compatible simulator. Deployment target iOS/iPadOS 16.0, device families 1 and 2. SPM links the pinned npm package on sync. Repeat sync on macOS to recreate local package links. No CocoaPods.

## Inputs and builds

Build from the three reviewed Git objects listed in INTEGRATION.md. From mobile, prepare the ignored detached integration worktree once. Supply the existing Royal directory containing manifest.json and 14 models. The preparation command refuses to reuse an existing checkout. The detached index is intentionally staged to verify the exact combined tree. No merge or shared branch changes. Use the compatible shared toolchain for npm ci inside that worktree. Return to mobile and its standalone Node 24 environment before sync.

```sh
node scripts/prepare-reviewed.mjs /absolute/path/to/models/royal
cd .tools/integrated
npm ci
npm run build --workspace=@arena/api
cd ../..
node scripts/build-reviewed.mjs
```

Every bundled sync builds its own reviewed distribution afresh. No ordinary dist input. The default uses dist-native. Pass native-test or native-bridge-test as the last argument to scripts/sync.mjs for the corresponding test profile. Only the bridge test includes the PR 68 profiling flag and the provider. The mobile Vite adapter changes the in-memory game entry to keep the flat renderer active until the Royal assets finish. A source mismatch fails the build. Each sync recreates ignored www. Run one sync at a time. Use [ACCEPTANCE.md](ACCEPTANCE.md) for the isolated live test.

Windows PowerShell, with JAVA_HOME and ANDROID_HOME set to JDK 21 and the SDK for this shell only

```powershell
Set-Location mobile
npm.cmd ci
npm.cmd run check
node scripts/sync.mjs bundled android native-bridge-test
Set-Location android
.\gradlew.bat :app:assembleDebug :app:testDebugUnitTest :app:assembleDebugAndroidTest
Set-Location ..
java tests/CheckApk.java android/app/build/outputs/apk/debug/app-debug.apk
```

Use a fresh disposable emulator, never a personal account. With just that emulator attached run `android/gradlew -p android :app:connectedDebugAndroidTest` or install both debug APKs with adb -s SERIAL and run `adb -s SERIAL shell am instrument -w com.royalarena.chess.debug.test/androidx.test.runner.AndroidJUnitRunner`. The bundled smoke test changes only emulator preferences and expects a WebGL-capable image. The vault test uses a separate no-backup directory and alias. On macOS use the same npm scripts and `./gradlew` for Android.

macOS iOS simulator

```sh
cd mobile
npm ci
npm run check
node scripts/sync.mjs bundled ios native-bridge-test
xcodebuild -resolvePackageDependencies -project ios/App/App.xcodeproj -scheme App
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
open ios/App/App.xcodeproj
mkdir -p .tools
swiftc -parse-as-library ios/App/App/RefreshVault.swift tests/VaultSmoke.swift -o .tools/vault-smoke
./.tools/vault-smoke
```

The standalone Keychain check uses a unique service on macOS. Repeat on a simulator and a locked and unlocked device before integration. In Xcode choose App, select an iPhone or iPad simulator and Run. For a device use an owner-approved debug identifier, development team, provisioning profile and Developer Mode. No Xcode compilation or Keychain test was possible on Windows.

## Profiles

- Bundled is the local game, including local moves and 2D/3D. Accounts and online games await [shared integration](INTEGRATION.md). The wrapper sets a local meta CSP, preserves the existing viewport and uses native safe areas, Android system bar insets and SwiftUI window sizing. The shell emits connectivity and visibility events, handles Android Back and uses system-controlled haptic feedback for consumed Back presses. No vibration permission. Android Back outside a modal backgrounds the task. Process death can discard unsaved local games.
- Remote debug only. Set `$env:ARENA_STAGING_ORIGIN='https://YOUR-APPROVED-HOST'` in PowerShell or `export ARENA_STAGING_ORIGIN=https://YOUR-APPROVED-HOST` in a shell, substituting an approved lowercase domain. Run `npm run remote:android` or `npm run remote:ios`, then the platform debug build. Do not run the bundled test against staging. No default URL. The remote page is in a bridge-free WebView. Its own HTTPS policies must protect all subresources and redirects. Return to bundled with the normal sync. See INTEGRATION.md for cookie and event details.
- Regenerate icons and splash rasters from art/king.svg with `npm run art`. No external art service. Test adaptive cropping, dark/light system UI and large screen launch screens.

## Distribution remains blocked

`npm run release:preflight` must exit nonzero. Android release variants are disabled and the iOS entry point has a non-Debug compiler error. Removing these protections requires a separate reviewed change after ALL items below. Never ship a remote-debug app.

1. Obtain owner approval, final domain associations and signing credentials outside Git. Review native session authorization, revocation, web origins, redirects, recovery and account deletion. Verify in-app deletion and a public deletion request URL with retention disclosures. See [Apple deletion guidance](https://developer.apple.com/support/offering-account-deletion-in-your-app/) and [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) including minimum functionality.
2. Resolve Stockfish GPLv3 and distribution rights, WASM worker policy, notices, source availability and store terms. Validate final artifacts against an approved engine-free manifest, including compressed and embedded content. Filename filtering alone is insufficient.
3. PrivacyInfo.xcprivacy describes only the native testing shell. Review the merged SDK privacy report, required-reason API usage and actual web/API collection before completing [Apple privacy manifests](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files), App Privacy and Play Data Safety. Inventory email, profile photos, IDs, session and device data, game history, reports, ratings, logs, processors, retention and deletion. No tracking SDK. Android declares INTERNET plus the generated signature-only receiver permission. No broad storage, location, camera, microphone, contacts or push permissions. Validate photo picker behavior, network state changes, encrypted storage and backup exclusions.
4. Recheck [Play target requirements](https://developer.android.com/google/play/requirements/target-sdk) (API 36 minimum for new phone/tablet submissions at review, project targets 37) and [Apple submission requirements](https://developer.apple.com/support/upcoming-requirements/requirement-20260428a/) (Xcode and SDK 26 floor, Capacitor requires newer Xcode). Check accessibility, age rating, export controls, content moderation and licensing.
5. Only after approval configure a protected upload key, Play App Signing, versions and reproducible release checks. The future Android command is `./gradlew :app:bundleRelease` from android, yielding app/build/outputs/bundle/release. For iOS select the final team and bundle ID, Any iOS Device, Product > Archive, then validate via Organizer. Do not upload at this gate.

## Verification and limits

See [final acceptance and security evidence](ACCEPTANCE.md) and [the protocol handoff](INTEGRATION.md). Android debug networking uses OkHttp 5.5.1 and Gson 2.15.0. Both native origins remain unconfigured. No shared code depends on these components.

See [the measurement log](PERFORMANCE.md) and [current test evidence](ACCEPTANCE.md). Only disposable loopback test accounts were used. No staging or physical devices.

- Node 24 can require the patched ESM plist namespace. The local npm override moves all three dependency paths from plist 3.1.1 to 5.0.1, the [patched release](https://github.com/advisories/GHSA-rwwr-mcmf-whxp). This crosses the CLI's declared major range. Preserve the lock and parser round-trip tests until upstream supports the patched version directly. Clean install, full audit, both platform syncs, Xcode project parsing and XML/binary fixture checks succeeded. npm audit reported zero known vulnerabilities. Actual Apple device deployment with native-run remains untested.
- Run npm run check for seven Node tests and the type check. Twenty-two Android JVM tests exercise origin validation, session and protocol fixtures. Nine instrumentation tests exercise app identity, navigation isolation, gameplay, lifecycle, layout, automatic graphics profiling and protected storage. Run only on a dedicated test AVD. The profile script is in androidTest assets and is never injected into the application APK.
- The optional reinstall test is destructive to the test app only. Use a new isolated emulator and confirm its serial. Run VaultTest#reinstallProbe with instrumentation arguments -e reinstall seed, uninstall only the debug app on that disposable device, install the same debug APK, then repeat with -e reinstall verify. Do not use a player's installation. Both phases passed here.
- No Xcode toolchain is available on Windows. On a supported Mac run the twelve XCTest cases from mobile/ios with Xcode 27. Select available iPhone and iPad simulators using their UDIDs. The package tests exercise the app's actual Swift files independently of deployment. Run the main app build separately. The marker test simulates loss of the installation marker. A physical device uninstall and locked-device test is still necessary.

```sh
cd ios
xcrun simctl list devices available
xcodebuild -list
xcodebuild test -scheme ArenaNative -destination "platform=iOS Simulator,id=$IPHONE_UDID"
xcodebuild test -scheme ArenaNative -destination "platform=iOS Simulator,id=$IPAD_UDID"
```

Remaining matrix for low-end and current Android phones, Android tablet, iPhone and iPad

- Test both rotations, notches, split view, keyboard, TalkBack/VoiceOver, text scaling and reduced motion. Check touch accuracy on corners, trays, clock buttons and back gestures.
- Repeatedly background during animation, lock/unlock, terminate and reopen, drop connectivity and rejoin a timed test game. Compare clocks, history and results to the server. Check that no duplicate request is made.
- Force WebGL loss and unavailable contexts. Confirm 2D preservation of positions, battery saver and renderer recovery. Exercise replay, legal moves and file downloads.
- Compare a cold launch and 20 minutes of play with a stationary board using Android Studio Profiler/Perfetto and Instruments Energy/Metal. Track WebView processes, peak memory, frame latency, background CPU, GPU work, battery and thermal throttling. Record device and OS before setting budgets.
