# Royal Arena Experience 2.0 — integration gate

Baseline main: 519c55bd7f083230f4f8dc6b63a13770b96384d5
Player journey PR #63: 9708c1dcc60f465c043560e1374b56d7eb3e451f
Visual PR #64: 8b9f281d43aaf15a236cf84dafc60d4a5336c6f2

The initial integration merge commit 48468759458a3401ac2fe64ba082d6e42c562a08
preserves the exact blobs from both independent heads. The changed path
sets are disjoint (12 and 9). Both parents and all history are retained.
Neither source branch is rewritten. Unrelated Dependabot PRs are outside
this change.

## Joint review
- Existing DOM IDs required by the journey modules are preserved;
  generated account/search elements are not duplicated. The dynamic
  translation dictionary remains separate from the visual dictionary.
- Long recent-game labels wrap in the responsive lobby, including RTL.
  Generated recovery/rotation dialogs share visual tokens, explicit
  accessible descriptions and bounded scroll containers. Preserve an
  HTTP failure status when a gateway response is not JSON.
- Recompute the lobby time hint when Play again restores a previous preset.
- Extend real two-account matchmaking coverage to English immersive and
  Arabic mobile competitive presentation in the same game; both must show
  the committed move. Check the generated mobile search panel for overflow.
- Add guest-only integration regressions at 320x568 Arabic and 844x390
  English, including dynamic time help, generated dialog labels, focus,
  token clearing, duplicate IDs and overflow. No additional registration.
- Preserve all previous visual and behavioral tests, backend policies,
  assets, migrations, rate limits, CI and deployment configuration.

## Required before main
Run all seven workflows on the exact integrated head; review any failures,
not just the two separate PR checks. Check genuine multiplayer, ranked,
clock, account change, connection recovery and 2D/3D/replay regressions.
Do not enable automatic merge based on unverified required-check settings.
Keep main unchanged until the integrated gate succeeds.

Physical-device testing, screen-reader walkthroughs, formal WCAG
conformance, real email delivery and the existing Three.js chunk warning
remain separate verification/operational tasks. No production deployment.

## Failed CI follow-up
Runs 51043334156 and 51043299058 both exposed duplicate exact Email
labels in the login and recovery dialogs, and exceeded the 120-second
aggregate timeout for the combined two-account online scenario. The
separate behavior branch passed its online scenarios. No specific
failing online assertion was reported by the timed-out combined run.
Integrate the recovery-specific localized label and scoped account
selectors from the updated journey head. The combined online scenario
retains all real match, avatar, RTL, responsive, history, 503 recovery,
reload and resignation assertions; use separate named phase deadlines
(60/75/60/65 seconds), a 270-second total including cleanup, bounded
screenshots and concurrent independent page/portrait setup. No change
to queue lease, global Playwright timeout, rate limits or product
behavior. The new named step will identify any remaining bottleneck;
full reruns are required before merge.

## Second CI follow-up: live screenshot capture
On bef3a18, the push run 51050756557 identified the remaining error in
the named "Verify one authoritative match, both layouts and committed
move" phase: Chromium page.screenshot exceeded 15 seconds at the
desktop preview, after both players had paired and their boards,
avatars and match identities were confirmed. This does not establish
that the later move/recovery assertions passed; those still must run.

The three online preview PNGs are documentation only (not pixel
comparisons). Make this capture opt-in via ARENA_ONLINE_PREVIEWS=1,
with an explicit warning on capture timeout. No runtime exception or
functional assertion is suppressed. Mandatory desktop/mobile layout,
overflow, clock, avatars, real match, authoritative move, score sheet,
503 response, authenticated recovery, reload, resignation, and all
existing visual/3D/replay tests remain. Trigger the existing online
refresh handler immediately after intercepting the 503 snapshot to
avoid dependence on a background polling interval. The handler must
still receive the 503 and then a real 200. No changes to application
timeouts, security policy, or runtime code. Existing preview artifacts
may omit these three PNGs by default; other screenshot tests are intact.
Full exact-head CI is required before merge.
