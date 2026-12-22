# Native auth HTTP contract (test-only)

Explicitly enabled only through startApp(0, '127.0.0.1', {testNativeAuth:true}) under NODE_ENV=test. No environment switch or production route activation. The ordinary startup and existing web boundary remain unchanged. These are proposed native-networking endpoints, not WebView bridge APIs. No CORS, cookies, browser-origin requests, query parameters or Authorization headers are accepted on these three endpoints. Login and refresh return credentials only to the native caller; native code must persist refresh securely before releasing access to JS. Never expose the refresh response to the bundled renderer.

POST /api/v1/mobile/auth/login: JSON email/password; 200 with user, sessionId, accessToken, refreshToken, accessExpiresAt, refreshExpiresAt, absoluteExpiresAt.
POST /api/v1/mobile/auth/refresh: JSON refreshToken; 200 with rotated credentials (same fields except user).
POST /api/v1/mobile/auth/logout: JSON refreshToken; 204; valid-format unknown proof is idempotent.
No automatic retry of login/refresh; ambiguous refresh requires reauthentication. Server-side replay revocation is unchanged. Login shares the web account IP budget and identity/hash limits; refresh/logout share a separate IP budget. All responses use the existing no-store and admission protections.

Still gated: authenticated game routes, exact bundled-origin policy, native SSE endpoint, TLS staging, device verification and owner approval. No deployment or mobile/ changes.
