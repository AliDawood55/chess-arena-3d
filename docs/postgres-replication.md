# PostgreSQL physical replication and fenced failover drill

This is an isolated, executable disaster-recovery experiment. It is **not** a deployed high-availability cluster, automatic failover controller, or change to the user's existing Compose stack. It adds no runtime dependency, application write route, or database migration. The existing logical backup/recovery work remains separately necessary.

## Experiment

The dedicated CI job creates a unique Docker bridge and two fresh PostgreSQL 17 containers from the same image. Both have ephemeral loopback-only host ports, independent anonymous data volumes, bounded CPU/memory, no host directory mounts and no restart policy. It generates random disposable SCRAM credentials and a separate replication login. The script accepts no existing database address, container identifier or volume as an input; it requires the explicit disposable CI guard.

1. Create a physical standby using pg_basebackup with streamed WAL and recovery configuration. Verify the same system identifier, read-only recovery mode and WAL streaming.
2. Require FIRST 1 (arena_standby) and synchronous_commit=remote_apply on the primary. Confirm the standby is synchronous and streaming before applying migrations and creating test data. Remote apply trades write latency and availability for acknowledgement of replayed commits; losing the only synchronous standby can stall writes.
3. Through normal authenticated APIs on independent Node processes, create actual users, a completed 18-ply game earning cosmetic XP, an active timed manual-handoff game, and a revoked session. Validate committed version notifications. Verify the standby replayed the primary flush LSN and compare row fingerprints across the 21 small fixture tables, including sessions, games, moves, rewards, presence and migration records.
4. Kill only the exact primary container created by the drill. Verify it is stopped with restart policy disabled, verify the old API is live but not ready, and stop the old APIs. Promote the standby explicitly with pg_promote. Never allow the old primary back as a writer. Compare the promoted database with the acknowledged fixture state.
5. Launch replacement APIs pointing at the promoted database. Reuse legitimate session cookies, reject the revoked session, resume the pending manual clock handoff, repeat an acknowledged move ID without duplicating history, make further legal moves and settle the result. Confirm the previously awarded XP remains unchanged and new committed SSE hints arrive. Assert the old primary is still fenced. Delete only the fresh drill containers and their anonymous volumes, then the unique network.

The promoted node is intentionally started with no synchronous standby requirement: after promotion it has zero remaining standbys. This is a degraded single-primary state, not continued redundant durability. The drill logs aggregate REPLICATION_SMOKE evidence including explicit promotion and API-restart recovery timings, not raw identities, secrets, fingerprints or game positions.

## What this does not establish

- The two databases share a single CI host. There is no cross-host or storage fault-domain redundancy.
- The fixture is quiescent immediately before the hard stop, with all tested transactions acknowledged and replay verified. No claim is made about all ambiguous in-flight transactions, partitions, simultaneous crashes or arbitrary RPO/RTO. A timed-out HTTP write can have committed; preserve idempotency and reconcile authoritative state rather than blindly retry mutations.
- The stopped container is deliberately fenced in this controlled experiment. Real automatic failover requires an independent, tested leader/fencing mechanism, quorum or managed HA service, and network partition drills. Two live writable primaries must never be permitted. Do not restart a failed former primary as a writer.
- This is a physical replication drill, not encrypted off-host backups, WAL archiving/PITR, automatic standby rebuild or disaster recovery from corrupted data. Replication propagates accidental writes/deletes as well as valid ones.
- No public production configuration or read-routing is introduced. All game, session, clock and reward operations remain on the single currently designated writer. Never authorize from stale read replicas.
- The drill uses trusted same-host bridge traffic and temporary credentials, not production TLS. Production requires appropriate roles, TLS/authentication, restricted networks, managed secrets, monitoring of WAL retention and replica lag, independent storage, validated backups, and failover/fencing/rejoin automation.

## Run and interpret

The new GitHub Actions workflow uses a fresh runner and a matching PostgreSQL 17 image. Do not run the destructive drill on a host serving real players. It deliberately stops its own fixture primary. Treat its reported promotion/recovery times as one CI sample; test repeated failures and sustained realistic workload before specifying an SLO. Retain existing API, browser, distributed and recovery gates on the integrated revision.

References: PostgreSQL 17 documentation for pg_basebackup, log-shipping standby servers, synchronous replication and pg_promote:
https://www.postgresql.org/docs/17/app-pgbasebackup.html
https://www.postgresql.org/docs/17/warm-standby.html
https://www.postgresql.org/docs/17/runtime-config-wal.html
https://www.postgresql.org/docs/17/functions-admin.html

With schema 017, the drill also issues and rotates an internal mobile session before the fenced failover, fingerprints both native tables, then authenticates and rotates on the promoted writer. Reusing the old refresh proof must revoke the family on the new writer. No native HTTP endpoints are activated. No credentials or row contents are printed.
