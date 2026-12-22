# Android bridge-test profile

## Reviewed PR 68 renderer on API 37

Five fresh instrumentation launches per layout on the isolated RoyalTest x86_64 SwiftShader emulator. Portrait 1080 x 2400 and landscape 2400 x 1080 at 420 dpi. Tablet 2400 x 1600 at 260 dpi. Each launch measures a first Royal scene load and a warm switch to that same scene. Filesystem and shader caches are not purged. The first column measures activity launch through document readiness. 2D measures local game entry. Other times in milliseconds. PSS is the app process after the warm switch, excluding separate WebView renderer processes. Use scripts/benchmark.ps1 then node scripts/profile-report.mjs from mobile.

| Layout | Activity | 2D | Cold 3D | Warm 3D | Back to flat | Max gap | Redraw Hz | PSS MiB | Parse | First Royal CPU | Environment |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| portrait 1 | 8765 | 17 | 5212 | 36 | 167 | 2960 | 10.35 | 149.4 | 160 | 656 | 2123 |
| portrait 2 | 4748 | 8 | 5179 | 27 | 208 | 2811 | 9.57 | 150.7 | 154 | 758 | 1614 |
| portrait 3 | 4010 | 17 | 5230 | 19 | 175 | 2754 | 10.77 | 150.3 | 251 | 824 | 1617 |
| portrait 4 | 5101 | 9 | 4672 | 17 | 184 | 2265 | 10.99 | 150.2 | 175 | 754 | 1528 |
| portrait 5 | 4108 | 7 | 5430 | 100 | 192 | 2968 | 10.4 | 151.2 | 156 | 792 | 1825 |
| **portrait median** | 4748 | 9 | 5212 | 27 | 184 | 2811 | 10.4 | 150.3 | 160 | 758 | 1617 |
| landscape 1 | 2439 | 6 | 6772 | 22 | 191 | 4583 | 10.51 | 150.7 | 146 | 666 | 1740 |
| landscape 2 | 4186 | 7 | 4970 | 71 | 42 | 2641 | 9.71 | 150.5 | 157 | 828 | 1585 |
| landscape 3 | 5276 | 16 | 5362 | 18 | 213 | 3035 | 9.34 | 150.7 | 172 | 709 | 1968 |
| landscape 4 | 5025 | 17 | 5498 | 177 | 59 | 2892 | 9.95 | 151 | 154 | 903 | 1940 |
| landscape 5 | 4411 | 21 | 5781 | 92 | 69 | 3177 | 8.57 | 150.1 | 178 | 932 | 1769 |
| **landscape median** | 4411 | 16 | 5498 | 71 | 69 | 3035 | 9.71 | 150.7 | 157 | 828 | 1769 |
| tablet 1 | 7346 | 12 | 5846 | 21 | 318 | 3100 | 6.14 | 149.1 | 217 | 863 | 1583 |
| tablet 2 | 5223 | 16 | 5435 | 20 | 312 | 2762 | 6.83 | 150.1 | 237 | 901 | 1554 |
| tablet 3 | 5627 | 9 | 5962 | 21 | 308 | 3485 | 6.82 | 150.3 | 150 | 810 | 2163 |
| tablet 4 | 4910 | 15 | 5250 | 125 | 44 | 2847 | 6.71 | 150.1 | 136 | 962 | 1717 |
| tablet 5 | 5907 | 23 | 7411 | 133 | 41 | 4680 | 6.21 | 147.1 | 156 | 858 | 2703 |
| **tablet median** | 5627 | 15 | 5846 | 21 | 308 | 3100 | 6.71 | 150.1 | 156 | 863 | 1717 |

The profile requests 3D from 2D, immediately plays e2-e4, checks the move list and waits for the Royal assets. It counts framebuffer clears during a four-second keyboard redraw sequence. Hz is a redraw proxy, not presented FPS. Warm timing includes two animation callbacks. All runs loaded 14 GLBs. The three screenshot runs were separate and are excluded from this table.

The mobile entry adapter keeps the flat board interactive during asynchronous asset loading, and prevents a half-initialized canvas stretching across a rotation. Synchronous context creation, environment processing and initial rendering still stall input for seconds on this software GPU. An immediate legal move does not prove continuous interactivity. Test actual devices before setting a frame budget. A shared renderer change is needed to split synchronous initialization work. No visual quality settings, geometry or textures changed. No battery, thermal or physical-device claims. The historical measurements below used a different web build and are not a controlled comparison.

---

# Android native profile ? 2026-12-22

## Method

Windows, dedicated Android 37 x86_64 16 KB emulator with SwiftShader, WebView 145.0.7632.218, guest local play. The same Vite build and Royal models were used throughout. The baseline used the original bundled shell with the new instrumentation. The optimization starts same-origin manifest and model fetches when the shared renderer first signals loading. It doesn't change antialiasing, resolution, shadows, model geometry or preferences.

Install the bundled app and its androidTest APK on a disposable emulator. Run the following with an explicit emulator serial. Use portrait, locked landscape and a tablet-size override separately. Restore the emulator after testing.

```sh
adb -s "$SERIAL" shell am instrument -w -e class com.royalarena.chess.ProfileTest com.royalarena.chess.debug.test/androidx.test.runner.AndroidJUnitRunner
adb -s "$SERIAL" shell dumpsys meminfo com.royalarena.chess.debug
adb -s "$SERIAL" shell dumpsys batterystats --charged com.royalarena.chess.debug
```

