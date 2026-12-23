# Royal Arena Monthly Championship — rules and engineering plan

Status: experimental registration, scheduled live group matches, result review and responsive web UI. **Not a public competition, not a FIDE-rated event, and not enabled in production.** Reviewed against the FIDE Handbook on 2026-12-23. The competition-specific choices below are Royal Arena rules, not FIDE titles, rating thresholds or an official event endorsement.

## Format v1 (100 confirmed participants)

Direct elimination of 100 gives 50 then 25 survivors, requiring byes or a different format. Use 10 groups of 10 followed by a 16-player knockout. Each group receives one player from each of ten frozen internal-Elo rating bands (snake seeding). Equal initial ratings use a persisted randomized draw number. The Berger round-robin pairing cycle gives all players nine different opponents and four or five white games.

Every group round contains 50 pairings and every confirmed player has exactly one opponent. Nine rounds produce 450 group games. Qualify ten group winners plus the six strongest second-place finishers. Qualification uses score, Sonneborn-Berger, then number of wins (including forfeit wins); exact ties affecting first place, second place or the sixth runner-up require a reviewed playoff, not an arbitrary player ID, rating, or random winner. SB is only final when all results are settled. Cross-group runner-up comparisons require the same playing opportunities; withdrawals or unequal opportunities must go to an arbiter before qualification.

Knockout: 16 / 8 / 4 / 2 players (8 / 4 / 2 / 1 encounters). Each encounter starts with two 15+10 games with colors reversed. If tied, play two 5+3 games, then successive 3+2 pairs until decisive. Allow five minutes between games and publish the exact schedule before entries open. Reserve time or reschedule an unresolved match rather than invent a winner. A double forfeit or unresolved withdrawal requires adjudication. Minimum planned games: 450 + 30 = 480, excluding qualification playoffs and extra blitz pairs.

## Monthly calendar (proposed, UTC)

| Stage | UTC dates |
|---|---|
| Registration | 1st 00:00 through 8th 00:00 (exclusive) |
| Check-in | 8th 00:00 through 10th 00:00 (exclusive) |
| Roster freeze | After check-in, before round one |
| Group rounds | 11th through 19th, 17:00 UTC daily |
| Qualification review / tie playoffs | 20th–21st |
| Round of 16, quarterfinal, semifinal, final | 22nd–25th, proposed 17:00 UTC |
| Reserve / appeals / publication | 26th–27th, extend if necessary |

Display timestamps in each player's timezone. The first implementation persists the group round times only. Freeze requires exactly 100 eligible checked-in accounts; 200 applications maximum including waitlist; select the first 100 eligible check-ins by registration order. A short roster is postponed/cancelled by the organizer instead of creating fake opponents. Eligibility for v1: a verified email, no active ranked restriction, one account per player, acceptance of the current rules. A Facebook-only account can connect a verified email. After the draw, withdrawals must be reviewed rather than silently replacing a player.

## Rules of play and fair play

Use FIDE Laws of Chess and the Online Chess Regulations for the actual chess rules. The latter automatically resolves threefold repetition, stalemate, dead positions and the 50-move condition. A timeout is a draw if the opponent cannot achieve checkmate by any legal continuation. A lost connection does not pause the server clock; reconnect before expiry. State absence deadlines and server-wide outage handling in the published event rules. Legal moves, exact clocks, move order, resignation, draw offers and adjudicated results must be server-authoritative; no client result, timer, takeback or rating override.

Important release gap: the existing clock's flagResult is explicitly a simplified insufficient-material test, not a complete FIDE dead-position solver. Tournament edge-case adjudication, draw/timeout rules, and game-state integration must be verified before public competitive release. The online rules and the FIDE over-the-board draw-claim rules are not interchangeable.

Prohibit engine assistance, advice from other people, account sharing, intentional result manipulation, and collusion. In tournament games, remove analysis/AI assistance, hints, takeback and unrestricted access to live opponent analysis. Server checks legal moves; it cannot prevent an external engine by itself. Use a bounded review worker for engine correlation adjusted for position difficulty, time patterns, unusual rating/result patterns and player reports. Store PGN and server timestamps. Signals alone are not a verdict. A designated human reviewer may clear, adjudicate or restrict with documented evidence and a separate appeal process. A disputed result must remain provisional; no champion or prize is published until reviews and appeals are resolved. Do not add invasive camera/screen monitoring by default. Official supervised FIDE competitions have additional supervision and approved fair-play requirements; obtain formal sanction separately if desired.

The pure resolveMonthlyCompetition gate checks reviewed outcome markers, not actual engine detection. Do not treat its inputs as trusted unless loaded from authoritative game and independent review records.

## Ranks, seasons and champion

Internal rank tiers (proposal): Bronze below 1200; Silver 1200–1499; Gold 1500–1799; Diamond 1800+. First ten ranked games are provisional. A calendar quarter (three months) is a season. Season points: champion 100, runner-up 70, semifinalist 45, quarterfinalist 25, round-of-16 finisher 10, group exit 0. Equal season points and title counts share rank. Elo and season points are separate; no paid advantage and no FIDE rating claim.

