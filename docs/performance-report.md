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
