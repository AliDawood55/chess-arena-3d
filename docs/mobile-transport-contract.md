# Shared transport and native integration contract (draft)
Baseline 2bdc7c86. Independent of PWA PR #68 and the native-platform
branch. Native app directories are owned by Codex; web/API contracts
and their tests are owned by ChatGPT. This PR is transport preparation,
not a mobile authentication implementation or a native release.

## Implemented in this PR
All ten application HTTP modules now call apiFetch(path, options).
The web implementation sends requests only to the fixed /api/v1 prefix,
with same-origin cookies, same-origin fetch mode, no redirects, no
cache, no manual auth/Origin headers, and no implicit retries.
Existing HTTP status/body parsing, match version, deduplication IDs,
request deadlines, and error handling remain in the callers.
openGameEvents(gameId) creates the original same-origin EventSource.
The room controller retains the original reconnect, backoff, membership
and authoritative snapshot behavior. No new server routes, CORS policy,
database schema, package dependency or native configuration.
requestDeadline handles older WebViews without AbortSignal.timeout/any.
Asset fetching remains separate; GLB-manifest timeout compatibility is
a PWA integration follow-up, not claimed complete here.

## Native build boundary
Remote debug is the original same-origin web site over trusted HTTPS.
No credential-vault or privileged custom plugin available to remote
pages. Bundled release is a distinct, explicitly chosen build profile,
with a pinned HTTPS API origin (not user input/local storage/query).
Until the mobile transport is implemented and tested, bundled native
online requests are unsupported and release must fail closed.
The native tooling may propose a fixed bridge name and methods within
mobile/INTEGRATION.md. The web code must not assume an unreviewed plugin
name or trust a global object as proof of server authorization.
Never replace browser fetch globally or extract web session cookies.

## Proposed Phase 3 API (not implemented)
Review after Phase 1 device acceptance and Phase 2 native testing.
Use separate native authentication endpoints and an explicit protected
bearer API route policy, sharing service methods and PostgreSQL game
transactions rather than cloning controllers. Prefer a distinct
/api/v1/mobile namespace, with exact route/method allowlists, native
origins verified on real devices and native-only CORS preflight.
No cookie fallback on the native routes; no bearer fallback on existing
web routes. Origin is not an identity or device attestation.
Do not relax existing APP_ORIGIN / Sec-Fetch-Site validation, production
HTTPS, rate budgets, session concurrency, CSRF and SSE authorization.
When direct native HTTP (rather than WebView fetch) is considered,
explicitly design the absent-Origin contract, never interpret it as trust.
Native access credentials should be opaque CSPRNG secrets, stored
server-side only as hashes, short-lived (proposed 5–10 minutes), scoped
to the session and account. Refresh credentials are opaque, rotated
atomically in a DB transaction, bounded by idle and absolute expiry,
with family revocation on confirmed replay. Define lost-refresh-response
recovery (reauthentication, not unbounded retries). Serialize client
refresh, coordinate multiple replicas, respect password change, logout
all, account deletion, account restrictions and session caps. Share
existing Argon2/rate-limit logic; no raw secrets in DB/logs.
Access token is ephemeral, refresh credential in the native Keychain /
Keystore vault; no LocalStorage, query token, cookie export or plain
Preferences. Clear vault on logout and terminal auth failure. Native
bridge must be accessible only in the trusted bundled app context;
minimize exposed operations. No arbitrary-origin bridge or secret logs.

## Realtime
Browser retains original EventSource, native may use authorized fetch
streaming SSE or a reviewed native stream adapter, depending on actual
WKWebView/Android streaming behavior. EventSource constructor cannot
accept Authorization headers. A native adapter should preserve the
ready, changed(version), error and close contract. Bound UTF-8 line/event
size, memory and reconnect rate, honor cancellation and foreground/
background lifecycle. Revalidate account/session and game membership
at open and during heartbeat. Only version hints are streamed, never
make a move from an event. Fresh authorized snapshot is authoritative;
never replay a write automatically after timeout/refresh. Polling
fallback must be bounded and use the same authorization. Clock expiry
continues on server when app is backgrounded.

