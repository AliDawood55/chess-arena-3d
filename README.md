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
GitHub Actions verified the local chess tests, TypeScript and Vite builds, PostgreSQL migration, account API tests and Chromium browser flows. The lockfile was generated in CI; use npm ci for repeatable installs. Check the latest workflow status for the exact commit. The Blender script is syntax-checked only; it still needs to be run in Blender. Accounts are implemented in this branch; email verification and recovery remain outstanding. Private casual matches and invitation sharing are implemented in this feature branch; scores, rewards and matchmaking are not. Latest CI results determine validation.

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
