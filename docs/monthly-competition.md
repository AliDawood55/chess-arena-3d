# Royal Arena Monthly Championship — rules and operations

Status: experimental live group stage, qualification playoffs, knockout, fair-play evidence, appeals, publication and season history. **Not a public competition, not a FIDE-rated event, and not enabled in production.** Competition-specific choices below are Royal Arena rules, not official FIDE ratings, titles or endorsements.

## Format v1 (100 confirmed participants)

Use 10 groups of 10. Each group receives one player from each of ten frozen internal-Elo rating bands (snake seeding). Equal initial ratings use a persisted randomized draw number. The Berger round-robin pairing cycle gives all players nine different opponents and four or five white games.

Every group round contains 50 pairings; nine rounds produce 450 group games. Qualify ten group winners plus six strongest second-place finishers. Qualification uses score, Sonneborn-Berger, then number of wins (including forfeit wins). An exact tie affecting first place, second place or the sixth runner-up requires a reviewed playoff. No arbitrary player ID, rating or random winner breaks such a tie.

The tied pool plays a balanced two-leg round robin at 5+3, then additional 3+2 cycles if still tied. Odd-sized pools have rest slots, not automatic advancements. Results and fixtures are persisted; only settled reviewed outcomes decide the required places. After ten unresolved cycles, or upon double forfeits or other unresolved adjudication, halt rather than invent a qualifier.

Knockout: 16 / 8 / 4 / 2 players (8 / 4 / 2 / 1 encounters). Each encounter starts with two 15+10 games with colors reversed. If tied, play two 5+3 games, then successive 3+2 pairs until decisive, subject to the bounded schedule. Next games are scheduled after review maturity, with at least five minutes before the next series game. Reserve time or reschedule unresolved fixtures. Minimum planned games: 450 + 30 = 480, excluding qualification playoffs and extra blitz pairs.

## Monthly calendar (proposed, UTC)

| Stage | UTC dates |
|---|---|
| Registration | 1st 00:00 through 8th 00:00 (exclusive) |
| Check-in | 8th 00:00 through 10th 00:00 (exclusive) |
| Roster freeze | After check-in, before round one |
| Group rounds | 11th through 19th, 17:00 UTC daily |
| Qualification review / tie playoffs | 20th–21st, extend if needed |
| Round of 16, quarterfinal, semifinal, final | 22nd–25th, proposed 17:00 UTC |
| Reserve / appeals / publication | 26th–27th, extend if needed |

Display timestamps in each player's timezone. Dates for later fixtures may move forward when prerequisite reviews or playoffs run late. Freeze requires exactly 100 eligible checked-in accounts; 200 applications maximum including waitlist; select the first 100 eligible check-ins by registration order. A short roster is postponed or cancelled instead of creating fake opponents. Eligibility: verified email, no active ranked restriction, one account per player, acceptance of the current rules. A Facebook-only account may connect a verified email. Frozen roster withdrawal halts advancement and publication until adjudication; it never silently substitutes a player. Full withdrawal-adjusted standings remain a release gate.

## Live games, results and appeals

The server owns legal moves, clocks, results and game order. Two eligible players confirm readiness in the interval [scheduled time minus 10 minutes, scheduled time plus 5 minutes). At/after the scheduled time the worker locks both players, the competition and fixture, checks prior results are final and creates the game and link atomically. Duplicate jobs cannot duplicate games. Tournament games award no ordinary Elo, currency or progression rewards; conflicting new games are blocked during an active tournament game.

A completed live game's result is provisional. Operators review evidence, resolve pending reports and record accept or an explicit adjudication with a reason. Missing games cannot be adjudicated before the readiness window expires. For a game of at least 12 plies, completed engine evidence is also required. Both players can submit one appeal per reviewed fixture within five minutes of review. A pending appeal prevents dependent fixtures from advancing. A different operator label must decide the appeal; corrections preserve the original result in the audit record, update the fixture rather than historical PGN, and restart the review window. The operator label is not a substitute for authenticated staff identity or RBAC.

An unstarted, unreviewed fixture can be rescheduled 10 minutes to 30 days ahead; readiness resets and the operation is audited. Cancellation rejects published events, active games and pending appeals. Frozen withdrawn participants and unresolved double forfeits block progress; cancel or resolve the event by a valid adjudication rather than inventing results.

