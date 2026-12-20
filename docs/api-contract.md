# API and realtime contract

Account registration, login, logout and GET /me are implemented in the accounts feature branch; all game, invitation, ranking and realtime endpoints remain draft.

Use /api/v1, JSON over HTTPS and authenticated Socket.IO connection. Server timestamps are UTC milliseconds; game ID and move ID are opaque strings. Use session cookies, never send passwords or auth tokens in invitation URLs.

| Method | Route | Purpose |
| --- | --- | --- |
| POST | /auth/register | Create account |
| POST | /auth/login | Establish session |
| POST | /auth/logout | Revoke session |
| GET | /me | Profile and progress |
| POST | /games | Create private or local-sync game (server checks mode) |
| GET | /games/:id | Authorized game snapshot |
| POST | /games/:id/invitations | Generate expiring private invitation |
| POST | /invitations/redeem | Authenticated, transactional token redemption |
| GET | /me/games | Game history |
| GET | /leaderboard | Paginated ranked leaderboard |
| GET | /me/rewards | User rewards |

## Events
- Client game:join {gameId,lastSeenVersion?} -> server checks participant/allowed spectator and returns snapshot.
- Client game:move {gameId,expectedVersion,clientMoveId,from,to,promotion?} -> ACK {ok:true,version} or {ok:false,code}.
- Server game:state {gameId,version,fen,lastMove,turn,whiteMs,blackMs,serverNow,turnStartedAt,result?} -> only authorized room members.
- Client game:resign {gameId,expectedVersion,requestId} -> server validates and finalizes once.
- Client game:drawOffer, game:drawResponse, and game:claimDraw -> rules enforced on server; specific draw claims and offers handled separately.
- Server game:ended {gameId,result,reason,version}. Ratings/rewards read from API after settlement.

Reject stale versions, wrong turn, invalid moves, timeouts, invalid sessions and unauthorized room membership. Idempotency applies to duplicate moves and result settlement. Reconnect always re-fetches server snapshot.

## Invitation flow
Server generates a cryptographically random opaque invitation, scoped to one game, hashed in storage, expires and may be redeemed once. Client shares a link to a deployed domain using Web Share API when available or WhatsApp's click-to-chat/share interface (user chooses recipient and sends); fallback copy-link. A recipient opens landing route, signs in if needed, and redeems invitation using POST. The raw token must be protected from logs, analytics and third-party referrers; do not consume invitation from a GET preview/crawler. No automatic WhatsApp messages or Business API required for basic user-initiated sharing.
