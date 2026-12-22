# Final mobile acceptance candidate

This isolated development branch assembles exact snapshots from the four
draft PRs without changing main or closing or merging the original PRs.

| Source | Revision |
| --- | --- |
| Renderer / PWA #68 | a289bcb51b060cc7f100a5abbb00263bfd99091a |
| Shared transport #69 | bb7f4a2f9aa40919e31c1b5822cc831bf6fe8956 |
| Native API #70 | 19a82f759d51d982b551dd2f697c57549b548b06 |
| Android / Apple #72 | 269c2059ac936fe011754e915585cdf5bc1f8a0d |

Assembly commit fc10e93729247bee831c07560883cf48a2f12363, tree
1a4d6c31a0f50f8faace8775d7b1a38b50012562. Exactly 221 disjoint changed
paths across the four source branches, preserving Git file modes and blobs.
Subsequent acceptance fixes are separate commits.

## Acceptance changes

Native builds now use the checked-out source without runtime source
rewrites or a stale detached integration tree. The native startup keeps
the playable flat board visible through model installation, switches to
the same game's 3D state only when still requested, and preserves web
startup behavior. The native local test uses the shared explicit HTTPS
listener rather than a second HTTP proxy. The prior device measurements
and APK digest belong to the old reviewed snapshot, not this branch.

## Verification gates

- Existing root CI validates the integrated web, DB, replicas, browser,
  clocks, queue, backup and gateway tests.
- Final native platform acceptance independently builds the three
  verified engine-free profiles, runs the real native API contract,
  compiles Android debug and test APKs, runs JVM tests and lint, inspects
  APK inventory, and asserts the release gate remains closed.
- Standard public GitHub macOS runner attempts the real Swift package
  tests and unsigned generic iOS simulator compilation. Availability of
  the required Xcode 27 toolchain is checked, not assumed. No signing
  credentials or deployment.
- Android CI APK is a build/JVM-tested artifact, not a replacement for
  emulator instrumentation on the latest revision.
- Re-run actual Android live instrumented flow, second browser UI,
  Apple simulator/device acceptance, verified link handoff, physical
  GPU/battery/thermal/network tests and production security review.
- No domain association or privileged release bridge is enabled.
  Owner approval, privacy/retention, signing and licensing remain gates.

No publishing, release artifact, live database or paid service is
configured. A failed or missing required check must remain visible.

## First acceptance run — toolchain setup corrections

Run 51187752089 passed the shared native API contract and all three
engine-free builds. Android stopped before compilation because sdkmanager
was absent. Apple stopped at SwiftPM manifest resource discovery; the runner
reported Xcode 26.6. Pin SDK provisioning to the reviewed setup-android
revision, verify SDK 37 and Build Tools 37.0.0, and restrict SwiftPM to its
intended native library files (not app resources). Swift core tests run
independently of the full app toolchain. The app job explicitly selects an
installed Xcode 27 or newer and fails visibly if none is available. No
Android or Apple compilation success is claimed for the first run. Do not
relax release protections or merge before the applicable acceptance gates.

## Reconciliation with main

All four foundational PRs #68, #69, #70 and #72 are merged at main
3f3c6fd124928baa6fa3089f7505f1a200a2f82c. This candidate explicitly includes that main commit in its
ancestry. All main file modes and blobs remain unchanged except the nine
reviewed candidate improvements in the three web renderer files,
mobile README, Swift package, three native scripts and browser regression.

Run 51188366885 passed the real native contract, all three engine-free
builds and all 12 Swift package tests (zero failures on macOS). The Apple
app still requires unavailable Xcode 27. Android SDK 37 was not found by
the older sdkmanager on the stable channel. Prefer the installed current
manager and search the official preview-inclusive channel for the exact
reviewed packages. Missing exact tools remain a visible failure. No
release or production activation and no lower toolchain substitution.

## Correct hosted toolchain identifiers

Run 51192888074 reproduced the SDK package lookup failure and missing
Xcode 27 on the generic macOS image. The official Ubuntu 24.04 hosted
runner inventory lists the Android platform as android-37.0 and Build
Tools 37.0.0. Use that exact SDK package ID (not android-37) and verify
both the android.jar and aapt2 before Gradle. The Gradle compileSdk and
Capacitor versions remain unchanged. Android 17 setup documentation
specifies integer compileSdk 37.

GitHub's standard runner reference lists xcode-27 as a free standard
ARM64 runner for public repositories. Select that image for apple-app,
retain the Xcode version verification, and compile the real unsigned
app. Do not use the xlarge image, skip checks or change release gates.
References:
- https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md
- https://developer.android.com/about/versions/17/setup-sdk
- https://docs.github.com/en/actions/reference/runners/github-hosted-runners
- https://blog.github.com/changelog/2026-10-15-xcode-27-runner-image-generally-available/

The preceding run passed assets/contract and Swift package tests, not
native app builds. The corrected jobs must execute successfully before
acceptance. No paid service, dependency downgrade, or release enablement.


## Ranked browser stability and final acceptance

Run 51193866864 succeeded in all native platform jobs: shared assets and
real native contract, Android build/JVM/lint/APK checks, 12 Swift package
tests and unsigned iOS simulator compilation with Xcode 27. These are
not physical-device tests. For the same source revision, push validation
51193866808 passed all 68 core and 5 online browser tests and the gateway
suite. Pull request validation 51193876170 passed all 68 core tests but
its ranked browser scenario exhausted the overall 120-second timeout.
The log did not identify the exact stalled action; no Elo, authorization
or persistence assertion was shown to fail.

Ranked now uses named and logged protocol phases, bounded API/database
operations and a separate overall ceiling. Optional screenshots follow
the existing online-test opt-in policy (ARENA_ONLINE_PREVIEWS=1), with
a short capture deadline. Free the unverified browser after its denial
check and keep both verified browsers' assertions. The pair phase fits
within the unchanged server search lease. All original registration,
verification, one-game identity, Elo, Arabic and fair-play persistence
assertions remain, with an additional exact report HTTP/JSON assertion.
No production timeout, lease, authentication, authorization, ranking or
database business logic is changed, and no failure is retried or ignored.

A separate required ranked-browser acceptance job repeats the entire
real scenario three times, without retries, with fresh disposable
PostgreSQL data and the same verified Royal models. The full root
browser and gateway suites remain required. The new run must pass
before merging. It is not guaranteed in advance; the added phase
diagnostics identify the failing action if timing still exceeds a
bounded budget.

Retained the documentation-only reconciliation from PR #71, merged
into main at e8680923a44422c2bbcd546af788b71daddebc71; no obsolete CORS or auth implementation restored.
