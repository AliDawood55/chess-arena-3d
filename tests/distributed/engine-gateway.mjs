// Real browser execution through the production-built local NGINX gateway.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chromium} from '@playwright/test';
import {ENGINE_ROOT,ENGINE_WORKER,ENGINE_WASM,ENGINE_NAME} from '../../apps/web/src/wasm-engine.js';
import {createGame} from '@arena/chess-core';
if(process.env.ARENA_DISPOSABLE_STACK!=='1')throw Error('Requires isolated distributed staging');
const origin='http://127.0.0.1:8080';
const get=async path=>fetch(origin+path,{signal:AbortSignal.timeout(15000)});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const html=await get('/');
assert.equal(html.status,200);assert.ok(!html.headers.get('content-security-policy').includes('wasm-unsafe-eval'));
const worker=await get(ENGINE_WORKER);
assert.equal(worker.status,200);assert.match(worker.headers.get('content-type'),/javascript/);
assert.match(worker.headers.get('content-security-policy'),/'wasm-unsafe-eval'/);
assert.ok(!worker.headers.get('content-security-policy').includes("'unsafe-eval'"));
assert.match(worker.headers.get('cache-control'),/immutable/);
assert.equal(hash(Buffer.from(await worker.arrayBuffer())),'2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c');
const binary=await get(ENGINE_WASM);
assert.equal(binary.status,200);assert.match(binary.headers.get('content-type'),/^application\/wasm/);
assert.equal(hash(Buffer.from(await binary.arrayBuffer())),'ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de');
const notice=await get(ENGINE_ROOT+'NOTICE.txt');assert.equal(notice.status,200);assert.match(await notice.text(),/6ab3d63f7fe06d609b113f1caff2eac039542843/);
const license=await get(ENGINE_ROOT+'Copying.txt');assert.equal(license.status,200);assert.match(await license.text(),/GNU GENERAL PUBLIC LICENSE/);
for(const path of ['source.tar.gz','nn-61e7af4bb97d.nnue']){
 const response=await get(ENGINE_ROOT+path);assert.equal(response.status,200);
 const data=Buffer.from(await response.arrayBuffer());assert.ok(data.length>0);
 if(path.endsWith('.nnue'))assert.ok(hash(data).startsWith('61e7af4bb97d'));
 else assert.deepEqual([...data.subarray(0,2)],[31,139]);
}
assert.equal((await get(ENGINE_ROOT+'missing.wasm')).status,404);
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage(),requests=[];
 page.context().on('request',r=>requests.push(r.url()));
 await page.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',speed:'disabled'})));
 await page.goto(origin);
 await page.locator('#lobby-difficulty').selectOption('hard');
 await page.locator('#play-ai').click();
 await page.locator('#flat-grid button[data-square=e2]').click();
 const started=performance.now();
 await page.locator('#flat-grid button[data-square=e4]').click();
 await page.waitForFunction(name=>document.getElementById('bot-engine').textContent===name&&document.getElementById('count').textContent==='2',ENGINE_NAME,{timeout:30000});
 const history=(await page.locator('#moves li').first().textContent()).trim().split(/\s+/);
 assert.equal(history.length,2);assert.equal(history[0],'e4');
 const game=createGame();for(const move of history)game.move(move);
 assert.equal(game.turn(),'w');
 assert.ok(!requests.some(url=>url.includes('/api/v1/ai/move')));
 console.log('WASM_GATEWAY '+JSON.stringify({engine:ENGINE_NAME,legalMove:true,nativeApiCalled:false,workerCspScoped:true,verifiedAssets:true,elapsedMs:Math.round(performance.now()-started)}));
}finally{await browser.close();}
