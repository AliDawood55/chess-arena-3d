# V2-04C physical GPU validation (2026-12-31)

## Scope

Compare [49ba5da](https://github.com/AliDawood55/chess-arena-3d/commit/49ba5da6dd8b61386dfac5b667e38a26c3bfafcf) with the [combined b6eb135](https://github.com/AliDawood55/chess-arena-3d/commit/b6eb135906c7253553a1c20c7f9c6b1bead49e07) after [PR #96](https://github.com/AliDawood55/chess-arena-3d/pull/96). Only the test probe and documentation change here; no application, assets, quality policy or routing changes. No deployment.

Windows x64; Intel Core i7-12700H; Intel Iris Xe driver 30.0.101.2079; RTX 3050 Ti Laptop GPU (4 GB), driver 610.47; Chrome 159.0.8154.113, headless, 1440 x 900; Node 24.17.0; Playwright 1.66.1; Vite 8.4.4; Three.js 0.187.0. Offline locked installs, pinned Stockfish assets staged and checked, renderer-profile builds and gzip compression. Local V2-01B guest fixtures only; no production traffic or credentials. Chrome was used because the Playwright full Chromium executable was absent. ANGLE D3D11 with software rasterizer disabled; Royal canvas renderer verified in every run.

## Initial short runs

Two fresh processes per revision per GPU, 25 alternating wheel inputs and five re-entries. Order within each GPU: base, combined, combined, base. All eight passed.

| GPU | Base first Royal submission (ms) | Combined (ms) | Mean reduction |
|---|---:|---:|---:|
| Intel | 1587.0, 1460.3 | 1308.7, 1252.7 | 15.95% |
| NVIDIA | 1947.7, 1694.8 | 1630.7, 1582.4 | 11.79% |

These are times from board construction to first Royal frame submission, not click-to-presentation. Mean values are descriptive only. Candidate startup draw totals were 348 and 733 on Intel and 733 and 733 on NVIDIA, versus 927 in all base runs. Procedural fallback may still be drawn when the fence stops deferring, as intended. No general first-feedback speedup claimed.

## Extended probe

One fresh process per revision per GPU, 600 alternating wheel inputs (~10 s at 60 callbacks/s) and 20 re-entries. Order: Intel base/combined, NVIDIA base/combined. All four passed (2,400 intervals, 80 re-entries). No warm-up discarded.

| Metric | Intel base | Intel combined | NVIDIA base | NVIDIA combined |
|---|---:|---:|---:|---:|
| First frame of any kind, ms | 742.8 | 1166.1 | 1291.9 | 1243.6 |
| First Royal frame submission, ms | 1198.4 | 1166.1 | 1724.4 | 1659.6 |
| Initial WebGL draws through Royal sample | 927 | 348 | 927 | 733 |
| Buffer uploads | 541 | 234 | 541 | 370 |
| Upload input bytes | 4383868 | 3391404 | 4383868 | 3683452 |
| Four cursor keys draws | 568 | 0 | 568 | 0 |
| Idle 500 ms draws | 0 | 0 | 0 | 0 |
| Wheel callback rate / s | 60.02 | 60.02 | 60.02 | 60.02 |
| P50 / P95 / P99 callback interval, ms | 16.7 / 16.8 / 16.9 | 16.7 / 16.8 / 16.9 | 16.7 / 16.8 / 16.9 | 16.7 / 16.8 / 16.9 |
| Maximum interval, ms | 17.1 | 17.3 | 17.2 | 17.0 |
| Net WebGL buffer handles, entry / 20 | 398 / 398 | 227 / 227 | 398 / 398 | 227 / 227 |
| Net texture handles, entry / 20 | 12 / 12 | 12 / 12 | 12 / 12 | 12 / 12 |
| Post-GC heap, entry / 20 (decimal MB) | 7.32 / 8.61 | 7.06 / 8.45 | 7.32 / 8.61 | 7.15 / 8.52 |
| Post-GC backing store after 20, bytes | 5057085 | 4358232 | 5057085 | 4358246 |

All 600 wheel samples submitted draws on each run. All twelve physical runs had matching initial canvas screenshot digests within each adapter across revisions, 280 draw calls and 285,344 triangles including shadows in the initial Royal frame, 14 GLB requests total, two fixture API requests, no cursor/camera/move API requests, successful keyboard e2e4, and no page errors. The 20-return candidate buffer handles are 43.0% lower than baseline. Backing storage is about 13.8% lower. Heap grew on both revisions; after re-entry 10 it changed by less than 14 KB through re-entry 20 on each extended run. These bounded observations do not prove absence of leaks.

## Decision and limitations

Retain #96. The physical runs support reduced startup work, identical sampled appearance and lower resource counts. They do not show a sustained callback-rate improvement, and Intel first feedback was slower in one extended run. Keep monitoring startup tails and slow-network feedback. This is not a production-build journey measurement, GPU timer query, actual display FPS, VRAM residency, mobile, real multiplayer or release test. The 60 Hz browser cadence can hide GPU headroom. No claim of reduced physical VRAM or GPU utilization is made. Do not add instancing or shader warm-up based only on these results.

Next decision gate: physical mobile and slow-network feedback, longer representative games with GPU timer and adapter memory telemetry, and a same-device comparison after dependency changes (main Three.js/Vite upgrades are not part of this measured revision). Reproduce via [profile instructions](../../../tests/v2-rendering/README.md). Raw reports remain local.
