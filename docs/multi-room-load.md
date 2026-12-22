# Multi-room database pool profile

This is a short reproducible correctness-and-performance profile, based on the private metrics foundation in PR #33. It complements the existing 240-request hot-room smoke test; it is not a stress-to-failure, sustained load, network/browser FPS, or concurrent-player capacity benchmark.

## Workload

Each matrix job uses a fresh migrated PostgreSQL 17 service, three independent API processes, six private rooms, 12 genuine disposable accounts and sessions. Two rooms each use automatic, manual, and untimed clocks. One seat per room subscribes to real authenticated SSE; snapshot traffic rotates seats and processes. Registration, invitations, subscription handshake, authorization probes and final verification are outside the timed interval. All writes use existing HTTP authentication, Origin validation, shared quotas, normal game transactions and legal move validation.

The timed interval executes eight rounds of six legal moves alongside 12 closed-loop read lanes with six versioned reads per lane. Manual rooms require real clock presses. The first move in each room is also replayed on a different process with the original idempotency ID. Every successful game mutation must produce the expected committed SSE version; duplicate moves must not advance the game. The final six resignations settle the games without cosmetic/ranked rewards.

Exact measured workload: 576 snapshots, 48 moves, 16 clock presses, six idempotent retries, six resignations = 652 HTTP requests; 70 write-and-hint samples (48 moves + 16 presses + 6 resignations). No retries on errors, no artificial session insertion, spoofed IPs, disabled quotas or test-only production HTTP endpoints. Verify every returned FEN, turn/clock handoff, version, room membership and final persisted history against a separately replayed legal opening. The job rejects a nonempty fixture database and only runs with explicit disposable CI opt-in.

## Measurements

Compare ordinary connection pool sizes 2 and 6 per replica on otherwise identical code and workload. This represents 6 versus 18 ordinary connections, plus up to three direct LISTEN connections; the fixture's administrative query connection and other operator clients also need budget. Each job samples existing private loopback metrics about every 100ms during the workload. Reports include p50/p95/p99/max latency per operation, actual request counts/statuses and elapsed duration, sampled peak total/per-replica pool waiting, total ordinary connections, in-flight requests, SSE subscriptions, combined RSS and largest lifetime event-loop p99. Sampled peaks can miss shorter spikes. The write-and-hint latency includes the API request and receipt of a hint by the test client, not browser rendering.

Matrix jobs run on separate hosted runners, so small differences can reflect runner variability. Compare repeat samples, not one number in isolation. A p99 from six samples is essentially the maximum, not a reliable production tail estimate. The profile is closed-loop with a finite workload, not a fixed arrivals/second model. It contains synthetic opening traffic rather than long ranked games, many simultaneous registrations or geographically distributed users. Metrics scraping has its own small cost.

The Workflow 'Multi-room database pool profile' emits MULTI_ROOM_PROFILE in logs and aggregate-only JSON artifacts. No user IDs, usernames, emails, invitation/session values, raw URLs, game states or database rows are exported. Do not run against an actual user database. There is no automatic selection of a larger pool or PgBouncer. A bigger pool can increase load on PostgreSQL; if queue depth is persistently high, first inspect SQL/lock time and query mix, compare realistic repeated workloads, then evaluate transaction-mode pooling with separate direct LISTEN connections. No production sizing or latency SLO is asserted.

This stacked branch does not modify the metrics implementation, existing full CI, Docker services, migrations or frontend. Integrate after #33, then rerun on the combined branch.
