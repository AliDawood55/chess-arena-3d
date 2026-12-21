# Fair play and abuse control — pre-release

The server already owns move legality, clocks, scores, session admission,
rating settlement and the atomic shared queue. This increment adds private
review workflows without asserting that a strong move is proof of cheating.

- A finished match participant may POST /api/v1/games/:id/report with
  reason: engine_assistance, rating_manipulation, or other_fair_play.
  Only a real opponent in a completed match from the past 30 days may
  be reported. No client-supplied subject, free text, or public report
  list. Five new reports per rolling 24 hours/account, one per match;
  duplicate retries return the same generic 202. The quota is serialized
  on the reporter's database row across replicas.
- A ranked account cannot use the server's own Stockfish move endpoint
  while a ranked game is active (checked before and after engine work).
  Existing frontend analysis safeguards are not a complete anti-cheat:
  a separate account, offline WASM or external engine cannot be ruled out.
- A ranked resignation/timeout with at most four plies records a private
  early-loss review signal. Legitimate disconnects and mistakes can
  trigger it. No signal or report automatically changes Elo or sanctions
  a player. Existing opponent cooldown and reward hold remain.
- Migration 016 adds private reports, signals, review audit and temporary
  ranked restrictions. A restricted account can still play casual and
  finish existing matches; it cannot enter new ranked games or appear
  on the ranked leaderboard until restriction expiry or explicit clear.
  No historical rating is modified by review.

## Operator-only review
Build the API, use a trusted restricted database role, and invoke
node apps/api/scripts/fair-play-review.mjs list
or inspect REPORT_ID. Inspect returns bounded stored moves/timestamps,
recent signals and audit, not credentials or email. For an explicit
human decision, invoke review, dismiss, restrict or clear with REPORT_ID,
OPERATOR, a meaningful quoted justification, and (restrict only) DAYS
1–30. This records the decision and restriction in one transaction.
Operator identity is an asserted label from the private trusted host,
not an HTTP authentication system. Secure access, least-privilege DB
role, review policy, evidence retention and appeal procedures must be
set before production. No automated ban or claim of engine detection.
The operator should use independent chess analysis and review evidence
before any decision. Ranked currency remains paused. Production ranked
activation stays prohibited pending release review.

The bilingual result screen submits the report to the real API.
Tests cover authorization, quota, duplicate concurrent submissions,
engine refusal, signals, explicit audited restriction and reversal.
CI and real-device validation remain required.
