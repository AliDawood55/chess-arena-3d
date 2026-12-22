# Ranked matchmaking and Elo — pre-release only

Stacked on the online-play integration branch (#45). No production
deployment, no merge into main, no Codex work. Migration 015 separates
casual/ranked queue modes and adds immutable starting ratings on new
timed ranked games. Existing private and casual games remain unrated.

## Local activation

Set ARENA_RANKED_ENABLED=1 on the isolated development/test API after
applying migrations. Default is disabled; production startup explicitly
rejects enabling ranked pending the anti-abuse/security review. CI's
Playwright API enables it in test mode only. Both players need a verified
email and live authenticated sessions. The private local test mailbox
from #42 can be used to request/confirm a verification token in profile.
No real email transport is configured. No fake verification endpoint.

## Matching and settlement

Join accepts an optional competition field (casual default, ranked
explicit). Ticket IDs bind mode and time control. Cancel retains mode on
tombstones, so a delayed join cannot resurrect it. All replicas share the
same atomic queue/seat locks, heartbeat, expiration and quotas. Only
one active public match across both modes per account. Exact compatible
automatic time preset (3+2, 5+3, 10+5, 15+10); ranked matching requires
both players' acceptable Elo ranges to overlap: 100 points initially,
+50 every 15 seconds of waiting, capped at 400. Earliest eligible
unlocked opponent wins; a recent ranked opponent is excluded for ten
minutes after finishing. Search lease stays two minutes. Ratings are
read from PostgreSQL, never accepted from a client. Starting ratings
are persisted for display. No readiness handshake yet; clock starts
at pairing.

Starting Elo 1200, provisional for first ten settled games, K=32,
standard expected-score formula, rounded integer delta and floor at zero.
Server-authoritative checkmate, draw, resignation or timeout settles
the game and both ratings in the same transaction; game_settlements
prevents repeat settlement. The terminal snapshot exposes only the
requester's previous/current rating. Leaderboard includes verified
accounts with settled games. New ranked XP and coins are deliberately
paused pending anti-farming review; existing historical rewards and
private cosmetic XP remain intact. Casual games cannot change Elo.

The UI offers separate Casual / Ranked modes, localized verification
controls, starting ratings in the match HUD and Elo change on the
result screen. Existing online games/replay, player portraits, private
invites, AI and local play are preserved.

## Remaining integration

PR #35's background clock expiry must use the same progression settlement
transaction for ranked timeouts when merged. The current branch settles
timeouts on server snapshot/move/resign access. Real-world reconnect
fairness, readiness handshake, full anti-cheat/anti-abuse, rank reward
policy, local mail production replacement, physical-device testing,
queue load measurements and all combined CI are not complete. This
increment must not be treated as release-ready.
