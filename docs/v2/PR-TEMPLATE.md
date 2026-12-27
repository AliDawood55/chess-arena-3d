# V2 change review

Copy the relevant sections into the PR description. Target `sub-main`. Replace placeholders and remove unused sections, explaining any skipped checks.

## Scope

- Task ID and acceptance cases
- Owner, working branch, base SHA and tested head SHA
- Changed paths and explicit exclusions
- Parallel work, contracts touched and integration owner
- User-visible behavior in Arabic and English where applicable

## Evidence

| Scenario | Environment and command | Baseline | Candidate | Outcome and evidence |
| --- | --- | --- | --- | --- |
| Primary behavior | | | | |
| Failure and recovery | | | | |
| Backwards compatibility | | | | |

Specify synthetic versus observed data, device or emulator, warm-up, duration, sample counts, request mix, errors, thresholds and unavailable measurements. Include sanitized links or screenshots only. Do not paste tokens, invitation URLs, real user records or raw traces.

## Rollout and rollback

- Default behavior and any feature switch
- Migration order, compatibility window and reverse path
- Failure signals, rollback procedure and post-rollback verification
- Remaining risks, skipped checks, next task and required decisions

## Review

- [ ] Scope checked against the assigned paths and `docs/v2/CONTRACTS.md`.
- [ ] Applicable validation from `docs/v2/06-validation.md` evidence is attached and limitations disclosed.
- [ ] Authorization, clock authority, idempotency and recovery remain intact.
- [ ] No secrets, unintended release, direct production traffic or automatic sanctions.
- [ ] Combined revision follow-up identified for the integration owner.
