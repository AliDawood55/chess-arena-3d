# Mobile roadmap — Phase 1: installable PWA
Baseline: main 2bdc7c86eae7545e02aac5e44ec1ce67ca0f4e32 (PR #67).

## Architecture review
The Vite / vanilla JS / Three.js application already has pointer input,
responsive 2D/3D layouts, lazy GLB rendering, demand-driven GPU frames,
a configurable pixel ratio and a low graphics option. Chess rules are
shared through packages/chess-core. All online operations use relative
/api/v1, same-origin cookies and the existing SSE notification channel.
The API HTTP boundary and controller checks restrict APP_ORIGIN and
Sec-Fetch-Site; session and membership are revalidated for SSE.
No auth, API, PostgreSQL, migration or dependency change in this phase.

## Phase 1 choices
- Standalone manifest, opaque 192/512 PNGs, separate maskable icon and
  180px Apple touch icon, all reproducible with node
  apps/web/scripts/generate-app-icons.mjs. Artwork is a simple crown
  derived from the existing Royal Arena branding, not final store art.
- Localized install prompt (when supported), browser-specific guidance
  fallback, standalone detection, secure-context checks. Browser
  installation is a user gesture, not an automatic install.
- Production-only registration of a small network-first service worker;
  it handles only GET navigations to / or /index.html and serves a
  bilingual offline error document on a network failure. No cache
  storage, cached login/HTML, replay, API interception, forced update
  reload, or automatic online moves. A cold offline launch cannot play
  in this first phase. The already loaded local game remains as before.
  Do not promise an offline game library. Preserve all stockfish-specific
  CSP and static revalidation rules. Nginx serves manifest/worker with
  correct MIME and missing icons with 404.
- Coarse-pointer automatic profile reduces shadows and limits resolution
  for low reported memory/CPU (<=2 GiB or <=4 logical cores). Missing
  hardware hints are not errors; use conservative normal mobile caps.
  Automatic mobile drawing-buffer targets: <=1.6M pixels (<=0.8M low),
  DPR caps 1.25 or 1. Explicit high detail retains old DPR cap 2, even
  on weak devices. Desktop behavior unchanged. This is a workload
  heuristic, not measured FPS/RAM. Existing lazy GLB, 2D fallback,
  motion and shadow caching retained.
- Distinguish primary tap identity from drag/pinch/multi-pointer input.
  Preserve mouse and keyboard controls. Safe areas and dialog size
  constraints for touch and standalone displays; no global zoom ban.

## Verify Phase 1
Run npm run check, npm test, npm run build, npm run test:api and
npm run test:browser; full existing distributed workflows remain
mandatory. New unit cases inspect real PNGs, worker routing and tap/
quality policy. A real Chromium service worker test verifies network
API/503 offline fallback and no cache storage. Mobile emulation uses
touch input with low device memory, checks the real 3D move and quality
override, then changes to 2D. Gateway checks actual manifest/worker/icon
bytes, MIME, cache and security headers. Physical iOS/Android devices
remain the release gate, not implied by browser emulation.

Private local test: build/restart compose.distributed.yaml with 3 API
replicas; Windows http://127.0.0.1:8080 is a secure loopback exception.
A phone's localhost is its own device. A LAN HTTP address is not a
reliable PWA secure context. Use an isolated trusted HTTPS test origin
with matching APP_ORIGIN and same-origin /api/v1 proxy, approved by
the owner; never expose development Compose or database directly.
No public deployment in this PR. On phone, test install/home screen,
portrait/landscape, safe areas, tap/drag/pinch, manual clock, local AI,
two-account online play, background/foreground resume, poor network,
2D fallback, heat/battery/RAM/FPS on real low-end hardware. Stop here
before creating native projects.

## Phase 2 (planned only)
Official Capacitor release checked 2026-12-22: 9.2.0 (2026-12-11).
Node >=24 (npm 12 per current environment docs), Android Studio
2026.1.4+, macOS/Xcode 27+; Android API 26+, iOS/iPadOS 16+.
Keep native tooling isolated in a separate mobile project; do not
raise Node 22 minimum for web/server or modify Docker unnecessarily.
Use an explicitly configured trusted HTTPS staging URL in debug-only
builds; server.url is for development, not production. No cleartext,
wildcard navigation, automatic bridge injection into arbitrary sites,
cookie patching or embedded production secrets. Verify on Windows
Android Studio / Mac Xcode and physical devices before Phase 3.

## Phase 3 (planned only)
Native release uses Vite dist with local assets (GLBs, UI, local JS
chess engine); no remote server.url. Shared transport abstraction,
exact allowed native origins (normally https://localhost on Android
and capacitor://localhost on iOS, verify actual WebView headers),
separate authenticated native endpoints/policy, keep existing web
cookie/Origin/Sec-Fetch-Site contract. CORS is not identity. No
credentialed wildcard, cookie export, localStorage bearer token or
token query string. Use scoped, short-lived access tokens in memory
or native transport; rotating revocable refresh credentials held in
Keychain/Keystore with lifecycle/revocation and session limits.
EventSource cannot set arbitrary Authorization headers. Keep current
web EventSource; prototype native authorized fetch streaming SSE
(with bounded parsing/reconnect/snapshot) or native transport;
polling only as bounded fallback. Revalidate membership/session and
server version; do not trust client clocks. Add negative regression
tests for mobile origins, web CSRF, revoked tokens, concurrent refresh,
SSE disconnect, background/foreground and rollback.
Before store build audit GPL-3.0 / Stockfish.js complete corresponding
source, network and distribution terms. A conservative candidate is
server-side Stockfish (no distributed engine binary), with existing
JS engine for offline store builds. This is a design option, not
legal clearance or a claim of equal playing strength.
Apple 4.2 review risk for remote-only wrappers; actual native experience
and app privacy disclosures, account deletion, Google web deletion URL,
age/content rating, signed builds and device tests are release blockers.
No store accounts, signing identity or production deployment in phase 1.

## Official references reviewed 2026-12-22
- https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable
- https://web.dev/learn/pwa/serving
- https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices
- https://github.com/ionic-team/capacitor/releases/tag/9.2.0
- https://capacitorjs.com/docs/getting-started/environment-setup
- https://capacitorjs.com/docs/config
- https://developer.mozilla.org/en-US/docs/Web/API/EventSource/EventSource
- https://developer.apple.com/app-store/review/guidelines/
- https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion/
- https://developer.apple.com/programs/enroll/
- https://support.google.com/googleplay/android-developer/answer/6112435
- https://support.google.com/googleplay/android-developer/answer/14151465
- https://support.google.com/googleplay/android-developer/answer/13327111
- https://developer.android.com/google/play/requirements/target-sdk
- https://stockfishchess.org/about/
