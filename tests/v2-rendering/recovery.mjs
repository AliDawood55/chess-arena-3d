// Disposable web build, synthetic API, no real accounts or remote services.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from '@playwright/test';
import {startSite} from '../v2-browser/server.mjs';

let browser,site;
before(async()=>{
  browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server']});
  site=await startSite();
});
after(async()=>{site?.close();await browser?.close();});

async function setup(t,configure){
  const page=await browser.newPage({viewport:{width:800,height:600},serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.name));
  t.after(async()=>{await page.close();assert.deepEqual(errors,[]);});
  await page.addInitScript(()=>localStorage.setItem('arena.preferences.v1',
    JSON.stringify({language:'ar',view:'3d',mute:true})));
  await configure?.(page);
  await page.goto(site.origin);
  assert.equal(await page.getAttribute('html','dir'),'rtl');
  return page;
}

for(const fault of ['missing','corrupt','interrupted']){
  test(fault+' board download',async t=>{
    const page=await setup(t);
    let attempts=0;
    await page.route('**/models/royal/board.glb',async route=>{
      attempts++;
      if(fault==='missing')return route.fulfill({status:404});
      if(fault==='interrupted')return attempts===1?route.abort('connectionreset'):route.continue();
      const response=await route.fetch();
      const body=await response.body();
      body[0]=0;
      return route.fulfill({contentType:'model/gltf-binary',body});
    });
    await page.click('#play-local');
    const retry=fault==='interrupted';
    await page.waitForSelector('#scene[data-assets='+(retry?'royal':'fallback')+'] canvas',{timeout:45000});
    assert.equal(attempts,retry?2:1);
    await page.focus('#scene');
    for(const key of ['Enter','ArrowUp','ArrowUp','Enter'])await page.keyboard.press(key);
    await page.waitForSelector('#scene[data-last-move=e2e4]');
  });
}

test('lost context retains e4 and stays playable in 2D after context restoration',async t=>{
  const page=await setup(t);
  await page.click('#play-local');
  await page.waitForSelector('#scene[data-assets=royal] canvas',{timeout:45000});
  await page.focus('#scene');
  for(const key of ['Enter','ArrowUp','ArrowUp','Enter'])await page.keyboard.press(key);
  await page.waitForSelector('#scene[data-last-move=e2e4]');
  const supported=await page.evaluate(()=>{
    const canvas=document.querySelector('#scene canvas');
    const ext=canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
    if(!ext)return false;
    canvas.addEventListener('webglcontextrestored',()=>window.restored=true,{once:true});
    canvas.addEventListener('webglcontextlost',()=>setTimeout(()=>ext.restoreContext(),100),{once:true});
    ext.loseContext();
    return true;
  });
  if(!supported)return t.skip('WEBGL_lose_context unavailable');
  await page.waitForSelector('#match-screen[data-view="2d"][data-renderer-state=fallback]');
  await page.waitForFunction(()=>window.restored);
  const cell=square=>page.locator('#flat-grid [data-square='+square+']');
  assert.equal(await cell('e4').locator('.flat-glyph').getAttribute('data-color'),'w');
  await cell('e7').click();
  await cell('e5').click();
  assert.equal(await cell('e5').locator('.flat-glyph').getAttribute('data-color'),'b');
});

test('synthetic signed-in inventory loads one equipped set and returns to classic on logout',async t=>{
  let packs=0,catalog=0;
  const page=await setup(t,async page=>{
    const models=JSON.parse(await readFile(new URL('../../assets/blender/shop_catalog.json',import.meta.url),'utf8'));
    page.on('request',r=>{
      if(r.url().endsWith('/models/shop/frostborn.glb'))packs++;
      if(r.url().endsWith('/shop/catalog'))catalog++;
    });
    await page.route('**/api/v1/me',r=>r.fulfill({json:{
      id:'fixture',username:'LocalFixture',email:'local@example.invalid',emailVerified:true
    }}));
    await page.route('**/api/v1/me/shop',r=>r.fulfill({json:{
      packs:models,welcomeGems:120,owned:['frostborn'],equipped:'frostborn',balance:60
    }}));
    await page.route('**/api/v1/auth/logout',r=>r.fulfill({json:{}}));
  });
  await page.waitForFunction(()=>document.querySelector('#shop-balance').textContent==='60');
  assert.equal(packs,0);
  await page.click('#play-local');
  await page.waitForSelector('#scene[data-assets=royal][data-shop-assets=ready][data-shop-pack=frostborn]');
  await page.click('#back-lobby');
  await page.click('#sign-out');
  await page.waitForFunction(()=>document.querySelector('#scene').dataset.shopPack==='classic');
  await page.click('#play-local');
  await page.waitForSelector('#scene[data-assets=royal][data-board-theme=royal-ivory]');
  assert.equal(packs,1);
  assert.equal(catalog,0);
});
