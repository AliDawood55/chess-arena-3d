# Native game authorization: internal transaction guard

This change adds a reusable, unexposed session guard and PostgreSQL regression tests.
The guard uses the access digest and the authenticated user together, checks all three
expiration boundaries and holds a shared row lock for the caller's transaction.
It rechecks expiry after acquiring that lock. Invalid proofs return 401.

Do not wire it to game mutations yet. Game settlement may acquire user locks;
rotation/revocation acquires user then session locks. Holding a session lock
while acquiring a user lock can introduce a deadlock. Review the full lock graph,
including ranked settlement and invitation redemption, before selecting a common
ordering or retry policy. The guard alone does not authorize game membership.
No new game routes, native bridge, or production permissions are enabled.

Matchmaking stores web session hashes in durable tickets. Native tickets need a
stable family identity and expiry/revocation checks without treating access
rotation as a new search or accepting a web credential as a native credential.
SSE requires separate exact origin and bearer validation plus membership/session
revalidation at each notification/heartbeat. No cookie fallback.
