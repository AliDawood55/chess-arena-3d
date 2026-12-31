# V2-04C · Royal rendering checks

Run from the repository root in a prepared development checkout with the existing locked dependencies and Playwright Chromium. Use a disposable local build. The browser scripts use the [V2-01B fixture](../v2-browser/README.md) and never require a game service, database or credentials.

## Verification

```powershell
node --test tests/v2-rendering/*.test.mjs
npm run build --workspace=@arena/web
node --test tests/v2-rendering/recovery.mjs
$env:ARENA_MEASURE_3D='1'
npx playwright test --config tests/v2-browser/playwright.config.mjs --repeat-each 3
npx playwright test --config tests/v2-browser/playwright.config.mjs --repeat-each 2 --grep "en guest 3d" --output test-results/en-first
Remove-Item Env:ARENA_MEASURE_3D
```

Compare the same commands and browser on the base and candidate in separate checkouts. Keep generated reports private. The English-only run puts English first to check process warm-up. The combined run begins with Arabic. Measure each language and view separately before pooling visits. Include slow samples.

The deterministic tests use the real GLB mesh data with image decoding stubbed in Node. Browser recovery exercises missing, damaged and interrupted responses, Chromium WebGL loss and restoration, an Arabic guest and a synthetic equipped account. Only the account, shop and logout calls needed by that scenario are stubbed on top of the guest fixture. Other private endpoints are unavailable. The existing client continues in 2D for that tab after context loss.

## Separate instrumented run

```powershell
npm run build --workspace=@arena/web -- --mode renderer-profile
node tests/v2-rendering/profile.mjs
```

Use the regular production build again for V2-01B. Instrumentation adds overhead. The profile observes a fresh English 1440 × 900 page with software rendering requested by default. It checks idle rendering, cursor movement, camera updates, a keyboard move and five returns to play. The canvas digest compares the initial rendered pixels on the same machine and browser. No screenshot is saved.

- The app reports time spent waiting for the manifest, summed GLB transfer and parse spans across three workers, validation, installation and first draw submission. Overlapping spans must not be added to estimate wall time. The initial Royal frame includes a shadow pass.
- The probe records WebGL calls, bufferData input sizes and create-minus-delete counts. These indicate driver work and resource lifetimes. They cannot determine VRAM residency. Shader compile and link calls often return before the GPU finishes. Long tasks are observed through the opening sample.
- For alternating wheel inputs, compute callback rate as 1,000 times the sample count divided by the sum of frame intervals in ms. Use nearest-rank P50 and P95. This measures browser callbacks during camera changes. It cannot measure physical presentation.
- CDP heap and backing-store samples follow forced GC at entry, after one re-entry, every five re-entries and at the final re-entry. Check trends separately. Bounded observations cannot exclude longer-term leaks.
- The cursor assertion is specific to this change. For a baseline run with the probe alone on 49ba5da, expect four additional scene renders for the four arrow keys.

## Physical GPU profile (Windows)

The same probe supports opt-in headless Google Chrome with ANGLE D3D11 on the measured Intel Iris Xe and NVIDIA RTX 3050 Ti Laptop GPUs. Software fallback is disabled and the actual Royal canvas renderer string must match the requested adapter. A different adapter fails the run rather than silently switching. Install Chrome separately; the default software run still uses Playwright Chromium.

From each disposable, dependency-locked checkout, prepare the pinned engine and build the renderer-profile output:

```powershell
npm run build --workspace=@arena/web -- --mode renderer-profile
$env:ARENA_PROFILE_GPU='intel' # or nvidia; unset for software
$env:ARENA_PROFILE_WHEELS='600' # 25..1200; default 25
$env:ARENA_PROFILE_REENTRIES='20' # 5..50; default 5
node tests/v2-rendering/profile.mjs
```

For the base checkout, copy this test probe only (not application files) and set ARENA_PROFILE_BASELINE=1 to expect cursor draws. Compare both revisions on the same adapter and browser; record raw output privately. Reset the four ARENA_PROFILE_* environment variables between experiments. The JSON records adapter identity, browser and Node versions, sample count and re-entry count. The rAF intervals are a CPU/browser cadence proxy, not GPU duration or display FPS. See [physical GPU evidence](../../docs/v2/evidence/04c-hardware-validation.md).

## Scope and follow-up

The board already loads on demand, owns its models across matches, suspends the hidden surface, reuses contact and theme textures and limits Royal work to three workers. Optional packs already cancel obsolete requests. Keep the existing quality policy, scene lighting, materials, movement, clocks, and per-tile picking. Sharing is confined to identical static geometry within one validated board. A startup fence lets the loader run while reflection work is pending. A failed fence, input, asset completion or the 150 ms budget ends deferral of the procedural frame.

Keep the online-first service worker unchanged. Only the existing public content-hashed build assets qualify for immutable caching. Leave unversioned models, HTML and manifests on the current release policy. Any future persistent GLB cache needs a public versioned asset manifest, atomic release staging, rollback to the last complete release and activation between games coordinated with integration. Never include API or account data.

Before testing instancing or shader warm-up, profile the same camera loop on integrated and mobile GPUs. Verify first visible feedback on slow connections and compare cold shader work separately. The software run alone cannot justify changing quality or removing independent square meshes.
