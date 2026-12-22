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
