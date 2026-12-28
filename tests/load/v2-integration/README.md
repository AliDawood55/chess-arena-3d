# V2-01D · Verify the tournament workload

[Evidence and engineering decisions in Arabic](../../../docs/v2/evidence/01d-system-performance.md)

The inspector uses the [v1 reader](../v2/report.mjs) and Node built-ins offline. It never launches a workload, connects to a database or changes v1.

## Reproduce

From the repository root, choose a successful [pressure workflow](https://github.com/AliDawood55/chess-arena-3d/actions/workflows/tournament-pressure.yml) job. Record the checked-out SHA, event, matrix cell, driver and runner for each run. A PR checkout can be a merge commit. Keep original reports private outside Git. While retained (14 days), download the merged reference with an authenticated GitHub CLI in PowerShell.

```powershell
$dest = Join-Path $HOME ('arena-evidence-' + [guid]::NewGuid())
gh run download 52278584754 -n tournament-pressure-100 -D $dest
$report = Join-Path $dest 'tournament-pressure.json'
node tests/load/v2-integration/inspect.mjs $report
```

For the historical 1,000 profile, repeat in a new directory with run 51906030082 and artifact tournament-pressure-1000. To collect fresh evidence, use **Run workflow** on the chosen branch with 100 and 1000 separately. Only use the existing authorized disposable CI job. Keep the driver and all its guards intact. Record the actual revision, including any changes since the reference run.

Tests from the repository root use synthetic data. No dependencies, secrets or database are needed. Use Node with TypeScript transformation support (tested on 24.24). The last command exercises the actual private timing collector and browser phase arithmetic.

```sh
node tests/load/v2-integration/inspect.mjs tests/load/v2/fixtures/synthetic-100.json
node tests/load/v2-integration/inspect.mjs tests/load/v2/fixtures/synthetic-1000.json
node --test tests/load/v2/*.test.mjs tests/load/v2-integration/*.test.mjs tests/v2-browser/metrics.test.mjs
node --experimental-transform-types --test tests/v2-system/*.test.mjs
```

## Interpretation

- Inspector exit 0 means consistency with this driver. Exit 1 indicates unreadable, invalid, incomplete or unexpected input. Unmarked reports can still be fixtures. No embedded SHA, database or source authentication is available in v1.
- Run `node tests/load/v2/compare.mjs <baseline.json> <candidate.json>` separately. Exit 2 means no deltas. Even exit 0 requires checking host equivalence, duration, revision and runner load. Keep per-run percentiles separate.
- Setup counts 300 tournament operations, two requests per private room and one snapshot per player. Gameplay includes eight plies and one duplicate attempt per room plus nine snapshots per player including the recovery sweep. The deliberate 404, health checks, stream opens and scrapes are outside the histogram. No warm-up is discarded after the first poll.
- The driver verifies eight plies per final ledger and checks one duplicate response per room. Values under `verifiedSequence` follow from the fixed stream schedule and assertions for a genuine successful run. Elapsed time is rounded to milliseconds and rate to 0.01 requests/s.
- Samples include setup, pause during forced loss and resume after recovery. Peaks need not coincide. Null means unavailable. See [paired browser timings](../../../apps/api/test/game-timings.md) and [guest baseline](../../v2-browser/README.md) for measurements absent from the tournament export.
- Rollback by skipping the inspector or reverting this change. No migrations, dependencies, flags, app contracts or CI changes.
