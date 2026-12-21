# Deployment and recovery checklist

This branch has been exercised locally. No public deployment was performed.

## Build and release

1. Pin a supported Node 22 runtime at 22.12 or newer, install with npm ci and use a separate Blender process with NumPy. Run npm run art:generate, npm run art:validate, npm run check, npm test and npm run build. Run the [isolated integration gates](testing-report.md) and check the exact GitHub Actions revision. Keep the previous static build, API, manifest and models together.
2. Use a managed secret store for DATABASE_URL. Use private networking and authenticated encrypted connections with certificate verification. Separate schema migration and restricted runtime roles. Development Compose is local PostgreSQL 17 with development credentials. Never expose that service publicly.
3. Take a verified backup, test point-in-time recovery in isolation and agree on maximum data loss and recovery time. Run npm run db:migrate against the intended database under change control. Migration 004 adds the request budget table and two indexes without deleting game records. Plan a window for index locks. Confirm migration state separately from readiness.
4. Start node apps/api/dist/main.js with explicit NODE_ENV=production, APP_ORIGIN set to the exact public HTTPS origin without a trailing slash, API_HOST and PORT on a restricted interface. Missing NODE_ENV selects development. Fail release validation if settings are absent. Serve apps/web/dist with a static HTTPS host, proxy /api/v1 on the same origin and redirect HTTP to HTTPS. Keep development and preview servers private.
5. Configure the static host with the response headers in apps/web/vite.config.js including CSP, referrer, MIME and permissions policy. Vite preview headers do not travel in the build. Apply HSTS at the TLS endpoint. Cache hashed files immutably and revalidate the HTML, court preview and unversioned GLBs and manifest together. Serve GLB as model/gltf-binary. Never serve .env, logs, backups or Blender sources.
6. Keep TRUST_LOOPBACK_PROXY off unless a trusted loopback reverse proxy is the only path to the app and overwrites forwarded client IP headers. Check real IP attribution. Apply edge quotas on reads, writes and connections, with body and timeout limits. Production shared write budgets require migration 004. Auth and AI also have per-process limits. Schedule bounded cleanup of expired budgets and expired sessions using a maintenance role.
7. For optional Hard engine service, install a trusted version, verify license obligations and set STOCKFISH_PATH to its absolute executable path. Isolate the process with CPU, memory, environment and network restrictions. Verify a legal response and fallback when unavailable. Local workers remain available.

## Operations and rollback

Monitor /api/v1/health for process liveness and /api/v1/ready for a sessions table read. Check budget availability independently. Monitor latency, 429 and 5xx rates, pool pressure, lock waits, engine timeouts and disk use. Limit each API pool to the database connection budget across replicas. Redact all identifying or sensitive data. Presence is best effort per process and needs shared infrastructure for multi-instance accuracy.

Before rollout, validate on staging with TLS, multiple replicas, physical devices, abuse controls, accessible navigation and restore drills. Complete account verification and recovery, retention and privacy policy, dependency monitoring and independent security review. Keep ranked creation disabled pending matchmaking, clock, anti-abuse and dispute policies.

If verification fails, stop rollout and drain affected instances. Restore the previous compatible application and matching static assets. Leave additive migration 004 in place when rolling back code. Maintain edge protections during rollback. Verify readiness, authentication, a private move and resume with designated staging accounts. For actual data loss, preserve the incident state and restore backups to a separate instance for reconciliation before any controlled cutover. Never reset a live database to run tests.

## Board rewards upgrade
Migration 005 adds a defaulted `users.selected_board_level` column and `cosmetic_xp_events` table. Apply after a verified backup and before starting the updated API. It does not rewrite or award past matches. Preserve cosmetic and ranked reward history in retention policies; deleting those events can reduce derived levels. Check the new board endpoints and verify real game completion on staging. Per-opponent/day and per-player/day caps limit farming, not identity fraud or collusion. The initial ten cosmetic designs do not enable public ranked play.

## Private clock upgrade
Migration 006 adds a preset, two balances and an active-turn timestamp. Existing rooms stay untimed. Verify database time synchronization and monotonic operational behavior across failover; large wall-clock adjustments can affect timed games. Expiry is lazy on authorized room access, not a background process. Test under network delay and reconnects before exposing timed modes to the public; ranked timing and anti-abuse infrastructure remain future work.

## Distributed staging and migration 007
See [distributed systems](distributed-systems.md) for the isolated Docker Compose stack. Apply 007_shared_presence.sql before running updated APIs. Configure per-replica pool and admission limits, explicitly trust only the actual gateway, and schedule bounded maintenance. Readiness checks presence and clock schema along with sessions. Public production still needs TLS, secrets, redundant infrastructure, independent review, a tested primary/standby strategy and realistic capacity testing. Avoid forwarding an untrusted client IP or exposing staging upstream diagnostics.
