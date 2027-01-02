import { defineConfig, devices } from '@playwright/test';
const webPort=process.env.ARENA_BROWSER_PORT||'5273';
const apiPort=process.env.ARENA_TEST_PORT||'3107';
if(!/^[0-9]{4,5}$/.test(webPort)||!/^[0-9]{4,5}$/.test(apiPort))throw Error('Invalid test port');
const origin='http://127.0.0.1:'+webPort;
process.env.ARENA_TEST_ORIGIN=origin;
process.env.ARENA_TEST_PORT=apiPort;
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
    {command:'npm run dev:api',url:'http://127.0.0.1:'+apiPort+'/api/v1/health',env:{APP_ORIGIN:origin,PORT:apiPort,API_HOST:'127.0.0.1',NODE_ENV:'test',ARENA_RANKED_ENABLED:'1'},reuseExistingServer:false,timeout:60000},
    {command:'npm run dev --workspace=@arena/web -- --host 127.0.0.1 --strictPort --port '+webPort,url:origin,reuseExistingServer:false,timeout:60000}
  ]
});
