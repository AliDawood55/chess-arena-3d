import {chromium,expect} from '@playwright/test';
import {preview} from 'vite';
import {mkdir,writeFile} from 'node:fs/promises';
const out='test-results/mobile-final';
await mkdir(out,{recursive:true});
const server=await preview({configFile:false,root:'apps/web',build:{outDir:'dist-native-hybrid'},preview:{host:'127.0.0.1',port:5299,strictPort:true}});
let browser;
try{
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true});
 await context.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'3d',language:'en',quality:'low',mute:true,speed:'fast'})));
 const page=await context.newPage(),errors=[],requests=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>requests.push({url:r.url(),time:Date.now()}));
 await page.route('**/api/v1/**',r=>r.abort('internetdisconnected'));
 const cdp=await context.newCDPSession(page);await cdp.send('Performance.enable');
 const start=performance.now();await page.goto('http://127.0.0.1:5299');await expect(page.locator('#play-local')).toBeVisible();
 const coldBrowserMs=performance.now()-start;
 await page.screenshot({path:out+'/home-en-portrait.png'});
 await page.locator('[data-mobile-page=gallery]').click();await page.locator('[data-shop-open]:visible').first().click();
 await expect(page.locator('#shop-grid .shop-card')).toHaveCount(20);
 for(const card of await page.locator('#shop-grid .shop-card').all()){
  await card.scrollIntoViewIfNeeded();await expect.poll(()=>card.locator('img').evaluate(img=>img.complete&&img.naturalWidth>0)).toBe(true);
  await card.locator('button').click();await expect(card.locator('button')).toHaveText('Local preview active');
 }
 await page.screenshot({path:out+'/gallery-en.png'});
 await page.locator('#shop-close').click();await page.locator('[data-mobile-page=play]').click();
 await page.locator('#play-local').click();
 const scene=page.locator('#scene');await expect(scene).toHaveAttribute('data-assets','royal',{timeout:45000});
 await page.screenshot({path:out+'/game-en-portrait.png'});
 const getMetrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
 const before=await getMetrics();
 const animation=await page.evaluate(()=>new Promise(resolve=>{
  const host=document.querySelector('#scene'),frames=[],start=performance.now(),renderStart=Number(host.dataset.renderFrames);let last=start;
  function tick(now){frames.push(now-last);last=now;if(now-start<10000)requestAnimationFrame(tick);else{frames.sort((a,b)=>a-b);resolve({durationMs:now-start,rafCallbacks:frames.length,rafMedianMs:frames[Math.floor(frames.length/2)],rafP95Ms:frames[Math.floor(frames.length*.95)],renderedFrames:Number(host.dataset.renderFrames)-renderStart});}}
  requestAnimationFrame(tick);
 }));
 const after=await getMetrics();
 const profile=await scene.getAttribute('data-royal-profile');
 await page.locator('#back-lobby').click();
 await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('arena.preferences.v1'));p.language='ar';localStorage.setItem('arena.preferences.v1',JSON.stringify(p));});
 // Init script intentionally sets preferences on each document; remove it with a fresh context.
 const arabic=await browser.newContext({viewport:{width:844,height:390},isMobile:true,hasTouch:true});
 await arabic.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',language:'ar',mute:true})));
 const ar=await arabic.newPage();await ar.route('**/api/v1/**',r=>r.abort('internetdisconnected'));await ar.goto('http://127.0.0.1:5299');
 await expect(ar.locator('html')).toHaveAttribute('dir','rtl');
 await ar.screenshot({path:out+'/home-ar-landscape.png'});
 await ar.locator('#play-local').click();await ar.screenshot({path:out+'/game-ar-landscape.png'});
 for(const current of [page,ar])expect(await current.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 expect(errors).toEqual([]);
 const result={environment:'Windows desktop Chrome with SwiftShader; concurrent regression load; NOT Android device performance',coldBrowserMs,jsHeapBytes:after.JSHeapUsedSize,taskCpuSeconds:after.TaskDuration-before.TaskDuration,animation,royalProfile:profile?JSON.parse(profile):null,apiAttempts:requests.filter(r=>r.url.includes('/api/v1/')).length,galleryPreviews:20,errors};
 await writeFile(out+'/browser-performance.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{if(browser)await browser.close();await server.httpServer.close();}
