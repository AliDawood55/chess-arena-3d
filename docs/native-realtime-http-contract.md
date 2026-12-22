# Native realtime test contract

GET /api/v1/mobile/games/:id/events is enabled only by the explicit loopback test option. Native HTTP callers send Accept: text/event-stream and Authorization: Bearer ma_...; cookies, browser origins, query strings and refresh proofs are rejected. No CORS relaxation. This is a native networking test contract, not a working WKWebView fetch configuration.

The existing shared LISTEN connection, admission limits, per-user stream limits, membership checks, backpressure and heartbeat logic are reused. Native access and family deadlines are checked on connection and before each notification/heartbeat; rotation or revocation closes the old stream on revalidation. The client must fetch an authoritative snapshot after reconnect. Existing web cookie paths remain unchanged.

Production activation, exact bundled origin/transport design, physical-device tests, and mutation/matchmaking lock ordering remain gated.