The most recent reviewed and published monthly champion remains reigning champion until a later month is published. Preserve past winners. The core calculates these views; storage, audit-backed publication, public profile badge and Hall of Champions are still to be implemented.

## Implemented in this branch

- `packages/chess-core/competition.js`: balanced groups, Berger-cycle fixture generation, exact half/quarter-point arithmetic, qualification including unresolved ties, seeded knockout with alternating colors, review gate, rank and season calculations, champion history view.
- Migration 024: monthly competition calendar, applications/check-in, frozen seeded roster and 450 fixture rows. Migration 025 adds the tournament game type and durable fixture readiness, linked real games and reviewed outcomes.
- Experimental web-cookie API: GET /api/v1/competitions/monthly/:month, GET/POST /api/v1/me/competitions/monthly/:month. POST accepts only action (register/check-in/withdraw) and rulesVersion. Session, eligibility, origin, rate limit, time window, idempotency and capacity are server checked.
- Organizer CLI creates/freezes a local month. Set NODE_ENV=development, ARENA_MONTHLY_ENABLED=1 and a dedicated local DATABASE_URL. Apply migrations and build API first. Run `node --env-file=.env apps/api/scripts/monthly-competition.mjs create 2027-01` or `freeze 2027-01` during the freeze window. No production enablement.
- Account erasure removes unselected applications and marks frozen seats withdrawn (pseudonymous fixtures remain, as with game history).
- Backups, readiness and failover migration expectations updated. Local tests use isolated schemas.
- The periodic worker treats each persisted fixture as a durable activation job. Two eligible players confirm readiness in the interval [scheduled time minus 10 minutes, scheduled time plus 5 minutes). At/after the scheduled time the worker locks both players, the competition and fixture, checks prior rounds are fully reviewed and creates the game plus fixture link atomically. Replays cannot duplicate a game. A conflicting open game, absent player, late worker or withdrawn account blocks activation for operator review rather than inventing a result. Tournament games have server-owned automatic clocks and no Elo, coins or progression rewards; new private/public games are blocked while a tournament game is active.
- Local operator CLI: `node --env-file=.env apps/api/scripts/monthly-competition.mjs review 2027-01 G1-R1-B1 accept arbiter-name "Reviewed authoritative game evidence"`. Accept reads the finished game result; an explicit result requires a reason, and a missing game can be adjudicated only after the start window. One immutable review per fixture, no HTTP review write API. Appeals, reversal, rescheduling and independent fair-play evidence are release gates. The result shown by the match engine is provisional until review. A correction is stored on the fixture rather than altering historical PGN.
- Web endpoints: GET /api/v1/competitions/monthly (current/upcoming), GET /api/v1/competitions/monthly/:month/standings, POST /api/v1/me/competitions/monthly/:month/ready with only fixtureId. The bilingual Tournaments dialog shows status, registration/check-in, rank, next opponent, readiness, reviewed standings, qualification preview, and resumes the actual existing online match. Native transport excludes experimental tournament games.
- Local live integration: 100 authenticated fixture accounts, 50 simultaneously active game records, two independent worker pools, 102 legal moves, 50 finished/reviewed group games, no duplicate games or Elo/currency rewards, no-show review, actual periodic round-two activation and provisional timeout. This is an isolated local API integration, not production network/load certification. The browser regression uses mocked API states to exercise the English/Arabic responsive UI and actual navigation logic.

## Next release gates

1. Persist and activate qualification tie playoffs and knockout series, including audited series decisions, final champion publication, season points history, and the Hall of Champions. The existing pure calculations are not live persistence.
2. Add independent fair-play evidence, appeals/reversal and server-outage/rescheduling operations. Resolve all FIDE timeout/dead-position and resignation edge cases before certification. No automatic cheating verdicts.
3. Add the live bracket and champion/history UI; test reconnects, cross-replica failover, all withdrawal cases, native/web parity and realistic 100-client sustained load. The local live group test does not certify production capacity.
4. Run security and production verification, GitHub Actions and device tests, then enable public registration. No actual championship is scheduled or opened to the public by this branch.

## Primary references

- FIDE Laws of Chess: https://handbook.fide.com/chapter/E012023
- FIDE Online Chess Regulations: https://handbook.fide.com/chapter/OnlineChessRegulations
- FIDE General Regulations and Berger annex: https://handbook.fide.com/chapter/C05GeneralRegulations
- FIDE Play-Off and Tie-Break Regulations, effective 1 March 2026: https://handbook.fide.com/chapter/TieBreakRegulations032026
- FIDE Swiss rules (alternative format), effective 1 February 2026: https://handbook.fide.com/chapter/C0401202507
- FIDE fair-play regulations: https://handbook.fide.com/chapter/AntiCheatingRegulations
