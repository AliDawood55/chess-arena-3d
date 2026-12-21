import {test,expect} from '@playwright/test';
import {createGame} from '@arena/chess-core';
import {createHash} from 'node:crypto';
import {ENGINE_WORKER,ENGINE_WASM,ENGINE_ROOT,ENGINE_NAME} from '../../apps/web/src/wasm-engine.js';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
async function flat(page){
 await page.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',speed:'disabled'})));
}
async function play(page,difficulty){
 await page.locator('#lobby-difficulty').selectOption(difficulty);
 await page.locator('#play-ai').click();
 await expect(page.locator('#flat-scene')).toBeVisible();
 await page.locator('#flat-grid button[data-square=e2]').click();
 await page.locator('#flat-grid button[data-square=e4]').click();
}
async function legalReply(page){
 await expect(page.locator('#count')).toHaveText('2',{timeout:30000});
 await expect(page.locator('#status')).toHaveText('White to move');
 const san=(await page.locator('#moves li').first().textContent()).trim().split(/\s+/);
 assertLegal(san);
}
function assertLegal(san){
 expect(san).toHaveLength(2);expect(san[0]).toBe('e4');
 const position=createGame();for(const move of san)expect(position.move(move)).toBeTruthy();
 expect(position.turn()).toBe('w');
}
test('real self-hosted WASM engine runs lazily in a local match under strict CSP',async({page})=>{
 await flat(page);
 const requests=[];page.context().on('request',r=>requests.push(r.url()));
 const response=await page.goto('/');
 expect(response.headers()['content-security-policy']).not.toContain('wasm-unsafe-eval');
 await expect(page.locator('#dashboard')).toBeVisible();
 expect(requests.some(url=>url.includes(ENGINE_ROOT))).toBe(false);
 await play(page,'medium');await legalReply(page);
 await expect(page.locator('#bot-engine')).toHaveText(ENGINE_NAME);
 expect(requests.some(url=>url.includes('/api/v1/ai/move'))).toBe(false);
 // The engine label is only emitted after a real UCI bestmove is validated.
 const worker=await page.request.get(ENGINE_WORKER);
 expect(worker.status()).toBe(200);
 expect(worker.headers()['content-security-policy']).toContain("'wasm-unsafe-eval'");
 expect(worker.headers()['content-security-policy']).not.toContain("'unsafe-eval'");
 expect(digest(await worker.body())).toBe('2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c');
 const binary=await page.request.get(ENGINE_WASM);
 expect(binary.status()).toBe(200);
 expect(binary.headers()['content-type']).toMatch(/^application\/wasm/);
 expect(digest(await binary.body())).toBe('ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de');
 const result=await page.evaluate(async()=>{
  const {searchWasm}=await import('/src/wasm-engine.js');
  const samples=[];
  for(const history of [['e2e4'],['d2d4']]){
   const answer=await searchWasm(history,'hard',new AbortController().signal,8000);
   samples.push({history,...answer});
  }
  return samples;
 });
 for(const sample of result){
  const position=createGame();for(const move of sample.history)position.move({from:move.slice(0,2),to:move.slice(2,4)});
  expect(position.move(sample.move)).toBeTruthy();
  expect(sample.metrics.totalMs).toBeGreaterThanOrEqual(0);
 }
 console.log('WASM_SMOKE '+JSON.stringify({payloadBytes:1874331,environment:'Playwright Chromium; previously requested assets; disposable workers',samples:result.map(r=>r.metrics)}));
});
test('missing WASM engine falls back to legal JavaScript search',async({page})=>{
 await flat(page);
 // Reject the worker script itself, not a fake successful search.
 await page.route('**'+ENGINE_WORKER,route=>route.fulfill({status:404,contentType:'text/plain',body:'Engine unavailable'}));
 await page.goto('/');await play(page,'medium');await legalReply(page);
 await expect(page.locator('#bot-engine')).toHaveText('Local search');
 await page.unrouteAll({behavior:'wait'});
});
test('easy AI does not request engine assets',async({page})=>{
 await flat(page);const requests=[];page.context().on('request',r=>requests.push(r.url()));
 await page.goto('/');await play(page,'easy');await legalReply(page);
 await expect(page.locator('#bot-engine')).toHaveText('Local random');
 expect(requests.some(url=>url.includes(ENGINE_ROOT))).toBe(false);
 expect(requests.some(url=>url.includes('/api/v1/ai/move'))).toBe(false);
});
