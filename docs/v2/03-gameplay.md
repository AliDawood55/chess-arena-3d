# V2-05, V2-06, V2-09 and V2-10 · Game correctness

[Roadmap](ROADMAP.md) · [Shared contracts](CONTRACTS.md) · [Failure tests](06-validation.md)

## V2-05 · Server-authoritative time and tournaments

Read [monthly-competition.ts](../../apps/api/src/monthly-competition.ts), [monthly-live.ts](../../apps/api/src/monthly-live.ts), [clock.ts](../../apps/api/src/clock.ts) and [games.ts](../../apps/api/src/games.ts). Preserve the existing PostgreSQL clock checks, active-game and stage eligibility, withdrawal, provisional results and review/appeal flow.

- Store absolute instants as timestamptz and exchange UTC. Keep the IANA zone and recurrence rule for calendar-based schedules. Calculate each occurrence across daylight-saving changes. A fixed 24-hour delay and tomorrow at a local hour are distinct rules.
- For each authoritative decision, obtain a fresh trusted time after lock acquisition. Recheck expiring conditions immediately before activation. Reject client-supplied start times, turn ownership, remaining time, result and eligibility. Keep any clock override in isolated test fixtures only.
- For the present monthly rules, readiness is allowed in [T−10 min, T+5 min), activation in [T, T+5 min). Keep both players ready, fixture and stage valid, both seats eligible, all required predecessor decisions settled and no competing game. Atomically link one game to a fixture. Double delivery or a second scheduler must not create another game.
- Schedulers wake work. The persisted fixture, constraints and transaction decide what can start. After downtime past the window, route the fixture through existing review rather than auto-starting late or assigning an automatic penalty. Keep the current monthly capacity and format until separately redesigned.
- Anchor countdowns to server time plus monotonic local elapsed time. Account for network uncertainty only in presentation. Re-anchor after sleep, foreground, network changes and reconnect. Zero displayed locally never settles the match. Monitor drift across app and database hosts. On unsafe skew pause affected starts and record the event for review.
- Persist clock mode, remaining time, increment, turn start and deadline inputs. Keep manual handoff, automatic and untimed semantics. Serialize move, clock press, timeout and resignation against the same game version. Cancel obsolete scheduled events. A deadline queue or timing wheel is a candidate once timer cost is measured. Do not write every displayed tick to SQL.

**Acceptance matrix:** test −24h, +24h and +30 days on clients, timezone changes, DST, suspended device, direct early requests, exactly T−10 min, T−1 ms, T, T+5 min−1 ms and T+5 min, a lock crossing a boundary, simultaneous workers, worker restart and clock drift on failover. A device advanced by a day cannot start tomorrow’s round. At most one game and one settlement can exist. Measure server queue delay for fast controls and document the fairness decision before changing deadline semantics.

## V2-06 · PostgreSQL and move cost

Read [game transactions](../../apps/api/src/games.ts), [replay cache](../../apps/api/src/game-replay-cache.ts) and [session/seat regressions](../../apps/api/test/web-game-session.test.mjs). Profile representative short and long matches before modifying the schema.

- Preserve membership filtering in the locking query, lock the game before resolving profiles and revalidate the active session immediately before commit. Retain the ordering that prevents the stale waiting-seat and revoked-session failures fixed by #88.
- Inventory unique constraints and indexes first. Enforce move order by game/ply, command deduplication by game/player/clientMoveId, a single result and nonduplicated per-player rating and reward effects. Treat ply and version separately. Reject reuse of one command ID with a different payload.
- Measure pool saturation, lock wait, query plans, row count, bytes, replay depth, cache hit rate and transaction length. Compare indexed lookups and bounded suffix reads with the current full-history path. Validate the cached prefix/version, rebuild on mismatch, and publish cache updates only after commit. A FEN alone does not preserve threefold repetition.
- Keep one coherent update of position, history, clock and essential result data. Lock rating records in a stable order. Paginate history by a stable cursor. Give slow noncritical reads a budget. If introducing PgBouncer, preserve session-oriented LISTEN connections on a compatible route.
- Use additive migrations and bounded restartable backfills. Compare old and new reads on equivalent snapshots. Verify upgrades from the reference schema, mixed-client compatibility, rollback before removing any old field, database restore and parity of histories. Test writes against a disposable database only.

**Proof:** two concurrent moves at one version, duplicate request and lost response, invalid move, stale client, host poll during invitation acceptance, revoked cookie during lock wait, castling, en passant, promotion, repetition, timeout and settlement race. Compare cold and warm replay with a canonical rebuild. No duplicate side effects or post-rollback cache contamination.

## V2-09 · Ordered match owners

Introduce a bounded logical mailbox per active game if it improves the measured path. Process games concurrently and serialize each game's commands, expiry and handoff. Route by game ID. No process or dedicated OS thread per player. Evict idle state safely after persistence.

- Enforce a single writer through the authoritative store. On reassignment atomically advance a fencing epoch and check it with the expected version on every mutation. A lease alone cannot exclude an old writer. The existing database lock remains a valid initial implementation.
- Drain old owners during rollout. Recover the latest verified state, replay missing moves and reconstruct deadlines. Preserve the prior client protocol during migration. Shadow evaluation must perform no second write, notification, settlement or reward.
- Bound per-room queues. Shed nonessential work before ongoing moves. On ambiguous ownership fail closed, inform clients, resume via snapshot and record disruptions affecting clock fairness.

**Proof:** suspend owner A, authorize B with a newer epoch, resume A and prove A cannot commit. Repeat after loss of an acknowledgement, process restart and simultaneous expiry. Compare canonical positions, clocks, versions and exactly one settlement after recovery.

## V2-10 · Matchmaking and presence

[Matchmaking](../../apps/api/src/matchmaking.ts) currently serializes join/cancel through a shared advisory lock. Measure contention and replace it only with an equivalent atomic claim protocol.

- Partition candidate selection by competition, region and time control. Search adjacent rating intervals and widen within explicit fairness limits as waiting time grows. Balance latency for both players. Track wait-time distribution and starvation by broad cohort.
- Validate the active ticket, restrictions, identity, session, eligibility and seat rules at claim time. Resolve cancellation, expiry, invite, rematch and tournament collisions deterministically. Enforce one compatible winning claim and idempotent responses. No duplicate seats, cross-mode matches or accidental ranked entry.
- Consider Redis for expiring presence, ranking display, routing hints and candidate queues. Use bounded TTLs, invalidation, coalescing and load limits on misses. Rebuild queues from durable records. Losing a cache cannot authorize play or erase an accepted game.

**Proof:** overlapping workers, retry, cancellation at claim, disconnected player, credential rotation, identical requests on replicas, rating-band edges, empty region, Redis failure/recovery and a tournament starting during search. Compare fairness, p95 wait and lock time before and after.
