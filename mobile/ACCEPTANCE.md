# Native verification and distribution gates

## PR 72 acceptance on Windows

The deliverable is a debug APK. The three reviewed commits are recorded in [INTEGRATION.md](INTEGRATION.md). Prepared a detached PR 69 worktree with PR 68 and 70 binary diffs against 2bdc7c8. The combined index tree is b7d054fccc458333c5f7258b5004d91d7ad1cad4. Existing worktrees remain separate. A new preparation script reproduces those manual steps and checks the tree. The manual assembly was used for this run.

| Check | Observed |
|---|---|
| Node and source | TypeScript passed, 11 Node tests passed, none skipped. Operation parity checks Java, Swift and renderer source. |
| Engine-free Vite builds | dist-native 27 files / 5,765,388 bytes. dist-native-test 30 / 5,775,271. dist-native-bridge-test 30 / 5,778,233. Each verified against 14 GLBs. |
| Android | Gradle debug app and instrumentation assembled. JVM 22 passed. Android 37 emulator 10 passed in 55.7 s, including startup rotation, 2D input, WebGL, lifecycle, RTL, Back, origin restrictions and vault fixtures. |
| Live loopback | Separate opt-in LoopbackTest passed in 17.066 s against the reviewed API and a new PostgreSQL 18 cluster. The app APK has the same digest with and without the optional test source. |
| Apple | Capacitor sync succeeded. No Xcode, Swift compiler, iPhone or iPad here. 12 XCTest methods prepared and zero executed. |
| Dependency checks | npm audit reported zero findings. OSV batch query returned no advisory IDs for 78 resolved Maven debug runtime coordinates. Tooling, Apple packages and unknown issues remain outside that result. |
| Packaging | Debug APK 11,278,490 bytes, SHA-256 c9984e60264f7e0a4933aa81f533428437dc94a9e58e6afff9715dd14123b0e2. CheckApk found 14 GLBs and no recognized engine payloads. Release preflight exited 1 as required. |

### Live coverage and limits

The app entered the shared registration form through a real WebView after an OS-origin-checked handshake. The test backgrounds and resumes the activity, constructs a fresh coordinator from the encrypted vault, makes three concurrent profile calls with one rotation, rejects the stale bearer and restores the profile in another WebView. This exercises coordinator reconstruction and activity recreation, not an OS kill and relaunch. The remaining calls use the actual Android exchange directly. Together these cover all 30 operations, including clearing an avatar, board selection, pagination, both invitation directions, verification, recovery, fair-play reporting and account deletion. A separate HTTP client exercises the cookie web endpoints as opponent. No second browser UI or real user. Local test mail reaches the disposable app UID through adb stdin. The test rotates, expires and revokes real disposable credentials. It cancels an SSE stream before a peer move, opens a fresh stream and compares authoritative FEN and move count. Manual handoffs are server requests. No claim of subsecond clock accuracy or cellular handover.

Earlier iterations exposed an auth bootstrap race and a WebView reload callback that could be dropped with the old document. The test now waits for a native handshake and an open form. One repeated run on a reused cluster failed at deletion without a captured status. The final harness reports status only, uses one fresh cluster per test, and preserves admission limits. No production credentials, staging API or real player records were used.

### Android lint review

0 errors and 4 remaining warnings, with no new suppressions. The original 23 are accounted for below.

- 1 Gradle update and 1 CoordinatorLayout update remain advisory. Retain the tested wrapper and Capacitor template versions pending a toolchain compatibility run.
- 1 JavaScript setting remains necessary for the isolated staging WebView. Keep its strict origin and navigation policy. No native exchange there.
- 2 obsolete configuration folders removed. 5 unused resources removed (template layout, two old drawables and two strings). 1 generated config.xml warning remains because Capacitor looks up its configuration dynamically.
- 2 resource shrink warnings resolved by enabling shrinkResources with minification on the disabled release type.
- 2 missing monochrome icon warnings resolved with the royal king vector and one adaptive icon. 5 duplicate bitmap pairs removed because all supported Android versions use adaptive icons.
- 3 splash size, location and duplicate warnings resolved with a solid launch surface and the existing system splash icon.

### Security and privacy review

