import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser',
  timeout: 45000,
  use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:5173', launchOptions: {args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']} },
  webServer: {command:'npm run dev --workspace=@arena/web -- --host 127.0.0.1 --strictPort',url:'http://127.0.0.1:5173',reuseExistingServer:!process.env.CI,timeout:60000}
});
