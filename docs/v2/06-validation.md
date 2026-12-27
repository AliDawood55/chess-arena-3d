# V2-16 · Validation and release evidence

[Roadmap](ROADMAP.md) · [Baseline](01-baseline.md) · [PR evidence](PR-TEMPLATE.md)

## Proposed targets, not measured results

| Metric | Starting target | Measurement boundary |
| --- | --- | --- |
| Accepted server move | P95 < 50 ms, P99 < 100 ms | Admission through required commit, including queue and game lock wait. Report failures separately. |
| Same-region visible update | P95 < 150 ms | Sending a move to the opponent's first visible updated state under a stated network profile. Separate animation completion. |
| Warm home | P95 < 1 s | Navigation to enabled primary action on a named reference device and build. Report cold start too. |
| Local selection | P95 ≤ 50 ms | Pointer or keyboard input to visible selection. No selection-triggered API calls. |
| Gameplay errors | < 0.1% | Unexpected errors, drops and timeouts divided by attempted valid commands. Report overload rejections and invalid requests separately. |
| Availability | Proposed 99.99% | Define observation window, eligible journeys and outage policy before tracking. A short test cannot establish monthly availability. |
| Integrity | Zero violations in the declared test set | No double move, duplicate settlement, early tournament start, cross-account leak or lost acknowledged move within the agreed durability boundary. |
| Rendering | Target 60 fps where sustained, graceful 30 fps tier | Record frame-time percentiles around 16.7/33.3 ms budgets, input, thermal behavior, memory and actual quality tier. |

Use independent runs, described sample sizes and distributions. Keep attempted, admitted, rejected, committed, observed and lost counts. Validate client-side generator capacity. Avoid averaging percentiles. A result with unreliable clocks, insufficient samples or overloaded generators is inconclusive.

## Capacity model and escalation

At 1,000,000 connected users all actively playing head-to-head, 500,000 matches at one move per five seconds per match imply 100,000 moves/s. One move/s implies 500,000 moves/s. With two outgoing 250-byte messages per move, the first example is about 400 Mbit/s of outbound payload before protocol overhead. A hypothetical 300-byte record at 100,000 moves/s is 108 GB per peak hour before indexes, replication and WAL. These are planning calculations only.

- Report registered accounts, daily active users, concurrent authenticated connections, concurrently active players, rooms, spectators, simultaneous HTTP requests and committed moves/s independently.
- After the existing bounded profiles, progress through 1k, 5k, 10k, 25k, 50k, 100k, 250k, 500k and 1M actual connections only on approved isolated infrastructure. Do not expand the existing CI driver's caps to simulate this. Use separate distributed generators and record their pressure and synchronization. Evaluate k6, Artillery or purpose-built clients by measured fidelity.
- Include idle lobbies, mixed time controls, private/ranked matches, high-demand tournaments, hot spectators, lawful moves, resignations, history, reconnect bursts and independent analysis workloads. Use local test doubles for external dependencies. Test the tournament capability separately from platform concurrency.
- Propose warm-up followed by 30 minutes of steady state per level and a 6–24 hour soak at a funded target. Include controlled spike, stress, reconnect and failure scenarios. Set a maximum duration, resource ceiling, emergency stop and cleanup owner before running. Stop on an integrity violation, unsafe saturation, uncontrolled queue growth, unexpected outbound traffic or invalid measurements. Never test public endpoints or real users.
- Estimate capacity separately for gateway connections, network, CPU, RAM, game ownership, WAL, database locks and storage. Include failover headroom. Report actual cost per 10,000 sustained connections only when cost data exists. Do not extrapolate a pass to untested levels.

## Coverage matrix

| Area | Minimum evidence |
| --- | --- |
| Play | Legal history parity, checkmate, draw, repetition, castling, en passant, promotion, manual and automatic clocks, invitation join, reconnect, race with resignation/timeout, unchanged render and no duplicate cue. |
| Security | Session revocation while blocked, ambiguous cookie rejection, provider replay rejection, private room isolation, role checks, rate limits, account deletion and no cross-account cache state. Review dependency reports and changes to exposed routes. |
| Tournament | Registration, check-in, selection, pairings, early/late boundaries, parallel scheduling, no-show review, appeals and single final settlement. Never enable public competition as a test shortcut. |
| Resilience | Slow client, API replica loss, ownership transfer, Redis/cache unavailability, event backlog, replica lag, primary fencing, restored backup and region isolation at applicable stages. Record RPO, RTO, unresolved cases and player-visible behavior. |
| Product | Arabic RTL and English, keyboard, screen reader, mute, reduced motion, portrait/landscape, 320px to desktop, 2D/3D, interrupted downloads and low graphics tier. Include Galaxy S25 Ultra and integrated-GPU Windows hardware when available. Label simulated results. |
| Distribution | Windows lifecycle, build signatures and license inventory, web regression, Android test build, iOS simulator and physical device evidence separately. Keep missing coverage explicit. |
| Fair Play | Existing detector tests and seeded evaluation with counts, withheld cases and coverage. No action on real accounts based on synthetic outcomes. |

## Existing commands

Select suites according to changed paths. The offline V2-01A task needs only its own built-in Node tests. From the repository root for a normal development checkout, follow [setup](../../README.md) and [the current package scripts](../../package.json). Use the separate [mobile toolchain](../../mobile/README.md) for native work.

```sh
npm ci
npm run check
npm test
npm run build
```

For the suites below first configure a disposable test PostgreSQL instance and the project test environment. Run browser groups through the existing runner to keep their independent authentication budgets. Do not point migrations or tests at production.

```sh
npm run db:migrate
npm run test:api
npm run test:distributed
npm run test:browser
npm run --silent evaluate:fair-play -w @arena/api -- 20261224
```

Run `npm run art:validate` and `npm run shop:validate` with the expected art assets for graphics changes. Gateway checks require the isolated distributed stack and relevant monitoring prerequisites. Confirm which workflows actually ran on the PR head. Never edit CI just to make a failing status disappear.

## Definition of done

1. Link task IDs to acceptance cases, actual changed paths, base and head SHA. Distinguish planned, implemented, tested, skipped and blocked work.
2. Provide reproducible commands and sanitized evidence. For performance work include comparable before/after runs. For visual work include nonprivate Arabic/English examples. For data work include migration and recovery checks.
3. Verify existing supported clients, access controls and rollback. Document switches, cleanup, missing device or integration checks and outstanding risks. Do not suppress failures by extending timeouts or deleting assertions without a justified independent reason.
4. Review changes on `sub-main` and rerun affected integration checks on the combined revision. Any merge to `main`, live deployment or real-user rollout is a separate owner decision.
