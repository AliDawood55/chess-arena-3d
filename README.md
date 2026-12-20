# Chess Arena 3D

An early browser-first 3D chess prototype and modular project scaffold.

## Implemented in 0.1
- Procedural 3D board and six distinct chess piece silhouettes, camera orbit and zoom, legal-square highlights.
- Same-device play for two sides; local bot with random or two-ply minimax move selection.
- Move validation, castling, en passant, promotion chooser, check/checkmate, draw detection, undo, move history.
- Shared chess rules module and five automated test cases.

## Local development
Install Node.js 22.12+ and npm. From this repository root:

~~~sh
npm ci
npm test
npm run dev
~~~

Open the local URL printed by Vite (normally http://localhost:5173). npm run build creates apps/web/dist.
WebGL2 is required. This first prototype has pointer/touch controls, an English interface and no persistent local storage. The simple bot uses the UI thread; a worker is planned. Draw handling uses chess.js automatic draw detection; competition-specific draw claims will be refined for rated play. Do not deploy this as a production rated game.

## Accounts development
The account API and UI are included in this version. Use Node 22.12+ and Docker:
~~~sh
cp .env.example .env
docker compose up -d --wait
npm ci
npm run db:migrate
npm run dev:api
# In a second terminal:
npm run dev
~~~
Open the exact APP_ORIGIN (default http://localhost:5173). Registration, login, logout and profile persist to local PostgreSQL. Guest local chess works even without the API. Do not expose the development database or credentials publicly. For API and browser tests use a disposable database and run npm run db:migrate, npm run test:api, npx playwright install chromium, npm run test:browser. See apps/api/README.md for security limitations.

## Private friend matches (development)
Run the API, database and web client as above. Register two test accounts in separate browser profiles. Player A selects Online / play with friend and creates a private room. Copy the link or use Share on WhatsApp. Player B opens the link on the same reachable application origin, signs in and explicitly accepts the invitation. The room uses server-authoritative legal moves and version checks, persistent move history, resume and resignation. Invitations expire after 30 minutes and are single-use; raw invitation tokens appear only in the link fragment and are hashed in storage. A localhost link is only useful on the same machine; friends on other devices need a reachable HTTPS deployment and correct APP_ORIGIN.

This first friend mode is casual, untimed and uses 1.5-second authenticated HTTP snapshot polling, not Socket.IO. It awards no score, XP or Elo; no public hosting or matchmaking. Do not deploy publicly until identity verification, abuse mitigation, clocks, reconnect policy and operational security are ready.

## Validation status
GitHub Actions verified the local chess tests, TypeScript and Vite builds, PostgreSQL migration, account API tests and Chromium browser flows. The lockfile was generated in CI; use npm ci for repeatable installs. Check the latest workflow status for the exact commit. CI regenerates the editable scene and game models in background Blender. Accounts are implemented in this branch; email verification and recovery remain outstanding. Private casual matches and invitation sharing are implemented and verified. Player statistics, one-time profile badges and the ranked settlement infrastructure are included in this branch. Public ranked matchmaking and production safeguards remain disabled. Latest CI results determine validation.

## Structure
- apps/web: client prototype.
- apps/api: NestJS account API and PostgreSQL migrations; future realtime modules.
- packages/chess-core: reusable chess rules and prototype bot.
- packages/protocol: future versioned API/event contracts.
- assets/blender: Blender authoring pipeline.
- assets/models: future exported GLB assets.
- docs: architecture, protocols and delivery milestones.

See [architecture](docs/architecture.md), [roadmap](docs/roadmap.md), and [API contract](docs/api-contract.md).

## Project policy
This repository is public as requested by the project owner. Public visibility does not itself grant an open-source license. No project license has been selected yet. Do not commit secrets, real accounts, tokens, production database dumps or service API keys. Review asset provenance and licensing before adding external or generated assets. Third-party packages retain their own licenses; if Stockfish is distributed later, meet GPLv3 obligations for the exact binary and corresponding source.

## Progression and competition
`GET /api/v1/me/progression` returns private casual match statistics, cosmetic achievements, and provisional Elo/XP/coin balances. `GET /api/v1/leaderboard` exposes only verified players with eligible ranked history, with bounded pagination. Ranked settlement runs transactionally from the persisted final game state; the public API cannot create ranked games. Ranked test fixtures exercise Elo, XP, coins and duplicate settlement. Friends get casual W/L/D and one-time completion/checkmate badges, never ranked Elo or repeatable currency. Starting rating 1200, K=32; XP/coin awards (win 30/10, draw 20/6, loss 10/3), 100 XP per level are provisional balancing choices. No cash value, spending, skin shop, or live ranked matchmaker yet.

## Computer opponents
Easy (random), Medium (bounded two-ply local search) and Hard (bounded three-ply local search or native Stockfish) are available. Local computation runs in a dedicated Web Worker; restart, undo, mode and difficulty changes cancel outstanding work. Every returned move is revalidated on the client. These are training games, not rated games.

To enable optional Stockfish, install the native executable from https://stockfishchess.org/download/ or your OS package manager and set `STOCKFISH_PATH` to its absolute path in the API environment, then restart the API. Sign in and choose Hard. Guests, an unavailable engine and rate-limited requests automatically use the local worker. The app does not bundle a Stockfish binary; the separately installed process communicates over UCI. Review GPLv3 source and license obligations before redistributing any binary (https://official-stockfish.github.io/docs/stockfish-wiki/Developers.html). The API limits engine processes to two, one thread per process, bounded hash and search time, canonical replayed UCI moves and authenticated per-user quotas. Production still needs distributed limits and process isolation.

## Royal Arena 3D art
Run `npm run art:generate` with Blender on PATH (4.x recommended) before starting the web app. The generator creates the editable `assets/models/generated/royal-arena.blend` plus 14 GLB assets in `apps/web/public/models/royal`. Three.js loads and validates the assets, preserves chess-square coordinates and server rules, and falls back to procedural pieces if art files are absent. CI runs Blender in a new headless process, checks the loaded board in Chromium, and uploads the editable scene, models, static web build and real browser screenshots as `royal-arena-preview`. The static build supports local play; account and friend features require the API and database. See `assets/blender/ROYAL.md`. The dashboard uses a WebP preview of the court. Gameplay always renders the live scene.

## Royal Edition lobby (0.4)
The default page is a responsive account-aware dashboard. Select Play vs AI (choose difficulty), Play with a friend (real account required), or Local two players (guest allowed). Registration and login use the existing PostgreSQL-backed session API; a guest's friend-mode choice continues after successful sign-in. Signed-in players can see actual progress and reopen saved private matches from the dashboard. Invite links retain their token until the user signs in and explicitly accepts. The dashboard does not initialize WebGL until a match starts.

The match fills the viewport. Open History and settings for moves, difficulty, camera reset and fullscreen. Escape closes the drawer. Drag to orbit, pinch or scroll to zoom, and tap a piece followed by a highlighted square. Leaving or restarting an unfinished local game requires confirmation. Private matches persist on the server. The board renderer skips redundant state updates and avoids rendering hidden canvases. Desktop and mobile dashboard screenshots are captured in CI; the browser tests use one worker to avoid software WebGL contention. This is a browser game, not a deployed native app. Ranked mode and production account verification remain disabled. Friends on other devices need a reachable HTTPS server, not localhost. Keyboard access to lobby controls is provided; a fully keyboard-playable board/2D accessibility alternative remains future work.

## Smooth 3D piece motion
Every accepted live move uses the same presentation-only animation pipeline for local players, AI and server-confirmed friend moves. Pieces ease between squares over roughly 0.85–1.30 seconds using quintic easing, with a small lift (higher for knights), captures shrinking near contact, and promotion swapping on landing. Castling uses a separate 1.65-second sequence: the king lands first, then the rook lifts, crosses above the king with 1.8 units of vertical clearance, and settles. The same sequence supports either side and color; unit tests sample both trajectories against conservative GLB bounds. The logical board remains authoritative; a fast bot response or incoming network move queues behind the preceding animation. Board input is locked until the queue finishes. Reset/undo/room changes cancel pending motion, reduced-motion users get an instant board update, and initial restore or a long catch-up snaps safely to the saved position instead of replaying an entire game. The presentation layer leaves the API and rules unchanged. Motion math and special-move planning are covered by node tests; browser tests verify actual move-landed events.
