# Player social experience

The web/PWA uses the authenticated player's stable UUID for all authorization and relationships. The internal unique username remains distinct from the optional Facebook display name. Facebook sign-in imports the public name and, when available, a bounded sanitized profile photo; an existing manually changed or removed photo is respected. Existing generated Facebook usernames receive a display-name backfill in migration 023. No additional Meta photo permission is requested and OAuth tokens are not stored.

One Friends screen merges game friendships and currently consented Facebook-derived connections without duplicates. The Facebook marker only denotes a verified connection from the provider, not merely that a player signed in with Facebook. The Facebook discovery cache retains its existing one-hour expiry and privacy opt-out; accepting an in-game friendship creates an independent persistent relationship. Players can open an opponent's profile in a match or its result screen, and request, accept, decline or remove a friendship. Public player cards are scoped to a shared game or existing relationship and expose no email, provider subject, or authentication data.

## Durable queue

PostgreSQL stores the canonical friendship pair and notification job in the same transaction. Sorted user locks, unique pair constraints, authenticated sessions and per-user rate limits protect concurrent operations. Each API replica runs a bounded notification worker using FOR UPDATE SKIP LOCKED; deleting a claimed job and inserting the uniquely keyed notification commit atomically. A rollback leaves the job available for retry. Browser polling refreshes the friend list and pending indicators while the page is visible; notifications expire after 30 days. Account erasure removes friendships and queued/delivered events. The queue is for social notifications; existing matchmaking remains independent.

This is a web/PWA implementation using the existing shared PostgreSQL and NestJS architecture. No external broker, private chat, production-scale load certification, or new native mobile release is included. Public Facebook friend discovery still depends on Meta permission and app approval. Migrations 022 and 023 must be applied before startup.

## Regression tests

`apps/api/test/player-friends.test.mjs` tests authenticated isolation, duplicate requests, accept/decline/remove, notification delivery and consent. `apps/api/test/facebook-photo.test.mjs` uses provider fixtures to test automatic profile import, image validation and manual removal. `tests/browser/player-friends.spec.js` exercises a real two-account web friendship flow; existing private-game tests remain unchanged.

## Worker hardening and release verification

Friend discovery and profile image requests run concurrently within the bounded OAuth exchange. If the initial picture edge is unavailable, the server retries the verified app-scoped picture edge with the same user token. A missing or silhouette image never prevents sign-in. Development logs contain only fixed import outcomes, never account identifiers, URLs or secrets.

Workers catch up with at most five 100-job batches per tick and a bounded expiry cleanup. Private Prometheus metrics expose per-replica delivery counts, failures, and last-success timestamps. A disposable-schema integration test forces a failed database insert, verifies rollback preserves the job, and verifies two independent API instances deliver a 1,000-job synthetic backlog without duplication or loss. This measures database delivery, not internet traffic, concurrent player capacity, or production readiness.
