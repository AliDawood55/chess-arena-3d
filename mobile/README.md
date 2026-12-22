# Royal Arena native testing

Testing gate only. The provisional identifier is `com.royalarena.chess`, with a separate `.debug` suffix. The owner must approve names, artwork, signing identities and identifiers before signing for distribution or registering with stores. No production endpoint, signing material, account bridge or verified domain is included.

## Toolchains

This directory is a standalone npm project. Keep the existing shared web and server build on Node 22. Use Node 24 and npm 11 here (tested 24.17.0 and 11.13.0). The lock pins Capacitor core, CLI, Android and iOS 9.2.0, TypeScript 5.9.3, Node types 24.19.5 and resvg-js 2.6.2. No extra runtime plugins. Use the local CLI via npm scripts.

- [Capacitor 9 support matrix](https://capacitorjs.com/docs/main/reference/support-policy) and [environment setup](https://capacitorjs.com/docs/getting-started/environment-setup). Official Android and Swift Package Manager templates generated via cap add.
- Android Studio 2026.1.4 or later, JDK 21 (tested Temurin 21.0.13.1), Gradle 9.8.2 wrapper, Android Gradle Plugin 9.4.1, SDK and target 37, Build Tools 37.0.0, minimum API 26. Install platform-tools and an emulator image. Accept licenses locally. Android Studio is optional for CLI builds.
- macOS with [Xcode 27 or later](https://developer.apple.com/support/xcode/), command-line tools and a compatible simulator. Deployment target iOS/iPadOS 16.0, device families 1 and 2. SPM links the pinned npm package on sync. Repeat sync on macOS to recreate local package links. No CocoaPods.

## Inputs and builds

Use a trusted, fresh shared Vite build from the intended commit with court.webp, the split JS and CSS and all 14 Royal GLBs. The shared pipeline builds with `npm run build --workspace=@arena/web` using its own dependencies and prepared assets. Native scripts read `../apps/web/dist` or an explicit `ARENA_WEB_DIST` directory. Never point it at private data. No source mirror. Run one sync at a time from mobile. Each sync recreates the ignored www directory and copies only to the selected platform. Always sync the intended profile immediately before building. Raw cap run/sync can reuse stale files.

Windows PowerShell, with JAVA_HOME and ANDROID_HOME set to JDK 21 and the SDK for this shell only

```powershell
Set-Location mobile
npm.cmd ci
npm.cmd run check
npm.cmd run sync:android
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
npm run sync:ios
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
5. Only after approval configure a protected upload key, Play App Signing, versions and reproducible release checks. The future Android command is `./gradlew :app:bundleRelease` from android, yielding app/build/outputs/bundle/release. For iOS select the final team and bundle ID, Any iOS Device, Product ? Archive, then validate via Organizer. Do not upload at this gate.

## Verification and limits

Windows test used an isolated Vite 8.4.4 build of the pinned source under mobile/.tools/dist with existing local GLBs. The optional Stockfish runtime was excluded. Android 37 x86_64 16 KB page emulator, WebView 145.0.7632.218, software GPU. The initial default-quality 3D switch exceeded an 8 second callback budget. The final test explicitly selects Battery saver and gives the software renderer a bounded 30 seconds per evaluation. This does not establish default-quality performance. One app-process sample during rotation reported 136013 KiB PSS. WebView subprocesses and GPU memory are separate. No frame rate, battery or physical-device result is implied.

The local run checked Android portrait, landscape and a tablet-sized override, actual e4, background/return, dialog Back, 2D to Royal GLBs and mock vault corruption. Both profiles synced for each platform. No live staging host was supplied. The iOS project and plist files were parsed only. npm audit --omit=dev reported zero. Full audit reported five high findings in the CLI dependency chain for [plist](https://github.com/advisories/GHSA-rwwr-mcmf-whxp). Process only trusted project files. Track upstream fixes and re-audit before distribution. No forced breaking downgrade.

Remaining matrix for low-end and current Android phones, Android tablet, iPhone and iPad

- Test both rotations, notches, split view, keyboard, TalkBack/VoiceOver, text scaling and reduced motion. Check touch accuracy on corners, trays, clock buttons and back gestures.
- Repeatedly background during animation, lock/unlock, terminate and reopen, drop connectivity and rejoin a timed test game. Compare clocks, history and results to the server. Check that no duplicate request is made.
- Force WebGL loss and unavailable contexts. Confirm 2D preservation of positions, battery saver and renderer recovery. Exercise replay, legal moves and file downloads.
- Compare a cold launch and 20 minutes of play with a stationary board using Android Studio Profiler/Perfetto and Instruments Energy/Metal. Track WebView processes, peak memory, frame latency, background CPU, GPU work, battery and thermal throttling. Record device and OS before setting budgets.
