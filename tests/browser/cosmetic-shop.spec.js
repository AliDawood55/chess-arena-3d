import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
test('buy, equip, render a real Blender set, and restore the classic board',async({page,context,baseURL})=>{
 test.setTimeout(120000);
 await page.setViewportSize({width:1440,height:960});
 await page.goto('/');
 await page.locator('[data-shop-open]').first().click();
 await expect(page.locator('#shop-grid .shop-card')).toHaveCount(20);
 await page.locator('#shop-tabs [data-filter=elemental]').click();
 await expect(page.locator('#shop-grid .shop-card')).toHaveCount(5);
 await page.locator('#shop-close').click();
 const username='Gems_'+randomUUID().slice(0,8);
 const register=await context.request.post(baseURL+'/api/v1/auth/register',{headers:{Origin:baseURL},data:{username,email:username+'@example.test',password:'shop-browser-password-12345'}});
 expect(register.status()).toBe(201);
 await page.reload();await expect(page.locator('#account-name')).toHaveText(username);
 await page.locator('[data-shop-open]').first().click();
 await expect(page.locator('#shop-balance')).toHaveText('120');
 await expect(page.locator('[data-pack-id=diamond] button')).toBeDisabled();
 const frost=page.locator('[data-pack-id=frostborn]');
 await frost.locator('button').click();
 await expect(page.locator('#shop-confirm-title')).toContainText('Frostborn');
 await page.locator('#shop-confirm-buy').click();
 await expect(page.locator('#shop-balance')).toHaveText('60');
 await expect(frost.locator('button')).toHaveText('Equip set');
 await frost.locator('button').click();
 await expect(frost.locator('button')).toHaveText('Equipped');
 await page.locator('#shop-tabs [data-filter=owned]').click();await expect(page.locator('#shop-grid .shop-card')).toHaveCount(1);
 await page.locator('#shop-close').click();
 await page.reload();await expect(page.locator('#shop-lobby-equipped')).toHaveText('Frostborn');
 await page.locator('#play-local').click();
 const scene=page.locator('#scene');await expect(scene).toHaveAttribute('data-assets','royal',{timeout:45000});await expect(scene).toHaveAttribute('data-shop-assets','ready',{timeout:45000});await expect(scene).toHaveAttribute('data-shop-pack','frostborn');
 await expect(scene).toHaveAttribute('data-board-theme','shop-frostborn');
 await scene.focus();for(const key of ['Enter','ArrowUp','ArrowUp','Enter'])await page.keyboard.press(key);
 await expect(page.locator('#count')).toHaveText('1');await expect(page.locator('#moves')).toContainText('e4');
 await expect(scene).toHaveAttribute('data-motion','idle');
 await page.screenshot({path:'test-results/shop-frostborn-match.png'});
 await page.evaluate(()=>{const prefs=JSON.parse(localStorage.getItem('arena.preferences.v1')||'{}');localStorage.setItem('arena.preferences.v1',JSON.stringify({...prefs,view:'2d'}));});
 await page.reload();await expect(page.locator('#shop-lobby-equipped')).toHaveText('Frostborn');await page.locator('#play-local').click();
 await expect(page.locator('#flat-scene')).toBeVisible();await expect(page.locator('#flat-scene')).toHaveAttribute('data-shop-pack','frostborn');
 await expect(page.locator('#flat-scene')).toHaveAttribute('data-board-theme','shop-frostborn');
 await expect(page.locator('#flat-scene [data-square=e2] .flat-glyph')).toHaveCSS('color','rgb(214, 246, 255)');
 await page.evaluate(()=>{const prefs=JSON.parse(localStorage.getItem('arena.preferences.v1')||'{}');localStorage.setItem('arena.preferences.v1',JSON.stringify({...prefs,view:'3d'}));});
 // Verify a persisted equipment change across a page reload.
 const restore=await context.request.post(baseURL+'/api/v1/me/shop/equip',{headers:{Origin:baseURL},data:{packId:null}});
 expect(restore.status()).toBe(200);
 await page.reload();await expect(page.locator('#shop-lobby-equipped')).toHaveText('Original collection board');
 await page.locator('#play-local').click();await expect(page.locator('#scene')).toHaveAttribute('data-assets','royal',{timeout:45000});await expect(page.locator('#scene')).toHaveAttribute('data-board-theme','royal-ivory');
});
test('Arabic mobile shop displays all previews and its categories without overflow',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({language:'ar',view:'2d'})));
 await page.goto('/');await page.locator('[data-shop-open]').first().click();
 await expect(page.locator('#shop-title')).toHaveText('المتجر الملكي');
 await expect(page.locator('#shop-grid .shop-card')).toHaveCount(20);
 await expect(page.locator('[data-pack-id=frostborn] h3')).toHaveText('عرش الجليد');
 const box=await page.locator('#royal-shop').boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(391);
 await expect(page.locator('[data-pack-id=frostborn] img')).toBeVisible();
 await page.locator('#shop-tabs [data-filter=celestial]').click();await expect(page.locator('#shop-grid .shop-card')).toHaveCount(5);
 await page.screenshot({path:'test-results/shop-arabic-mobile.png'});
});

test('every themed Blender asset decodes with the actual browser loader',async({page})=>{
 test.setTimeout(120000);
 await page.goto('/');
 const result=await page.evaluate(async()=>{
  const {loadShopModels}=await import('/src/shop-models.js');
  const {disposeRoyalRoots}=await import('/src/royal-assets.js');
  const {packs}=await(await fetch('/api/v1/shop/catalog')).json();
  const loaded=[];
  for(const pack of packs){
   const result=await loadShopModels(undefined,pack,new AbortController().signal);
   loaded.push({id:pack.id,models:Object.keys(result.models).length,decor:result.decor.name});
   disposeRoyalRoots([...Object.values(result.models),result.decor]);
  }
  return loaded;
 });
 expect(result).toHaveLength(20);expect(result.every(p=>p.models===12&&p.decor==='board-decor')).toBe(true);
});
