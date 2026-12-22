# Native auth HTTP contract (test-only)

Explicitly enabled only through startApp(0, '127.0.0.1', {testNativeAuth:true}) under NODE_ENV=test. No environment switch or production route activation. The ordinary startup and existing web boundary remain unchanged. These are proposed native-networking endpoints, not WebView bridge APIs. No CORS, cookies, browser-origin requests, query parameters or Authorization headers are accepted on these three endpoints. Login and refresh return credentials only to the native caller; native code must persist refresh securely before releasing access to JS. Never expose the refresh response to the bundled renderer.

POST /api/v1/mobile/auth/login: JSON email/password; 200 with user, sessionId, accessToken, refreshToken, accessExpiresAt, refreshExpiresAt, absoluteExpiresAt.
POST /api/v1/mobile/auth/refresh: JSON refreshToken; 200 with rotated credentials (same fields except user).
POST /api/v1/mobile/auth/logout: JSON refreshToken; 204; valid-format unknown proof is idempotent.
No automatic retry of login/refresh; ambiguous refresh requires reauthentication. Server-side replay revocation is unchanged. Login shares the web account IP budget and identity/hash limits; refresh/logout share a separate IP budget. All responses use the existing no-store and admission protections.

Still gated: authenticated game routes, exact bundled-origin policy, native SSE endpoint, TLS staging, device verification and owner approval. No deployment or mobile/ changes.

## Centralized native request admission

The loopback native dispatcher validates direct peer address, header names and multiplicity, bounded target/body declarations, content encoding and conditional snapshot versions before calling business handlers. No proxy or browser credential context is accepted. The bounded JSON parser and all existing authorization checks remain required. Unit regressions exercise the policy independently of the network; existing native API tests verify the normal route contracts. The web boundary is unchanged. This is not production activation.

### Account regression isolation

The erasure and recovery regressions use distinct, randomly named schemas in the local test PostgreSQL database, with the real migration script and verified connection search path. They test direct native requests, explicitly assert forwarded context is refused, and drop only their own temporary schemas after closing application pools. No synthetic IP admission exception or shared rate-counter reset is needed. The local database role must be allowed to create schemas. Existing production code and policy are unchanged.
