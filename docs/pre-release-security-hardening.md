# Pre-release security hardening (second engineering pass)

Baseline main: c12c478. All changes are defensive, limited to the
repository and isolated test accounts. No live penetration testing,
production system access, deployment or ranked enablement occurred.

## Confirmed code weaknesses and changes

1. Game access control / availability: previous player-facing game reads
   and writes acquired a game row lock before checking membership. A
   valid nonmember knowing a game identifier could contend for that row.
   Scope membership in SQL before locking on reads, moves, resignations
   and clock presses. Internal expiry and token-capability redemption
   use their separate authorization paths. The new regression holds a
   real PostgreSQL game lock and verifies all four nonmember operations
   return 404 without waiting for the lock to be released.
2. Credential stuffing: IP-only login admission did not independently
   cap guesses against one email across replicas. Add a shared fixed
   window budget (20 valid-format login attempts per normalized email
   per 15 minutes), before password hashing, equally for nonexistent and
   registered addresses. Retain IP and hash-concurrency limits. The
   regression exercises two separate API instances and normalization.
   A temporary targeted lockout is still possible; production should add
   risk-based challenges, recovery delivery and monitored abuse policy.
3. Browser request isolation: existing mutation Origin checks did not
   cover ordinary GET/HEAD requests. Some GET paths update presence or
   finalize expired games. Reject explicitly foreign Origin and
   non-same-origin Fetch Metadata contexts centrally, including GET/HEAD,
   before database or body work. Same-origin browser and native clients
   without these optional headers remain supported. This is additional
   protection, not authentication or a replacement for Origin checks
   on writes.
4. Recovery verification: validate that the restored deadline index is
   present, valid and ready; update stale schema documentation to 016.

## Dependency and supply-chain checks

The new npm audit workflow checks the exact workspace lockfile,
including development dependencies, fails on high/critical advisories
or audit errors, and retains the JSON results (including lower severity
findings). It runs on pushes, PRs and weekly. Dependabot proposes npm,
Dockerfile and GitHub Actions dependency updates; no automatic merge.
Review any advisories and upgrade with regression tests, not a blind
npm audit fix --force. This does not scan every container OS package,
historical secret, Blender binary, or native engine binary. Base image
digest pinning and an image scanner are separate production gates.

## Release gates still outside this patch

- Production requires HTTPS, correct trusted proxy, restricted database
  and operator roles, managed secrets, encrypted backups and verified
  real email transport. The included Docker Compose files are local-only
  examples, not public production infrastructure. Do not expose them.
- Verify repository access, branch protections, GitHub secret scanning
  and historical credentials with authorized repository administration.
- Perform independent authenticated testing on an isolated staging
  environment; test physical devices and realistic resource exhaustion.
  Existing per-IP/per-account controls, DB timeouts, process caps and
  private monitoring mitigate abuse but cannot guarantee availability.
- Already admitted requests can finish while a session is being revoked.
  External chess engines, collusion and cross-device cheating cannot
  be ruled out. Keep production ranked disabled and rewards paused.
- Review actual npm audit output and exact-head CI before merge.
  No claim of a clean full audit or absence of vulnerabilities until
  evidence exists. No automatic sanctions or deployment changes.

See security-audit.md and final-integration-review.md for existing
controls and prior validation. This is a targeted additional review,
not a line-by-line independent security certification.
