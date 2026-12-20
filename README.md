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

## Validation status
GitHub Actions verified installation, five chess tests and the Vite build. The committed npm lockfile was generated in CI. A Chromium smoke test is configured; use the latest CI result to confirm browser execution. The Blender script is syntax-checked only; it still needs to be run in Blender. No online/account/score/reward functionality is implemented yet.

## Browser test
Run npx playwright install chromium, then npm run test:browser. Tests launch Vite on 127.0.0.1:5173 and use software WebGL in Chromium.

## Structure
- apps/web: client prototype.
- apps/api: future NestJS API/realtime server; design only.
- packages/chess-core: reusable chess rules and prototype bot.
- packages/protocol: future versioned API/event contracts.
- assets/blender: Blender authoring pipeline.
- assets/models: future exported GLB assets.
- docs: architecture, protocols and delivery milestones.

See [architecture](docs/architecture.md), [roadmap](docs/roadmap.md), and [API contract](docs/api-contract.md).

## Project policy
This repository is public as requested by the project owner. Public visibility does not itself grant an open-source license. No project license has been selected yet. Do not commit secrets, real accounts, tokens, production database dumps or service API keys. Review asset provenance and licensing before adding external or generated assets. Third-party packages retain their own licenses; if Stockfish is distributed later, meet GPLv3 obligations for the exact binary and corresponding source.