The test-only WebView probe starts in 2D, requests automatic 3D, waits for the real Royal asset state, at least one canvas clear and two animation callbacks. It reports the last GLB resource response, maximum callback gap during startup, a 1.5 second idle window, and default-framebuffer clears while alternating keyboard focus over at least four seconds. It then switches back to 2D and to the existing 3D scene. Switch times include two animation callbacks and measure DOM visibility, not guaranteed display presentation. GL instrumentation itself adds overhead. The release shell has no profiler.

## Samples

Times in ms. Each row is one run. All rows had 14 GLB resource entries and zero idle clears.

| Profile | Canvas pixels | Last GLB | 3D ready | Max gap | Clears/s during input | To 2D | Warm 3D |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Original portrait 1 | 513 ? 1047 | 7076 | 19006 | 3859 | 1.14 | 401 | 12 |
| Original portrait 2 | 513 ? 1047 | 7547 | 19933 | 4056 | 0.17 | 48 | 26 |
| Preload portrait 1 | 513 ? 1047 | 261 | 24322 | 7001 | 0.96 | 41 | 475 |
| Preload portrait 2 | 513 ? 1047 | 52 | 17629 | 3532 | 0.93 | 47 | 433 |
| Final phone suite | 513 ? 1047 | 105 | 17930 | 3743 | 1.10 | 537 | 32 |
| Final landscape | 1077 ? 448 | 181 | 20753 | 4644 | 0.72 | 501 | 40 |
| Final tablet override | 1231 ? 1701 | 83 | 20060 | 4114 | 0.71 | 1116 | 55 |
| Final compositor sample | 513 ? 1047 | 65 | 18170 | 3770 | 0.72 | 546 | 27 |

Preloading made bytes available earlier. The small noisy sample does not establish faster overall readiness. The earlier eight-second evaluation timeout could expire during startup. The previous single callback timeout was not reproduced with a measured gap over eight seconds. A large part of startup occurs after the GLB responses. Parsing, shader compilation, GPU synchronization and emulator contention need separate traces in the shared renderer. No automatic downgrade or new production timeout was introduced.

SurfaceFlinger timestats for the final MainActivity layer reported 464 frames and 26.753 average FPS over the mixed UI profile. This includes UI work. The slower clear rate measures board redraws under synthetic input on software graphics. Neither number predicts physical gameplay FPS. A single app-process snapshot during the final phone suite measured 155482 KiB PSS and 326100 KiB RSS. A tablet-size sample measured 138608 KiB PSS. These are not peaks and exclude separate renderer processes. On simulated unplug the emulator reported zero overall drain and a static charge counter. No defensible physical battery estimate is available.

## Next device gate

Use real low-end and recent Android hardware, iPhone and iPad. Compare idle and active runs with the same brightness, quality, battery and thermal starting state. Collect Perfetto or Instruments traces with WebView process memory, frame timing, energy and thermal changes. Profile network recovery and background transitions with disposable accounts only after the shared protocol is reviewed.

## Integration checkpoint on the same emulator

Portrait, 1080 x 2400, 420 dpi. The test APK uses WebView instrumentation. Cold Activity launch took 931 ms and warm recreation took 122 ms in the same process after launch. Run am start -W with the debug component after instrumentation for the cold case and repeat with -f 0x10008000 for the warm case. Verify the reported launch states. Use this only on a disposable guest installation since it clears the activity task. In ProfileTest the activity reached a loaded WebView in 1052 ms, DOM ready was 586 ms after navigation and page load was 597 ms. First visible flat grid took 4 ms after the local play click. The separate gameplay smoke executed e2-e4. These are readiness proxies, with no hardware input-to-photon measurement.

| Portrait sample | Last GLB ms | Royal ready ms | Max gap ms | Input clears/s | 2D ms | Warm 3D ms | App PSS KiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| ed34761 | 105 | 17930 | 3743 | 1.10 | 537 | 32 | 155482 |
| First checkpoint | 26 | 19123 | 4270 | 1.00 | 627 | 227 | 167249 |
| c11e785 | 53 | 17601 | 3327 | 1.42 | 365 | 20 | 163986 |

All 14 models loaded, with zero idle clears in the final sample. Separate snapshots exclude other WebView processes. Final RSS was 330672 KiB. Mixed MainActivity compositor sample from SurfaceFlinger timestats had 497 frames, 357 janky frames and 28.558 average FPS. Software graphics performed poorly. This mixed UI average includes the activity, loading indicator and other work. The input clear rate describes actual board redraw activity in the probe. The sample range overlaps the previous milestone. No reliable speedup or memory trend can be inferred.

### Shared renderer follow-up

- Reproduce with ProfileTest, automatic graphics and the bundled local arena. Instrumentation timed 14 glTF JSON decodes at 1.5 ms total, five getContext calls at 58.5 ms, 26 compileShader calls at 0.3 ms, 13 linkProgram calls below resolution, 39 getProgramParameter calls at 10.7 ms, and 661 bufferData calls at 6.5 ms. These are synchronous JS call durations. Geometry processing, driver and GPU completion remain unmeasured.
- On the native branch's shared baseline, add marks around apps/web/src/main.js lines 63-71, apps/web/src/board.js createBoard at 60, first renderer.render at 294, GLTFLoader.loadAsync at 506-507 and first displayed Royal frame. Trace the long frame gap with Perfetto and a hardware GPU. Maintain a playable 2D view until ready.
- Start local 3D in portrait and rotate to landscape during Preparing the board. On SwiftShader a portrait-sized canvas temporarily showed only part of the board before ResizeObserver and rendering caught up. See board.js lines 304-341. Shared integration should synchronize resize and presentation before exposing a new frame. The settled view fits. Local captures under .tools include final-landscape.png during the issue and final-landscape2.png after recovery. No shared renderer files changed.
