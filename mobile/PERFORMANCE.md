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
