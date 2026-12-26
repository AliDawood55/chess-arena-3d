# Experimental advanced fair-play evidence

Phase 2 extends the existing authenticated tournament evidence view and private report inspector. No new public endpoints, automatic sanctions, rating changes or result changes are introduced.

Historical context is anchored at the reviewed game's end timestamp, covers 30 days and caps each competition/side to 100 recent games. Ranked and scheduled tournament histories remain separate. Partial indexes support bounded scans. Deleted anchor accounts return no context. Only aggregate counts leave the history module.

Review priority is a deterministic, uncalibrated ordinal indicator, not a probability. Small and truncated ranked samples suppress historical flags; missing rating events suppress rating-reversal flags. Engine agreement requires at least ten sampled non-forced positions and eight centipawn comparisons. Server move intervals are descriptive only, not human thinking time. Scheduled rematches do not generate ranked signals. Reviewers must consider skill, openings, disconnection, opponents, and missing data. No individual indicator proves cheating.

The existing distributed Stockfish worker keeps its bounded leases, retries and integrity checks. Added timing quartiles are evidence fields, not verdicts. Historical context is computed on authorized inspection, not persisted or queued. This avoids a second data store; it is not a proactive all-player monitoring system.

## Graph-based group review

The graph starts from the two participants of an inspected completed game, selects at most eight ranked neighbors observed in verified early-resignation rating events, and loads their bounded 30-day histories using the existing migration 028 indexes. Nodes are inspection-local aliases. Directed links run from the losing account to the winning account, displaying independently recorded rating losses and gains. The same game is counted once. Only rated ranked games with both rating events are eligible; private, casual and scheduled tournament games cannot produce links. Deleted accounts are excluded from edges.

The candidate scans at most 10 members, each capped at 100 recent games plus one sentinel, in two bounded query batches. Repeated links can yield a three-player directed triangle or converging gains from at least three different opponents. Group indicators are suppressed when neighbor/history limits or missing rating evidence prevent a complete sample. It is an anchor-neighborhood heuristic, not a full network crawl, and ordinary reciprocal play is not a group indicator. It does not alter individual review priority, results, rating, sanctions or access. The staff dashboard displays the aggregate links and patterns without identifying other accounts. No new datastore or migration is needed.

Release gates: calibrate against representative legitimate and adjudicated games, measure false positives across skill levels and time controls, test query plans/load, verify all CI, and define independent human sanctions/appeal and retention policy. Public competitions remain disabled.

## Offline graph evaluation

Run `npm run --silent evaluate:fair-play -w @arena/api` from the repository root.
An optional seed follows `--`. The command feeds synthetic ranked histories to
`summarizeGraph` and writes JSON. Each neighborhood counts once. Compare the
complete-only matrix with the all-cases referral matrix to see the cost of
withheld indicators. The fixed scenario mix measures regression behavior
only. It cannot establish real prevalence, calibrate risk or authorize sanctions.
See the [Arabic walkthrough and worked examples](fair-play-evaluation.ar.md).
