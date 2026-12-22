# Native game authorization: loopback test integration

The optional native access proof is supplied only by the isolated native handler.
HTTP admission validates the opaque ma_ bearer, rejects cookies/browser origins
and query parameters, and applies shared IP/user limits. Existing web handlers
keep their existing signatures and cookie policy.

Enabled only through the existing explicit NODE_ENV=test loopback startup option:
- POST /api/v1/mobile/games (private match creation)
- POST /api/v1/mobile/invitations/redeem
- GET /api/v1/mobile/games/:id (versioned snapshot)
- POST /api/v1/mobile/games/:id/moves
- POST /api/v1/mobile/games/:id/clock/press
- POST /api/v1/mobile/games/:id/resign

Game logic and membership checks are shared with the web API. All SQL work in
each transaction precedes the final native session guard. The guard obtains a
shared session lock, verifies all expiry boundaries, and immediately commits.
No game/user/rating locks are acquired after the guard. If rotation or
revocation has already committed, game changes roll back, including moves,
clock/settlement and transactional notifications. If the guard wins, rotation
or revocation waits until the authorized transaction completes. This avoids
introducing a session -> user lock dependency into game settlement. Existing
game/user lock ordering remains unchanged; full concurrency and failover tests
are still required. Native presence is intentionally returned as unknown
(opponentPresent:null) until it can be authorized transactionally.

The integration test exercises private creation/redemption, unauthorized
membership, wrong turn, invalid token type, rollback after rotation, valid
move, replay idempotency, resignation and web compatibility. It is not a
physical-device or production verification.

Native matchmaking still needs stable family identity, durable ticket
migration and session checks, including expiry/revocation/rotation. List/open
games, player metadata, invite preview, profile and presence remain separate
tasks. Native browser fetch/CORS, verified deep links and production routes
remain disabled. PR #71 contains an alternative older auth experiment; do not
merge both implementations. This branch uses native-networking-only auth and
keeps raw refresh responses out of JS; coordinate a reviewed bridge contract
with mobile/ owners before device integration.


## Native fair-play reporting

POST /api/v1/mobile/games/:id/report is available only in the existing
explicit loopback test handler. Requires a current ma_ access proof and
the same one-field reason object as the web route. Returns 202 with
{accepted:true}, including a duplicate of a previously accepted report.
The target is derived from the authenticated player's completed match,
not any supplied account ID. Shared 30-day eligibility, five reports per
24 hours, idempotency and private moderation rules remain unchanged.
No automatic restriction or rating change follows a report.

The shared reporting service locks the game before user rows (ordered
by ID), and the native session guard executes immediately before commit,
including the duplicate branch. Invalidated access cannot insert or
confirm a report. The API regression uses two replicas, reciprocal
reports, a rotated access proof, wrong credentials, mixed cookies,
the shared quota and actual PostgreSQL rows. No production route or
native bridge is enabled by this change.
