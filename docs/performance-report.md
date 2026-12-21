# Local performance measurements

Windows, Chrome with Intel Iris Xe, local server, 1440 × 900 opening view. The development comparison used the previous assets from the immersive branch and the regenerated set. Renderer counts are individual Three.js renderer.info snapshots. Asset sizes are on disk. Build sizes come from Vite.

| Metric | Previous | Product branch |
| --- | ---: | ---: |
| Render calls | 504 | 266 |
| Triangles | 580,584 | 285,196 |
| Allocated geometries | 289 | 112 |
| Textures | 10 | 10 |
| Twelve piece GLBs in bytes | 2,827,160 | 1,033,872 |
| All fourteen GLBs in bytes | 6,902,040 | 4,422,248 |
| Dashboard WebP in bytes | 227,972 | 196,716 |
| Entry JS, kB | 717.69 | 65.90 |
| Entry JS gzip, kB | 184.80 | 22.28 |

The generator batches gallery objects by material and reduces piece geometry. The dashboard defers the 659.76 kB board chunk (166.75 kB gzip). Combined entry and board total 725.66 kB. The deferred chunk still exceeds Vite's 500 kB warning threshold. The tradeoff is less startup work for visitors and extra work when first entering play.

## Loading and idle behavior

One instrumented development sample from clicking Play to the royal asset flag took 691 ms before and 1,956 ms after. That pair suggests a possible first-match regression and needs repeated cold measurements. In three production preview loads in one browser, page times were 143, 68 and 66 ms. Click to the royal flag took 1,682, 424 and 428 ms respectively. No additional drawElements calls were counted over one idle second in each run. Other browser and GPU work can continue. These are local timings with cache effects, not network or first-paint guarantees.

## Motion samples

At normal speed on the local machine, instrumented motion yielded the following elapsed times and animation callbacks. Callbacks are not a measurement of frames presented by the display.

| Motion | ms | Callbacks |
| --- | ---: | ---: |
| Pawn | 924 | 129 |
| Knight | 938 | 80 |
| Capture | 882 | 118 |
| Promotion | 854 | 124 |
| Long slide | 1,271 | 184 |
| Castling | 1,653 | 238 |

## Recheck and remaining work

Build with real assets. Serve the build on loopback with Vite preview. Use Chrome Performance and Network from page navigation through the first local move. Compare the same viewport and GPU with cold and warm cache separately. Record the interval between the local play click and #scene reaching data-assets=royal. Sample renderer.info after the opening render and count WebGL calls while the board is untouched. Include shader compilation when inspecting a cold match.

Low graphics caps pixel ratio at 1. Automatic uses 1.25 for coarse pointers and 1.5 otherwise. High caps at 2. Check frame pacing, memory over repeated room switches, texture allocation, actual battery and GPU load on mobile before selecting new defaults. The unchanged poll avoids a history read and transfer, but query latency and multi-replica throughput have not been benchmarked.

## Shadow-map and contact-buffer invalidation

The arena already renders on demand. Camera orbit/zoom and focus/coordinate overlays do not change world-space piece transforms or the fixed directional light. This change turns off Three.js automatic shadow-map updates and explicitly invalidates on piece animation, reset/rebuild, capture trays, GLB swap, orientation, board theme, graphics quality and context restoration. Instanced contact shadow matrices are rebuilt only when the piece geometry/transform state changes. Hidden documents and lost contexts skip rendering; visible documents request a frame again. Shadow quality and legal move logic are unchanged.

Development-only counters expose completed render calls and requested shadow/contact updates. The browser regression compares counter deltas on the same static scene while orbiting, then verifies invalidation on a legal move and undo. These counters are not GPU timings, display FPS, battery usage or production player-capacity estimates. Compare real desktop/mobile traces with the previous revision before reporting a frame-time improvement. The fixed world-space light assumption must be revisited if dynamic lighting or camera-relative shadow cameras are introduced.

## Verified shadow-cache results

PR #29 exact head 7b7753a8fb6f88d080d533d4bd8f1c7233bce88a: two independent CI runs counted 5 and 6 camera-only render frames, with zero shadow updates and zero contact-buffer updates in each. The subsequent move requested two updates of each kind in both runs. Both full 30-browser-test suites, 28 unit tests, 22 API tests, distributed replica and Docker WASM/failover checks passed. These are requested-work counters from software-rendered Chromium, not FPS measurements. Runs: https://github.com/AliDawood55/chess-arena-3d/actions/runs/50885270721 and https://github.com/AliDawood55/chess-arena-3d/actions/runs/50885304950.

## Static delivery and cache policy

Production web build creates gzip sidecars for public HTML, generated JS/CSS, GLBs/manifest and the exact pinned Stockfish executables if they are at least 1 KiB and compression saves at least 5%. NGINX serves these only for gzip-capable clients; original bytes remain available. This trades a little disk/build work for reduced wire bytes without doing dynamic compression on requests. It is not a network latency claim. Public assets and corresponding engine source remain self-hosted; no API payload is compressed or cached by this change.

The generated Vite assets directory is reserved for content-hashed JS/CSS. Their matching paths and the two pinned engine files receive one-year immutable caching on 200/206/304 only. HTML, mutable models and other public files retain no-cache revalidation; unsuccessful responses receive no-store. Direct sidecar requests are rejected, except that the separate GPL source.tar.gz is still available. The worker CSP remains scoped to its exact URL. No proxy cache or server-authoritative state changes. A rolling public deployment must retain previous content-hashed assets long enough for old open tabs; this loopback stack does not yet offer multi-release asset retention.

The new Docker gateway test reads raw HTTP bytes with node:http, verifies gzip/identity and q=0 negotiation, decompresses and hashes against the built originals, verifies ETag 304s, missing-file cache policy and security headers, and measures compressed versus original response bytes. The real WASM gateway and multiplayer failover tests still follow. See STATIC_GZIP_TOTAL and STATIC_DELIVERY_SMOKE for measured sizes after CI. These tests require the isolated disposable stack and a matching local build; do not run failover against user data.
