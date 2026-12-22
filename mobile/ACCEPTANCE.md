# Native verification and distribution gates

## Tested scope

Native branch feature/mobile-native-platforms. Windows, bundled debug. See [README](README.md) for pinned toolchains, signing preparation and Xcode commands, [integration contract](INTEGRATION.md) for caller and session requirements, and [performance report](PERFORMANCE.md) for measurements. All changes live under mobile. No shared branch was merged.

| Evidence | Result |
| --- | --- |
| Node 24.17.0, npm 11.13.0 | TypeScript and 7/7 Node tests passed. Bundled Android and iOS sync passed. |
| Dependency audit | No npm audit findings. OSV querybatch returned no advisory IDs for 78 Maven group, artifact and version entries extracted from Gradle debugRuntimeClasspath. This excludes tooling, Apple transitive dependencies and unreported issues. |
| Final Android debug and test APKs | Built with JDK 21 and installed on isolated API 37 RoyalTest. SHA-256 of app-debug.apk is 1E85A84C22E4ABA630CEE2BE00E9C220A53735F3327D5318E4E4D52B781C3114. |
| JVM | 22 passed, no failures or skips. ContractTest 12, SessionTest 7, HttpsTest 2, StagingOriginTest 1. |
| Device instrumentation | 9 passed in 56.419 seconds. App ID, local e4, lifecycle, EN/AR layout, Back, main-frame isolation, profile, vault round trip, tamper and missing key. Android emulator only. |
| Supplementary runs before final protocol changes | Both isolated uninstall/reinstall phases passed. Small and tablet overrides each passed rtlLtrAndLifecycle. |
| Android lint | 0 errors and 23 warnings. SARIF output alone disabled after SarifReporter.computeContext failed with an index error. HTML, XML and text reports generated. Remaining warnings cover dependency versions, required staging JavaScript, template resources, shrinking and icons. |
| Packaging | CheckApk passed with 14 models. Release preflight exited 1 as intended. No release built or signed. |
| Apple | 11 XCTest cases prepared. No Swift build, XCTest execution, simulator, Keychain or physical Apple verification on this Windows host. |

### Manual gameplay check

On the final APK, guest local play accepted a touch move from e2 to e4 in 3D. The pawn and Black's turn survived background and foreground transitions, landscape rotation and the tablet layout override. Local PNG files under mobile/.tools are device-move.png, device-landscape.png and device-tablet.png. Keep these artifacts and the debug APK outside Git. Repeat with adb -s SERIAL shell screencap -p /data/local/tmp/arena.png and adb -s SERIAL pull /data/local/tmp/arena.png .tools/arena.png on the disposable emulator.

### Security and privacy review

- Local JVM HTTPS tests use a temporary JDK keytool certificate with an IP SAN, a test-scoped trust store and a server bound only to 127.0.0.1. They check actual OkHttp requests, bearer placement, rejection of redirects, cookie responses and incorrect MIME types, and cancellation of a live socket. The app origin remains empty. There is no certificate override in the app. The test store is deleted with the temporary fixture.
- Session, game, stream and matchmaking responses are synthetic. No shared backend, live token, payment, mailbox, production network or real account was used. Verify end-to-end TLS, session expiry, refresh ambiguity, logout, account switch, revocation, deletion, ranked authorization, reconnect and Wi-Fi/cellular changes with authorized disposable accounts before activation.
- Android uses a Keystore key and encrypted no-backup file. Legacy backup is disabled. Explicit [Android backup and transfer exclusions](https://developer.android.com/identity/data/autobackup) cover app data. Verify vendor restore behavior. Apple uses nonsynchronizing WhenUnlockedThisDeviceOnly Keychain storage and an installation marker excluded from backup. Test locked, missing, corrupt and restored storage on Apple hardware. Neither hardware key backing nor recoverability is guaranteed.
- The custom credential bridge stays absent. External browser handoff requires deliberate HTTPS navigation and excludes query strings and fragments. Android restricts mixed content, third-party cookies, file/content access and geolocation. FileProvider is nonexported, scoped to Pictures and needs explicit grants. No new sensitive permissions, clipboard writes, credential logging, analytics or tracking SDK. Staging transport still depends on host CSP, TLS and navigation policy. Test redirects on an approved staging fixture before use.
- Review disclosure of account identifiers, email, avatars, invitations, device and session metadata, gameplay history, ranking, reports and server logs. Define recipient, retention, deletion, pseudonymized opponent history and backup policies before completing store forms. Review the merged SDK privacy report. Keep identifiers, verified domains, certificates, signing and distribution subject to owner approval.
- Inventory checks reject unexpected paths, known engine names, WASM signatures, common packed formats and selected runtime markers. CheckApk also inspects decompressed entries and rejects unreviewed native libraries. Shared JS still references engine paths and protocols. Obfuscation and other packaging can evade signatures. Require approved source provenance, license review and an independent final artifact inspection before store distribution.

## Reproduce from mobile

Use only a known local Vite dist via ARENA_WEB_DIST. For Apple follow both the simulator build and package test commands in README on a supported Mac. On Windows use PowerShell with JDK 21, SDK 37, Node 24, npm 11 and an explicit disposable emulator serial.

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd audit
npm.cmd run sync:android
.\android\gradlew.bat -p android :app:testDebugUnitTest :app:assembleDebug :app:assembleDebugAndroidTest :app:lintDebug
java tests/CheckApk.java android/app/build/outputs/apk/debug/app-debug.apk
adb -s $env:ARENA_EMULATOR install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -s $env:ARENA_EMULATOR install -r android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb -s $env:ARENA_EMULATOR shell am instrument -w com.royalarena.chess.debug.test/androidx.test.runner.AndroidJUnitRunner
npm.cmd run release:preflight
```

The last command must refuse release. Use README's separate isolated reinstall steps only on disposable app data. To repeat the layout checks set wm size 840x1490 and wm density 420, then 1600x2400 at 260 and lock rotation 1. Select the instrumentation class com.royalarena.chess.BundledTest#rtlLtrAndLifecycle. Reset size, density and rotation after testing.

## Before integration sign-off

- [ ] Approve a trusted HTTPS test origin and verify the actual contract across replicas. Test failures before and after dispatch, stale responses, ticket cancellation, authoritative snapshots and rate limits.
- [ ] Prove caller identity for the exact bundled main frame and reject redirected, stale, cross-origin and child frames. Review the shared account, link completion and game interfaces.
- [ ] Run both Xcode targets and the Swift package on iPhone and iPad simulators and complete the README hardware matrix. Include IME, gestures, multitasking, accessibility, battery, thermals, WebGL loss and force-stop recovery.
- [ ] Resolve transient startup rotation clipping and verify first interaction and game frame pacing on real phones and tablets.
- [ ] Obtain owner approval for app identities, domain associations, recovery delivery, deletion UX, privacy, engine licensing, signing and submission. Keep release guards until separately authorized.
