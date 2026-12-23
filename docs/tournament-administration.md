# Tournament administration (experimental)

This draft adds server-side role authorization to the existing monthly tournament domain. It does not enable production, public registration, native routes, or automatic cheating sanctions.

## Roles

- Admin: create, freeze, advance, reschedule, cancel and publish; inspect staff audit history. No result review or private engine evidence.
- Arbiter: review results and decide appeals, inspect fixture evidence. The original reviewer's authenticated UUID must differ from the appeal reviewer's UUID.
- Reviewer: inspect evidence and dismiss or mark a pending tournament fair-play report reviewed. No account sanction or result override.

All staff must have verified, nondeleted accounts. Use separate staff and player accounts. A staff account cannot register for a tournament and a participant cannot administer that tournament. The existing web session, origin policy, bounded rate limits and database locks apply. No role or operator name is accepted from a client.

## Local provisioning

Apply migrations. Set NODE_ENV=development, ARENA_MONTHLY_ENABLED=1, and ARENA_MONTHLY_STAFF_ENABLED=1 with the existing loopback DATABASE_URL. Create and verify dedicated staff accounts through the existing account workflow. Explicitly grant a role from the trusted local database console:

    node --env-file=.env apps/api/scripts/monthly-staff.mjs grant USER_UUID admin "Initial tournament organizer"
    node --env-file=.env apps/api/scripts/monthly-staff.mjs revoke USER_UUID - "Organizer access no longer needed"

No initial administrator is created automatically. Grants/revocations have their own audit entries; no HTTP endpoint grants staff privileges. Role revocation serializes with authenticated actions. The existing local operator commands are not used for tournament decisions when staff mode is enabled. Legacy free-text reviewer identities are not accepted as independent authenticated reviewers; resolve legacy experimental fixtures separately before any release.

## HTTP contract

Cookie-authenticated GET /api/v1/staff/monthly lists allowed actions and recent months. GET /api/v1/staff/monthly/:month?offset=0 returns roster counts and a bounded page of fixtures. GET /api/v1/staff/monthly/:month/fixtures/:id exposes private evidence to arbiters and reviewers only; GET /api/v1/staff/monthly/:month/audit exposes recent audit to admins. POST /api/v1/staff/monthly/:month/actions accepts a role-specific exact JSON schema, with action and a 12–500 character reason. Review needs fixtureId and decision; appeal also needs appellantId; reschedule needs scheduledAt; report needs reportId and decision. Domain validation and publication holds are unchanged. Every successful mutation and private evidence access writes a stable-identity audit record in the same transaction. No email, password or session token is exposed.

## Web staff workspace

A verified signed-in user must pass GET /staff/monthly before the lobby displays the staff entry. The responsive English/Arabic dialog provides role-specific actions, counts, paginated fixtures, UTC scheduling, private evidence and appeal/report review, and an admin audit view. Every mutation requires justification and explicit confirmation. Closing the dialog, switching accounts or backgrounding the page clears private state. Native builds do not select this workspace. Client controls are not a security boundary; the server authorizes every request.

## Validation and release gates

Run npm run check, npm test, npm run test:api, npm run build, the browser suite and the recovery/failover workflows. Do not merge until exact-head CI is green. API and mocked Playwright regressions are included. Full execution requires the repository dependencies, database and browser. Verify exact-head CI and actual deployment security before merging or release. Production remains disabled; MFA/step-up authentication, privacy retention and a final operational/security review are still required before public competition.
