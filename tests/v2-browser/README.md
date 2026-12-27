# V2-01B · Local guest browser baseline

This opt-in Playwright suite measures the built web UI in Arabic (RTL) and English (LTR). It needs no running game server, login, credentials or database. The unit tests use synthetic network events. The browser suite observes real Chromium interactions with a local build and synthetic guest API responses.

## Reproduce

Use a clean checkout, the repository's supported Node and npm versions, and a Chromium-capable host. From the repository root in PowerShell, run the following commands. Skip dependency installation if the locked dependencies are already installed.

```powershell
git rev-parse HEAD
node --version
npm ci
npx playwright install chromium
npm run build --workspace=@arena/web
node --test tests/v2-browser/metrics.test.mjs
npx playwright test --config tests/v2-browser/playwright.config.mjs
```

The default covers 2D and skips the two 3D cases. To include Royal 3D and collect three independent pairs per language and view, run

```powershell
$env:ARENA_MEASURE_3D = '1'
npx playwright test --config tests/v2-browser/playwright.config.mjs --repeat-each 3
Remove-Item Env:ARENA_MEASURE_3D
```

The combined run starts with Arabic and reuses the browser within a worker. To check for first-render effects, run each language in a separate invocation with 3D enabled. Retain separate output directories. For example, add `--grep "en guest 3d" --output test-results/en-control` to the repeated run and use `ar` for the matching control. Do not infer a language effect from the ordered run.

If the pinned Chromium is unavailable, `ARENA_MEASURE_CHROMIUM` can point to a trusted compatible local executable. Record the override and keep results from different browser builds separate. Use a disposable test machine with a trusted local checkout. Software WebGL is explicitly enabled for these local pages only.

Rebuild after changing web code or assets. A missing dist directory, catalog or browser is a setup failure. Keep the commit, tool versions, runner hardware, date and load conditions with the results. Each case writes a private `test-results/v2-browser/**/baseline.json` with its trial number, environment and entry HTML digest. The digest only identifies the HTML. Copy results outside the checkout before rerunning because Playwright clears the output directory. Never commit generated output.

## Journey and timing

- One worker, no retries. Each trial starts a loopback-only server on a fresh port and a new desktop browser context at 1440 × 900. Both visits set language, preferred view and mute before the app starts. A new page in the same context repeats the journey. Cold refers to browser storage and HTTP cache, with no guarantee of a cold OS, GPU or browser process.
- The server serves built assets, using generated gzip siblings when available. Only `/assets/` is immutable. Other responses use no-store. Service workers are blocked. No Playwright route interception is used so the browser HTTP cache remains available. Guest session lookup returns an expected 401. The month is fixed and the shop uses the checked-in catalog. Other API routes fail closed. Review fixture drift before changing expectations.
- Navigation starts at the document time origin. The first action is the visible enabled local-play button in the requested language after DOMContentLoaded. The 2D board needs 64 squares and an enabled visible e2 with a glyph. A real click on e2 must set both the selected style and the pressed accessibility state. Return to the lobby without opening optional menus.
- Times are milliseconds. Action spans start at the browser pointerdown timestamp. Presentation is approximated by observing readiness on two consecutive animation callbacks. This does not measure physical display time. Navigation-to-board includes the scripted lobby observation and click delay. Use play-to-board to isolate the opening interaction.
- The optional 3D journey separates canvas readiness from the remaining time to Royal asset readiness. It records renderer fallback and fails the Royal assertion on fallback. These spans combine work including loading, decoding and renderer setup. GPU time and 3D selection are unavailable. SwiftShader, a simulated desktop viewport and local networking cannot establish real GPU performance, mobile or native behavior, authenticated traffic, server capacity or production percentiles.

## Read the report

- Requests belong to the phase in which they start, using the Chromium monotonic navigation clock. Lobby ends at Play. Opening and 2D selection each include a 250 ms observation tail after the ready frame. A separate quiet window of at least 250 ms precedes 2D selection. The gap before Back and the reopened lobby (at least 250 ms after readiness) are separate. Delayed timers can cross boundaries. Timing alone cannot establish causation.
- `requests` counts starts including cached resources. `optionalApi` flags shop, collection and history calls for review. `repeats` counts extra occurrences of the same method, path and query within each summary. A visit can contain repeats across two phases even when neither phase contains a repeat. Reports retain only aggregate counts by fixed category.
- `knownBytes` sums available Chromium encoded lengths. `unknownBytes` counts requests with unavailable lengths. A zero length alone proves no cache hit. `cacheSignals` requires an explicit browser signal and a completed response. `coldOnly` counts distinct successful non-API downloads with positive lengths and no cache signal on the first visit that lack a corresponding download on the second. This includes resources never requested again.
- Inspect pending, failed, unexpected HTTP errors, page errors and renderer before comparing samples. The guest 401 is counted separately. If an unexpected request or missing readiness breaks the test, inspect the local fixture or UI contract and rerun both visits. Keep failed and incomplete trials visible. Compare like-for-like trials and report sample counts. There is no latency gate.