- Local JVM HTTPS tests use a temporary JDK keytool certificate with an IP SAN, a test-scoped trust store and a server bound only to 127.0.0.1. They check actual OkHttp requests, bearer placement, rejection of redirects, cookie responses and incorrect MIME types, and cancellation of a live socket. The app origin remains empty. There is no certificate override in the app. The test store is deleted with the temporary fixture.
- The JVM protocol and failure-path tests use fixtures. Only the opt-in loopback test exercises the shared backend. Retest across replicas, Wi-Fi changes and process death before activation.
- Android uses a Keystore key and encrypted no-backup file. Legacy backup is disabled. Explicit [Android backup and transfer exclusions](https://developer.android.com/identity/data/autobackup) cover app data. Verify vendor restore behavior. Apple uses nonsynchronizing WhenUnlockedThisDeviceOnly Keychain storage and an installation marker excluded from backup. Test locked, missing, corrupt and restored storage on Apple hardware. Neither hardware key backing nor recoverability is guaranteed.
- The raw credential vault stays private. External browser handoff requires deliberate HTTPS navigation and excludes query strings and fragments. Android restricts mixed content, third-party cookies, file/content access and geolocation. FileProvider is nonexported, scoped to Pictures and needs explicit grants. No new sensitive permissions, clipboard writes, credential logging, analytics or tracking SDK. Staging transport still depends on host CSP, TLS and navigation policy. Test redirects on an approved staging fixture before use.
- Review disclosure of account identifiers, email, avatars, invitations, device and session metadata, gameplay history, ranking, reports and server logs. Define recipient, retention, deletion, pseudonymized opponent history and backup policies before completing store forms. Review the merged SDK privacy report. Keep identifiers, verified domains, certificates, signing and distribution subject to owner approval.
- Inventory checks reject unexpected paths, known engine names, WASM signatures, common packed formats and selected runtime markers. CheckApk also inspects decompressed entries and rejects unreviewed native libraries. Shared JS still references engine paths and protocols. Obfuscation and other packaging can evade signatures. Require approved source provenance, license review and an independent final artifact inspection before store distribution.

## Reproduce from mobile

Prepare the detached worktree and API build as described in README.md. For Apple follow both the simulator build and package test commands in README on a supported Mac. On Windows use PowerShell with JDK 21, SDK 37, Node 24, npm 11 and an explicit disposable emulator serial.

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd audit
node scripts/sync.mjs bundled android native-bridge-test
.\android\gradlew.bat -p android :app:testDebugUnitTest :app:assembleDebug :app:assembleDebugAndroidTest :app:lintDebug
java tests/CheckApk.java android/app/build/outputs/apk/debug/app-debug.apk
adb -s $env:ARENA_EMULATOR install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -s $env:ARENA_EMULATOR install -r android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb -s $env:ARENA_EMULATOR shell am instrument -w com.royalarena.chess.debug.test/androidx.test.runner.AndroidJUnitRunner
npm.cmd run release:preflight
```

The last command must refuse release. Use README's separate isolated reinstall steps only on disposable app data. To repeat the layout checks set wm size 840x1490 and wm density 420, then 1600x2400 at 260 and lock rotation 1. Select the instrumentation class com.royalarena.chess.BundledTest#rtlLtrAndLifecycle. Reset size, density and rotation after testing.

## Opt-in live checks

Use a fresh disposable RoyalTest AVD at emulator-5596 on adb server 5097. Set ANDROID_HOME. Require PostgreSQL 18 CLI tools and OpenSSL in PATH. The server script creates its own randomly protected cluster on 127.0.0.1 port 55476, migrates it and starts a loopback HTTPS proxy on port 45471. It refuses a different AVD. Never run the harness on a personal device. One run per cluster. Do not publish any test artifacts or test signing material. In one terminal run node scripts/loopback.mjs and wait for Loopback ready. In a second terminal from mobile run the following.

```powershell
adb -P 5097 -s emulator-5596 reverse tcp:45471 tcp:45471
.\android\gradlew.bat -p android :app:assembleDebug :app:assembleDebugAndroidTest -ParenaLive
adb -P 5097 -s emulator-5596 install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -P 5097 -s emulator-5596 install -r android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb -P 5097 -s emulator-5596 shell am instrument -w -e class com.royalarena.chess.LoopbackTest com.royalarena.chess.debug.test/androidx.test.runner.AndroidJUnitRunner
adb -P 5097 -s emulator-5596 reverse --remove tcp:45471
```

Create the empty stop file at the exact path printed by that server. Verify PostgreSQL shutdown in that fixture's pg.log. Keep .tools private. The fixture includes disposable database files and a short-lived TLS private key. Only the certificate goes in the instrumentation APK. The Android test client verifies the IP SAN and certificate using an isolated trust store. No system trust changes. A test UID marker triggers a single expiry update on the disposable cluster only. No special HTTP endpoints. Rebuild without -ParenaLive for normal testing. Run scripts/benchmark.ps1 with the same dedicated adb server for the performance matrix. See [PERFORMANCE.md](PERFORMANCE.md).

## Before integration sign-off

- [ ] Approve a trusted HTTPS test origin and verify the actual contract across replicas. Test failures before and after dispatch, stale responses, ticket cancellation, authoritative snapshots and rate limits.
- [ ] Prove caller identity for the exact bundled main frame and reject redirected, stale, cross-origin and child frames. Review the shared account, link completion and game interfaces.
- [ ] Run both Xcode targets and the Swift package on iPhone and iPad simulators and complete the README hardware matrix. Include IME, gestures, multitasking, accessibility, battery, thermals, WebGL loss and force-stop recovery.
- [ ] Recheck startup rotation on hardware and verify first interaction and game frame pacing on real phones and tablets.
- [ ] Obtain owner approval for app identities, domain associations, recovery delivery, deletion UX, privacy, engine licensing, signing and submission. Keep release guards until separately authorized.
