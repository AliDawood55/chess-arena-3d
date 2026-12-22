# Historical native authentication HTTP experiment (PR #71)

This note records the resolution of the stacked experimental native-auth PR.
The four original login, refresh, logout and identity operations are superseded
by the newer implementation in PR #70, now integrated into main.

The historical experiment allowed browser-origin CORS for bundled WebViews
and was gated by an environment flag. That design is **not** retained.
The current native API uses explicit test-only loopback startup, refuses
browser/cookie/proxy context, validates the request envelope, and preserves
server-side session proof and rotation. Native networking owns credentials;
the renderer never receives them. See [native-auth-http-contract.md](native-auth-http-contract.md)
and [native-game-authorization.md](native-game-authorization.md).

Conflict resolution: retain the entire current main source tree at
0994e23c5bd9c52e526ee9ea5e4abd6dd55f0c68; preserve the historical PR #71 commit 2240d807856ff762e3fb21697fba56ebd9cb11ad in Git ancestry;
add only this explanatory document. No legacy controller, CORS exception,
HTTP admission changes, or test rollback. No production activation.
