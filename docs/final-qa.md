# Final QA — release gates and findings

Baseline main: d73448213c148db9d8a9a91ee6dc6f7e1eed5237. Eight main push workflows passed (including the 100-player tournament pressure profile). Seven previous phases were merged. This is a scoped first security pass, not a completed security audit or production readiness declaration.

## Finding QA-01 — High: web game session revocation race

Web game HTTP controllers previously looked up the user before acquiring game locks. Unlike native game transactions, they did not validate the web cookie session again at commit. An admitted request could continue after session revocation while waiting for a game row. Web fair-play reports had the same gap. Fix: carry the web token only within the server call, hash and lock the matching unexpired session as the last authorization step, recheck time after lock acquisition, and roll back on revocation. Presence mutations associated with a web snapshot now share the transaction and guard. Duplicate same-name cookies are rejected on game/report/stream endpoints. Native proofs and internal workers keep existing behavior.

A real HTTP/PostgreSQL regression uses a second DB connection to hold the game row lock, observes the blocked request in pg_stat_activity, revokes the session, releases the lock, and checks rollback, unchanged version/FEN/moves and subsequent legitimate play. Results must be confirmed by CI.

## Performance validation

The existing pressure workflow runs both 100 and 1000 synthetic-player profiles on the dedicated QA branch; elsewhere it retains the existing 100-player default and manual dispatch options. Each job uses its own disposable PostgreSQL service. The extended profile is 100 tournament participants plus 900 private match players in 500 rooms; the driver is bounded to 120 concurrent requests. Do not infer production capacity or actual latency before observing the workflow reports.

## Remaining release gates

Full authorization review (including other services and mobile), dependency audit, full tournament lifecycle and exception adjudication, calibrated fair-play analysis, fresh/upgrade recovery, real-device acceptance, production configuration review, and measured sustained load. Native and tournament production gates remain closed. No deployment or automatic sanctions.
