# Hybrid chess engine (Issue #27, first increment)

- Easy: existing lightweight JavaScript worker. Medium and Hard: pinned Stockfish.js 19.0.2 Lite single-threaded WASM first; Hard can attempt the existing authenticated native server endpoint if available; JavaScript remains the fallback. The UI validates the move again against the current position and ignores stale searches. Private player-vs-player games never use this engine to determine a move or result.
- Per search: one disposable worker, UCI initialization, 16 MiB Hash setting, 400/900 ms requested search, bounded engine startup and total deadlines, and worker termination on cancellation or completion. The upstream WASM build has 128 MiB initial linear memory and can grow (upstream maximum 2 GiB); the Hash setting is **not** a hard memory cap. Devices reporting at most 1 GiB device memory use the JavaScript fallback. These are design limits, not measured browser RSS. A persistent worker and multithreaded builds are deferred until measurements justify them.
- Only the exact versioned worker response permits wasm-unsafe-eval; no blanket unsafe-eval, COOP/COEP change, third-party runtime script or runtime CDN request. The main app CSP and server security rules remain unchanged.
- npm run engine:prepare --workspace=@arena/web downloads the two unmodified official executables, verifies their exact published SHA-256 and size, and stages GPL license, authors, immutable-commit source archive and the matching Lite NNUE file. The upstream source and network are available alongside the engine for source distribution. The archive is not executed; the network is checked against its upstream SHA-256 filename prefix. The two executable files are the only runtime engine downloads (1,874,331 bytes uncompressed). Source, notice and license are not loaded by gameplay. The first build needs HTTPS access to the upstream release/source servers; subsequent builds reuse valid local assets. No runtime offline guarantee for an uncached engine or online services.
- Upstream https://github.com/nmrugg/stockfish.js/releases/tag/v19.0.2, commit 6ab3d63f7fe06d609b113f1caff2eac039542843. See the staged NOTICE.txt and upstream build instructions. Release executables are unmodified; the Arena adapter uses UCI messages. Before a public launch, audit corresponding-source completeness, distribution obligations and deployment headers.
- CI exercises real browser UCI search through development and Docker gateway, fallback and cancellation. Benchmark output is a small smoke sample, not a comparative performance claim. Record cold/warm startup, search duration, payload and real-device CPU/RAM before changing engine defaults or claiming improvement. Existing distributed and gateway failover checks must pass.

## Verified first increment (GitHub Actions, commit 5ef9e1983e3f5e95041eaf4d23eaf28e5d66762b)

Both push and PR runs passed 29 browser tests, 28 unit tests, 22 API tests, independent replicas and the real Docker gateway WASM test/failover. Across four smoke samples with previously requested assets, startup was 118, 121, 171 and 167 ms; requested 900 ms search measured 901, 901, 901 and 905 ms; total 1019, 1023, 1072 and 1072 ms. Gateway end-to-end UI samples were 1112 and 1172 ms, with legal results, verified assets, scoped worker CSP and no native AI request. These are not cold-cache, real-device, RSS or comparative-strength benchmarks.

Runs: https://github.com/AliDawood55/chess-arena-3d/actions/runs/50879964567 and https://github.com/AliDawood55/chess-arena-3d/actions/runs/50879976275.


## Engine-free native distribution profiles

The ordinary web build retains pinned Stockfish.js, worker-only CSP,
source/notice and the existing web and gateway tests. Native packaging
must use a different artifact, not a filtered copy of web dist.

Generate the same Royal assets first (npm run art:generate), then:

- npm run build:native --workspace=@arena/web
  -> apps/web/dist-native/ (mode native-bundled, offline debug).
- npm run build:native-test --workspace=@arena/web
  -> apps/web/dist-native-test/ (mode native-test, shared native exchange
  contract; unavailable until the trusted native composition root is installed).

Neither script runs engine:prepare or postbuild compression. Vite disables
the normal public directory and copies only the exact validated 14 GLBs,
manifest, court image and known optional icons. A compile-time alias replaces
the WASM adapter, not just its filenames. Easy/Medium/Hard use the existing
bounded JavaScript worker and validated legal moves, with no server Stockfish
fallback. Replay and PGN remain; advanced analysis is explicitly unavailable.
No fake evaluation or engine label. Engine/source links are removed from
native HTML, and PWA registration is disabled after PWA integration.

The offline bundle rejects online requests without sending them; native-test
retains the separately gated transport selection. Neither enables production
auth, native bridges, external engine downloads, or app store releases.

Verification fails on the original WASM adapter in the emitted module graph,
pinned runtime markers, unexpected files, WASM magic, symlinks or changed
public assets. CI builds both profiles, one before and one after the normal
web build prepares Stockfish, then runs built-artifact Chromium tests using
only the local static server: legal replies at all three difficulties,
game review, disabled analysis and zero API/engine/external requests.
This is a bounded packaging and runtime regression, not a complete software
composition or license audit. Physical device tests and independent review
of actual APK/IPA inventory, upstream/third-party licenses and store terms
remain required.

Codex handoff: use dist-native for the engine-free debug shell; dist-native-test
only after the reviewed native exchange is wired, never a web dist filtered
by filenames. Existing renderer-profile work is separate; a combined native
profiling mode should be agreed during integration. Do not change mobile/
or replace the already tested shell in this PR. No publishing.
