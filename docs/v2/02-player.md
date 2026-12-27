# V2-02 to V2-04 · Player experience

[Roadmap](ROADMAP.md) · [Platform constraints](05-platforms.md) · [Validation](06-validation.md)

## V2-02 · From launch to play

**Primary paths:** [lobby](../../apps/web/src/lobby.js), [web shell](../../apps/web/src/main.js), [audio](../../apps/web/src/audio.js). Coordinate the shared entry point with V2-04. Preserve existing saved games, public/private matches, local and bot modes, difficulty levels, online and ranked play, history, PGN, replay, analysis, friends, player progression, rewards, collections, tournaments, reporting and staff access rules. Keep admin functions outside ordinary player flows.

- Show one primary action. Resume a current match when one is available. Otherwise offer quick play. A deliberate invite deep link must resolve to an invitation preview and explicit acceptance, never automatic redemption. Preserve the seat and match conflict rules. Prevent duplicate joins on double tap.
- Provide a visible secondary friend action, invite sharing and access to local/offline training. Keep the default decision small. Proposed initial quick play is casual 5+0 if supported, otherwise use an existing supported casual preset. Remember ordinary preferences without silently entering ranked games or tournaments. Show the time control before starting. Keep cancellation, resignation confirmation and reconnect reachable.
- The landing screen shows optional avatar, display name and rating or an unrated state. Surface a relevant tournament or active match when needed. Place detailed history, leaderboards, store, settings and advanced controls behind explicit navigation. Do not remove access to recovery, privacy or deletion.
- The board prioritizes the position, two clocks, last move, capture, check and necessary action controls. Preserve orientation, promotion, draw/finish handling, manual clock handoff where selected, replay controls and review access after the game. Never show live engine assistance during competitive play.

### Turn cue acceptance

| Event | Visible and audible behavior |
| --- | --- |
| Confirmed transition to the local player's actionable turn | A steady highlight around that player's seat or clock plus a distinct shape. One short local cue when audio is enabled and available. |
| Opponent turn or awaiting a manual clock press | Move the active-seat indicator appropriately. Offer the press action only when authorized. Do not play a false turn cue. |
| Duplicate version, presence update, profile refresh, resize, reconnect or replay | No duplicate cue. A fresh snapshot establishes the current state without replaying old turns. |
| Untimed, local two-player, AI, black orientation, 2D and 3D | Use the visible seat when the clock is absent. Infer the actor from the mode and seat, never from screen position alone. |
| Check, capture, mate, timeout and connection loss | Prioritize terminal and urgent feedback. Avoid overlapping sounds. Show an explicit recovery state when commands are unsafe. |

Remove repetitive visible “White to move” and “Black to move” labels in ordinary play. Keep localized accessible turn announcements, keyboard focus, adequate contrast, mute/volume and reduced-motion behavior. The indicator must work without sound, motion or color discrimination. No request for a cue. Allow interaction independently of cosmetic animation completion while preserving pending-command and turn checks.

**Proof:** run both languages and orientations at mobile, tablet and desktop sizes. Check keyboard and screen reader output, audio denied, one cue per transition, reconnection and a complete invited match. When changing the status presentation, migrate text-dependent tests such as [friends.spec.js](../../tests/browser/friends.spec.js) to assert game state, accessible status, correct active seat and opponent identity. Preserve their behavioral coverage and deadlines. Record before/after visuals and steps from [the layout suite](../../tests/browser/experience-visual.spec.js).

## V2-03 · Social sign-in and minimal profile

Start with [social-auth.ts](../../apps/api/src/social-auth.ts), [social-providers.ts](../../apps/api/src/social-providers.ts) and [social auth tests](../../tests/browser/social-auth.spec.js). Reuse the present accounts, sessions and provider identities.

- Offer Google and Facebook only when configured for the current origin and platform. Preserve the current sign-in method, verification, reset, recovery, logout, session revocation and account deletion. Keep local play available when services are offline.
- Use the minimum scopes. Do not require contacts, photo import or social posting. Missing email or duplicate display names must not cause account takeover. Bind provider subject and provider to the stable internal player ID. Reauthenticate to link identities. Do not merge solely on matching email. Keep existing competitive eligibility and consent requirements.
- Validate state, redirect allowlist, expiry, attempt binding, single use and provider identity on the server. Validate issuer, audience and nonce for OIDC. Keep provider secrets outside bundles and Git. Preserve same-origin web session cookies, origin/CSRF controls and final transactional revocation checks. Native clients use the separate [platform flow](05-platforms.md).
- Private profile edits require authorization. Expose only intended public fields. Defer extra requests until needed. A missing photo has a local fallback. Hide staff data and other users' private identifiers.

**Proof:** controlled provider doubles cover success, denial, unconfigured providers, missing claims, cancelled login, reused callback, identity conflict, expiry, account switch, revocation during a blocked action and deletion. Test each client’s permitted origin and reject cross-client credential reuse. Record separate real-provider verification only in an authorized test environment.

## V2-04 · Rendering and local storage

Start with [board.js](../../apps/web/src/board.js), [Service Worker](../../apps/web/public/sw.js) and [API client](../../apps/web/src/api-client.js). Retain editable Blender sources, classic shapes, light royal materials, coordinates, trays, movement and clocks. No visual redesign of the art pipeline by default.

- Keep Vite and Three.js. Introduce TypeScript incrementally where it improves state and protocol correctness. Measure before introducing a framework, WASM or worker boundary. Profile CPU, GPU, long frames, memory after repeated games, model decoding, upload and frame pacing.
- Provide playable 2D while 3D initializes or after context loss. Lazy-load optional scenes, analysis, shop, staff tools and detailed history. Deduplicate requests and cancel stale reads on navigation. Reuse resources, dispose of unused GPU objects and benchmark texture compression, instancing, render-on-change and adaptive quality with hysteresis. Preserve touch accuracy, camera and board readability.
- Version public immutable assets by content. Revalidate the release manifest and HTML. Cache only explicitly public versioned GETs. Stage a complete compatible release, fall back to the last intact one on partial failure and activate between matches. Never force a reload during play.
- Use local preferences for harmless settings and bounded IndexedDB for opted-in local training/history. Consider SQLite for a measured desktop need. Private responses remain no-store. No private snapshots, tokens, secrets, invitations, balances, eligibility decisions or queued online writes in general-purpose caches. User changes invalidate private memory, in-flight callbacks and stale UI. Keep same-origin restrictions and CSP.
- Local chess validation, animations, training AI, replay and time estimation are allowed. Only the server commits online moves, ratings, rewards, tournament starts and sanctions. Network recovery requests authoritative state before enabling uncertain actions.

**Proof:** compare cold/warm transfer and first playable time against V2-01B. Assert zero action-triggered API calls for piece selection, turn feedback, volume and local camera changes. Verify no shop, collection or full-history fetch just to display the main action. Exercise full storage, cleared cache, corrupt or stale assets, interrupted upgrades, sign-out and second-account isolation, blocked WebGL, context restoration, RTL and a low-spec GPU. Report observed performance separately from targets.
