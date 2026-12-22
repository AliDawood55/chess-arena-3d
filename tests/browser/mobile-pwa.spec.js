import {test,expect} from '@playwright/test';
import {PerspectiveCamera,Vector3} from 'three';
import {frameBoard} from '../../apps/web/src/framing.js';

test('real service worker leaves account requests on network and offers bilingual offline fallback',async({page,context})=>{
 await page.goto('/');
 await expect(page.locator('link[rel=manifest]')).toHaveAttribute('href','/manifest.webmanifest');
 const metadata=await page.evaluate(async()=>await (await fetch('/manifest.webmanifest')).json());
 expect(metadata.display).toBe('standalone');
 for(const icon of [...metadata.icons,{src:'/icons/apple-touch-icon.png',sizes:'180x180'}]){
  const dimensions=await page.evaluate(async src=>{const image=new Image();image.src=src;await image.decode();return [image.naturalWidth,image.naturalHeight];},icon.src);
  expect(dimensions).toEqual(icon.sizes.split('x').map(Number));
 }
 // Dev server does not auto-install workers. Explicit registration exercises
 // the real static worker in a dedicated, disposable browser context.
 await page.evaluate(async()=>{await navigator.serviceWorker.register('/sw.js',{scope:'/'});await navigator.serviceWorker.ready;});
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 const account=page.waitForResponse(r=>r.url().endsWith('/api/v1/me'));
 await page.evaluate(()=>fetch('/api/v1/me',{credentials:'same-origin'}).then(r=>r.status));
 const response=await account;expect(response.status()).toBe(401);expect(response.fromServiceWorker()).toBe(false);
 expect(await page.evaluate(()=>caches.keys())).toEqual([]);
 try{
  await context.setOffline(true);
  const offline=await page.reload({waitUntil:'domcontentloaded'});
  expect(offline.status()).toBe(503);expect(offline.fromServiceWorker()).toBe(true);
  await expect(page.getByRole('heading',{name:'Royal Arena is offline'})).toBeVisible();
  await expect(page.locator('[lang=ar]')).toContainText('لا يوجد اتصال بالإنترنت');
 }finally{await context.setOffline(false);}
 await page.goto('/');
 await expect(page.locator('#dashboard')).toBeVisible();
 await page.evaluate(async()=>{for(const registration of await navigator.serviceWorker.getRegistrations())await registration.unregister();});
});

test('touch phone uses bounded automatic graphics and can move on the 3D board or switch to 2D',async({browser})=>{
 test.setTimeout(120000);
 const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true});
 try{
  const page=await context.newPage();
  await page.addInitScript(()=>{
   Object.defineProperty(navigator,'deviceMemory',{configurable:true,value:2});
   Object.defineProperty(navigator,'hardwareConcurrency',{configurable:true,value:4});
   localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'3d',quality:'auto',speed:'disabled',mute:true}));
  });
  await page.goto('/');
  await expect(page.locator('#pwa-install')).toBeVisible();
  await page.tap('#play-local');
  const scene=page.locator('#scene');
  await expect(scene).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
  await expect(scene).toHaveAttribute('data-graphics-profile','auto-low');
  await expect(scene).toHaveAttribute('data-graphics-shadows','false');
  expect(Number(await scene.getAttribute('data-render-ratio'))).toBeLessThanOrEqual(1);
  const rect=await scene.boundingBox(),camera=new PerspectiveCamera();
  frameBoard(camera,rect.width,rect.height);
  const tap=async(square,y)=>{
   const v=new Vector3(square.charCodeAt(0)-97-3.5,y,4.5-Number(square[1])).project(camera);
   await page.touchscreen.tap(rect.x+(v.x+1)*rect.width/2,rect.y+(1-v.y)*rect.height/2);
  };
  await tap('e2',.42);
  await expect(page.locator('.target:visible')).toHaveCount(2);
  await tap('e4',.13);
  await expect(scene).toHaveAttribute('data-last-move','e2e4');
  await expect(page.locator('#count')).toHaveText('1');
  await page.tap('#match-menu');
  await page.locator('#match-panel [data-preferences]').click();
  await page.selectOption('[name=quality]','high');
  await expect(scene).toHaveAttribute('data-graphics-profile','high');
  await expect(scene).toHaveAttribute('data-graphics-shadows','true');
  await page.selectOption('[name=view]','2d');
  await page.locator('#preferences button').click();
  await expect(page.locator('#flat-grid')).toBeVisible();
  await expect(page.locator('#moves')).toContainText('e4');
 }finally{await context.close();}
});