## Fair play and FIDE rules

Prohibit engine assistance, outside advice, account sharing, deliberate result manipulation and collusion. Live tournament move hints are hidden. The server validates moves and automatic clocks, but cannot prevent external software by itself.

The local engine worker uses the existing hash-verified Stockfish.js 19 Lite distribution. It reconstructs the recorded game from authoritative moves, samples at most 12 positions per side (skips the first eight plies and forced positions), and searches up to 12,000 nodes per search. It records top-move matches, centipawn loss for comparable centipawn scores, mate-score evidence separately and server move-time intervals. These intervals are not measured human thinking times. Short games have limited evidence. Engine execution has command and overall deadlines, bounded output and an isolated temporary working directory.

Migration 026 adds a durable analysis queue. Workers claim with a five-minute lease, retry at most three times and reject stale completions. Jobs are automatically enqueued by the live worker, and execution is opt-in via ARENA_MONTHLY_ENGINE_ENABLED=1 in the already experimental environment. Failed jobs remain visible and long-game review remains blocked until valid evidence is available. Private inspection is available to the trusted local operator. No engine score triggers an automatic cheating verdict, account ban or result change. Human review and an opportunity to appeal are required. Private fair-play report inspection also includes a bounded 30-day same-opponent summary: ranked and tournament outcomes, early wins/losses and rating changes are counted separately, alongside available engine evidence. It never treats scheduled rematches as violations. Calibrated collusion detection and reviewer procedures remain release gates.

FIDE Laws of Chess and Online Chess Regulations guide the event: repetition, stalemate, dead positions, the move-count rule and clock forfeits must follow the applicable online rules. A timeout or resignation does not necessarily yield a win when the opponent cannot mate by any legal continuation. For Royal Arena tournament resignation and timeout, the common bare-king and insufficient-material cases now use the same draw rule (the resignation exception follows FIDE Laws article 5.1.2 as an explicit event rule). The existing flagResult is a simplified material test, not a complete dead-position solver. Rare cases require explicit arbiter review; complete rule-conformance validation is still required. Disconnections do not pause the server clock. No invasive monitoring is added. Official supervised FIDE competitions require additional approvals and supervision.

## Ranks, seasons and champion

Internal rank tiers: Bronze below 1200; Silver 1200–1499; Gold 1500–1799; Diamond 1800+. First ten ranked games are provisional. These are internal tiers, not FIDE titles.

A season is a calendar quarter. Season points: champion 100, runner-up 70, semifinalist 45, quarterfinalist 25, round-of-16 finisher 10, group exit 0. Equal season points and title counts share rank. Ordinary Elo and season points are separate.

Publication requires every dependent result final, no pending fair-play reports, no unresolved withdrawals and a 24-hour hold following knockout review. An explicit operator publication atomically records the champion and all 100 placements. Repeated publication is idempotent. The most recent published champion remains the reigning champion until the next publication. The bilingual web dialog includes the bracket, qualification playoffs, season leaderboard and Hall of Champions. Champion history uses display names; identical names do not determine the winning seat. Post-publication reversal policy remains a release gate.

## Local operation

Use a dedicated local test/development database. Set NODE_ENV=development, ARENA_MONTHLY_ENABLED=1 and DATABASE_URL. Apply migrations and build the API. For engine execution, opt in with ARENA_MONTHLY_ENGINE_ENABLED=1 and ensure the existing verified engine assets are available. Production enablement remains prohibited.

Run the following with the existing local environment (for example, prefix arguments with `node --env-file=.env apps/api/scripts/monthly-competition.mjs`):

```text
create|freeze|advance YYYY-MM
review YYYY-MM FIXTURE accept|RESULT OPERATOR REASON
appeal YYYY-MM FIXTURE PLAYER_UUID deny|RESULT OPERATOR REASON
publish YYYY-MM OPERATOR REASON
reschedule YYYY-MM FIXTURE UTC_ISO OPERATOR REASON
cancel YYYY-MM OPERATOR REASON
```

