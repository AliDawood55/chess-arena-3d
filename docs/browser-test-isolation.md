# Browser integration suite isolation

The API enforces a real 20-attempt registration/login budget per IP
over a 15-minute window, including in local/test mode. A full browser run
with all specs sharing one process exhausted this budget: the timed
match tests received HTTP 429 at registration, while the other 51 tests
passed. This was reproduced on both final-candidate CI runs.

The default `npm run test:browser` now starts two disjoint Playwright
runs, each with its own Playwright-managed API and web server:

- Core: all browser specs except online-play, ranked-matchmaking and
  timed-match.
- Online: exactly those three specs, including real account creation,
  matching, photos, ranked results and automatic/manual clocks.

Both groups are required; a failed group yields a nonzero exit status.
Their Playwright output directories are separate, so the second run
does not erase the first run's artifacts. Named screenshots remain at
their existing paths under test-results. No production rate limit,
session policy, test assertion, or game implementation is weakened.

Explicit arguments to `npm run test:browser -- ...` are forwarded to a
single Playwright invocation for focused debugging (for example
`npm run test:browser -- timed-match.spec.js`). Direct Playwright can
also list each disjoint group with ARENA_BROWSER_SUITE=core or online.
This isolates the local in-memory limiter in normal browser CI; it is
not a reset/bypass of production shared database rate budgets. The API
and distributed suites continue testing those independent protections.

The exact-head combined CI must finish successfully before merge.
