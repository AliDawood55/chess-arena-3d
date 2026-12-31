<div align="center">

# ♔ Chess Arena 3D — Royal Arena

**Classic chess. A royal 3D experience.**

[![Game CI](https://github.com/AliDawood55/chess-arena-3d/actions/workflows/ci.yml/badge.svg)](https://github.com/AliDawood55/chess-arena-3d/actions/workflows/ci.yml)
[![Test downloads](https://github.com/AliDawood55/chess-arena-3d/actions/workflows/preview-downloads.yml/badge.svg?branch=main)](https://github.com/AliDawood55/chess-arena-3d/actions/workflows/preview-downloads.yml?query=branch%3Amain)

[Download test builds](#download-royal-arena) · [Features](#features) · [Development](#run-locally) · [العربية](#التحميل-والتجربة)

**Development preview — not a production release**

</div>

Royal Arena is a bilingual 3D/2D chess platform featuring classic Staunton pieces, smooth animations, local multiplayer, computer opponents, private online matches and experimental competitive tournaments. The shared web renderer uses Three.js, with a NestJS/PostgreSQL backend and Android/iOS test wrappers.

## Download Royal Arena

| Platform | Package | Status / download |
| --- | --- | --- |
| **Android** | APK, Android 8.0+ | [Android test builds](https://github.com/AliDawood55/chess-arena-3d/actions/workflows/preview-downloads.yml?query=branch%3Amain) — choose `RoyalArena-Android-APK`. |
| **Windows** | Portable Windows 10/11 x64 ZIP | [Windows test builds](https://github.com/AliDawood55/chess-arena-3d/actions/workflows/preview-downloads.yml?query=branch%3Amain) — choose `RoyalArena-Windows-x64-Portable`. |
| **iOS / iPadOS** | Unsigned iOS Simulator app | [Simulator builds](https://github.com/AliDawood55/chess-arena-3d/actions/workflows/preview-downloads.yml?query=branch%3Amain) — choose `RoyalArena-iOS-Simulator`. Physical iPhone installation requires Apple signing; no IPA is currently distributed. |
| **Source** | GitHub source ZIP | [Download main source](https://github.com/AliDawood55/chess-arena-3d/archive/refs/heads/main.zip). |

Open the **latest successful main run** in the [test download workflow](https://github.com/AliDawood55/chess-arena-3d/actions/workflows/preview-downloads.yml?query=branch%3Amain), scroll to Artifacts, and sign in to GitHub to download. Each platform job uploads only after its build and applicable checks succeed. Artifacts expire after 30 days; links to the workflow remain stable. If a build is still running or fails, no new validated download is claimed. The repository is public, but these are testing artifacts, not a public store or production release.

### Installation

- **Android:** Extract the downloaded ZIP, open `RoyalArena-Android.apk` on your phone, and approve installation only for this trusted source if Android prompts. If an existing debug installation has a different signing key, back up any important local data before uninstalling it. Debug builds use development signing, not the final store identity.
- **Windows:** Extract the entire ZIP to a folder. Double-click `RoyalArena.exe` (no administrator privileges or separate Node.js/.NET installation needed). It starts a loopback-only local server and opens your default browser. Keep the console open; Ctrl+C stops it. This is a portable unsigned x64 preview, not an installer. If your device blocks unsigned software, use the source setup below instead of bypassing security policy.
- **iOS:** On a Mac with compatible Xcode, extract the artifact and its inner simulator ZIP, boot an iOS simulator, then run `xcrun simctl install booted App.app`. See [native testing instructions](mobile/README.md) for device signing and development builds. An unsigned simulator app cannot be installed on an actual iPhone.

These downloads deliberately use the **offline, engine-free native-bundled profile**: local play, 2D/3D, and built-in JavaScript computer opponents. Accounts, online games, tournaments, and advanced Stockfish analysis are not enabled in these packages. Device performance and battery use are not certified by compilation. No production backend is deployed by this workflow.

## Features

- Royal 3D and classic 2D boards, visible piece animations, capture trays, clocks, legal moves, replay and PGN export.
- Local two-player and computer games with three difficulty levels.
- Web development: accounts, private invitations, matchmaking, progression, board collection and cosmetic rewards.
- Experimental ranked and monthly competition systems: staff review, appeals, fair-play evidence, group stage and knockout rounds.
- Server-authoritative game state, shared database transactions, replica recovery, bilingual Arabic/English interface, mobile layouts and adaptive refresh.

## التحميل والتجربة

افتح [صفحة نسخ الاختبار](https://github.com/AliDawood55/chess-arena-3d/actions/workflows/preview-downloads.yml?query=branch%3Amain)، واختر أحدث تشغيل ناجح، ثم نزّل الملف المناسب من Artifacts بعد تسجيل الدخول إلى GitHub.

- Android: فك الضغط وثبّت ملف APK.
- Windows: فك الضغط كاملًا وشغّل RoyalArena.exe.
- iPhone: النسخة المتاحة حاليًا للمحاكي على Mac فقط؛ تثبيت التطبيق على جهاز iPhone يحتاج توقيع Apple.

النسخ مخصّصة لتجربة اللعب المحلي، وليست إصدارًا نهائيًا أو لعبة منشورة على المتاجر. ميزات اللعب عبر الإنترنت والبطولات تحتاج بيئة Backend معتمدة.

## Project status

The seven tournament, anti-cheat, rules, distributed, native, experience and database phases (#81–#87) are integrated. The post-merge QA and security review remains ongoing; experimental production features stay gated. No production deployment or store release has been approved. See [project engineering notes](docs/engineering-report.md), [native testing](mobile/README.md) and [distributed pressure testing](docs/distributed-tournament-pressure.md).

## Run locally
Use Node 22.12+, Docker and Blender with NumPy. For a fresh checkout, create the environment file only if none exists.
~~~sh
test -f .env || cp .env.example .env
docker compose up -d --wait
npm ci
# Generate art in a separate Blender process after backing up previous outputs
npm run art:generate
npm run art:validate
npm run db:migrate
npm run dev:api
# In a second terminal:
npm run dev
~~~
Use a WebGL2 browser. Open the exact APP_ORIGIN (default http://localhost:5173). Registration, login, logout and profile persist to local PostgreSQL. Guest local chess works even without the API. Do not expose the development database or credentials publicly. For API and browser tests use a disposable database and run npm run db:migrate, npm run test:api, npx playwright install chromium, npm run test:browser. See apps/api/README.md for security limitations.

## Private friend matches (development)
Run the API, database and web client as above. Register two test accounts in separate browser profiles. Player A selects Play with a friend and creates a private room. Copy the link or use Share on WhatsApp. Player B opens the link on the same reachable application origin, signs in and explicitly accepts the invitation. The room uses server-authoritative legal moves and version checks, persistent move history, resume and resignation. Invitations expire after 30 minutes and are single-use; raw invitation tokens appear only in the link fragment and are hashed in storage. A localhost link is only useful on the same machine; friends on other devices need a reachable HTTPS deployment and correct APP_ORIGIN.

Friend mode is casual with optional clocks. It checks for updates every 1.5 seconds during normal play and awards no ranked XP, coins or Elo. Eligible completed games earn capped cosmetic XP for level progression. Do not deploy publicly until identity verification, abuse mitigation, clocks, reconnect policy and operational security are ready.

## Project policy
This repository is public as requested by the project owner. Public visibility does not itself grant an open-source license. No project license has been selected yet. Do not commit secrets, real accounts, tokens, production database dumps or service API keys. Review asset provenance and licensing before adding external or generated assets. Third-party packages retain their own licenses; if Stockfish is distributed later, meet GPLv3 obligations for the exact binary and corresponding source.

## Progression and competition
`GET /api/v1/me/progression` returns private casual match statistics, cosmetic achievements, and provisional Elo/XP/coin balances. `GET /api/v1/leaderboard` exposes only verified players with eligible ranked history, with bounded pagination. Ranked settlement runs transactionally from the persisted final game state; the public API cannot create ranked games. Ranked test fixtures exercise Elo, XP, coins and duplicate settlement. Friends get casual W/L/D and one-time completion/checkmate badges, plus bounded cosmetic XP for eligible completed matches, never ranked Elo or repeatable currency. Starting rating 1200, K=32; XP/coin awards (win 30/10, draw 20/6, loss 10/3), 100 XP per level are provisional balancing choices. No cash value. The later integrated candidate includes an experimental ranked matchmaker and cosmetic shop; ranked remains gated in production.

## Computer opponents
Easy (random), Medium (bounded two-ply local search) and Hard (bounded three-ply local search or native Stockfish) are available. Local computation runs in a dedicated Web Worker; restart, undo, mode and difficulty changes cancel outstanding work. Every returned move is revalidated on the client. These are training games, not rated games.

To enable optional Stockfish, install the native executable from https://stockfishchess.org/download/ or your OS package manager and set `STOCKFISH_PATH` to its absolute path in the API environment, then restart the API. Sign in and choose Hard. Guests, an unavailable engine and rate-limited requests automatically use the local worker. Offline native/desktop previews do not bundle Stockfish. The separate web distribution supports the pinned WASM engine described below, and an optionally installed API process communicates over UCI. Review GPLv3 source and license obligations before redistributing any binary (https://official-stockfish.github.io/docs/stockfish-wiki/Developers.html). The API limits engine processes to two, one thread per process, bounded hash and search time, canonical replayed UCI moves and authenticated per-user quotas. Production still needs distributed limits and process isolation.

## Royal Arena 3D art
The original Royal runtime GLBs and their manifest are included in Git. Run `npm run art:generate` with Blender on PATH only when regenerating the artwork or the editable Blender scene. The generator creates the editable `assets/models/generated/royal-arena.blend` plus 14 GLB assets in `apps/web/public/models/royal`. Three.js loads and validates the assets, preserves chess-square coordinates and server rules, and falls back to procedural pieces if art files are absent. CI runs Blender in a new headless process, checks the loaded board in Chromium, and uploads the editable scene, models, static web build and real browser screenshots as `royal-arena-preview`. The static build supports local play; account and friend features require the API and database. See `assets/blender/ROYAL.md`. The dashboard uses a WebP preview of the court. Gameplay always renders the live scene.

## Controls and preferences

Choose a training difficulty, invite a friend or play locally. Touch or click a piece and then its destination. Drag to orbit and pinch or scroll to zoom. Tab to the board, use arrow keys to choose a square, Enter or Space to select and play, and Escape to clear. History and settings includes camera reset and fullscreen where supported. Leaving a private match keeps it available from the dashboard.

Device preferences include coordinates, graphics quality, volume, mute and Normal, Smooth, Fast or Disabled motion. System reduced motion takes precedence. Sounds start after interaction. Profile controls include signing out across devices.

## Engineering review

See the [engineering report](docs/engineering-report.md) for branch checkpoints. Read the [architecture](docs/architecture.md), [asset guide](assets/blender/ROYAL.md), [security audit](docs/security-audit.md), [measurements](docs/performance-report.md), [tests](docs/testing-report.md) and [release checklist](docs/deployment.md). Development defaults require changes before public deployment.

## Classic 2D board and PGN export
Choose Board view in Game preferences for an optional 2D board with keyboard, pointer and touch controls. If the 3D renderer fails or loses its WebGL context, the current match switches to 2D without resetting chess state. The 2D view shows legal destinations and the previous move, follows the player's color and uses instant moves rather than the 3D animations. Returning to 3D is available when the renderer is healthy; reload after a WebGL failure to retry. The game-mode, account and server authorization rules remain the same. History and settings can download the current match as PGN, including a server-confirmed result for a private game. Export does not include account identifiers, player names, invitation links or session data. This is not a certification of screen reader compatibility or mobile hardware performance.

## Level rewards and board collection
Players unlock one board per level in the initial ten-design collection, with Royal Ivory at level 1, Emerald Palace at level 7 (600 total XP) and Golden Crown at level 10 (900 XP). The server combines existing ranked XP and separate cosmetic XP for the displayed level (100 XP per level); no ranked ratings or currency are changed. Select an unlocked board in the dashboard's Board collection. The choice is saved to the account, applies to its own 3D and 2D display and survives reloads and sign-in on other devices. Guest and signed-out users get Royal Ivory. Custom materials use the existing validated board geometry and small procedural textures; no new asset download or Blender run is required to switch themes. The original GLB material remains available. The first release contains levels 1–10; higher levels retain the unlocked collection until more designs are added.

Each new server-completed private match ending in checkmate or draw with at least 16 half-moves can award both players 20 cosmetic XP, at most once per opponent per UTC day and at most three eligible rewards per player per UTC day. Resignation, cancellations, local and bot games do not earn cosmetic XP. Old games are not backfilled. This limits farming but does not prove distinct human identities or prevent collusion. Cosmetic XP has no monetary value, cannot buy power and does not enable ranked matchmaking. Migration 005 adds the saved board and an idempotent cosmetic ledger; back up existing data and run npm run db:migrate before restarting the API. Keep reward history in any future retention policy.

The collection displays total XP and progress toward the next level. A separate static starting-position preview shows any catalog palette, even a locked design, without equipping it. An account-scoped, nonblocking notification compares successive authenticated collection snapshots to announce newly unlocked boards or increased XP. It refreshes after a server-confirmed friend match finishes and on dashboard/collection entry. Initial sign-in loads existing rewards without announcing them again; notifications are session-local, not a persistent inbox. Active games hide reward notifications. No additional database migration is needed for this refinement.

## Private match clocks
Private rooms can be untimed (default), 3+0, 3+2, 5+0, 5+3, 10+0, 10+5, 15+0 or 15+10. Each side starts with the selected minutes and receives the selected seconds at each completed handoff. PostgreSQL time and the locked game row determine elapsed time and timeout; the browser only displays an estimate from snapshots. Clocks begin when the second player joins and run during disconnects, animations and network delay. A late move cannot reverse an expired game. Use 2D or disable animation for faster matches. Results settle on the next member poll/move/resignation/redeem, or through the opt-in [background expiry worker](docs/clock-expiry-worker.md). Casual timeout rules declare a draw against a bare king or in standard insufficient-material positions; not a complete theoretical FIDE dead-position solver. Timeouts do not grant cosmetic XP, rating or currency. Timed private games are not ranked. Migration 006 adds clock state without changing existing untimed games. Back up and migrate before restarting the API. PGN exports include TimeControl for timed games.

## Distributed staging
See [distributed API architecture](docs/distributed-systems.md). With generated Blender assets, run `docker compose -f compose.distributed.yaml up -d --build --scale api=3 --wait` and visit http://127.0.0.1:8080. This is a separate loopback-only staging database, not the existing local user database. Shared presence, bounded request admission and connection pools support horizontally scaled APIs. CI includes cross-process concurrency and Docker gateway failover checks. PostgreSQL is still one primary; no production high availability or certified player capacity is implied. Apply migration 007 before starting updated APIs and keep expired-record cleanup scheduled. Native Stockfish is optional and not in the staging container image.

## Captured piece trays and manual clocks
The 3D board has two physical capture racks. Captured white models move to the right, captured black models to the left relative to the default player-facing camera (the entire scene may be orbited). They use the same loaded GLBs as active pieces; inventory derives from validated verbose history, including en passant and promotion captures. Undo, resume, renderer switching and restart reconstruct inventory without guessing from a board count. The 2D board shows equivalent piece strips, stacked on narrow portrait displays. No new Blender assets are needed.

New timed private rooms offer manual (default in the UI) or automatic clock operation. Untimed and existing automatic rooms are preserved. Fixed 3, 5, 10 and 15 minute presets have no increment; the other presets retain their increments. In manual mode, after a legal move the mover's time continues and the opponent must wait until the mover presses their enabled clock button. Increment, if any, is awarded only on that press. Checkmate/draw ends immediately; timeout before pressing is still the mover's loss, subject to the existing casual insufficient-material draw policy. The durable pending handoff and clock version survive reconnection, replica changes and retries. Migration 008 adds only the manual clock state and additional presets. Back up before updating existing databases; Docker staging migrates on startup. See the newer [background expiry worker](docs/clock-expiry-worker.md) and [ranked matchmaking](docs/ranked-matchmaking.md) for integrated behavior; no latency compensation is claimed. Migration 009 adds 3+0 to the allowed presets.

## Royal match controls

Before starting local or training play, choose No clock (default), Manual or Automatic. Timed options are 3+0, 5+0, 10+0 and 15+10. The first move starts local timing. In manual mode press the moving side's clock to pass the turn. The computer hands over automatically. Undo restores the local clock snapshot. Local times stay in the tab. Private clocks remain server controlled.

In local two-player 3D games, the camera follows the active player by default. The view turns after piece travel (and after pressing the clock in manual mode). The local camera preference can keep the white viewpoint fixed; reduced motion or disabled movement makes the turn immediate. Bot, online and 2D views are unchanged. Timed games continue to use their existing clock rules.

Show legal moves is on by default. Disable it in preferences to hide destination hints on both boards. The 3D frame uses printed texture strips generated in Three.js. The 2D board prints ranks and files along its edges.

After a result, review the board, download the PGN, return home, choose a new game or replay locally. For a private replay, create a fresh invitation with the previous time settings and share it with your friend. The crown animation respects reduced motion.

Private invitation acceptance starts on the lightweight board before initializing the preferred 3D renderer. If the transport loses a redemption response or the service returns a transient 5xx, the client retries that same token once for the same signed-in player. The existing transactional idempotent redemption returns the already-claimed room. Authorization failures, conflicts and rate limits are not automatically retried. A failed snapshot application retains the invitation for explicit retry. The regression suite simulates a real successful database join followed by a lost HTTP response.

Friend rooms (new invitations and saved matches) establish authenticated state on the lightweight renderer before initializing the preferred 3D renderer. The 2D position remains usable while the 3D module downloads. A genuinely unavailable WebGL context is explicitly reported as a fallback rather than leaving an empty canvas. No saved preference, game history, time control or backend authorization changes. Regression coverage delays the 3D module during reload, checks the restored position, and simulates an unavailable WebGL context while continuing a real server-backed match.

### Hybrid local AI (Stockfish WASM)

Medium and Hard use the pinned self-hosted Stockfish.js Lite engine when available; Easy and fallback remain JavaScript. Hard can also use configured native Stockfish on the API. Build/dev prepares verified engine assets and corresponding source automatically (first preparation needs upstream HTTPS access). See [WASM engine notes](docs/wasm-engine.md) for security policy, resource limits, license/source and validation.

### Live private matches

Private rooms use authenticated PostgreSQL commit notifications over Server-Sent Events when available. Notifications trigger the same authoritative HTTP snapshot API; periodic reconciliation and polling fallback remain. See [real-time events](docs/realtime-events.md) for resource limits, security and deployment notes. Migration 010 is required.

### Private API metrics

The distributed staging replicas expose local-only Prometheus-format metrics inside their containers (no published port). See [observability](docs/observability.md) for inspection, labels, limitations and deployment notes.


## Integrated pre-release candidate

See [online play](docs/online-play-integration.md), [ranked matchmaking](docs/ranked-matchmaking.md), [fair play](docs/fair-play.md), [background clock expiry](docs/clock-expiry-worker.md), [database recovery](docs/database-recovery.md), [replication drill](docs/postgres-replication.md), [monitoring](docs/monitoring-stack.md) and [multi-room load](docs/multi-room-load.md). These newer documents supersede the older milestone descriptions above where they differ. Ranked is disabled in production; no production deployment has taken place. The expiry worker and monitoring stack are explicit opt-in operator components.
