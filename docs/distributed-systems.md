# Distributed API architecture — stage 1

## What is implemented

The game uses a stateless application tier backed by one authoritative PostgreSQL primary. Scale NestJS horizontally without sticky sessions. Session digests, game state, move versions, unique request IDs, clock state, rating/reward events and account board selections remain durable in the same database. Multiple API processes may serve the same player. No authoritative state is stored in a process-local map.

```
Browser (3D/2D, local AI) -> NGINX gateway -> API replicas 1..N
                                      \-> static web + versioned build
API replicas -> PostgreSQL primary (transactions and row locks)
```

Migration 007 adds shared advisory presence. A heartbeat is persisted at most once per seat per five seconds; presence is considered fresh for 15 seconds. Presence is not an authority for moves, results or timeouts. A stale or unavailable heartbeat cannot award a win. Ordinary snapshots use shared row locks; a potentially expired timed game releases the shared transaction and rechecks under a write lock. Competing moves, expiry and rewards retain existing transactional semantics. Browser poll intervals include 0–349 ms jitter to spread bursts.

## Run an isolated local staging cluster

Requirements: Docker Engine with Compose v2 supporting --wait; Node 22.12+ and generated Blender GLBs (npm ci, npm run art:generate, npm run art:validate). Docker builds the API and web artifacts from the same source. NGINX 1.28 uses open-source dynamic upstream DNS resolution (introduced in 1.27.3; see https://nginx.org/en/docs/http/ngx_http_upstream_module.html#resolve).

```sh
docker compose -f compose.distributed.yaml up -d --build --scale api=3 --wait
docker compose -f compose.distributed.yaml ps
# Open http://127.0.0.1:8080
docker compose -f compose.distributed.yaml up -d --scale api=5 --wait
docker compose -f compose.distributed.yaml down
```

This is not public deployment: only loopback port 8080 is published; PostgreSQL and API are on a private Docker network. The staging database volume and credentials are separate from compose.yaml, which remains unchanged. The migration container exits after applying all migrations. No existing user data is imported. Stop with down (no -v) to preserve staging data. Do not run down -v outside a disposable test project. Change the dedicated network subnet and trusted gateway IP together if the local subnet conflicts. The gateway IP is trusted explicitly; it overwrites forwarding headers. Never expose this HTTP or diagnostic upstream header publicly. Native Stockfish is not installed in this first container image; client-side AI remains available. The ordinary CI still tests native Stockfish.

## Backpressure, budgets and cleanup

- API_POOL_MAX: default 10, range 1–50, staging 6. API_MAX_INFLIGHT: default 128, range 8–2048, staging 64. The API rejects excess admitted requests with 503 and Retry-After, while lightweight liveness remains available. Socket close releases admission; already-started database work can still finish within existing SQL timeouts. This is a request admission bound, not a strict CPU/memory quota.
- With three replicas and pool size six, API connection budget is 18 plus migrations/maintenance/administration. At five replicas it is 30. Reserve headroom for DB administration and other clients. More replicas are not always faster when the primary is saturated.
- Production always uses shared atomic PostgreSQL write/IP quotas and per-account AI quotas. SHARED_RATE_LIMITS=1 opts local staging into those controls. Native engine children and Argon2 concurrency remain bounded per process; total resource demand grows with replicas.
- NGINX staging applies connection and request rate limits, refreshes Docker DNS every 2 seconds, and bounds upstream retries. It may retry safe reads or a connection failure before a mutation was sent, but does not opt into replaying non-idempotent POST requests. Application 503 admission responses are preserved rather than marking a healthy peer failed.
- Run npm run db:maintenance periodically with an appropriate role, or in this staging stack run docker compose -f compose.distributed.yaml exec --index 1 api node apps/api/scripts/maintenance.mjs. Advisory transaction locking ensures concurrent invocations do not duplicate cleanup; each invocation deletes at most 1,000 expired rows per table (presence, request budgets, sessions). No game or reward history is removed. Scheduling this command is an operator task.

## Verification

CI runs existing rules, API, browser, asset and build checks, plus npm run test:distributed after migration. That test launches three independent Node processes, checks cross-replica session/membership, duplicate move IDs, competing moves, shared budget atomicity and presence, then issues 240 authenticated polls with concurrency 16 against a shared timed game. The log emits DISTRIBUTED_LOAD with measured requests/sec and p50/p95/p99. It then stops one process and resumes through surviving replicas. Run only on an isolated test database.

CI also builds the isolated Docker staging stack with three API containers, verifies real static assets, checks that three upstreams serve authenticated traffic, deliberately stops the staging API owning a live SSE stream, verifies its disconnection, checks the same game and session through both surviving replicas, and requires a new stream ready within 15 seconds of the stop/disconnect check. Only transient read-only handshakes can be retried. The subsequent resignation is submitted once and its committed version must arrive on the replacement stream. The smoke output records recovery time and transient failures; it is not a zero-downtime SLA. The gateway test requires explicit ARENA_DISPOSABLE_STACK=1 and is confined to the loopback staging gateway. The CI runner tears down its disposable staging volume. It is not a live production load test. Do not interpret a small runner benchmark as a maximum concurrent player guarantee.

## Next scaling stages (not implemented)

1. Measure CPU, memory, pool queue depth, DB lock waits, error rate and latency with realistic multi-room workloads. Set SLOs and test sustained traffic, peak bursts, network faults and rolling updates. Add production metrics and alerting.
2. Add a connection pooler (PgBouncer) if connection pressure warrants it. Use a PostgreSQL streaming standby, verified WAL retention/backups, and managed or tested failover/fencing. Keep game/session/reward writes on the primary. A read replica may serve carefully selected non-critical queries such as leaderboard/history only with an explicit staleness policy; never authorize moves or reward writes from a potentially stale replica. No standby or automatic database failover in this stage.
3. Replace polling with authenticated WebSocket fanout when justified. Redis pub/sub can distribute ephemeral presence/events; durable committed game rows remain authoritative and clients recover via versioned snapshots after reconnect. Use transactional outbox and durable queue only for work that needs asynchronous delivery. Do not use a cache or broker as the only copy of game state.
4. Separate native Stockfish workers with global concurrency/queue limits and resource isolation. Add an expiry worker using transactional row locking to finalize abandoned timed rooms. Complete verification, abuse and ranked policies.
5. Move beyond single-host Docker Compose to a multi-host orchestrator or managed container platform. Provide readiness-aware rolling deployment, TLS, restricted networks, secret manager, redundant load balancers, DB failover drills and physical-device validation. A local Docker cluster is not multi-host high availability.
