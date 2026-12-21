# Authoritative timed-game expiry worker

## Motivation

Before this increment a timed private room was finalized lazily, by an authenticated read, move, press, or resignation. With both browsers closed, the clock balance was still correctly derived from PostgreSQL time when they returned, but the game could remain active in the database indefinitely. This also occupied a player's open-match quota.

Migration 011 creates a partial expression index over the deadlines of active timed games. It uses the running player's stored balance and PostgreSQL UTC timestamp, including the case where manual mode is waiting for a press and the FEN has already switched sides. Candidate selection is not a second clock implementation: under the same game row write lock, the worker calls the existing expire/readClock/flagResult path with fresh database time.

The worker selects up to 16 due rows per transaction, using FOR UPDATE SKIP LOCKED. A row currently held by an API move, clock press, or another worker is skipped and can be checked later. A transaction increments the version only once, clears the handoff/timestamp, and persists the existing casual timeout result. PostgreSQL's existing migration 010 trigger sends the committed version hint to SSE subscribers. No extra client trust, rewards, client timestamp, or new HTTP route is introduced. Per-row savepoints keep a corrupt position from aborting valid flags in the same batch; failures are counted and logged without game IDs. Persistent malformed rows require operator repair and can delay processing if they fill the bounded batch.

## Local Docker staging (opt-in)

After the PR is verified and merged, take a backup and apply migration 011 before using the new worker. Build the matching API image first. The existing API services keep their lazy expiry fallback and need no automatic worker startup.

Run one bounded sweep from the repository directory:

    docker compose -f compose.distributed.yaml run --rm --no-deps api node apps/api/scripts/expire-games.mjs --once

Or run one dedicated worker process in a separate terminal:

    docker compose -f compose.distributed.yaml run --rm --no-deps api node apps/api/scripts/expire-games.mjs --serve

These commands operate on the existing staging database intentionally: they finalize genuinely expired active timed games. They do not reset a database or expose an HTTP port. The worker forces its ordinary DB pool to one connection. It uses one sequential sweep per second when idle, waits 250ms between full successful batches, and backs off for five seconds after errors. Ctrl+C/SIGTERM requests a graceful stop after the current bounded database work. The long-running command is operator-started; it is not scheduled or automatically deployed by this change.

## Limits and verification

Database wall-clock synchronization remains necessary. The worker records the same detection-time ended_at as the existing lazy finalizer; it does not promise millisecond-exact terminal notification, ranked timeout adjudication, or a full FIDE dead-position solver. Extra worker instances add one pool connection each. The new index avoids scanning all historical rooms in the intended plan, but actual query plans and contention need realistic measurement. Index creation is a normal transactional migration; schedule an appropriate window for a large existing games table.

The isolated CI workflow exercises real user registration, manual handoff, automatic clocks, a bare-king draw, non-running balances, an already-held lock, concurrent independent worker processes, SSE version delivery, late presses, bounded batch size, idempotency and continuous worker shutdown. It never targets the user's live database. No migrations or tests from the other open PRs are modified. At integration, recovery fixtures must expect the current migration set, including 011, rather than assuming exactly ten migrations.

Keep the lazy read/write expiry fallback even if the worker stops. This worker is not database high availability or a durable job queue. Do not use worker presence or lost client connectivity to award a result.