For engine work, use `node --env-file=.env apps/api/scripts/monthly-fair-play.mjs` with `queue`, `run [1..10]` or `inspect GAME_UUID`. These are trusted local operator commands, not a public admin API. Do not expose raw evidence publicly.

## Implementation and validation

- Migration 024 stores calendar, applications, check-in, frozen roster and 450 group fixtures. Migration 025 adds real tournament-game links and readiness. Migration 026 adds qualification and knockout fixture stages, appeals, analysis jobs, publication, placements and operations audit. Readiness, backup/restore and failover schema expectations include the new tables.
- The periodic worker advances mature group and playoff outcomes into real knockout fixtures, never a client-provided result. Account erasure preserves pseudonymous competition history, removes unselected applications, marks frozen seats withdrawn and redacts the appeal reason.
- The web-cookie API exposes registration, personal readiness, reviewed standings, appeal and history. Mutation requests are session-bound, origin checked and rate limited. No public HTTP route can set an arbitrary review, publish a winner or execute the engine. The native transport excludes experimental tournament games.
- Isolated integration exercises 100 authenticated fixture accounts, 50 concurrently active game records, two worker pools, 102 legal moves, 50 finished and reviewed group games, no duplicate games, round-two activation, no-show review and provisional timeout. A separate knockout test injects synthetic group outcomes and plays 34 actual elimination games through all four rounds, including blitz tie-breaks, appeal, report and engine-evidence gates, and publication of 100 placements. A separate qualification tie test plays real 5+3 games with reversed colors. Real Stockfish search is exercised in its own test; a controlled engine fixture is used for deterministic database queue concurrency.
- Responsive browser tests exercise English/Arabic account and competition dialogs, registration, readiness, match navigation, bracket, reigning champion, season and appeal with mocked API states. These are local software checks, not a real public tournament or production capacity certification.

## Remaining release gates

1. Finish FIDE dead-position/timeout/resignation and withdrawal adjudication coverage, including cases requiring an independent arbiter. Publish a consistent full event rulebook, including outage and post-publication correction policies.
2. Provide authenticated staff authorization, reviewer accountability and privacy-controlled evidence review. Validate detection on representative games and add dedicated collusion/rating-pattern review before public competitive use.
3. Verify realistic 100-client sustained load, reconnects, failover, deployment, security and actual Android/iOS clients. Complete GitHub Actions on the final revision. The isolated local tests do not certify production capacity.
4. Keep public registration disabled until the release gates are satisfied. No public championship is opened by this branch.

## Primary references

- FIDE Laws of Chess: https://handbook.fide.com/chapter/E012023
- FIDE Online Chess Regulations: https://handbook.fide.com/chapter/OnlineChessRegulations
- FIDE General Regulations and Berger annex: https://handbook.fide.com/chapter/C05GeneralRegulations
- FIDE Play-Off and Tie-Break Regulations: https://handbook.fide.com/chapter/TieBreakRegulations032026
- FIDE Swiss rules (alternative format): https://handbook.fide.com/chapter/C0401202507
- FIDE fair-play regulations: https://handbook.fide.com/chapter/AntiCheatingRegulations

## Experimental rules version 2

New events use royal-monthly-v2. Existing v1 events retain their withdrawal hold. An authenticated Admin can record withdrawal once any active match finishes. Existing games and scores remain intact; readiness is cleared for unstarted fixtures. An Arbiter reviews remaining missed matches individually. Once all nine group fixtures and appeal windows are settled, a different authenticated Arbiter can resolve the withdrawal before any playoff or knockout fixture exists. The withdrawn player is excluded from qualification, not the historical score table. At least two eligible players per group are required. Late withdrawal holds the bracket. Withdrawn players retain access to their own results and appeals.

Tournament timeout and resignation outcomes remain provisional. Checkmate and stalemate take precedence; bare-king and standard insufficient-material cases can be draws. Sparse minor/pawn endings require explicit arbiter review, with final FEN available in private evidence. This is not a general dead-position solver or FIDE certification. Ordinary non-tournament clock policy remains unchanged.

Individual disconnects keep the clock running. Platform-wide pause/restart and post-publication reversal remain unsupported; reschedule eligible unstarted fixtures or use existing adjudication/cancellation procedures. Public release remains disabled.
