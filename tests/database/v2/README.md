# V2-06B · PostgreSQL history and replay

## Decision

Ship smaller reads and cheaper warm-prefix checks for review. A full move response still needs the ordered moves. The move query computes the caller's retry flag instead of returning two UUIDs and a ply per row. Other snapshots need only from, to, promotion and SAN. Keep one history statement and reuse the new FEN. The cache owns copies of replay fields, compares every prefix field directly and replays only missing moves. Reject version rollback or fewer version increments than new plies. Manual presses can increment version independently. A divergent prefix, oversized history or inconsistent cached board goes through canonical reconstruction. A failed final proof never publishes a mutated board.

At 160 plies this removes 38.4% of logical move-history bytes and 74.4% of snapshot-history bytes. Warm replay and snapshot read times improved in both matched runs. **No consistent transaction latency win.** Cold chess.js reconstruction inside the lock remains the largest measured cost on long games. The short-game tails varied considerably. Do not use these numbers to certify the server SLO.

## Audit at 49ba5da

- Migrated an empty PostgreSQL 18.4 database through 001–029. The public catalog had 39 primary keys, 62 foreign keys, 13 unique constraints, 114 checks and 102 valid indexes. All constraints validated. No matching index definitions when grouping pg_index by relation, keys, opclasses, options, collations, expressions and predicate. This does not rule out overlapping prefixes. No index or migration proposed.
- Game and user PK lookups support the member-filtered game lock followed by profile joins. The move PK (game_id, ply) supports ordering and suffix ranges. Both game and actor reference real rows. The unique (game_id, user_id, client_move_id) index supports exact command lookup. The same UUID can legitimately occur in the other seat. Splitting retries into a separate lookup would add a round trip on ordinary moves.
- The game lock serializes moves, flags and resignation. Database time is read after locking. The sweep uses bounded SKIP LOCKED batches. Position, history and terminal work stay atomic. Rating rows and XP user locks use stable ordering. Settlement claims, per-player event uniqueness and reward caps stay in place. The last web or native session guard remains before COMMIT, including the web expiry recheck. No new awaits or SQL after that guard. Preserve the #88 seat and revocation ordering.
- Known-version polls already avoid reading moves. Recent games are limited to 20, with white/black creation indexes. Equal creation times have no stable tie-break there. Open games use a separate limited priority order with ID tie-break and may recheck expired clocks under lock. Leaderboard ranking uses bounded offset. A future multi-page history contract should order by (created_at, id) descending, seek strictly below both components with full timestamp precision and repeat membership filters. The current list has no cursor contract. Changing snapshot completeness or paging would require coordination with A and clients.
- Pool default 10, connection deadline 5 s, lock timeout 3 s, statement timeout 8 s and idle transaction timeout 10 s. No pool, isolation, LISTEN, infrastructure or timing-instrumentation changes. Cache limits remain 32 games and 512 plies per process. The database does not guarantee immutable prefixes. A suffix, version or FEN alone cannot prove repetition history.

## Reproduce privately

Use a fresh dedicated loopback PostgreSQL cluster with password authentication. Use only synthetic data. The harness requires role `v2bench`, database `arena_v2_bench`, host `127.0.0.1`, port `55682`, PostgreSQL URI scheme spelled `postgresql`, no URL overrides and the explicit flags below. Inject DATABASE_URL locally without echoing it. Use a clean shell without PG overrides. The repository's isolatedNativeSchema creates, verifies, migrates and removes only a fresh random schema. No development database, shared Docker volume, public target or real account is needed.

Build the trusted reference at 49ba5da in a separate checkout with the same lockfile and Node. Set REFERENCE_DIST to that checkout's absolute apps/api/dist path. This optional argument loads executable JS. Omit it for a single candidate run. Keep both checkouts' installed dependencies available. Run from the candidate root.

```powershell
npm.cmd ci
npm.cmd run build --workspace=@arena/api
$env:NODE_ENV='test'
$env:ARENA_V2_DB='1'
$env:APP_ORIGIN='http://127.0.0.1:5173'
node --test apps/api/test/v2-db-cache.test.mjs apps/api/test/v2-db/*.test.mjs
node tests/database/v2/benchmark.mjs $env:REFERENCE_DIST
node tests/database/v2/contention.mjs
```

Run contention separately with each build. Keep stdout and test logs private. For the regular API and replica suites use a **different newly migrated disposable database**, still in test mode. They use their own fixtures and cleanup. Run `node apps/api/scripts/migrate.mjs`, `node --test apps/api/test/*.test.mjs` and `node --test tests/distributed/replicas.test.mjs` there. The opt-in V2 database tests are deliberately outside the default API file glob.

## Evidence

Windows, Node 24.17.0, pg 18.4, chess.js 1.4.0. Two matched runs, 25.288 s and 25.606 s including setup inside the harness. Each runs both builds using one pool. Per build and run, 5 discarded warm-ups and 100 measured accepted web-proof service calls per length and cache state. 600 measurements per build per run, 2,400 total, zero failed calls. Alternating first caller, distinct games, identical deterministic legal lines and asserted parity of every returned move, final FEN and version. Untimed private games. Cold means new game ID, 100 misses and full reconstruction. Warm means a real preceding commit outside the timer, 100 hits and zero missing plies. Neither mode flushes PostgreSQL or OS buffers. This is a serial microbenchmark. No HTTP admission, networking beyond loopback SQL, ongoing mixed load or failover.

