# Unfinished match recovery

Observed in local Experience 2.0 testing: a returning player receives
"Finish or cancel a match before searching" (HTTP 409), but the search
dialog offered only Close and a generic history suggestion.

## Player flow
An authenticated lobby loads /api/v1/games/open before history and
progression. A visible panel above the hero lists unfinished public and
private matches, prioritized by active public match, active private
match and then unexpired invitations. Resume opens the existing ID and
authoritative state (not a new game). End match is an explicit resignation
confirmation; pending invitations are cancelled instead. Warn that
timed games keep running when the player leaves, and ranked resignation
normally affects Elo. The panel is non-modal so a player may still choose
local training. A public-queue seat-cap conflict closes the search
dialog and focuses this panel. If the former match already ended, give
an explicit route back to new match selection, not a new automatic search.

Refresh when returning to the lobby, on sign-in, tab return (bounded
to once every five seconds), explicit refresh, and after a confirmed
or uncertain result. Do not invent a saved match or assume an empty
list after a failed request. Ignore late reads/writes after account
change or leaving the dashboard. Do not silently retry a resignation
or update its expected version after a conflict. Browser navigation,
reload, dismissing a confirmation, and sign-out never imply resignation.

## Server behavior
Keep the existing public-active and shared seat limits, session and
origin protections, authoritative version checks and settlement rules.
The new authenticated list is independent of the most recent 20 history
records; selects only the user's own active or fresh waiting records,
limited to 20. For a due running clock, recheck expiry inside the
existing membership-scoped game write transaction before returning the
summary. Ranked timeout settlement remains atomic and exactly once.
No board presence heartbeat is recorded by listing games. Exclude
finished matches and invitations older than the existing 30-minute
admission window. A waiting invitation's token is never returned by
this endpoint. Use the existing resignation endpoint for all writes.
No new migration, environment configuration, rate-limit change or
deployment. Existing direct game links and active search ticket restore
remain unchanged.

## Verification
Existing API scenarios are extended for guest/outsider isolation,
member visibility across replicas, no presence writes, active games
outside the history limit, server clock expiry, pending invitations,
and concurrent ranked timeout settlement. The existing two-account
browser case retains the entire original matchup, portraits, both
layouts, move, HTTP 503 recovery and reload checks, then exercises
lobby return, reload at the dashboard, 409 routing, EN/AR mobile actions,
resume same game, dismiss confirmation, actual resignation, opponent
result, and a new queue entry. No extra registration and no removal
of prior assertions. Full exact-head CI is required before merge.
