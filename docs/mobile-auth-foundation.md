# Phase 3 internal foundation — native session and realtime contracts

This is a draft preparatory change from main 2bdc7c8. PWA PR #68 and
transport PR #69 remain independent. Codex owns mobile/** exclusively.
No native routes, CORS exemptions, native provider registration, native
transport selection or deployment are enabled by this branch. Existing
web routes still use cookie authentication and the exact same HTTP
boundary. The owner must accept the earlier device-test gates.

## Native credentials (implemented internal service)
- Migration 017 creates separate mobile_sessions and mobile_refresh_tokens.
  Both access and refresh secrets use 32 random bytes and explicit ma_
  or mr_ prefixes; PostgreSQL stores SHA-256 digests only. They are not
  accepted by the existing cookie parser or Accounts.me.
- MobileSessions.login uses the same verified Argon2id password proof,
  identity rate budget and per-process hash cap as web login, with the
  same stale-credential check and user row lock. No web token is minted.
- Access validity 5 minutes; refresh idle lifetime 24 hours; absolute
  family lifetime 7 days. These are proposed test defaults, not an
  owner-approved permanent policy. Maximum five live mobile families per
  account and 2048 rotations per family. Expired families are removed on
  admission and by bounded maintenance.
- Rotation updates access digest and expires old access immediately.
  It marks the old refresh digest used, inserts a new current digest,
  then returns new proofs only after commit. Reuse of any consumed proof
  revokes that family (commit before returning 401). Concurrent duplicate
  refresh: one receives tokens, the replay revokes the family; neither
  can continue using that family's credentials. Client must serialize
  refresh and reauthenticate on ambiguous refresh result, never replay
  the old credential. An unrelated device family and web sessions survive
  replay. A unique partial index enforces one current refresh proof.
- Password change, reset and logout-all delete both types of sessions
  under the existing user lock. Explicit revoke deletes the selected
  mobile family. Account deletion cascades native credential history.
  This does not implement a user-facing account deletion endpoint.
- authenticate returns only sessionId and userId. It is not yet sufficient
  to authorize game mutations: future native routes need same-transaction
  membership/session validation, not a trusted caller-supplied identity.

## Native SSE (implemented unselected adapter)
native-event-stream.js is a bounded streaming parser and Fetch adapter
for the proposed /api/v1/mobile/games/:id/events endpoint, which does
not exist yet. It accepts only a build-selected exact HTTPS origin,
valid UUID and ma_ proof. Uses Authorization: Bearer, omit credentials,
no redirects, no cache, no token URL, no automatic reconnection. Ready
and changed(version) only; rejects malformed or oversized frames,
incomplete data, out-of-order events, invalid UTF-8 and invalid versions.
Handles split UTF-8/CRLF, heartbeat comments, explicit close, handshake/
idle/maximum lifetime bounds. It does not authorize or apply moves.
Token refresh/reconnect/snapshot integration belongs to the next phase.
Streaming behavior on real WKWebView and Android WebView is unverified.

## Remaining integration gate
Implement reviewed distinct native auth routes and route/method policy,
native-only exact origin/CORS preflight and shared IP/account/refresh
budgets. Do not add a generic origin allowlist to existing web routes.
No cookie fallback on native routes and no bearer fallback on web routes.
Use current security admission, body limits, versioned writes and SSE
membership checks. Factor shared game service authorization safely;
do not fabricate a web cookie or duplicate chess rules.
Review Codex's bundled-only credential vault interface. Only refresh
proof belongs in platform-protected storage; access proof in memory.
Single in-flight refresh; clear credentials on terminal auth failure;
server-side revocation on logout; no URL tokens or logs. Staging remote
debug remains original cookie web application. No release build until
mobile auth, lifecycle, bridge/origin and device tests pass.
Stockfish licensing, app deletion workflow, approved privacy/retention
policy, store signing and physical device review are separate blockers.

## Verification
Real PostgreSQL tests use independent app/service pools and test-only
accounts: hashed proofs, expiry, one current credential, concurrent
rotation/replay, account-wide revocation, independent family limits,
and negative web/foreign-origin HTTP requests (no native endpoint).
Backup/isolated restore and fenced failover fixtures include native
families and consumed refresh digests. The promoted writer verifies
rotation and replay revocation. Maintenance removes expired families.
Native stream unit tests cover bounded parsing, header-only proof,
abort, error and no retries. All existing workflows remain mandatory.
Run db:migrate before startup on this branch. Older backups require
matching verifier. No changes to production configuration or policies.
