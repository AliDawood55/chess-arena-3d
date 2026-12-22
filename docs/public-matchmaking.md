# Public casual matchmaking — backend increment

Stacked on #42, without changing Codex's frontend. This is an initial
authenticated **unrated** queue, not the ranked ladder. No deployment,
external service, Redis, or new npm dependency.

## API contract

All routes use the existing authenticated session cookie, exact Origin for
POST, JSON, no-store, and shared API admission. The client never supplies
an opponent, color, clock balance, FEN, rating or reward.

- POST /api/v1/matchmaking/join with { "requestId": "<client UUID>", "timeControl": "5+3" }.
  Supported time controls: 3+2, 5+3, 10+5, 15+10; automatic clocks only.
  Returns HTTP 200 and {requestId,state,timeControl,expiresAt,gameId}.
- GET /api/v1/matchmaking/:requestId returns the same shape; read-only.
  Ticket visibility is restricted to its owning account, even when the UUID is known.
- POST /api/v1/matchmaking/cancel with { "requestId": "<client UUID>" }.
  Idempotent. If a match has already committed, returns matched and its gameId;
  cancellation never resigns an existing game. The browser also supplies timeControl to allow a cancellation tombstone before a delayed join arrives.

State is waiting, matched, cancelled or expired. gameId is null until matched.
Once matched, use the ordinary /games/:id snapshot, moves, SSE, clocks and
resign routes; snapshots now expose the additive competition field.
Existing games remain private. Public games are casual and rated=false.
A timed game starts immediately at creation using the database clock; the
frontend should enter promptly. No ready/accept handshake yet.
Both accounts must be signed in; email verification is not required for casual.
Ranked play will require separate verified-account eligibility and abuse review.

The client should preserve its request UUID for retries and use a new UUID for
a deliberate new search after a terminal ticket. The lease is fixed at two
minutes (not extended by retries). A waiting search also expires after 25 seconds without a successful join heartbeat; poll GET roughly every two seconds and
retry the same POST join every few seconds while waiting, with backoff on
429/503. POST retries allow progress if a candidate was temporarily locked.
One outstanding live ticket per account and at most one active public
casual game; private games retain the shared existing five-seat cap.
A different live session on the same account cannot take over a waiting
ticket; it may cancel it and start a new request. Revoked/expired sessions
cannot be matched; a new login can recover a committed game through its ID
or the existing game list. Terminal IDs are retained at least 24 hours
after lease expiry, until bounded maintenance (matched active games retained).
Clients must not retry old IDs indefinitely after that retention window.

## Concurrency and limits

A PostgreSQL transaction-scoped advisory lock (17381236) serializes queue
mutations across API replicas. Existing user row locks serialize seat
admission with private create/redeem. FIFO among compatible eligible
opponents with unlocked user rows; busy users are skipped. Session rows
are rechecked/locked, both leases checked, colors assigned by server CSPRNG,
one active game inserted and both tickets updated in a single transaction.
A cancel versus match race can therefore only cancel the search or recover
the committed match. GET never matches or renews a ticket. No local RAM
queue or cross-replica duplicate match authority. The lock is a deliberate
initial throughput tradeoff, not a measured production-scale design.
Join/cancel budgets are shared per account (30/12 per minute respectively);
existing admission and production IP write budgets also apply. Metrics uses
fixed labels without ticket IDs or credentials. Maintenance deletes old
expired/cancelled tickets and matched tickets for finished games, not live
matched games. No cosmetic XP or ranked XP, coins or Elo for public casual
games in this increment; casual W/L/D and existing one-time badges work.
Unverified accounts, repeated opponents, unattended clocks and production
abuse controls need review before a public release. No claim of anti-cheat.

## Integration

Migration 013 is additive to #42's 012 and independent of #35's 011.
Combined recovery and replication drills must include matchmaking_tickets,
account_challenges, and all applied migration names. Do not merge until
the exact revision and combined stack pass CI. Actual production capacity,
multi-device behavior and frontend integration are not yet verified.
