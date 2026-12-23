import {test,expect} from '@playwright/test';

async function counters(scene){
 return scene.evaluate(host=>Object.fromEntries(['renderFrames','shadowUpdates','contactUpdates'].map(name=>[name,Number(host.dataset[name]||0)])));
}
test('camera-only frames reuse shadows; moving pieces refresh geometry and shadows',async({page})=>{
 test.setTimeout(120000);
 // Use a moderate software-rendered viewport but keep real shadows enabled.
 await page.setViewportSize({width:900,height:640});
 await page.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'3d',quality:'auto',speed:'fast'})));
 await page.goto('/');await page.locator('#play-local').click();
 const scene=page.locator('#scene');
 await expect(scene).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
 await expect.poll(async()=> (await counters(scene)).shadowUpdates,{timeout:30000}).toBeGreaterThan(0);
 // Wait until the initial geometry, assets and camera settle. Count animation
 // frames rather than relying on a wall-clock delay to finish a GPU operation.
 await page.waitForFunction(()=>{
  const host=document.getElementById('scene'),count=host.dataset.renderFrames;
  const prev=window.__shadowQuiet;
  window.__shadowQuiet={count,stable:prev?.count===count?prev.stable+1:0};
  return window.__shadowQuiet.stable>=6;
 },null,{polling:'raf',timeout:30000});
 const before=await counters(scene);
 const canvas=await scene.locator('canvas').boundingBox();
 expect(canvas).not.toBeNull();
 await page.mouse.move(canvas.x+canvas.width*.5,canvas.y+canvas.height*.52);
 await page.mouse.down();
 await page.mouse.move(canvas.x+canvas.width*.59,canvas.y+canvas.height*.55,{steps:5});
 await page.mouse.up();
 await expect.poll(async()=> (await counters(scene)).renderFrames,{timeout:30000}).toBeGreaterThan(before.renderFrames+1);
 const orbit=await counters(scene);
 expect(orbit.shadowUpdates).toBe(before.shadowUpdates);
 expect(orbit.contactUpdates).toBe(before.contactUpdates);
 // Keyboard uses board coordinates independently of the new camera angle.
 await scene.evaluate(host=>host.addEventListener('arena:move-landed',e=>{host.dataset.lastLanding=e.detail.from+e.detail.to;}));
 await scene.focus();
 for(const key of ['Enter','ArrowUp','ArrowUp','Enter'])await page.keyboard.press(key);
 await expect(page.locator('#count')).toHaveText('1');
 await expect(scene).toHaveAttribute('data-last-landing','e2e4',{timeout:30000});
 await expect(scene).toHaveAttribute('data-motion','idle');
 await expect.poll(async()=> (await counters(scene)).shadowUpdates).toBeGreaterThan(orbit.shadowUpdates);
 const moved=await counters(scene);
 expect(moved.contactUpdates).toBeGreaterThan(orbit.contactUpdates);
 await page.locator('#undo').click();
 await expect(page.locator('#count')).toHaveText('0');
 await expect.poll(async()=> (await counters(scene)).shadowUpdates).toBeGreaterThan(moved.shadowUpdates);
 console.log('GPU_CACHE_SMOKE '+JSON.stringify({
  environment:'Playwright software-rendered Chromium, 900x640',
  cameraFrames:orbit.renderFrames-before.renderFrames,
  cameraShadowUpdates:orbit.shadowUpdates-before.shadowUpdates,
  cameraContactUpdates:orbit.contactUpdates-before.contactUpdates,
  moveShadowUpdates:moved.shadowUpdates-orbit.shadowUpdates,
  moveContactUpdates:moved.contactUpdates-orbit.contactUpdates
 }));
});


test('hidden 3D surface releases its drawing buffer and restores quality after 2D and lobby',async({page})=>{
 test.setTimeout(120000);
 await page.setViewportSize({width:900,height:640});
 await page.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'3d',quality:'high',speed:'disabled'})));
 await page.goto('/');
 await page.locator('#play-local').click();
 const scene=page.locator('#scene');
 const canvas=scene.locator('canvas');
 const dimensions=()=>canvas.evaluate(c=>[c.width,c.height]);
 await expect(scene).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
 await expect.poll(async()=> (await dimensions())[0]).toBeGreaterThan(1);
 const original=await dimensions();
 await page.locator('#match-menu').click();
 await page.locator('#match-panel [data-preferences]').click();
 await page.selectOption('#preferences [name=view]','2d');
 await expect.poll(dimensions).toEqual([1,1]);
 const before=await counters(scene);
 await page.selectOption('#preferences [name=quality]','low');
 await page.selectOption('#preferences [name=quality]','high');
 await expect.poll(dimensions).toEqual([1,1]);
 expect((await counters(scene)).renderFrames).toBe(before.renderFrames);
 await page.selectOption('#preferences [name=view]','3d');
 await expect.poll(dimensions).toEqual(original);
 await expect.poll(async()=> (await counters(scene)).shadowUpdates).toBeGreaterThan(before.shadowUpdates);
 await page.keyboard.press('Escape');
 await page.keyboard.press('Escape');
 await page.locator('#back-lobby').click();
 await expect(page.locator('#dashboard')).toBeVisible();
 await expect.poll(dimensions).toEqual([1,1]);
 await page.locator('#play-local').click();
 await expect.poll(dimensions).toEqual(original);
 await scene.focus();
 for(const key of ['Enter','ArrowUp','ArrowUp','Enter'])await page.keyboard.press(key);
 await expect(page.locator('#count')).toHaveText('1');
});
