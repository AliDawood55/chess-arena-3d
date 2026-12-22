# Royal renderer startup / bounded asset preparation

Base: PWA/mobile graphics branch. No Blender export, GLB geometry, texture,
light, shadow, camera, DPR preference, engine or native shell change.

Codex's Android SwiftShader/WebView profiling at ed34761 reports GLB
response completion reduced from 7076–7547 ms to 52–261 ms after native
preload, but total Royal readiness remained 17629–24322 ms. Those noisy
emulator samples are not physical-device performance evidence. The Blender
hall is already batched per material; do not blindly batch it again.

Implemented:
- Manifest request begins before synchronous environment/scene creation.
- Exactly 14 known embedded assets, fixed paths and byte counts. Bounded
  streaming buffers, GLB header verification, manifest/transfer deadlines
  that work without newer AbortSignal static methods. No new asset cache.
- Three workers fetch and decode instead of an unrestricted Promise.all of
  all 14 GLBs. Yield to the event loop around each parse. This caps
  concurrent work and input-buffer pressure; it does not move decoding off
  the JS thread and can trade total latency for responsiveness. Compare on
  devices rather than claiming a startup speedup without measurement.
- Stage all models, validate board squares and piece dimensions before the
  existing swap. Abort outstanding transfers on failure, await outstanding
  parsers and dispose all staged resources once. Preserve procedural
  fallback on failed validation; switch to 2D on a failed installation.
- Build six procedural shapes rather than twelve; share immutable geometry
  between white and black templates while preserving their own materials.
  This avoids duplicate fallback geometry construction/uploads. All 14
  authored models remain unchanged.
- Dev and explicit Vite renderer-profile mode expose data-royal-profile:
  environmentMs, initialFrameMs, manifestMs, summed downloadMs and parseMs
  (overlapping durations, not sequential wall time), totalMs of the load
  pool, bytes/files/peakActive, validationMs, installMs, royalFrameMs since
  createBoard entry, royalRenderCpuMs and Three render calls/triangles at
  first Royal render. CPU render duration is not GPU completion, nor
  requestAnimationFrame a guarantee of display presentation.
  No profiling data is transmitted.

Regression: unit tests use actual Three geometry/material objects and
controlled transport fixtures to verify concurrency, exact counts,
cancellation, failure disposal and fallback sharing. Browser Royal art
test logs measured CPU/Three counters for real generated assets and tests
a truncated GLB without replacing the valid procedural board. Existing
motion, picking, GPU cache, mobile graphics and 2D tests remain mandatory.

Reproduction in a workspace with generated art:
npm run art:generate
npm test
CI_ROYAL_REQUIRED=1 npm run test:browser -- tests/browser/royal-art.spec.js tests/browser/gpu-cache.spec.js tests/browser/mobile-pwa.spec.js

For a separate debug profiling build, use Vite mode renderer-profile;
this is not native-test mode and does not enable a privileged bridge.
Compare cold and warm runs, same viewport and graphics preference,
at least five repetitions per device/configuration. Record resource
timing and data-royal-profile plus native frame pacing/peak memory.
Actual hardware, energy and before/after measurements are pending.
No production deployment, native files or quality downgrade.
