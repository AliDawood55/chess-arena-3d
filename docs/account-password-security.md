# Account password rotation and session race hardening

Backend-only increment stacked on the private metrics foundation (#33). No migration, new dependency, public deployment, or frontend changes.

## API contract

POST /api/v1/auth/password/change

Requires an authenticated, unexpired HttpOnly session, exact configured Origin, application/json and the existing request-size/admission protections. Body accepts exactly two properties: currentPassword and newPassword. Both use the existing password length/byte rules; the new password must differ. The account identity comes exclusively from the session, never from an ID in the body.

- 200: the ordinary private profile and a newly rotated session cookie with the existing Secure (production), HttpOnly and SameSite=Lax policy.
- 400: malformed input, unsupported fields, invalid length or unchanged password.
- 401: invalid current credential, expired/revoked session or competing credential change.
- 403: incorrect Origin.
- 429: existing IP/Argon2 limits or the additional shared five authenticated password-change attempts per account per 15 minutes. Valid and invalid attempts count; another session/replica does not bypass the budget. No unauthenticated account-wide lockout is introduced.
- 503: unavailable budget/database path. Fail closed rather than skip throttling.

The previous password is verified with Argon2id; the new password is hashed with the existing parameters. The raw credentials are not stored, sent to telemetry or returned. The response has the existing no-store policy. The five-attempt budget uses the existing PostgreSQL hashed request-bucket table and maintenance. There is no new recovery token or email delivery in this increment.

## Transaction ordering and races

Login first verifies the observed password hash outside the transaction, then locks the user row and compares the current hash and email before issuing a session. This closes the race in which a previously verified old password could otherwise issue a new session after rotation. Password change performs both expensive Argon2 operations outside the lock, then locks the user row and revalidates the observed hash and requesting session (including database-clock expiry) under a session row lock. It replaces the password, deletes all prior sessions and issues one fresh session in the same transaction. A rollback cannot leave a partially changed password/session set. Competing changes using the same old credential cannot both succeed.

Account-wide logout now locks the user row and revalidates the requesting session before revoking sessions. Login, password change and logout-all are serialized at the account row. A valid login ordered after logout-all may establish a new session; logout-all is not a permanent account lock. Requests already admitted before a session is revoked may still finish (including previously authorized game actions); this is not cancellation of in-flight work. The existing SSE stream rechecks the session on each notification and heartbeat, so a revoked session cannot authorize subsequent hints. No game, verification, reward or clock state is changed.

## Verification and limits

Integration tests use real APIs and PostgreSQL, multiple application instances, an existing authenticated SSE stream, a deterministic blocked stale login, simultaneous password changes, invalid Origin, invalid inputs, incorrect current password and a shared attempt budget. Only disposable accounts are used. No real email or secret is sent. The frontend password-change dialog and its Arabic/English translations can be integrated later, independently of ongoing replay work. Email verification, forgotten-password recovery with a trustworthy delivery channel, breached-password checks, MFA, credential-stuffing mitigation, session/device management UX and full production security review remain separate work. This branch does not assert that production account security is complete.