Earlier independent process runs in ABBA then BAAB order showed host variability (8.024–14.987 s each). At 160 warm plies, independent transaction P50 spanned 2.768–5.609 ms on the reference and 2.323–6.508 ms on the candidate. Use the alternating comparisons below to reduce time-of-run bias. Distribution cells are nearest-rank P50 / P95 / P99 in ms, 100 samples each, no pooled percentiles. P99 is noisy at this size.

| Plies | History JSON bytes before | Move after | Snapshot after | Snapshot SQL round trip before, run 1 | After |
| --- | ---: | ---: | ---: | --- | --- |
| 8 | 2,045 | 1,253 | 536 | .396/.531/.902 | .418/.867/2.036 |
| 64 | 16,624 | 10,233 | 4,293 | .525/.733/.944 | .341/.580/.980 |
| 160 | 41,824 | 25,772 | 10,719 | .310/.551/1.078 | .174/.236/.246 |

Rows still equal plies. Bytes measure UTF-8 JSON of decoded rows, excluding protocol and API response size. Snapshot SQL is captured from the service and timed separately on a fixed game. Move timings below wrap the existing stage callbacks. Transactions span BEGIN dispatch through COMMIT return, with 10 statements including both boundaries. Lock query includes joins, row wait and round trip. Service includes post-commit history measurement and cache publication.

| Plies and stage | Reference run 1 | Candidate run 1 | Reference run 2 | Candidate run 2 |
| --- | --- | --- | --- | --- |
| 8 cold replay | .598/1.298/1.497 | .592/1.203/1.586 | .485/.860/.948 | .484/.835/.985 |
| 8 warm transaction | 5.41/9.58/15.97 | 5.37/14.70/22.72 | 4.47/7.20/9.04 | 4.24/6.56/8.50 |
| 64 cold replay | 8.34/10.50/11.61 | 8.30/11.00/14.83 | 7.53/11.68/21.12 | 7.66/9.86/14.26 |
| 64 warm replay | .041/.062/.071 | .023/.033/.042 | .036/.059/.069 | .020/.030/.033 |
| 64 warm transaction | 5.55/16.33/24.97 | 5.40/12.13/21.54 | 4.90/7.46/9.20 | 5.05/8.48/12.02 |
| 160 cold replay | 13.95/22.20/28.88 | 14.62/22.86/28.15 | 20.79/25.56/34.35 | 20.97/27.70/39.81 |
| 160 cold transaction | 17.99/29.98/38.25 | 19.89/29.80/38.09 | 27.27/35.78/44.91 | 27.81/35.85/52.13 |
| 160 warm pool | .013/.016/.018 | .013/.020/.025 | .018/.031/.055 | .018/.035/.041 |
| 160 warm lock query | .415/.593/.647 | .418/.608/.696 | .589/1.064/1.278 | .580/1.080/1.183 |
| 160 warm history | .353/.524/.611 | .317/.451/.838 | .467/.954/1.178 | .461/.901/1.089 |
| 160 warm replay | .032/.055/.068 | .018/.033/.049 | .046/.093/.117 | .018/.042/.054 |
| 160 warm transaction | 2.86/4.05/5.68 | 2.82/4.14/4.93 | 4.11/6.92/10.18 | 4.16/7.23/10.60 |
| 160 warm service | 3.00/4.67/5.83 | 2.91/4.25/5.04 | 4.30/7.37/10.51 | 4.28/7.44/10.91 |
| 160 snapshot query | .310/.551/1.078 | .174/.236/.246 | .271/.391/.420 | .164/.209/.232 |

Sampled process memory after 160-ply warm calls in run 1, in MiB, reference then candidate. RSS 232.2/233.1/233.1 and 232.2/233.1/233.1. Heap used 54.5/84.6/87.6 and 54.1/84.1/87.1. Shared process, GC and retained boards preclude a per-build memory claim.

After ANALYZE, repeated read probes and one EXPLAIN ANALYZE BUFFERS per query on a spare game inside a rolled-back transaction. Run 1 candidate at 160 plies, zero shared reads for all five. Lock plan used LockRows and game/user PKs (1 row, 8 hits, .030 ms execution). Ordered move and snapshot plans used game_moves_pkey (160 rows each, 8 hits each, .032 and .027 ms). Exact retry used the unique command index (1 row, 11 bytes, 4 hits, .006 ms, round trip .074/.125/.190). Last eight plies with a nine-row cap used the PK (8 rows, 1,098 bytes, 4 hits, .009 ms, round trip .089/.162/.172). These comparison probes cannot replace full prefix validation and the existing response contract.

Controlled contention, 100 samples per build, 10 ms requested hold, no timeouts. All ten clients busy and one queued yielded 15.609/17.221/25.416 ms before and 15.586/16.407/17.221 after. A specific blocker verified via pg_blocking_pids yielded 30.254/32.041/33.823 ms vs 30.695/32.421/33.063 for the membership query. Observed hold after detection was 15.069/15.649/15.800 vs 15.255/16.069/16.397 ms. Timer granularity and observation overhead matter. This bounds an artificial wait scenario only.

## Rollback and follow-up

Default service path, no switch or database change. Old and new readers share the same ledger and API. On parity, guard, reward, memory or latency regressions revert the scoped change and rebuild/restart the previous API, which discards local caches. Recheck #88, replay parity, retries and replica recovery on a disposable database. No data rewrite. A should repeat on the integrated revision with representative contention and measure cold-miss frequency, lock occupancy and tail latency. Consider an authenticated history checkpoint design only with proof of complete repetition state and prefix integrity.