## Store and engine
No native distribution of Stockfish WASM or native binaries before a
license review. Planned store profile uses the existing JS engine for
local play and optional authenticated server-side Stockfish; verify
fair-play restrictions, asset exclusion, licensing notices and actual
fallback strength. Web/PWA retain current engine behavior. Account
deletion and privacy/retention plan must preserve the integrity of
completed opponent games and required audit records, while removing
or anonymizing personal data according to an approved policy.
Do not promise store approval. Review app ID, privacy manifest, data
safety, deletion URL, native signing, deep links and device validation.

## Gate
No implementation of mobile token issuance, native CORS, secure vault
integration, mobile SSE, release engine profile, or account deletion
in this PR. Keep Phase 1/2/3 acceptance gates. Existing CI suites plus
new api-client unit and browser compatibility tests must pass before
merging transport. Test actual devices before claiming minimum OS
support. Compare path diffs with PWA and Codex branches before combining.
Official references:
https://capacitorjs.com/docs/config
https://developer.mozilla.org/en-US/docs/Web/API/EventSource/EventSource
https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static
https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch
https://developer.apple.com/app-store/review/guidelines/


## Native-test shared adapter (new implementation)

This supersedes the earlier proposed direct WebView-fetch transport for the
bundled profile. The default web path remains unchanged. Vite mode
`native-test` is explicit and fails closed until a trusted composition root
calls `installNativeTestExchange(exchange)` before the application modules
start. No automatic global/plugin discovery, URL/environment host override,
cookie extraction or production activation. On ordinary web builds the
installation call is rejected. The native shell owner must implement and
review the bridge before this build can sign in. Merely setting the Vite
mode does not establish connectivity.

The JS adapter calls a narrow injected exchange:
- `request({requestId,operation,params,body,deadlineMs}) -> Promise<{status,body}>`
  where body in the request is a JSON object or null, response body is
  bounded serialized JSON or null for 204. requestId is bridge cancellation
  identity, NOT a chess mutation id. Native validates each operation again,
  maps it to its exact reviewed /api/v1/mobile path and method, pins HTTPS
  configuration and handles credential attachment. params contains only
  gameId, knownVersion, requestId for queue status, or limit/offset as
  appropriate. No raw URL or arbitrary headers cross the interface.
- `cancel(requestId)` cancels a request (best effort); native deadlines are
  mandatory. JS rejects late responses, never auto-retries a mutation.
- `openEvents({streamId,gameId},notify)` establishes a single authenticated
  native SSE stream; `notify({type:'ready'})`,
  `notify({type:'changed',version})`, or `notify({type:'error'})`.
  `closeEvents(streamId)` must be idempotent, including cancellation before
  asynchronous registration completes. No raw bytes, tokens or arbitrary
  network events are surfaced. Existing room controller owns reconnect and
  snapshot reconciliation. Native implementation owns parsing, heartbeat,
  authentication and lifecycle cancellation. The separate bounded fetch SSE
  adapter in PR #70 remains an unselected alternative, not a second stream.

Operation map is the explicit table in apps/web/src/native-api-transport.js.
It covers auth, profile/boards/leaderboard, private games, clock/move/resign,
invite preview/redeem, matchmaking and game snapshots/players. Native login
and register must securely persist refresh before returning only the public
user profile as JSON (no token, family ID, or cookie). Native logout is a
coordinator operation: native supplies its internal refresh proof to the
server and clears local state. Logout-all, password change and deletion
return 204 and require local session/vault cleanup; password change does
not receive a replacement session. A rejected current-password proof is
not automatically a terminal expired-session event. Password recovery
remains local-mail-only on the server. Native-only account deletion is
available in the transport map, but its explicit confirmation UI and
vault integration are not yet enabled.

The JS bridge filters known secret-bearing response keys, bounds JSON
and rejects malformed envelopes, but **native must redact before crossing
the bridge**. This is not a claim that an unreviewed native plugin is safe.
Never implement generic HTTP, refresh-token retrieval, cookie export or
a production bridge from this interface alone. Server authorization and
existing rate limits are mandatory.

Native SSE uses no URL token, native lifecycle hints suspend room polling
and streams, and foreground/network return triggers an authoritative read.
Native invitation redemption is never silently retried. The bundled local
origin is not a public invitation domain, so sharing is disabled pending
approved verified links. AI server moves have no native route: return an
explicit unavailable response, never fall back
to web-cookie networking. Local bot behavior and ordinary web remain intact.

