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
