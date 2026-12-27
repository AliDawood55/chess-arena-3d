# Codex handoff for Royal Arena V2

The owner-facing [roadmap](ROADMAP.md) and [requirements index](README.md) are in Arabic. The prompts below can be pasted directly into Codex. Select one task per checkout. This file is a handoff document. It does not assign or start a task by itself.

## Working agreement

- Repository `AliDawood55/chess-arena-3d`. Start from the newest `origin/sub-main`. Use a dedicated `v2/<task>-<topic>` branch and target `sub-main` for review. Do not push implementation to the integration branch or main, merge, publish builds, spend money, or enable production services under these tasks.
- Read applicable repository instructions, the task brief, [contracts](CONTRACTS.md) and [validation plan](06-validation.md). Inspect current code and relevant open work. Do not erase local changes or overwrite someone else's branch. If a task already has a branch, coordinate before creating a competing implementation.
- Keep each diff inside the assigned write paths. Reading integrations elsewhere is expected. For a shared edit, describe the minimal interface change and coordinate it separately. Shared paths include root manifests, lockfiles, CI, migrations, public contracts, translations, the web entry point and this roadmap.
- Preserve compatibility with current mobile clients, the web, local 2D/3D play, old sessions, existing account recovery, and deployment gates. Preserve session revalidation, database membership filters, rate limits, clock authority and the no-automatic-sanctions policy. Do not relax assertions to obtain green CI.
- Never run workloads against public services or live accounts. Use synthetic fixtures, approved isolated environments and existing test guards. Redact raw identifiers, links and credentials before producing evidence. Do not commit generated reports, binaries, screenshots or dependency trees as part of these measurement tasks.
- Report the ending SHA, base branch, changed paths, actual commands/results, checks skipped with reasons, measured limits and rollback. Use [the PR template](PR-TEMPLATE.md). When GitHub writing is authorized, publish only the task branch and a draft PR to `sub-main`. Otherwise return the diff and proposed PR text.

For a fresh checkout with no existing task branch, the first task starts with:

```sh
git status --short
git fetch origin sub-main
git switch -c v2/01a-pressure-report origin/sub-main
git rev-parse HEAD
```

## Prompt A · start here

```text
Work in AliDawood55/chess-arena-3d from the latest origin/sub-main.
Read docs/v2/README.md, docs/v2/CODEX.md, docs/v2/01-baseline.md and docs/v2/06-validation.md.
Implement only V2-01A on v2/01a-pressure-report. Write only tests/load/v2/**.
Read tests/load/tournament-pressure.mjs and .github/workflows/tournament-pressure.yml.
Build an offline Node.js ESM report reader/comparator and small synthetic fixtures,
using only built-in modules. Do not import or execute the load driver, connect to
a network/database, change the driver, edit CI, install dependencies or modify application code.
Respect the v1 report fields, comparison rules, redaction and failure cases in V2-01A.
Run node --test tests/load/v2/*.test.mjs and demonstrate the CLI on both compatible
and incompatible fixtures. Label all fixture output synthetic. Include a short README.
Follow the working agreement and PR template. Do not merge or deploy.
```

## Prompt B · independent browser work

```text
Work from origin/sub-main on v2/01b-browser-baseline. Follow docs/v2/CODEX.md.
Implement only V2-01B from docs/v2/01-baseline.md. Write only tests/v2-browser/**.
Use existing Playwright tooling with a separate opt-in config and documented command.
Measure a clean and a repeat visit, menu traffic and local piece selection in Arabic
and English. Keep request counters scoped to the action and report route categories only.
Avoid live OAuth, remote hosts, raw traces, private identifiers and signed URLs.
Keep current test discovery, production code, package files, CI and tests/load/** untouched.
Prove the report calculations with deterministic tests. Distinguish actual browser
measurements from fixture data and explicitly report unavailable device/browser coverage.
Follow the PR template. Do not merge or deploy.
```

## Later tasks

Replace the task ID and scope below after checking dependencies and assigning one owner for each shared file.

```text
In docs/v2/ read README.md, ROADMAP.md, CODEX.md, CONTRACTS.md and 06-validation.md.
Implement only <task ID and acceptance cases> from its linked specification.
Base and PR target: sub-main. Branch: v2/<task>-<topic>. Write scope: <paths>.
Identify dependencies and shared contracts first. Reproduce the baseline, make the
smallest compatible change, test success, failure and recovery, and document rollback.
Use docs/v2/PR-TEMPLATE.md. Do not merge, publish a release or change production gates.
```
