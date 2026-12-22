# Native integration handoff for PR #72

## Scope and contract revision

Read PRs 68, 69 and 70 at 475d84e2361cb66ed808c4b29b8d16c7bd0202f1, cc1a79b0a7898373cad371d5585fc3b908c0aae4, 94d3c5f6f3188081cf0069f853e710c968f1ea84 respectively. Reviewed native-api-transport.js, native-bootstrap.js, the mobile transport and account deletion contracts and their handlers. No PR 71 origin policy. Real API only under the explicit loopback test gate. No staging or production activation.

## Isolation

Android bundled origin is https://localhost and Apple uses capacitor://localhost. Relative API requests still resolve locally and an unavailable account notice is expected. Debug staging requires a build-time vetted HTTPS host and uses a separate WebView with no Capacitor bridge. Android staging can retain first-party cookies. iOS uses a nonpersistent store. Keep cookie authentication and EventSource confined to the same staging origin. Require server CSP and review all subresources and redirects. Do not assume navigation callbacks sandbox all network traffic.

NativeHttps (debug Java) and NativeHTTPS (Swift) have an empty compile-time origin. No setter, fallback host, intent, query, web argument or build environment can activate either. No app calls these clients. Android uses [OkHttp](https://square.github.io/okhttp/) and strict Gson decoding. Swift uses an [ephemeral URLSession](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/ephemeral) with byte streaming. Cookies, redirects and credential storage are disabled. Require system TLS, exact MIME and success code. No request/body logging. Android rejects automatic connection retries and uses one-shot POST bodies. Verify network-stack retransmission behavior on Apple hardware before approval. Use cancellation groups on Android and Task cancellation on Apple. Limit JSON bodies to 16 KiB outbound and 2 MiB inbound, nesting to 24, request lifetime to 15 seconds and streams to ten minutes. Validate consumed fields and identifiers. Forward game details only to a reviewed shared decoder. No native rules engine.

## Allowed operations

The prefix is /api/v1/mobile/. The bridge receives identifiers, parameters and typed bodies. It cannot select a URL, HTTP method or authorization header. Only the native session owner may use POST auth/refresh. Logout gets its refresh proof from native storage. GET games/{gameId}/events uses a separate stream channel.

| Version 1 operation | Wire request | Success |
|---|---|---|
| auth.login | POST auth/login | 200 |
| auth.register | POST auth/register | 201 |
| auth.logout | POST auth/logout | 204 |
| auth.logoutAll | POST auth/logout-all | 204 |
| auth.changePassword | POST auth/password/change | 204 |
| auth.resetRequest | POST auth/password/reset/request | 202 |
| auth.resetConfirm | POST auth/password/reset/confirm | 204 |
| auth.verifyRequest | POST auth/email/request | 202 |
| auth.verifyConfirm | POST auth/email/confirm | 200 |
| auth.deleteAccount | POST auth/delete-account | 204 |
| account.me | GET me | 200 |
| account.avatar | POST me/avatar | 200 |
| account.progression | GET me/progression | 200 |
| account.boards | GET me/boards | 200 |
| account.selectBoard | POST me/boards | 200 |
| account.leaderboard | GET leaderboard | 200 |
| games.list | GET games | 200 |
| games.open | GET games/open | 200 |
| games.create | POST games | 201 |
| games.previewInvite | POST invitations/preview | 200 |
| games.redeemInvite | POST invitations/redeem | 200 |
| games.snapshot | GET games/{gameId} | 200 |
| games.players | GET games/{gameId}/players | 200 |
| games.move | POST games/{gameId}/moves | 200 |
| games.pressClock | POST games/{gameId}/clock/press | 200 |
| games.resign | POST games/{gameId}/resign | 200 |
| games.report | POST games/{gameId}/report | 202 |
| queue.join | POST matchmaking/join | 200 |
| queue.cancel | POST matchmaking/cancel | 200 |
| queue.status | GET matchmaking/{requestId} | 200 |

Leaderboard uses integer limit 1?50 and offset 0?10000. Only games.snapshot can send X-Game-Version. An unchanged reply requires the requested version. Return the actual status and a JSON string, null for 204. Registration and login expose only the public user. Unknown or unsafe payloads fail closed. Renderer error bodies are bounded generic messages. The native layer does not copy server diagnostics to JavaScript. Never retry an uncertain mutation. Account deletion requires currentPassword and explicit DELETE. A 409 leaves the user signed in. Clear local access and vault state on confirmed deletion, password change, reset or global logout. Ambiguous terminal outcomes require a new login. Shared code owns confirmation UI and removal of shared caches.

## Ownership and sequencing

1. Create a single NativeSession per account generation and a single vault per installation. Android requires separate IO, refresh and timer executors. Never block the main thread. Both active and online are initially false. Observe lifecycle and path changes natively before activation. The bundled shell dispatches arena:visibility and arena:network as hints. Suspend LiveGame on background or disconnect. Cancel outstanding status work, preserve the original ticket ID, and reconcile explicitly after return.
2. Use login for an empty store. Use access on restore. Access stays in memory with a 15 second expiry margin. A refresh is single-flight. Remove the old proof before sending to prevent replay across process death. Persist the replacement before access. A crash or ambiguous rotation can cost a sign-in. Never resend a consumed proof. Stop on rejection, key loss, failed secure storage or ambiguous outcomes. Treat locked Apple storage as unavailable until unlocked. A failed clear blocks account switching until verified cleanup. Do not interpret offline logout as confirmed server revocation.
3. Close tickets and streams before logout. Await logout before creating another owner. Android rejects late results, revokes the rotating family using the prior proof and attempts cleanup of late logins. Both platforms attempt revocation on failed credential persistence. Swift waits for the bounded flight before final cleanup. Log only categorized outcomes. Never forward exceptions containing private input.
4. The bridge uses only LiveGame.Parser or EventDecoder. Forward ready, changed with a version, and error. Never run the standalone recovery coordinator beside the shared room. The room opens the next stream and fetches an authoritative snapshot before using hints. Closing an old stream invalidates callbacks. No move application or scoring in native code.
5. Generate one lowercase UUID per intentional search. Use casual or ranked and 3+2, 5+3, 10+5 or 15+10. After interruption poll status with the same ID and current authorization. Cancel invalidates stale results. A matched game needs a new authenticated snapshot. Preserve 401/403/409/429 as errors. Reauthorize or reconcile before further work. Never replay POSTs automatically or replace a clientMoveId on ambiguous results.
6. VerifiedLinks is an in-memory inbox with one pending delivery and a 32-entry digest window. Accept only verified HTTPS root fragments invite, reset-password or verify-email with 64 lowercase hex digits. Guard cold and warm delivery. Only the fixture uses links.invalid. No production host, filters or entitlements. Require Android assetlinks.json and iOS apple-app-site-association with owner-approved IDs, certificates, team, domains and paths. Check single-use and expiry on the server. Never send fragments to logging, analytics, clipboard or other apps.

## Document ownership

The native-bridge-test entry imports bridge/renderer-exchange.js. It negotiates contractVersion 1 and exposes request, cancel, openEvents and closeEvents. The renderer generates a document UUID. Android instrumentation attaches a WebViewCompat listener restricted to https://localhost, checks the OS main-frame flag, the root URL, generation and reply proxy identity, and retires the channel on a new navigation. Pending operations are cancelled on pause. Unsupported WebViews have no privileged fallback. The normal debug app does not register this listener. The ordinary Capacitor plugin interface alone does not establish a per-invocation frame identity. Never register the raw vault.

The Swift debug source provides a WKScriptMessageHandlerWithReply implementation with WKFrameInfo, exact capacitor://localhost/ URL, page world, generation and view checks. It is deliberately unregistered. Before activation an Apple document owner must bind one instance before first load, invalidate it on navigation, process replacement and background, and prove those checks on device. Verify the reported custom scheme origin and port. Do not relax the checks if the platform cannot prove identity. A main-frame script compromise remains privileged within the allowed operation set. Maintain CSP and the release gate.

See ACCEPTANCE.md for test boundaries. For real integration, agree on one fixed HTTPS API origin per authorized build and provision a reviewed environment. Retain standard system trust and keep the disposable test anchor out of the app. An independent review of cancellation, session revocation UX, OS key loss, foreground resubscription and online transport switching remains necessary.
