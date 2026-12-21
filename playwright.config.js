import { defineConfig, devices } from '@playwright/test';
const origin='http://127.0.0.1:5173';
export default defineConfig({
  testDir:'./tests/browser',timeout:120000,workers:1,
  expect:{timeout:20000},
  reporter:process.env.CI?'line':'list',
  use:{...devices['Desktop Chrome'],baseURL:origin,launchOptions:{args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}},
  webServer:[
    {command:'npm run dev:api',url:'http://127.0.0.1:3000/api/v1/health',env:{APP_ORIGIN:origin,PORT:'3000',API_HOST:'127.0.0.1',NODE_ENV:'test',ARENA_RANKED_ENABLED:'1'},reuseExistingServer:false,timeout:60000},
    {command:'npm run dev --workspace=@arena/web -- --host 127.0.0.1 --strictPort',url:origin,reuseExistingServer:false,timeout:60000}
  ]
});
