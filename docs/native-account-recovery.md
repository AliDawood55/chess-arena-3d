# Native registration and account recovery (loopback tests only)

These exact POST routes extend /api/v1/mobile/auth. The test gate and existing native-only boundary remain in place. All JSON requests reject cookies, browser origins and query strings. Unauthenticated actions also reject Authorization headers.

| Path | JSON body | Authorization | Success |
|---|---|---|---|
| /register | username, email, password | none | 201, user + native credential family |
| /email/request | {} | current ma_ bearer | 202, accepted |
| /email/confirm | token | current ma_ bearer | 200, public account profile |
| /password/change | currentPassword, newPassword | current ma_ bearer | 204, explicit sign-in required |
| /password/reset/request | email | none | 202, accepted |
| /password/reset/confirm | token, newPassword | none | 204, explicit sign-in required |

Registration creates the user and native credential family in the same transaction; no web session is minted. Password changes and recovery revoke all web and native sessions and challenges atomically. Native password change intentionally returns no replacement token; clear the native vault and require explicit login after success. On ambiguous outcomes do not blindly replay credential mutations. The web password-change response and cookie behavior remain unchanged.

The current email delivery adapter is local-only, requires an owner-only directory outside the repository and NODE_ENV=test/development, and does not expose tokens in HTTP responses. Verification and reset fragments use the configured app origin, not untrusted request headers. Real email delivery, verified app/universal links, domain ownership, account deletion and production enablement remain separate gates.

Tests use disposable accounts and a private test mailbox, assert no web cookie is issued, verify hashed single-use challenges and cross-replica recovery, and ensure old credentials are revoked. No real email or deployment is performed.
