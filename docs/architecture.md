# Chess Arena 3D architecture

## Browser

Vite serves the dashboard and a pre-rendered WebP. The client defers the board module until a match begins. The live board requires WebGL2. The board loads a manifest, the court, the board and twelve reusable models. Missing art can fall back to procedural meshes. The CI art test requires real assets.

| Module under apps/web/src | Responsibility |
| --- | --- |
| main.js, lobby.js | Navigation, controls, game lifecycle and local state |
| auth.js, friend.js | Cookie-backed account UI, invitations, member snapshots and retry |
| preferences.js, audio.js | Device preferences and gesture-activated synthesized cues |
| board.js, framing.js | Three.js scene, camera, pointer and keyboard input, lighting and on-demand drawing |
| annotations.js | Board labels, keyboard focus marker and legal destinations |
| motion.js | History comparison and time-based tracks independent of rendering |

The local rules engine handles same-device and training games. A worker computes local replies. The optional native Hard opponent receives validated UCI history. Reset or mode changes cancel pending work. A client result from these modes has no effect on ranked balances.

## Online move lifecycle

1. A signed-in player creates an untimed private game. A second account accepts the invitation. The browser carries its short-lived capability in a URL fragment. Only a digest is stored in PostgreSQL.
2. The authenticated client submits a move with a client move UUID and expected game version. The NestJS games service locks the row, checks membership, side, version and legality, and persists authoritative history and result transactionally. Repeating a move ID cannot award a second result.
3. The active room polls with X-Game-Version. An unchanged response still requires membership and avoids resending move history. Polls retry with increasing delays up to 15 seconds. Recent polls give a per-process presence hint with a 15-second window. A missing poll cannot decide a game.
4. The client plans motion only for a matching history prefix. An initial restore, incompatible position, excessive backlog, undo, reset or room change discards stale presentation. A short accepted sequence plays in order. The visual input lock prevents clicks on moving pieces while server state continues to advance.
5. Normal duration scales by distance. Smooth uses 1.24 times the duration and Fast uses 0.55. Disabled or system reduced motion settles immediately. The king settles before the elevated rook crosses. Knights arc higher and promotions change mesh during landing. Audio cues draw on the same move data.

## Persistence and trust

NestJS controllers share an HTTP boundary, a bounded PostgreSQL pool and account/session lookup. Route handlers accept specific inputs. Identity, game results, rewards and ratings come from database state. Account, match and progression migrations precede 004_budgets.sql, which adds shared write counters and open-match indexes. The migration runner serializes upgrades. Use a disposable database for tests.

Private games supply casual results and one-time badges. Eligible ranked settlement has trusted fixtures only. The browser has no public ranked match creation or score-setting route. See [API](api-contract.md), [security review](security-audit.md) and [deployment](deployment.md).
