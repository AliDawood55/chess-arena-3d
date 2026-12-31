# V2-01C · Measuring a move

Run from the repository root with locked dependencies, Playwright Chromium, and a **disposable local test PostgreSQL database**. Use a fresh terminal with NODE_ENV=test and DATABASE_URL pointing directly at 127.0.0.1 without query parameters. Do not use a development or live database. The paired browser command creates a random schema with the test helper, runs real migrations in it and removes just that schema on exit. It expects a role allowed to create schemas. The ordinary API tests need a migrated disposable database.

```sh
npm run build --workspace=@arena/api
npm run build --workspace=@arena/web
node --test apps/api/test/game-timings.test.mjs
ARENA_LOCAL_PAIR=1 ARENA_GAME_TIMINGS=0 node apps/api/test/game-timing-browser.mjs
ARENA_LOCAL_PAIR=1 ARENA_GAME_TIMINGS=1 node apps/api/test/game-timing-browser.mjs
```

In PowerShell, set each variable before invoking Node, for example `$env:ARENA_LOCAL_PAIR='1'` and `$env:ARENA_GAME_TIMINGS='0'`. The optional ARENA_MEASURE_CHROMIUM override should point only to a trusted Chromium executable. Keep the same host, build, viewport and browser for both configurations. Alternate order across independent runs. No remote target, saved browser profile or real account is needed.

## Boundaries

The standard private metrics listener must be enabled. ARENA_GAME_TIMINGS=1 additionally enables GET /metrics/game on **that loopback listener only**, behind its existing Host, Origin and fetch checks. All other values leave the extra collection and path off. Neither the public API nor the monitoring transport forwards this additional scrape. Its separate response preserves the existing /metrics budget. Restart with the switch unset to disable. Counters are per instance and reset on a fresh process. No extra database statement is issued by measurement.

Each stage histogram reports seconds. Count is the number of finished spans, including failed operations where a finally block ran. Never equate a COMMIT attempt with a confirmed move. Use HTTP outcomes, the browser receipt and the game ledger. A missing stage has no latency estimate.

| Stage | Interval |
| --- | --- |
| admission | Web move from HTTP boundary entry to controller entry, including parsing and dispatch. Earlier rejections and aborts stay in /metrics HTTP status counts. |
| pool | Acquisition of a move transaction client, including connection creation when needed. |
| lock_query | Initial locked membership query with joins, database work and round trip. Pure row lock wait is unavailable. |
| history | Ordered move query through decoded rows. Totals include retries. JSON UTF-8 size is computed after release, excluding protocol overhead. |
| replay | Synchronous cache checkout and any ledger reconstruction. Hit or miss counted on successful return. |
| rules | Turn, game status, legality, promotion and position outcome. |
| commit | COMMIT call through driver settlement, after the session guard. |
| queue | First pending PostgreSQL hint for a subscription until its batch enters the drain. Later hints can coalesce. |
| delivery | First pending hint to an accepted changed-frame write for that batch, including queue and authorization. Heartbeat-only work, discarded hints and failed writes have no delivery sample. |

Spans are partial and can overlap. In particular, never add queue to delivery. The CPU counter is process-wide user plus system seconds. RSS, process-lifetime loop-delay p99 and SSE counters remain on /metrics. Check measurement errors before interpreting totals. No player, game, URL or command labels are emitted.

## Paired web run

Two isolated 2D browser contexts share a disposable local API through a loopback test proxy. Six alternating moves include the first move. The harness brackets each page clock five times using the same Node monotonic clock before each input. It uses the narrowest bracket midpoint. The sum of the two half-widths describes calibration uncertainty only. Browser scheduling, drift, timer precision, network, proxy and observer overhead remain in the measurement.

Input is the destination pointerdown. The opponent endpoint is the first animation callback with a visible last-move destination glyph. This readiness proxy excludes physical paint and animation completion. The fixed sequence uses distinct empty destination squares. A missing update, rejected command or missing acknowledgement fails the trial and stays in the summary. Samples come from one local machine. This cannot establish internet latency, application capacity, a production percentile or a language migration decision.

Node CPU during the move loop includes the harness, API and proxy, excluding the browser and PostgreSQL processes. Keep errors, run order, runtime versions and sample counts alongside any comparison. Do not commit raw output. No changes to the v1 pressure report schema are required.