Verification: unit tests exercise all 30 operation mappings, exact params,
unsupported operations, credential-bearing responses, cancellation/deadline
and event-source behavior with injected native contract fixtures. Existing
web unit/browser suites remain mandatory. Actual Android/iOS native bridge
and live backend tests remain blocked until reviewed composition and a
trusted integration environment are available. No mobile/ changes or merge.

Native room lifecycle transitions also increment an epoch: responses from
before a suspend/network transition cannot clear the reconnect gate or
apply an old snapshot. Duplicate lifecycle hints are ignored. The room
controller must fetch a current authoritative snapshot before new moves.


## Explicit composition root and cross-branch test gate

The native-test HTML now uses one entry module, native-entry.js. It starts
the local provider, installs a version-1 exchange, loads main.js (including
account event listeners), then auth.js. No racing initial /me, runtime host
selection, global plugin discovery or token access. Missing, invalid or
timed-out providers are unavailable and local play still starts. The
bootstrap rejects subframes, runs only once and ignores late providers.
A renderer check is not a substitute for native caller validation.

Default native-test uses the null provider. For reviewed native-platform
integration only, a separate explicit build is available:

    npm run build:native-bridge-test --workspace=@arena/web

The native owner must supply the exact repository file
mobile/bridge/renderer-exchange.js (no arbitrary paths or symlinks).
It exports getNativeExchange({signal}), returning null or a version-1
exchange: {contractVersion:1,request,cancel,openEvents,closeEvents}. Both
SSE methods must be present together, or both absent. Provider creation
is local setup, not login/refresh, and has a 2s deadline. All earlier
operation mapping, redaction, TLS, cancellation and native main-frame
caller restrictions apply. There is no agreed plugin name in this PR;
do not invent one. The provider and native plugin must be implemented
and reviewed by the mobile owner. Until then the explicit bridge build
fails at configuration. Its output dist-native-bridge-test is distinct
from offline and unbound test outputs and is never a release artifact.
Only package a freshly successful, verified build.

A separate CI workflow checks out backend PR #70 at immutable revision
94d3c5f6f3188081cf0069f853e710c968f1ea84 and starts two actual loopback
API instances against a new disposable PostgreSQL 17 database. It imports
the real renderer adapter and real SSE decoder. A Node-only exchange
fixture sends actual HTTP, holds disposable tokens outside the renderer
adapter and redacts auth responses. No mock API success responses. Tests
exercise auth, profile, invitation, legal move, idempotency, live version
hint, snapshot, web compatibility, token rotation, queue, erasure and
logout. This validates cross-branch protocol compatibility, not native
TLS/Keychain/Keystore, actual WebView caller validation or device behavior.
No branch/PR merge, shared database or staging access. Advance the pinned
backend only after review and repeat the same test. All native device and
production gates remain in effect.


## Combined integration and response boundary

The native adapter enforces exact operation-specific success status:
201 for register/create, 202 with {accepted:true} for mail requests,
204 only for the no-content account mutations, and 200 for other
successful operations. Error responses must contain a bounded message.
Known credential keys and opaque ma_/mr_ values are rejected, including
nested strings and error text. Responses are reserialized after JSON
validation, so overwritten duplicate JSON values cannot reach app
callers via the original response bytes. This is defense in depth;
credentials must be redacted before the OS bridge returns them.

The Combined mobile integration workflow assembles the transport
revision plus pinned PWA/renderer 475d84e and backend 94d3c5f, all based
on 2bdc7c8. It verifies the exact source revisions and disjoint paths,
applies binary-capable patches only inside an ephemeral runner, and
prints the combined Git tree ID. No commits or merges are published.
It runs the real Blender asset, unit, TypeScript, builds, migrated API,
replica, browser and gateway tests on the combined tree. The native
contract uses its own new local PostgreSQL database, separate from other
tests. It deliberately excludes Codex's mobile/** files; actual OS
provider, device, signing, mail and approved domain gates are unchanged.
Refresh pinned revisions after review; a path overlap fails the workflow
instead of silently selecting one implementation. New workflow results
must be verified before claiming combined acceptance.


## Native account deletion UI

The shared account-security module renders the deletion action only for
the explicit native transport profile. It requires the current password
and the literal DELETE confirmation, displays irreversible consequences
and limited record retention, clears form inputs on every attempt,
prevents dismissal/double submission during a request, and signs the
renderer out only after the exact 204/no-body response. An ambiguous
outcome is not success: automatic retries are prohibited, and another
deletion attempt is blocked until the user leaves the current account
session. The OS provider must still clear its vault on confirmed deletion
and fail closed on uncertain terminal outcomes. The UI-only Playwright
regressions inject a request fixture; the real cross-replica native
contract separately checks PostgreSQL deletion and revocation. The
ordinary web and offline builds do not expose this action.


