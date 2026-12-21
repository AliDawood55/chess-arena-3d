# Online play integration (draft)

The isolated integration branch combines the exact backend #43 head and
Codex's #44 head. No existing PR or main is merged or modified. Migration
014 adds the account avatar and 25-second search heartbeat.

The dashboard provides Play online with a compatible timed casual preset.
After sign-in, a modal shows the user's actual stored portrait (or initials)
and searches by repeatedly sending the same idempotency UUID. A successful
pair automatically opens the existing real multiplayer game, without a
friend link or a second confirmation. The browser never fabricates a
player, game, clock or result. The current two-minute search lease is fixed;
a waiting ticket with no join heartbeat for 25 seconds expires. Cancel sends
a tombstone with the same UUID, so a late join cannot resurrect it. If a
match wins the race the committed game is opened. Reload restores the
same account's search ID from tab sessionStorage; a committed game can
always be resumed from the existing game history. No session token or
password goes into storage.

Profile settings accept JPEG, PNG or WebP up to 8 MB, crop and re-encode to
a 96 x 96 JPEG client-side. The API accepts only a bounded baseline JPEG
envelope (8 KiB decoded), strips APP and comment metadata, checks the frame
dimensions, and stores the photo in the owning account. This envelope check
is not a complete image decoder. No external URLs, SVG, object storage or
new package. Removal sets null. Initials cover missing or undecodable images.
The private profile response includes an additive avatar field; member-only
GET /games/:id/players returns just the two usernames and photos, fetched
separately from normal game polling. Signed-in private-invite recipients can
POST the invitation token to /invitations/preview to see the sender's photo
and time control before accepting; it never consumes the invitation. No
email, password, session hash or token is returned in public player cards.
The preview is inside the game, not an external WhatsApp rich-link preview.
Photos are shared with the other player and authorized invitation holders,
not uploaded to a third-party service.

The UI remains bilingual, uses the existing 2D/3D board, and preserves
server move validation, clocks, SSE, reconnect, replay, and results.
Casual only; no ranked/Elo/coin settlement. Matchmaking chooses compatible
waiting players by preset, not skill. The server clock begins at pairing;
a future readiness handshake may improve fairness under slow connections.
A global queue lock remains an initial, unbenchmarked design. Browser and
API integration tests are included; CI, real devices and production-scale
load still require verification. No public deployment.
