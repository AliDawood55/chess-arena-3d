# Product branch verification

Local execution used a disposable PostgreSQL 18 database, isolated API and web ports, Blender 5.2.5 and hardware Chrome via Playwright. The live account database was excluded from migration and test writes. No suite was skipped. Explicit simulations and unexecuted paths are listed below.

| Gate | Observed result |
| --- | --- |
| npm run check | TypeScript, JavaScript syntax, unique control IDs and label/ARIA references passed |
| npm run art:validate | 14 GLBs, grounded matching dimensions and 8,004 castling position checks passed |
| npm test | 7 chess and 7 motion tests passed |
| npm run build | Web and API passed, deferred board chunk warning |
| npm run db:migrate | Migrations including 004 applied on isolated PostgreSQL |
| npm run test:api | 14 passed including accounts, production settings, simultaneous claims, invitation expiry, authorized polling, progression and AI boundary |
| npm run test:browser | 13 passed, one worker, real art required for the royal path |
| npm audit | Zero reported advisories at check time |
| docker compose config --quiet | Configuration parsed. Container startup was not exercised locally. |

## Reproduce

Use disposable credentials and a new database with no player data. Point DATABASE_URL at it for both the migration and all test processes. Set APP_ORIGIN to http://127.0.0.1:5173 and leave the default test ports free. Set CI_ROYAL_REQUIRED=1. For the configured engine path supply STOCKFISH_PATH to a trusted executable. Back up any existing generated files first.

    npm ci
    npm run art:generate
    npm run check
    npm run art:validate
    npm test
    npm run build
    npm run db:migrate
    npm run test:api
    npx playwright install chromium
    npm run test:browser
    npm audit
    docker compose config --quiet

The local run used separate ports 5188 and 3018 and Chrome. The workflow uses its own PostgreSQL 17 service, Blender, native Stockfish and Playwright Chromium. Check the exact commit in Actions before merging.

## What was exercised

- Browser flows covered account registration, reload, login, logout, profile, real progression, leaderboard, dashboard navigation, preferences, keyboard selection and legal moves, touch framing, AI replies, two private seats, reconnect and resignation. A real board test required the GLBs and played e2 to e4.
- A delayed synthetic AI failure exercises cancellation. Missing-manifest fixtures cover fallback and reduced motion. The local native engine was absent, so only its unavailable branch ran locally. Ranked settlement uses trusted database fixtures. There is no live ranked matchmaker.
- Blender inspection compared matched meshes, placement and relative heights. The browser motion study sampled 66,004 positions across both colors and sides of castling with no observed king/rook intersection. The repeatable art gate separately checks 2,001 bounding-box samples per path. These are sampled checks.
- Production preview exercised keyboard e4 and observed five oscillator starts per run. The sound check did not assess listening quality. Layout emulation, keyboard and static reference checks do not establish WCAG AA conformance. Physical mobile, screen reader, full contrast audit, distributed load, production TLS and recovery exercises are pending.

## Local evidence

The test-results directory is ignored and can be replaced by another Playwright run. Local captures include dashboard-desktop.png, dashboard-mobile.png, product-auth.png, royal-preview.png, royal-after-move.png, black-side.png, royal-touch.png, product-motion.png, product-castling.png and staunton-studio.png. The workflow uploads a subset with the generated scene in royal-arena-preview. See [performance](performance-report.md) and [security](security-audit.md).
