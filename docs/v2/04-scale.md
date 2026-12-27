# V2-07, V2-08, V2-11 and V2-13 to V2-15 · Scale decisions

[Roadmap](ROADMAP.md) · [Contracts](CONTRACTS.md) · [Distributed baseline](../distributed-systems.md)

The following is a target topology to evaluate in stages. Boxes denote responsibilities and may initially share a process.

```mermaid
flowchart TD
    Clients["Web and installed clients"] --> Edge["Edge and load balancing"]
    Edge --> API["Account and lobby API"]
    Edge --> Live["Authenticated realtime gateway"]
    API --> Match["Matchmaking and tournaments"]
    Live --> Router["Game router"]
    Match --> Router
    Router --> Game["Single game owner"]
    Game --> DB[("Authoritative PostgreSQL")]
    DB --> Relay["Committed event relay"]
    Relay --> Workers["Analysis and statistics"]
    Game --> Live
```

## V2-07 · Runtime selection

**Deliverable:** reproducible benchmark, implementation options, and a decision record with costs, limits and rollback. Keep NestJS/Node for existing APIs and chess behavior as the correctness reference. Optimize measured hot paths before comparing a Go prototype for the realtime gateway. Evaluate Go match hosting separately. Rust is a candidate for the Windows shell or isolated compute. Retain C++ Stockfish in bounded workers. Consider Rust/WASM, bitboards or binary codecs only for a measured bottleneck. Python is optional for offline analysis.

- Compare identical workloads, wire semantics, TLS, authorization and revocation checks, hardware, memory and CPU limits, network conditions, queue limits, database and warm-up. Include realistic messages, reconnects, the same error handling and slow consumers. Measure gateway-only and full-path results separately.
- Run at least three comparable trials after warm-up. Report latency percentiles, CPU per 1,000 successful messages, bytes per connected client, GC pauses, sustained throughput, rejected admissions and cost per 10,000 connections. Include engineering and operational cost. Mark unavailable prices as unknown.
- Proposed adoption test: removes a demonstrated capacity blocker or reduces comparable running cost by roughly 25% with no correctness, security or latency regression. If neither holds, record the result and retain the simpler service. Do not introduce multiple new languages in the same migration.

## V2-08 · Realtime transport

Start with [SSE](../../apps/api/src/game-events.ts), [current synchronization](../../apps/web/src/friend.js) and [the API boundary](../../apps/web/src/api-client.js). The reference SSE cap is at most 16 per API instance. It shares admission capacity, rechecks authorization on heartbeats and wakes clients to read snapshots. The client still polls around six seconds when healthy and 1.5 seconds without SSE, plus jitter and backoff. Removing a limit alone does not solve the load.

- Keep HTTPS Fetch for bootstrap, identity, history, recovery and initially all commands. Prototype WSS for authenticated pushed state deltas over reliable ordered delivery. Index subscribers by match, multiplex only authorized channels, bound connection and per-user budgets and avoid walking all subscribers on every move.
- Validate web origins and per-channel membership. Support revocation, token renewal, inactivity and heartbeat timeout. Maintain independent native authentication rules. Reject oversized, malformed and unauthorized messages before expensive processing. No long-lived credentials in URLs or logging.
- Follow the version and replay rules in [CONTRACTS.md](CONTRACTS.md). Keep the current SSE and adaptive polling fallback for old clients or failed connections. Only one live strategy per session at a time. Apply exponential backoff with jitter and bounded reconnect attempts. A heartbeat should detect a missed final event.
- Measure payload size, first update, queue memory and stale state. Coalesce presence. On slow consumers enforce bounded memory and explicit resync. Never silently discard committed moves. Prioritize active games over spectator delivery. Fan out popular games through separate relay layers, with tournament delay where required.
- Move commands to the socket only after parity with the authoritative HTTP command path. Raw UDP is excluded for authoritative moves. Evaluate HTTP/3 or QUIC for measured benefits and WebTransport datagrams only for disposable hints. WebRTC belongs to a future explicit media feature. Use in-process calls until a service boundary warrants gRPC/Protobuf with deadlines, retry budgets and version compatibility.

**Proof:** old and new clients in the same match, user switch, token revocation, unauthorized room, lost final event, old version, duplicate, out-of-order gap, duplicate reconnect, sleeping mobile app, blocked WebSocket, slow subscriber and gateway crash. Compare idle request rate, recovery latency and correctness. Roll back via the existing stream/HTTP path.

