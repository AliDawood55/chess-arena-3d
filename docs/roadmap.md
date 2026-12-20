# Delivery roadmap

| Milestone | Scope | Acceptance criteria |
| --- | --- | --- |
| 0: Foundation | Public repository, CI, local 3D, legal moves, local bot | Install, tests and build pass; legal board interactions work on desktop and mobile browsers; camera and promotion usable. Chromium and unit checks passed; manual mobile validation remains. |
| 1: Accounts | NestJS, Postgres, migrations, auth, profile | Register/login/logout, verify email, secure session expiry, access-control tests. |
| 2: Online friends | Server authority, clocks, Socket.IO rooms, private invites | Two devices complete a game; WhatsApp share and join; reconnect recovers state; duplicate moves rejected/deduped; expired invitation rejected. |
| 3: AI and matchmaking | Stockfish integration, bot difficulty, public queue | Bot plays legally, resource-limited, no stale results; match players; rated/casual separation. |
| 4: Progression | Elo, leaderboard, XP, achievements, cosmetics | Atomic score settlement, repeat request cannot double-award; bot/local matches excluded from rated leaderboard. |
| 5: Art and UX | Blender-designed assets, animation, audio, accessibility, localization | GLB assets with provenance, consistent scale; performance budget verified; keyboard/2D fallback; Arabic and English. |
| 6: Release | CI/CD, TLS, monitoring, backups, abuse reporting and privacy | Staging E2E tests, load tests, recovery test, no unresolved high-risk security issues. |

## Git workflow
Keep main stable; enable branch protection once CI is verified. Use small feature branches, pull requests, tests and squash or merge based on team policy. Track work as issues. The initial prototype was merged after lockfile, unit, build and Chromium validation. Continue to require green CI before merging changes. Avoid separate microservices until measured need.
