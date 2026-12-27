# V2-01A · Offline pressure reports

From the repository root, run `node tests/load/v2/compare.mjs <baseline.json> [candidate.json]`.
Use the JSON artifact from the [v1 driver](../tournament-pressure.mjs), without its console prefix.
The CLI uses Node built-ins and reads local UTF-8 JSON files up to 256 KiB each.
It never starts the driver. Keep real artifacts private.

## Synthetic examples

```sh
node --test tests/load/v2/*.test.mjs
node tests/load/v2/compare.mjs tests/load/v2/fixtures/synthetic-100.json
node tests/load/v2/compare.mjs tests/load/v2/fixtures/synthetic-100.json tests/load/v2/fixtures/synthetic-candidate.json
node tests/load/v2/compare.mjs tests/load/v2/fixtures/synthetic-100.json tests/load/v2/fixtures/synthetic-1000.json
```

All three fixtures are invented. The compatible synthetic pair changes move P95 from 40 to 32 ms
(−8 ms, −20%, 400 samples each). Sampled pool waiting changes from 0 to 2, so the percentage
is `null`. The last command intentionally exits 2. The 1,000-account profile has 50 tournament
rooms, 450 private rooms, a 120-request concurrency bound and nine streamed rooms.

## Reading the output

- **0** prints an allowlisted JSON summary or a pair with candidate minus baseline and
  `100 × delta / baseline`. Each percentile is compared separately. Missing or unsampled
  operations appear in `comparison.gaps`. Unobserved peaks are null. Sampled peaks can miss spikes.
- **1** prints only a bounded diagnostic to stderr for an unreadable, malformed, invalid or
  unverified report. All nine v1 integrity checks must be exactly true. No raw input, file names
  or unknown operation labels are reported.
- **2** prints both summaries and separate workload and environment mismatch lists, with no
  deltas. Profile, topology, limits, Node version, parallelism and host memory must match.
  Mark hand-built fixtures with `"synthetic": true`. Unmarked artifacts have unknown provenance
  and cannot be compared with marked fixtures.

Matching fields alone cannot establish identical machines, build SHAs or full run durations.
Check those independently. Gameplay HTTP requests/s excludes setup while total requests include
it. v1 omits the deliberate access-denial probe and cannot split expected rejections from errors.
Status counts must sum to total requests. No committed move rate or capacity is inferred.