## V2-11 · Durable background work

- Define which work must complete before acknowledgement. Store required outbox entries in the same transaction as the durable change. Consider reading the move log for replay instead of adding a second full log for every move. Do not wait for analytics, Kafka or engine workers in the normal move path.
- Start with a bounded relay. Adopt Kafka when measured backlog, replay or independent consumers justify it. Partition per game with stable routing, version event schemas, monitor oldest backlog age and consumer lag, bound retries and isolate failed events for controlled replay. Record deduplication and the resulting side effect atomically. Ordering by game does not order two games involving the same player.
- Keep official results and ratings under a consistent settlement authority. Background consumers may update derived rankings, history projections, notifications, metrics and review evidence. Replaying a result must never duplicate Elo, XP, currency or notifications. Respect user opt-ins. Preserve provisional tournament results and appeals.
- Isolate Stockfish jobs with CPU, memory, queue, concurrency and duration caps. Keep lease/retry integrity checks and prohibit live competitive assistance. Preserve the [Fair Play evaluation](../fair-play-evaluation.ar.md) with partial-case coverage, precision, recall, false-positive rate and matrices. Synthetic regressions do not calibrate real prevalence. Any later calibration requires independently reviewed flagged and unflagged samples, temporal/player separation and skill/time-control breakdowns. No automatic punishment.

**Proof:** interruption after DB commit and before publish, duplicate consumer delivery, crash before consumer acknowledgement, incompatible schema, broker outage, dead-letter replay and slow analysis. Game commits remain correct, queues stay bounded and pending work recovers without double application.

## V2-13 · Replication and partitioning

- Start with a measured connection budget, query tuning, backup and isolated restore tests. Keep writes and session, seat, eligibility and immediate read-after-move decisions on an authoritative path. Permit bounded lag for history or leaderboard views only with a documented staleness policy and fallback.
- Define recovery point and recovery time objectives per failure class. Test synchronous standby and fencing of the old primary for acknowledged writes within a region. Explicitly quantify possible loss under asynchronous remote replication. Do not promise global zero loss without the corresponding commit policy.
- Benchmark native partitioning before sharding. Keep a game's writes and moves together using game ID, stable virtual partitions and a versioned routing directory. Preserve constraints when partition keys change. Prefer moving closed games. Backfill, compare, cut over once, fence stale routing and rehearse rollback.
- When ratings cross shards, keep one durable ordered ledger authority per settlement domain with deterministic participant locking. Avoid a distributed transaction on each move. Prevent subsequent ranked use of an unresolved result under the agreed policy.

**Proof:** replica lag, read-your-write, failover without dual writes, backup restoration, shard migration during concurrent reads, replay, verification counts and matching settlements.

## V2-14 · Operations and horizontal scaling

Keep Docker Compose as a local path. Add orchestration such as Kubernetes and reproducible infrastructure definitions such as Terraform only when needed for staging scale. Isolate load generators and databases. Adopt bounded service budgets, TLS, secrets management, network restrictions, shared admission limits, edge filtering, request-size limits, overload shedding and circuit breakers for noncritical dependencies.

- Scale on active connections and games, memory, queue age, event-loop/worker delay and latency as well as CPU. Reserve headroom for an unavailable fault domain and reconnects. Bound total database connections across replicas.
- Use readiness checks, graceful draining, compatible rolling updates and tested rollback. Stop new assignments before moving rooms or closing sockets. Prevent cold-start surges. Keep operator metrics internal. Define alerts and response procedures for saturation, drift, backlog, lag and degraded recovery.

**Proof:** drain, restart and scale a test deployment during play, check bounded queues, inspect private metrics access and restore the previous version. No cloud provisioning under the requirements task.

## V2-15 · Multi-region play

Select one home region per match using observed latency for both players and policy constraints. Replicate public assets at the edge. Keep one authoritative route for game commands. Fence old writers before cross-region recovery. If leadership or durability cannot be established, stop unsafe writes and preserve disputed clocks for review.

**Proof:** replay a regional partition, delayed replication, full region loss and restoration with a declared data-loss window. Record actual downtime, missing acknowledgements, duplicate prevention, clock impact, resync and recovery cost. The owner must decide the latency versus cross-region durability policy before any public rollout.
