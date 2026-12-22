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
