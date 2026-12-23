# Social authentication (web) — setup and release gate

## Scope and status

This branch adds real server-side OAuth authorization-code flows for Google OpenID Connect and Facebook Login. It is not a provider emulator in production. Both options are disabled until the corresponding server-only credentials are configured. The backend and browser tests use isolated synthetic provider fixtures, including signed RSA ID tokens and Graph responses; passing these tests does not certify live provider approval.

The standalone website and a mobile browser use the same HTTPS flow. The bundled Android/iOS profiles intentionally keep these options hidden. Native social sign-in must use the system browser, a verified Android App Link/iOS Universal Link, and a short-lived single-use handoff bound to the initiating native session. Do not load Google sign-in in an embedded WebView or expose the existing debug-only native session routes to production.

## Register the applications

1. Choose the real Arena HTTPS origin (for example, https://play.example.com is a placeholder, not a deployed service). Configure APP_ORIGIN as that exact origin, with no trailing slash. Route /api/v1 to the backend. The development gateway is loopback-only and its isolated network does not supply the provider egress needed for live OAuth.
2. Google Cloud Console: create a project, configure the Google Auth Platform branding/audience and consent screen, create an OAuth client of type Web application, and add the exact authorized redirect URI:

   ```
   https://YOUR-REAL-ARENA-HOST/api/v1/auth/social/google/callback
   ```

   During local development, use the exact permitted localhost/loopback URI instead. Add the test users and publish/complete any required review before allowing public users.
3. Meta for Developers: create the appropriate application with the Facebook Login use case; configure your real website domain, Valid OAuth Redirect URI, privacy policy, and required data deletion instructions/callback. The exact URI is:

   ```
   https://YOUR-REAL-ARENA-HOST/api/v1/auth/social/facebook/callback
   ```

   Add development testers, verify that user_friends is available to the application, and complete the applicable App Review/verification before public release. Use the supported Graph API version configured for your app.

## Server configuration

Store credentials in a private environment file ignored by Git or the deployment secret manager, never in a public frontend variable, Android APK, git commit, test fixture or chat message:

```dotenv
APP_ORIGIN=https://YOUR-REAL-ARENA-HOST
GOOGLE_OAUTH_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=
FACEBOOK_APP_ID=
FACEBOOK_APP_SECRET=
FACEBOOK_GRAPH_VERSION=v27.0
```

Set each pair together and apply all migrations, including 020 (OAuth), 022 (profile photos), and 023 (friendships):

```sh
npm run db:migrate
npm run build
npm run dev:api
npm run dev
```

Use production TLS and a production deployment rather than the dev servers when onboarding real users. Restrict outbound access to the provider endpoints; the callback route must not be automatically retried by reverse proxies (the state is single-use), must have sufficient timeout for the provider exchange, and must not log query strings, auth codes, cookies, tokens or authorization headers. Schedule the existing db:maintenance command to remove expired OAuth attempts and discovery records. Confirm error logs, tracing and proxies also redact sensitive values.

## Identity and privacy

- Provider identity is (provider, subject). Email is never used to silently merge players. An existing Arena account must sign in and explicitly link a new provider within 15 minutes of a fresh session. The same player ID, history, rating and profile are retained.
- Google uses authorization code, PKCE S256, a server-bound nonce, RSA signature verification, issuer, audience, expiry and issued-at checks. Only an authoritative verified Gmail/Workspace email is accepted as a verified mailbox.
- Facebook uses a server-side token exchange, app-ID/validity/expiry/subject validation, /me subject matching and appsecret_proof. Provider access/refresh tokens are not persisted. A Facebook-only account has no trusted mailbox; its unique internal address is not usable for password registration/recovery/verification. The player may link Google to complete the email.
- A new Facebook player receives the provider display name and, when available, a sanitized profile photo. The server uses the verified user access token, validates the returned metadata, downloads only from allowlisted Meta HTTPS image hosts without forwarding authorization headers, and stores a bounded 96x96 JPEG. If the primary picture request fails, the verified app-scoped picture edge is tried. Manual avatar changes or removal are respected. No additional photo-library permission is required. Existing avatar upload remains available.
- Facebook friends require user_friends consent, an existing Arena account linked with Facebook and a current discovery consent snapshot. Only registered players are retained in the discovery table; no arbitrary external friend profiles or tokens are saved. A refresh reauthorizes Facebook, clears old discovery, and gives the result a one-hour expiry. Hide friends removes incoming/outgoing discovery records and prevents ordinary login from opting the user back in. Explicit Refresh can opt back in. The OAuth discovery response is bounded to 100 eligible friends; provider pagination is bounded to 10 pages. The web Friends screen combines consented Facebook discovery with persistent in-game friendships and requests, currently capped at 200 returned players. See player-social.md. No presence or direct challenge feature is implied.
- Deletion requires a signed-in player, explicit DELETE confirmation and fresh provider identity proof matching the connected subject. It reuses transactional account erasure, revokes sessions, clears social identifiers/edges, finalizes active games, and preserves the existing opaque opponent-history policy. Public privacy policy and Meta's required data-deletion/deauthorization integration still require production review.

## Verification commands

Use a disposable local PostgreSQL database, not a production database.

```sh
npm run db:migrate
npm run check
npm run test
npm run build --workspace=@arena/api
node --test apps/api/test/social-auth.test.mjs
npm run test:browser -- tests/browser/social-auth.spec.js
```

Set NODE_ENV=test and a disposable loopback DATABASE_URL for the API tests. The tests create their own isolated schema. Browser fixtures deliberately never submit credentials to a real provider.

## Remaining live gates (do not mark 100% complete before these pass)

- Register production OAuth clients, configure real HTTPS callbacks, confirm user-facing consent/branding and privacy requirements.
- Complete Google and Facebook sign-in on actual provider test accounts. Sign in twice, link an existing Arena account, verify session rotation, cancellation and errors.
- Test two consenting Facebook users who are friends, a third non-consenting user, revoked permissions, discovery refresh and account deletion. Validate real Graph responses; verify App Review approval.
- Complete native system-browser + verified-link + secure native-session exchange; current Android and iOS bundles remain gated/offline for this flow. Test on the physical Samsung handset and iOS device.
- Run the full CI pipeline and security review; merge only when ready.

Official references:
- https://developers.google.com/identity/openid-connect/openid-connect
- https://developers.facebook.com/docs/facebook-login/
- https://developers.facebook.com/docs/graph-api/reference/user/friends/
- https://developers.facebook.com/docs/graph-api/reference/debug_token/
- https://developers.facebook.com/docs/graph-api/reference/user/picture/
