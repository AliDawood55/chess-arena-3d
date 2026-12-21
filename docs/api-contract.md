# API and realtime contract

Accounts and the initial untimed private match API are implemented. Casual statistics and ranked settlement exist. Socket events, competitive clocks and public matchmaking remain draft. The MVP uses authenticated snapshot polling.

Use /api/v1, JSON over HTTPS with same-origin cookie authentication. Game ID and move ID are opaque strings. Use session cookies, never send passwords or auth tokens in invitation URLs.

| Method | Route | Purpose |
| --- | --- | --- |
| POST | /auth/register | Create account |
| POST | /auth/login | Establish session |
| POST | /auth/logout | Revoke session |
| POST | /auth/logout-all | Revoke all sessions of the caller |
| GET | /health, /ready | Process and database checks |
| GET | /me | Private profile |
| GET | /me/progression | Statistics and balances |
| GET | /leaderboard | Eligible ranked players |
| POST | /games | Create an untimed private game; return invitation token and expiry |
| GET | /games | List the authenticated player's latest 20 private games |
| POST | /games/:id/moves | Versioned, idempotent legal move |
| POST | /games/:id/resign | Versioned resignation or waiting-room cancellation |
| GET | /games/:id | Member snapshot, optionally send X-Game-Version for an unchanged summary |
| POST | /games/:id/invitations | Planned: regenerate a waiting-room invitation |
| POST | /invitations/redeem | Authenticated, transactional token redemption |


## Planned realtime events (not implemented in the polling MVP)
- Client game:join {gameId,lastSeenVersion?} -> server checks participant/allowed spectator and returns snapshot.
- Client game:move {gameId,expectedVersion,clientMoveId,from,to,promotion?} -> ACK {ok:true,version} or {ok:false,code}.
- Server game:state {gameId,version,fen,lastMove,turn,whiteMs,blackMs,serverNow,turnStartedAt,result?} -> only authorized room members.
- Client game:resign {gameId,expectedVersion,requestId} -> server validates and finalizes once.
- Client game:drawOffer, game:drawResponse, and game:claimDraw -> rules enforced on server; specific draw claims and offers handled separately.
- Server game:ended {gameId,result,reason,version}. Ratings/rewards read from API after settlement.

Reject stale versions, wrong turn, invalid moves, timeouts, invalid sessions and unauthorized room membership. Idempotency applies to duplicate moves and result settlement. Reconnect always re-fetches server snapshot.

## Invitation flow
Server generates a cryptographically random opaque invitation, scoped to one game, hashed in storage, expires and may be redeemed once. Client shares a link to a deployed domain using Web Share API when available or WhatsApp's click-to-chat/share interface (user chooses recipient and sends); fallback copy-link. A recipient opens landing route, signs in if needed, and redeems invitation using POST. The raw token must be protected from logs, analytics and third-party referrers; do not consume invitation from a GET preview/crawler. No automatic WhatsApp messages or Business API required for basic user-initiated sharing.

## Progression endpoints (implemented)
- `GET /me/progression`: authenticated player only. Returns `casual` (played/wins/losses/draws), `ranked` (rating, gamesPlayed, provisional, enabled), `rewards` (xp, rankedXp, cosmeticXp, coins, level, xpIntoLevel, xpPerLevel), `boardCollection`, `achievements` (code, title, description, cosmetic, earnedAt, unlocked).
- `GET /leaderboard?limit=20&offset=0`: public, limit 1–50 and offset 0–10000; returns username, rank, rating, gamesPlayed; never email or account ID. Ranked creation is disabled; an empty leaderboard is normal.
- No client mutation endpoint for ratings, XP, coins or achievements. All earned items derive from persisted game results in the finalization transaction. Future matchmaker must enforce identity verification, clocks and abuse rules before enabling ranked play.

## Board collection (implemented)
- `GET /me/boards`: authenticated account collection; returns server-derived level, total and cosmetic XP, selectedId, unlocked flags, nextUnlock, ten board material definitions and earning limits. Guest uses the default board in the client.
- `POST /me/boards`: same-origin authenticated request, exact JSON `{ "boardId": "emerald-palace" }`. Returns updated collection; 400 unknown/extra fields, 403 locked or wrong origin, 401 unauthenticated. The update derives eligibility from persisted reward events for the session user, never a submitted level or user ID.
- Cosmetic XP is awarded transactionally only for new eligible server-completed private games. Unique game/player and player/opponent/day keys and serialized daily caps prevent duplicate rewards. No client XP endpoint; no ranked or currency awards for private play.

## Private match clocks
`POST /games` accepts optional `timeControl` (`untimed`, `3+2`, `5+3`, `10+5`, `15+10`); default `untimed`, unknown presets return 400. Other supplied time balances and timestamps are not authoritative. A snapshot and unchanged version response include `clock` (null for untimed, otherwise `whiteMs`, `blackMs`, `running` (`w`, `b`, or null), `initialMs`, `incrementMs`). Waiting rooms are frozen. A clock runs from join through disconnects and animation. The locked game row and PostgreSQL clock determine accepted moves and flags; expiration increments the version and persists `reason: timeout`, a normal result and stopped clock. A late move can return the terminal snapshot rather than a move; if the flag already settled, the ordinary inactive conflict may apply. No background sweeper, no ranked clock, no client time authority, no latency compensation. A bare king or standard insufficient material yields a casual timeout draw; not a comprehensive FIDE dead-position solver. No cosmetic XP from timeouts. Existing list summaries expose `timeControl` without a live clock.

### Manual clock handoff (migration 008)
`POST /games` additionally accepts `clockMode: "manual" | "automatic"` (omitted = automatic), with fixed-time `5+0`, `10+0`, and `15+0` presets. Untimed rooms cannot use manual mode. `clockMode` and `awaitingClockPress` appear in summaries/snapshots. While awaiting, `clock.running` is the last mover rather than the FEN side to move. Both players are prevented from moving again until a handoff. `POST /games/:id/clock/press` accepts exactly `{ "expectedVersion": number }`, requires membership and same-origin session authentication, and only the running player may press. The locked row and database timestamp enforce a single increment and version advance; retries with stale versions conflict, while already terminal games return the terminal snapshot. Expiry is resolved before handoff, and terminal moves or resignation clear the pending flag. No client-provided clock balance or time is accepted.
