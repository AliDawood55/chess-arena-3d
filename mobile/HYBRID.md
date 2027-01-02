# Android hybrid preview (debug only)

- Build profile: native-hybrid. The application reads its HTML, CSS, JS, workers, 14 Royal GLBs, and the 20 shop packs directly from the installed APK. It does not depend on a live web server to open.
- Online requests go to a single canonical HTTPS origin selected at build time: USB uses https://127.0.0.1:8445 and LAN uses https://192.168.0.105:8446 over Wi-Fi. The LAN package keeps the private CA trust anchor and targets Android API 37 with a contextual local-network permission request. No public deployment is created here.
- Local two-player (same device) and computer play work offline, with 2D and 3D rendering. The engine-free package uses the existing legal local search worker, not the web Stockfish distribution.
- All 20 gallery entries can be browsed offline. A local preview is cosmetic only, not an ownership claim, gem credit, purchase, or online match entitlement. Online ownership and shared arena selection are authoritative on the server.
- On a service outage, the client disables new online sessions and does not queue purchases or moves. Active online clocks remain authoritative and continue on the server. On reconnect, the client refreshes the session and requests a fresh game snapshot without reloading the local renderer.
- Native Google sign-in and authenticated linking support the approved USB and LAN debug origins. The backend requires explicit enablement, an exact origin allowlist, a Web audience and the environment's Android client ID. Production LAN uses secure host session cookies; no Google client secret is needed for the native flow. See deploy/lan-native-auth/README.md for owner configuration and the final report for verified versus pending checks. Facebook remains confined to its existing USB configuration and is not advertised on LAN.
- A production release remains disabled by the existing Gradle release gate. No iOS changes were made.

## Build and test

From the repository root:
  npm run build:hybrid --workspace=@arena/web
  node mobile/scripts/sync-hybrid-android.mjs
  npm test
  npm run shop:validate

Use the configured JDK and Android SDK, then from mobile/android:
  gradlew.bat --offline :app:assembleDebug :app:testDebugUnitTest

Use tests/hybrid-mobile-integration.mjs with NODE_ENV=test and a local PostgreSQL test environment. It creates and drops an isolated schema. Do not run against a production database.

Current regression coverage: cold offline launch, 20 gallery items, local preview, human and three AI difficulty modes, actual Blender 3D, reconnection, session restore, server purchase/equip, offline preview isolation, and a two-player match with disconnect/reconnect.

## Skill matchmaking and visual refresh
The mobile home starts a casual 5+3 search with one tap by default. Other match types and game clocks remain in Game settings. Search is open-ended while the client renews its lease; the 25-second heartbeat removes disconnected tickets. Confirmed expiry during a live search can start a fresh ticket; a missing/restored expired ticket does not silently create one. Cancellation remains server-authoritative.
Casual matching uses existing played ranked Elo when available, otherwise a neutral-1200 estimate from up to 30 recent public casual outcomes with an eight-game prior. Eligible skill difference starts at 150, expands by 50 every 15 seconds for both players, caps at 600. Ranked retains verification, its 100-to-400 band and anti-rematch rules. Closest eligible rating wins, then FIFO. The rotating portraits are up to four currently queued real profiles in the same mode and game clock, not offline accounts or fake opponents. No account IDs, contact details or credentials are disclosed.
