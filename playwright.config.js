import { defineConfig, devices } from '@playwright/test';
const origin='http://127.0.0.1:5173';
// Full-suite phases run in independent Playwright processes, and therefore
// independent API processes. Keep the real registration budget enabled.
const suite=process.env.ARENA_BROWSER_SUITE;
if(suite!==undefined&&!['core','online','social'].includes(suite))throw Error('Invalid browser test suite');
const onlineSpecs=['**/online-play.spec.js','**/ranked-matchmaking.spec.js','**/timed-match.spec.js'];
const socialSpecs=['**/accounts.spec.js','**/account-experience.spec.js','**/social-auth.spec.js','**/player-friends.spec.js','**/cosmetic-shop.spec.js'];
const selection=suite==='core'?{testIgnore:[...onlineSpecs,...socialSpecs]}:suite==='online'?{testMatch:onlineSpecs}:suite==='social'?{testMatch:socialSpecs}:{};
export default defineConfig({
  ...selection,
  testDir:'./tests/browser',timeout:120000,workers:1,
  outputDir:'test-results/playwright'+(suite?'-'+suite:''),
  expect:{timeout:20000},
  reporter:process.env.CI?'line':'list',
  use:{...devices['Desktop Chrome'],baseURL:origin,launchOptions:{args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}},
  webServer:[
    {command:'npm run dev:api',url:'http://127.0.0.1:3000/api/v1/health',env:{APP_ORIGIN:origin,PORT:'3000',API_HOST:'127.0.0.1',NODE_ENV:'test',ARENA_RANKED_ENABLED:'1'},reuseExistingServer:false,timeout:60000},
    {command:'npm run dev --workspace=@arena/web -- --host 127.0.0.1 --strictPort',url:origin,reuseExistingServer:false,timeout:60000}
  ]
});
