# Gateway and dependency stability follow-up

Baseline main: 6ca2c370. No production deployment or data migration.

## Observed failures
- Main's isolated gateway smoke (run 51018371287) reported HTTP 502,
  no live upstreams, on the SSE reconnect after stopping an API.
  Docker reported both other APIs healthy and authenticated snapshots had
  recovered. The same symptom appears in some Actions-only bot PRs.
  A stale DNS/upstream address was observed; this is not proof that all
  failures share one root cause or that any real deployment was affected.
- The separate NestJS 11 -> 12 bot updates mixed framework majors.
  Core's API run reported ERR_MODULE_NOT_FOUND for common/internal;
  the common-only update produced unexpected 500 responses.
- Argon2 0.45.3 tightened the hash option type to 0 | 1 | 2.
  The existing mutable options object widened the type to number,
  failing the TypeScript check. Do not cast away the library type.
- An independent upload-artifact PR run exposed a queued dialog close
  event / keyboard focus regression in the 3D Arabic browser test.

## Changes
Shorten dynamic DNS refresh and passive failure interval; bound upstream
retry time. Preserve intentional API 503 overload responses and their
Retry-After instead of treating them as failed peers. Keep request and
connection limits and never enable non-idempotent POST replay. The
browser already falls back to authoritative polling and reconnects SSE.

The gateway test now stops the actual API serving a live event stream,
checks that it disconnects, requires authenticated state from both
surviving replicas, and verifies a new stream and a subsequent committed
resignation notification. Only transient read-only handshake failures
are retried within a shared 15-second deadline after the stop/disconnect
check. Record observed recovery duration and retries; never claim zero
downtime from this test. No relaxation of auth or message assertions.

Group NestJS version and security updates separately. Defer Node runtime
and Node type major updates so CI, Docker and typings move together.
Allow routine compatible updates, reduce simultaneous version-update PR
limits and retain the independent weekly npm audit and security tests.
If a security advisory requires a major upgrade, review it promptly in
a dedicated tested migration; do not rely on bot version proposals alone.
The policy takes effect after merge to the default branch. Existing bot
PRs may need reconciliation; do not merge the separate NestJS 12 or
Node 26 proposals merely because one check passed.

Bring in the exact Argon2 0.45.3 manifest and lockfile from #57; use a
literal, type-safe hash options object without changing the algorithm,
costs, session policy or stored format. The synthetic prior-policy PHC
fixture independently verifies correct and incorrect passwords, actual
login, rotation, and old-session revocation. Existing registration,
password reset and concurrent rotation tests remain mandatory.

Protect deliberate focus changes from a late dialog close callback;
the browser regression recreates that ordering and keeps the original
Arabic keyboard move and physical-clock assertions.

## Validation gate
Do not merge until exact-head CI, npm audit, password compatibility,
all existing browser cases and the real three-replica gateway smoke
pass. Node remains 22, NestJS remains 11, NGINX remains 1.28 in this
patch. No production rollout, feature disable, or automatic bot merge.
