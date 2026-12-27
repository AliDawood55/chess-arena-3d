# V2-01 · Establish a reproducible baseline

[Roadmap](ROADMAP.md) · [Task prompts](CODEX.md) · [Validation](06-validation.md)

**Outcome.** Answer where time, requests and memory are spent before changing transports, languages or storage. A report reader alone does not complete this phase.

## V2-01A · Offline comparison of pressure reports

**Write boundary:** new `tests/load/v2/**` only. Read the [driver](../../tests/load/tournament-pressure.mjs) and [workflow](../../.github/workflows/tournament-pressure.yml) as the schema authority. Keep the driver's safety checks and v1 output unchanged.

- Supply `node tests/load/v2/compare.mjs <baseline.json> [candidate.json]`, a short README and tests. Read JSON files locally, without importing the executable driver. Use built-in Node modules. A single input summarizes one run. Two compatible inputs also show candidate minus baseline and percent change. Treat zero baselines as undefined for relative change.
- Parse format 1 and profiles 100 and 1000. Check profile, account and room counts, HTTP bound, streamed rooms, replica counts before/after failure, pool and inflight limits, Node version, available parallelism and host memory from `configuration`. Reject incompatible workloads for quantitative comparison. Show environment differences separately and mark comparisons with mismatched environments non-comparable. Do not silently assume the same machine, build SHA or duration from absent fields.
- Summarize `results.activationMs`, `failoverAndFullRecoveryMs`, `peakClientInflight`, requests, statuses, gameplay elapsed time and requests/s, and per-operation `latency` sample counts, P50/P95/P99 and max. HTTP throughput does not equal committed moves per second. Preserve expected rejections separately from unexpected errors where the input distinguishes them. Otherwise label the limitation.
- Report `results.sampling` separately, including sample count, pool pressure, RSS, SSE subscriptions, inflight requests and event-loop delay. A sampled peak is not a guaranteed maximum. Distinguish absent observations from a measured zero.
- Check required `results.verified` booleans against the driver. Surface integrity failures before performance deltas. Missing latency samples must remain unavailable. Validate units, nonnegative finite values, counts and percentile ordering. For missing operations in one run omit that delta and list the gap. Never average percentiles across runs.
- Print an allowlisted summary only. Fail closed on unsupported formats, malformed inputs, integrity failures and incompatible comparisons with a nonzero status and clear reason. Ignore extra fields without echoing their contents. Cap input size and error output. No raw paths or input dumps in generated reports.
- Acceptance command: `node --test tests/load/v2/*.test.mjs`. Include both profiles, a valid pair, zero baseline, zero samples, mismatched topology, unsupported format, invalid numbers, failed verification, missing operation and extra sensitive fields. Assert CLI exit codes and no secret leakage to either output stream. Fixtures are explicitly synthetic. No load generation in A.

## V2-01B · Browser measurements without product changes

**Write boundary:** new `tests/v2-browser/**`. Use an opt-in Playwright config outside the existing browser suite. Reuse test conventions from [the browser runner](../../tests/run-browser.mjs). Supply reproducible commands and prerequisite checks. Restrict the target to a disposable local instance. Do not send traffic to live sign-in providers.

1. Measure a clean profile and a second navigation in the same context. Record language, viewport, renderer, cache conditions, actual device or emulation, one-time downloads, request counts by fixed category and available transfer sizes. Label unknown byte counts. Never count an unobserved response as a cache hit.
2. Record navigation to the first enabled main action, playable 2D board, optional 3D ready, and local input to visible selection. Distinguish presentation proxies from measured frames. Separate GPU warm-up, background timers and network activity triggered by actions.
3. Measure lobby visits and reopening without entering shop, collection or history. Count avoidable calls and duplicates. Capture a comparable local opening and one selection per language in Arabic and English. If credentials are needed for a journey, use disposable test accounts only and keep authenticated measurements separate.
4. Report fixed categories and timings. Do not save full URLs, invitation tokens, HTML, cookies, authorization headers or user data. Test summarization with deterministic fixtures. State what needs a physical GPU, mobile device or signed build. Baseline tests measure existing behavior without enforcing the redesign prematurely.

## V2-01C · Server timings and end-to-end correlation

**Proposed scope after A/B review:** [private metrics](../../apps/api/src/metrics.ts), [game transactions](../../apps/api/src/games.ts), [stream delivery](../../apps/api/src/game-events.ts) and focused tests. Coordinate new shared instrumentation with the integration owner. Reuse [existing observability](../observability.md).

- Measure request admission, connection-pool wait, game-lock wait, history read rows/bytes, replay/cache result, rule validation, commit duration, delivery queue delay, event-loop delay, CPU and RSS. Separate application time from database and network time. Mark combined timings when a driver cannot isolate a substage.
- Make each instrument bounded and cheap when disabled. Keep metrics private. Use fixed operation categories and bounded buckets. Never use player/game IDs as metric labels. Verify redaction, timeouts, aborts, exceptions and counter reset after restart. No added SQL on every move solely for measurement.
- Measure input to first visible opponent update using a common trusted test clock across the two controlled players, or report separate client/server spans plus uncertainty. Separate animation completion from first visible state. Missing events and rejected commands remain in totals. A transient correlation key may be used in the harness only.
- Compare instrumentation off/on. Verify telemetry failure cannot block a move, change a clock, alter a transaction or grant access.

## V2-01D · Integration evidence

Run existing isolated profiles only in their supported environment. Record the tested SHA, tool versions, runner characteristics, dates, warm-up, duration, request mix, concurrency, client count, acknowledged moves, disconnects, failures and actual sample counts. Preserve the original result as a private test artifact. Provide a sanitized summary and the top bottlenecks with a measured hypothesis for each next change.

At the reference revision, the 1,000-account profile has 50 tournament rooms and 450 private rooms. It limits HTTP concurrency to 120 and reports 9 streamed rooms. It does not exercise 1,000 persistent clients. An ordinary CI run can use only 100 accounts. Verify the selected matrix and actual artifact before naming a profile in a PR. Record unavailable measurements and avoid capacity claims based on calculations alone.
