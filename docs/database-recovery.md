# PostgreSQL backup and recovery (local distributed staging)

The API is horizontally scaled, but the database is still one authoritative PostgreSQL primary. This increment provides a logical backup and a non-destructive restore drill. It is not automatic database failover, synchronous replication, WAL archiving, or point-in-time recovery.

## Create a backup on Windows

From the repository directory with the distributed stack running and Docker Desktop available:

    node apps/api/scripts/backup-distributed.mjs backup "$HOME\arena-backups"

The tool finds exactly one running postgres service of compose.distributed.yaml, checks PostgreSQL major version 17, and streams a consistent custom-format pg_dump over Docker without text redirection. It creates a new uniquely named directory outside the repo and records archive bytes, SHA-256, server version, and start/end time in manifest.json. The manifest is written after pg_dump succeeds. Existing backups are never overwritten. Do not run migrations or schema DDL during backup. Running games can continue: pg_dump uses a consistent database snapshot.

## Verify recovery

Use the exact directory printed by the backup command:

    node apps/api/scripts/backup-distributed.mjs verify "$HOME\arena-backups\<printed-directory-name>"

The verifier checks the checksum and archive header before restoring to a fresh disposable postgres:17 container with no network, no published ports, no bind mounts and a new anonymous data volume. It checks successful transactional restore, the expected 21 application and migration tables, migrations 016 and 017, the unique current-refresh index, the valid clock deadline index, the game notification trigger and validated constraints, then removes only its newly created container and anonymous volume. It does not use your DATABASE_URL or modify your source database. It requires the existing local postgres:17 image and enough free disk/memory. A failed cleanup is an error; inspect the specifically named arena-restore container rather than deleting other volumes.

The backup command alone is not a verified restore. CI additionally creates real legal games through the API, including an active manual-clock handoff and a completed 18-ply match earning cosmetic XP. It compares the application tables and row fingerprints after isolated recovery, checks a restored uniqueness constraint, rejects a deliberately corrupted backup and verifies the source remains unchanged. It emits RECOVERY_SMOKE with sizes and durations, never raw rows or credentials. CI uses disposable fixtures and does not upload backups as artifacts.

## Protect the files

A dump contains personal account data, password hashes, session and mobile access/refresh digests, invitation digests, and game history. Keep it outside Git and any web root, restrict filesystem access, encrypt at rest, and retain encrypted independent off-host copies. POSIX file modes are restrictive; on Windows explicitly review directory ACLs and disk encryption. SHA-256 detects corruption, not authenticity if an attacker can replace both files. Verify only trusted archives. Do not email or publicly upload them. The archive deliberately omits ownership and grants; production recovery also needs roles, privileges, infrastructure configuration, key management and a tested security review. Restore drills must not reuse live session tokens in a publicly reachable service.

## Next steps

Choose retention and recovery objectives, schedule backup and verification, monitor age and free disk, add encrypted off-host storage and WAL/PITR, then test primary/standby promotion and fencing. Backup timing is not a guarantee of recovery point or recovery time. The current tools are scoped to local PostgreSQL 17 staging and assume migration 017 is applied. Use the matching verifier for older or newer schema releases. For production cutover, preserve the incident database, restore to a separate secured instance, reconcile newer writes, coordinate session revocation and clocks, and use an operator-approved cutover plan. Never run docker compose down -v on the user's persistent database.

Migration 017 stores native session families and used refresh-token digests. The recovery drill issues and rotates an internal native fixture, then verifies both tables and consumed-proof history. Restoring a previous backup can resurrect revoked credentials; keep the restored service isolated and revoke web and native sessions before an operator-approved cutover. The verifier is release-specific; older backups need their matching verifier or a separately reviewed migration rehearsal.
