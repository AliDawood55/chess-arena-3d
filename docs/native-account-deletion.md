# Account erasure — isolated native test contract

POST /api/v1/mobile/auth/delete-account
Authorization: Bearer ma_...
JSON: {"currentPassword":"...","confirm":"DELETE"}
Success: 204, no token or cookie. Enabled only by the explicit NODE_ENV=test loopback startup option. The ordinary web/production startup does not expose this operation.

The server identifies the account only by the current access proof. Shared Argon2id admission and account/IP limits plus a deletion-specific budget apply. The current password hash and live session are rechecked under lock. Game termination, settlement, session revocation and erasure share one transaction.

Proposed test policy:
- Cancel waiting games; finalize active games using authoritative clock expiry first, otherwise normal resignation. Preserve opponents' results and ranked settlement.
- Remove web/native sessions and refresh history, account challenges, own queue tickets, affected invitation capabilities and presence, own ratings/rewards/cosmetic XP/achievements/signals, and reports involving the account (audit rows cascade).
- Keep an opaque participant reference for opponents' completed game/move history and earned progression. Replace original email, username and password hash; clear avatar, verification, restrictions, original creation date and board choice. Display Deleted player. This is pseudonymized retained history, not a guarantee of full anonymity.
- Deleted identity cannot authenticate, reset credentials, reserve a seat or report players. Old email/username may be registered anew as an independent account with no recovered history. Reserve the internal placeholder format.
- Lock games in ID order, recheck for newly created games after acquiring the account lock. Concurrent password changes, revoked access or lock conflicts roll back; never blindly replay destructive requests.
- Budget digests expire through maintenance. This transaction does not remove old backups, mailbox files, external logs/exports or device caches. Before production, review retention and backup expiration or deletion replay on restore, moderation evidence retention, privacy disclosures, real mail delivery, device UI and native vault cleanup. Do not claim complete legal erasure or store compliance.

Regression tests cover mixed credentials, password/confirmation checks, injected rollback, multiple replicas, private/ranked games, opponent progression, own record cleanup, old credential rejection, re-registration and disabled ordinary startup. Migration 019 updates schema/backup/failover verifiers. No live account has been deleted.
