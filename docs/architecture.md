# Architecture decision record: 0.1

## Decision
Start with an npm-workspace monorepo, modular monolith backend and browser-first 3D client. The current prototype uses JavaScript, Vite, Three.js and chess.js. Adopt TypeScript and evaluate React before larger account/menu UI work. Planned server: Node.js/NestJS, Socket.IO, PostgreSQL, Redis for transient coordination only. Consider independent repos or services when deployment/ownership needs justify them. No commercial license or asset style is final.

## Boundaries
- web: rendering, input, legal move previews, local play, menus, API transport; never authoritative for online moves, clocks or rewards.
- chess-core: chess rules abstraction, FEN/PGN and game state; share with server and client. Local prototype bot is NOT Stockfish.
- api/auth: registration, email verification, login, session lifecycle, profile; use secure httpOnly cookies and Argon2id password hashing, rate limits and CSRF protection where applicable.
- api/game: authenticated player seats, server-side legal validation, time controls, persistence, game state versions and reconnect snapshots.
- api/matchmaking: private invitations and public queues. Socket.IO rooms are server-only.
- api/ranking: separate rated/casual, provisional rating 1200, initial Elo K=32 subject to balancing; atomic result settlement.
- api/rewards: XP and cosmetic achievements, noncash rewards, idempotent reward ledger.
- ai: separate Stockfish worker/service after prototype; restrict resource usage, cancel stale requests. Do not block the realtime game server with engine computation. Review GPLv3 and exact source distribution before bundling.
- assets: Blender sources, exported GLB, provenance and licenses. Use placeholder meshes until visual style approved.

## Online move flow
1. Authenticated player sends gameId, expectedVersion, clientMoveId, from, to and optional promotion.
2. Server checks membership, current turn, active game and authoritative server-clock deadline. Transaction locks the game row, checks version and idempotency key; duplicate accepted requests get the prior result.
3. Server applies a legal move using authoritative history (not solely FEN, since repetition needs history); persists move, clock, new position and version. If over, finalize game once and settle ranking/rewards idempotently.
4. Commit before broadcast. A transactional outbox and/or reconnect reconciliation handles publication failures. Clients receive server state, never trust a peer's move or award. A reconnect obtains a snapshot and resumes from the canonical version.

## Proposed relational tables
- users(id, username, email_normalized, password_hash, created_at, verified_at); unique normalized email/username.
- sessions(id, user_id, token_hash, expires_at, revoked_at).
- games(id, white_id, black_id, mode, rated, state, initial_fen, current_fen, version, white_ms, black_ms, turn_started_at, result, ended_at).
- moves(id, game_id, ply, user_id, client_move_id, uci, san, fen_after, created_at); unique(game_id,ply), unique(game_id,user_id,client_move_id).
- invitations(id, game_id, created_by, token_hash, expires_at, redeemed_by, redeemed_at); use opaque random token, one-time transactional redeem, avoid leaking it in analytics.
- ratings(user_id, pool, rating, games_played); unique(user_id,pool).
- rating_events(game_id, user_id, old_rating, new_rating); unique(game_id,user_id).
- reward_events(id,user_id,game_id,event_type,xp,created_at); unique(game_id,user_id,event_type) for per-game awards.
- achievements, user_achievements, cosmetic_items, user_cosmetics (ownership unique by user + item).

A finished game is settled exactly once. Postgres is the source of truth; Redis is replaceable. Do not store plain passwords or permanent invitation secrets. Do not award rated points or farmable online rewards for self-play, bot games, or casual games. Add abandonment, repeated-opponent abuse mitigation, privacy controls and moderation before public launch.

## Art pipeline
Blender -> GLB export -> Three.js GLTFLoader (planned). Target a consistent 1 unit square, origin at base, opaque PBR materials, mobile-friendly meshes. Prototype procedural geometry is deliberately independent of final assets. Produce a visual style guide and verify commercial asset rights before publishing.

## References
- https://threejs.org/manual/pages/installation.html
- https://www.npmjs.com/package/chess.js
- https://socket.io/docs/v4/rooms/
- https://stockfishchess.org/about/

## Private friend match implementation slice
The first online implementation uses authenticated HTTP snapshots every 1.5 seconds and versioned HTTP mutations. PostgreSQL row locks serialize moves and invitation claims. FEN is checked against replayed move history; duplicates are matched by game, player and client move UUID. Private invitations expire after 30 minutes and are single use; same-redeemer retry is idempotent. Link secrets use URL fragments and are hashed in the database. Match snapshots contain usernames, not email addresses. The first slice is explicitly untimed and unrated, with no XP or Elo. Socket.IO notifications, clocks, competition draw claims, stronger abuse limits, rematches, and invitation regeneration remain planned. This is a prototype; do not publicly deploy before account and operational safeguards are complete.
