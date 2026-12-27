# Shared contracts and invariants

[Roadmap](ROADMAP.md) · [PR template](PR-TEMPLATE.md)

These are requirements for future changes. Names below are logical fields, not a new public API. Inspect the existing endpoint, DTO and native allowlist before proposing a compatible schema. A change to the wire format needs one integration owner, a version policy, sample fixtures and reader/writer compatibility tests.

## Identity and bootstrap

- Server derives identity, membership, role, entitlement and color. A game ID, cached profile, chosen color or client-side clock cannot grant access. Recheck permissions at each protected action and preserve the final transaction guard.
- A minimal home view needs session state, minimal public profile, resumable match reference and relevant tournament state when available. Preserve existing endpoints initially. Measure whether aggregation or deferral actually reduces requests. Do not block local play on profile, store or engine availability.
- Scope private data to account, room and session generation. On logout, revocation or room change, cancel or ignore stale responses and close subscriptions. Do not return credentials in bootstrap data.

## Move and delivery

| Stage | Required semantics |
| --- | --- |
| Command | Game ID through the route or envelope, stable clientMoveId, expectedVersion, from/to squares and promotion only when required. Server derives the actor. Preserve the current HTTP contract. |
| Repeated command | Same game, authenticated player, ID and payload yield one committed action. Reject mismatched reuse. Authentication and current membership still apply on retries. |
| Commit | Check session, seat, game state, clock, legal move, expected version and any fencing epoch. Atomically persist canonical move, clock, next version and essential effects. Acknowledge authoritative success only after commit. |
| Committed update | Carry a room reference, authoritative version, applicable move/state delta and clock information. Avoid full history per notification. A hint alone does not authorize a local transition. |
| Gap or loss | Ignore duplicate or stale versions for state changes. Allow validated same-version presence and clock refreshes. If a delta cannot apply cleanly, fetch missing contiguous updates or an authorized snapshot. Never advance on a gap. |
| Recovery | On reconnect establish a fresh authorized baseline and restore the canonical position, seat, pending clock action and result. Resolve uncertain commands before accepting competing actions. Never blindly replay a queue of offline writes. |
| Expiry | A command racing timeout, resignation or cancellation has one authoritative ordering. Return the current outcome on a committed timeout. Never duplicate settlement. |

```mermaid
sequenceDiagram
    participant P as Player
    participant G as Game owner
    participant D as Database
    participant O as Opponent
    P->>G: Command X, expected v42
    G->>D: Validate and persist v43
    D-->>G: Commit
    G-->>O: Committed update v43
    G--xP: Acknowledgement lost
    P->>G: Reconcile X
    G-->>P: Confirm state without a second move
```

**Shared fixtures:** repeated v43, v45 after v43, delayed v42, same ID with different promotion, valid command after revocation, stale owner epoch, pending manual press, switched account, invitation join during a blocked read and failure immediately before/after commit. Assert the same result on every supported transport.

## Time

Use a trusted server instant, deadline or remaining time, current running side, mode, increment and any pending press. Distinguish readiness from activation. Local rendering never finalizes an outcome. A scheduler retry must consult current durable state. See [V2-05](03-gameplay.md).

## Events and settlement

Downstream events have a unique event ID, schema version, event type, aggregate ID and version, server occurrence time and minimal payload. Preserve partition order per aggregate and define how to recover a gap. Use separate idempotency keys for durable side effects. Avoid embedding raw credentials, profile data, invitations or unnecessary game histories. Require explicit retention and replay policy. Provisional results remain distinct from finalized results.

## Compatibility and rollbacks

Add readers before writers for additive changes. Keep old endpoints and rejection semantics during transition. Use an isolated feature switch for new transport or routing. Never let two paths commit the same command independently. Prove mixed-version operation, switch-off recovery and data parity before removing old paths. Preserve the current game and client-facing version when a feature rolls back.
