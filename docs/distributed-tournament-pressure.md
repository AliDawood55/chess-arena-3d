# Distributed tournament pressure profiles

These are controlled correctness and latency profiles, not a production capacity claim. They require a disposable empty PostgreSQL database, test mode, loopback API processes, and explicit CI opt-in. Synthetic verified accounts and hashed sessions are seeded to exclude signup and password hashing costs. Actual HTTP requests exercise registration, check-in, readiness, moves, snapshots, private invitations and SSE. Shared rate limits remain enabled; benchmark-reserved client IPs are supplied through a test-only loopback trusted proxy, not production configuration.

## Profiles

- Default: 100 tournament players, 450 persisted fixtures, 50 simultaneous first-round matches. The real background fixture workers activate games. All 100 clients poll each move round, up to 100 concurrent HTTP requests.
- Optional 1000: the same 100 tournament participants plus 900 private players in 450 additional rooms. All 500 rooms are active together; the driver bounds HTTP concurrency to 120. This is not a test of 1000 simultaneous HTTP requests or 1000 tournament participants.

Three API processes, independent pools of six PostgreSQL connections, shared state, nine SSE subscriptions. At the midpoint one actual API process is forcibly stopped and the remaining two must recover every player's authoritative snapshot. Every game completes eight legal plies and ends in a repetition draw. A duplicate first move is deliberately retried at another replica using the original client move ID. The database is independently checked for exact versions and history, no duplicate games, provisional tournament results, no ranked reward and no tournament cosmetic XP.

CI runs the 100-player profile automatically. The larger profile can be selected in Actions → Tournament and multiplayer pressure profile → Run workflow when GitHub makes the workflow available for manual dispatch. The same script supports either size on an isolated CI runner. No external load endpoint is configurable.

Reports include actual request count, HTTP statuses, peak driver and server concurrency, activation and recovery duration, gameplay throughput, p50/p95/p99 latency per operation, pool waiting, memory, and SSE/event-loop samples. A passing profile means its assertions passed in that environment only. It does not establish sustained production capacity, all-nine-round tournament load, browser rendering speed, a 150ms service-level guarantee, or database-node failover under the larger load. Repeat profiles on comparable hardware, compare against a baseline, and investigate bottlenecks before raising production concurrency limits. No results are asserted before CI executes.
