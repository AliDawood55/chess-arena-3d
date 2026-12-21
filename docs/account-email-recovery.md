# Account email verification and password recovery — local backend

This increment is stacked on secure password rotation (#40). No frontend, actual email delivery, external provider, deployment or public mailbox route is added. Migration 012 is independent of the parallel clock-index migration 011; both must be applied to the integrated database. The base migration runner accepts ordered filenames with a gap. Readiness checks the new table, and bounded maintenance removes expired proofs.

## Local-only transport

Disabled by default. All four routes return 503 without an enabled, valid local mailbox. ARENA_LOCAL_MAIL_DIR must be an absolute path to an existing private directory outside the repo; an enabled configuration in production or an unspecified NODE_ENV is rejected. On POSIX the directory must be owned by the process and have no group/other permissions. On Windows review private ACLs yourself. The adapter writes a unique, owner-only JSON message containing the recipient, purpose, raw bearer token, expiry and canonical APP_ORIGIN fragment link. There is no HTTP mailbox reader or debug token response. No email is sent by this adapter. The local messages are sensitive; do not commit, serve, upload, log or share them. Delete expired/used message files manually; database maintenance does not delete filesystem messages.

Example PowerShell for a separate local development API (after migration and integration):

    $dir = Join-Path $HOME ("arena-mail-" + [guid]::NewGuid())
    New-Item -ItemType Directory -Path $dir | Out-Null
    # Review/restrict ACLs before enabling.
    $env:ARENA_LOCAL_MAIL_DIR = $dir
    $env:NODE_ENV = 'development'

Keep the existing DATABASE_URL and APP_ORIGIN appropriate for the intended isolated database and web port. Do not point a test at a live database. A Docker deployment needs a separately configured private mailbox accessible to the service; no Compose changes are made here. Real delivery, queue/retry policy, provider security, operational retention, delivery monitoring and a production transport with TLS remain future tasks. Do not enable a production system by weakening the local-mode guard.

## API

All endpoints are POST under /api/v1/auth, exact Origin, JSON, no-store, existing admission and shared production write budgets. New action-specific shared IP budgets apply even in local development (12 request attempts or 30 confirmation attempts per action/IP per 15 minutes). Account issuance is also bounded to three attempts per purpose per hour. The account-specific reset budget silently returns accepted, not an account-existence signal. A shared NAT or abusive requests can exhaust these limits; review policy before production.

- /email/request: authenticated session, empty JSON object. 202 {"accepted":true}; already verified accounts need no new proof. Authentication and delivery failures can be reported to the signed-in user.
- /email/confirm: authenticated session, {"token":"..."} from that account's private message. 200 with the existing private profile and emailVerified=true. A proof for a different account, purpose or email cannot verify it. Reusing an expired/consumed proof is rejected.
- /password/reset/request: {"email":"..."}. 202 {"accepted":true} whether an address exists, its account budget is exhausted or local message creation fails. Syntactically invalid input and IP/global quota exhaustion still return errors. There is no guarantee of equal timing or complete enumeration resistance, and accepted is not proof of delivery.
- /password/reset/confirm: {"token":"...","newPassword":"..."}. 204 after atomic password replacement and revocation of all sessions and outstanding account challenges. No automatic login, no change to verified_at, rating or rewards. User logs in with the new password.

Verification messages expire after 30 minutes; reset messages after 15. Each purpose has at most one active database row per account; a new successful issuance invalidates the old proof. Tokens are 256-bit cryptographic random values; only SHA-256 digests are stored in PostgreSQL. The local adapter retains the original token only in its private delivery file. Local files are not a production outbox; if a process dies after issuance but before writing the file, a later bounded request is needed. Links use fragments on the canonical configured origin, not untrusted Host; the frontend handling of these fragments and translated forms is not implemented in this branch. GET must not consume a proof.

Account row locks serialize issuance, confirmation, password rotation, reset and logout-all. The requesting session is rechecked for authenticated operations. Token consumption and verification/password/session changes are one transaction; a reset or password change revokes both purposes and old sessions. A competing reset cannot consume the same token twice. Argon2id hashing stays outside the row lock with existing concurrency limits. Old-session SSE reauthorization follows the existing behavior. Previously admitted in-flight requests may still finish. Password reset does not itself mark an unverified account verified.

## Integration

API tests create disposable users and a private temporary mailbox, inspect real delivered envelopes, check token digests/expiry, replacement/replay/cross-account/purpose rejection, generic reset responses, concurrent consumption, session and credential replacement, and rotation invalidation. No real mail is sent. Existing recovery and replication drill branches must include account_challenges when validating the integrated schema and enumerate applied migrations rather than assuming ten. Private Metrics now uses five bounded labels for password change, email request/confirmation and reset request/confirmation; neither request bodies nor query strings, email addresses, tokens or user IDs become labels. The exporter remains private. Additional regression coverage checks all four disabled endpoints and exact shared reset-request IP quota across two API instances, including independence from the confirmation quota. Do not modify the frontend branch while Codex is working. Production release remains deferred.
