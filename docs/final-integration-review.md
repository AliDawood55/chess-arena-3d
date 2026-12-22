# Final integration review — draft, not production approval

This candidate gathers the complete frontend/backend feature ancestry and
independent recovery, expiry, monitoring, load and replication drafts.
No production database, DNS, live email, deployment or main merge was used.

## Implemented review and safeguards

- Server-validated legal moves, member-only game access, exact version and
  move ID deduplication, trusted server clocks and same-transaction Elo.
  Standalone expiry uses the same finalization function and bounded locked
  batches with savepoints, including ranked settlement. Migration 011 is
  now included and readiness checks the clock-deadline function.
- Account password hashing, opaque sessions, revocation, exact Origin,
  bounded JSON, shared rate limits, database deadlines, bounded inflight
  work, private metrics and session-checked SSE. New photo, queue, report,
  review and rating tables remain private except narrowly scoped APIs.
- Fair-play reports, early-loss review signals, manual audit/restrictions
  and built-in server engine guard. This is not an external-engine
  detector or a basis for automatic punishment.
- Recovery verifier counts all nineteen application/migration tables.
  Restore drill verifies real ranked ratings, queue tickets, pending
  recovery proof and fair-play records. Fenced physical standby drill
  includes ranked state and reports; it is not automatic production HA.
- Monitoring transport preserves the original private loopback exporter
  and all new fixed route labels. No public metrics or Grafana endpoint.
- Existing mixed-room profile uses three API processes and pool sizes
  2 and 6. Final queue profile adds 16 real test accounts, 32 concurrent
  idempotent join requests per wave, eight casual and eight ranked games,
  and checks cross-replica isolation, exact Elo, privacy and invalid
  requests. Reports contain aggregate timing and resource observations
  only. They are bounded experiments, not certified production capacity.

## Merge gate (evidence must match the candidate revision)

1. All six workflows: combined validation (static, unit, API, browser,
   gateway, monitoring), recovery, expiry, replication, mixed-room load
   and final queue profile. No skipped tests or manual green status.
2. Confirm every prior draft head is an ancestor of the final candidate;
   preserve original branches and migrate on a disposable restored copy.
3. Inspect real desktop/mobile screenshot artifacts, measured queue and
   multi-room latency, peak RSS, pool waiting and error rates. Results
   have not been measured on physical devices or production hardware.
4. Verify private report/audit retention and access, operational review
   process and permissions. The review CLI is not a public admin panel.
5. Resolve any observed failures on the candidate before merging main.
   Do not infer success from intermediate revisions.

## Remaining risks / release decisions

Production ranked remains fail-closed in configuration; actual SMTP or
email service, real-device tests, readiness handshake before ranked
clocks start, full external engine/collusion investigation policy, real
moderator access roles and appeals, production backup retention, secrets,
TLS, service supervision, capacity and independent security review are
not completed by CI. Ranked XP/currency remains paused. A global queue
lock is a measured-design candidate, not a scaling guarantee. A report
does not prove cheating; no automatic ban. The JPEG envelope is not a
complete image decoder. No anti-cheat can guarantee that a player does
not use a separate device. Do not publish or enable ranked in production
merely because CI is green. The user has postponed deployment.
