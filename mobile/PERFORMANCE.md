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