## Native fair-play operation (contract extension)

The operation map now includes games.report: POST /api/v1/mobile/games/:id/report,
params {gameId}, body {reason}, success 202 with exactly {accepted:true}.
It reuses the existing private review UI and server quota, completed-game
eligibility, target derivation, and idempotency. No moderation or arbitrary
HTTP operation is exposed, and reports do not automatically change ratings.
The mobile provider must add this single operation to its independently
enforced allowlist before advertising support for it. Until then an explicit
unavailable error is appropriate; never fall back to cookies or invent
acceptance. The separate and combined CI contracts pin the new backend
94d3c5f and exercise reciprocal reports and duplicate submissions against
real PostgreSQL. Latest checks are required before device activation.


## Verified link delivery (shared renderer)

Browser fragments are parsed by verified-links.js: exactly one canonical
invite, verify-email, reset-password or game field. Percent-encoded,
duplicate, mixed, malformed and extra fields are rejected. Existing web
account links are stripped from the URL before displaying confirmation;
server expiry, single-use checks and authenticated verification remain
authoritative. This parser does not verify OS/domain association.

An optional backward-compatible version-1 exchange method is now defined:

    bindVerifiedLinks(deliver)

After the trusted main-frame exchange installs and both app entry modules
load, native may bind a callback. Call deliver({kind,token}) only after
native's own domain, intent/universal-link and generation verification.
It returns Promise<boolean>, true only when the renderer accepts a single
pending typed link. No URL, raw native event, storage, or credential
bridge method is accepted. The renderer retains one proof in memory for
up to five minutes and at most 32 digests for duplicate rejection. It
does not claim to replace native OS verification. On a rejected delivery,
do not spin/retry. Existing exchanges without the optional method work
unchanged, but cannot deliver verified links.

Native invitation delivery displays the existing private invitation
notice, preserves a currently playing match, and uses the existing
explicit Join action. A resumed game ID takes precedence. Native account
delivery displays an Open/Dismiss notice in the dashboard; it only
prefills the existing confirmation flow after the user opens it.
Neither delivery nor preview consumes the proof. The server owns expiry,
single-use/replay and account binding. There is no automatic password
reset, email verification, or invitation redemption. Provider must
clear pending native proof on teardown/account removal and enforce
caller identity itself. Actual OS association requires reviewed domain
and signing identities; no association is published by this change.

The backend pin in both shared workflows advances to c46d67a, the
isolated loopback TLS test harness. See docs/native-device-test.md on
PR #70. This is not production activation.


### Link lifetime and account transitions

The inbox now checks an absolute wall-clock deadline on offer, read and
take, in addition to its cleanup timer. A suspended WebView cannot
deliver an expired inbox entry merely because its timer did not run.
The deadline starts before fingerprinting, and delayed fingerprint
completion does not extend it. Fixed token/UUID lengths also reject
trailing line breaks. Leaving or changing an existing authenticated
account clears pending renderer links and verification state; a guest
signing in can still complete an explicitly received link. Server expiry
and single-use checks remain authoritative. Tests use a controlled
clock to exercise the delayed-timer and delayed-digest cases.

The two shared workflows now pin backend 9876122, which centralizes
native request admission before database-backed business operations.
The new tests and latest combined workflow must pass before acceptance.

## Account test compatibility

Both shared CI workflows pin backend 19a82f7. Recovery and erasure regressions now run in separate migrated PostgreSQL schemas, preserving the direct native request policy and real rate limits instead of relying on forwarded headers. Latest combined acceptance remains gated on CI.


## Native document navigation compatibility

The Android bridge at native revision 62b1f39 checks the exact bundled
document address. Shared match creation, lobby recovery and matchmaking
must not change it to a #game URL. Match selection is now in memory for
native profiles, with server-side open-match recovery after restart.
The web profile retains its existing game and invitation fragments.
The renderer branch delegates resume to the shared controller when
available and retains its standalone web fallback. The combined CI
pins renderer a289bcb and verifies the navigation regressions.
The native provider still needs OS-level acceptance and verified-link
delivery; this change does not publish association files or a domain.
