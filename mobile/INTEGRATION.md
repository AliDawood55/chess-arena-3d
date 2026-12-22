# Native integration handoff for PR #72

## Scope and contract revision

Read PR #70 at 236134dcbac67439ffb5bd6e917f2dcecc4e9158 and rechecked through 94d3c5f6f3188081cf0069f853e710c968f1ea84. Reviewed native-auth-http-contract, native-realtime-http-contract, native-game-authorization, native-matchmaking, native-lobby-account, native-account-recovery and native-account-deletion with the corresponding handlers and mobile-sessions. No PR #71 policy. No real endpoint contacted. The handlers are experimental, test-only and loopback only. A future authorized HTTPS environment is necessary for end-to-end tests. Never relax TLS to reach the loopback harness.

## Isolation

Android bundled origin is https://localhost and Apple uses capacitor://localhost. Relative API requests still resolve locally and an unavailable account notice is expected. Debug staging requires a build-time vetted HTTPS host and uses a separate WebView with no Capacitor bridge. Android staging can retain first-party cookies. iOS uses a nonpersistent store. Keep cookie authentication and EventSource confined to the same staging origin. Require server CSP and review all subresources and redirects. Do not assume navigation callbacks sandbox all network traffic.

NativeHttps (debug Java) and NativeHTTPS (Swift) have an empty compile-time origin. No setter, fallback host, intent, query, web argument or build environment can activate either. No app calls these clients. Android uses [OkHttp](https://square.github.io/okhttp/) and strict Gson decoding. Swift uses an [ephemeral URLSession](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/ephemeral) with byte streaming. Cookies, redirects and credential storage are disabled. Require system TLS, exact MIME and success code. No request/body logging. Android rejects automatic connection retries and uses one-shot POST bodies. Verify network-stack retransmission behavior on Apple hardware before approval. Use cancellation groups on Android and Task cancellation on Apple. Limit JSON bodies to 16 KiB outbound and 1 MiB inbound, nesting to 24, request lifetime to 15 seconds and streams to ten minutes. Validate consumed fields and identifiers. Forward game details only to a reviewed shared decoder. No native rules engine.

## Allowed operations

All paths below are relative to /api/v1/mobile. No query, cookies, Origin or browser fetch headers. Only authentication exchanges omit the access bearer. Success is 200 JSON except where indicated.

| Method | Relative path | Input |
| --- | --- | --- |
| POST | auth/login | email, password |
| POST | auth/refresh | refreshToken |
| POST | auth/logout | refreshToken, 204 empty |
| POST | games | optional timeControl and clockMode, 201 game and invitation |
| POST | invitations/redeem | token |
| GET | games/{id} | full snapshot, no conditional version |
| POST | games/{id}/moves | clientMoveId, expectedVersion, from, to, optional promotion |
| POST | games/{id}/clock/press or games/{id}/resign | expectedVersion |
| GET | games/{id}/events | text/event-stream |
| POST | matchmaking/join | requestId, competition, timeControl |
| POST | matchmaking/cancel | requestId |
| GET | matchmaking/{requestId} | ticket status |

The latest loopback fair-play report (POST games/{id}/report with reason only, 202 accepted), account, registration, lobby, email and password routes are outside this dispatch allowlist. No destructive endpoint is wired. The new test-only POST auth/delete-account returns 204 after currentPassword and explicit DELETE confirmation. Invoke accountDeleted only from a trusted confirmed completion, after stopping streams and tickets. Remove sensitive in-memory links and UI data. Clear cached proof and protected storage, with no second request. Keep a 409 actionable and never replay a lost response. Treat successful password changes and resets as sign-in required. Shared integration owns completion UX, server confirmation, cleanup of shared caches, and handling of uncertain outcomes. Opponents' pseudonymized history and older backups require owner review.

## Ownership and sequencing

1. Create a single NativeSession per account generation and a single vault per installation. Android requires separate IO, refresh and timer executors. Never block the main thread. Both active and online are initially false. Observe lifecycle and path changes natively before activation. The bundled shell dispatches arena:visibility and arena:network as hints. Suspend LiveGame on background or disconnect. Cancel outstanding status work, preserve the original ticket ID, and reconcile explicitly after return.
2. Use login for an empty store. Use access on restore. Access stays in memory with a 15 second expiry margin. A refresh is single-flight. Remove the old proof before sending to prevent replay across process death. Persist the replacement before access. A crash or ambiguous rotation can cost a sign-in. Never resend a consumed proof. Stop on rejection, key loss, failed secure storage or ambiguous outcomes. Treat locked Apple storage as unavailable until unlocked. A failed clear blocks account switching until verified cleanup. Do not interpret offline logout as confirmed server revocation.
3. Close tickets and streams before logout. Await logout before creating another owner. Android rejects late results, revokes the rotating family using the prior proof and attempts cleanup of late logins. Both platforms attempt revocation on failed credential persistence. Swift waits for the bounded flight before final cleanup. Log only categorized outcomes. Never forward exceptions containing private input.
4. Follow one game. Ready requires a full snapshot, changed carries only an integer version and heartbeat is a comment every eight seconds. Ignore repeated versions. Reject a lower snapshot version when reconnecting to the same subscription. Restart after rotation, cancel on suspend, reacquire on return. Watchdog is 22 seconds. On disconnect use bounded 1/2/4/8/16/32 second delays. Refresh on a 401, stop on 403/404 and stop after exhausted retries. Retire the previous generation before replacement. Call close or stop on exit. A snapshot after every new ready is mandatory. Shared code owns moves, clocks, version reconciliation, settlement and presentation.
5. Generate one lowercase UUID per intentional search. Use casual or ranked and 3+2, 5+3, 10+5 or 15+10. After interruption poll status with the same ID and current authorization. Cancel invalidates stale results. A matched game needs a new authenticated snapshot. Preserve 401/403/409/429 as errors. Reauthorize or reconcile before further work. Never replay POSTs automatically or replace a clientMoveId on ambiguous results.
6. VerifiedLinks is an in-memory inbox with one pending delivery and a 32-entry digest window. Accept only verified HTTPS root fragments invite, reset-password or verify-email with 64 lowercase hex digits. Guard cold and warm delivery. Only the fixture uses links.invalid. No production host, filters or entitlements. Require Android assetlinks.json and iOS apple-app-site-association with owner-approved IDs, certificates, team, domains and paths. Check single-use and expiry on the server. Never send fragments to logging, analytics, clipboard or other apps.

## Proposed shared bridge review

Register nothing until both teams approve caller validation on each OS. Require a bundled profile, exact source origin and a proven main frame for every invocation. If the framework cannot prove this, reject the call. Never register the vault. Proposed ArenaSession operations are signIn, restore, state and signOut returning only a public profile or a signed-out, offline or reauthentication status. Keep both token types native. Use typed game and ticket operations plus invalidation events without raw URLs, headers, generic storage, arbitrary HTTP or general JS callbacks. Prevent staging, subframes, navigated pages and stale callbacks from using privileges. Validate responses again before UI use.

Keep the existing renderer loading signal on match-screen so native preload remains scoped to requested 3D. See PERFORMANCE.md for the shared renderer instrumentation request. Preserve arena:back dismissal of focused dialogs. When no dialog handles Back, background without sending any chess action.
