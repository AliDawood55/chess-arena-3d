import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.', testMatch: 'baseline.spec.mjs',
  workers: 1, retries: 0, timeout: 150_000,
  outputDir: '../../test-results/v2-browser', reporter: 'list',
  use: {
    browserName: 'chromium', serviceWorkers: 'block',
    trace: 'off', screenshot: 'off', video: 'off',
    launchOptions: {
      executablePath: process.env.ARENA_MEASURE_CHROMIUM || undefined,
      args: [
        '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
        '--no-proxy-server',
      ],
    },
  },
});
