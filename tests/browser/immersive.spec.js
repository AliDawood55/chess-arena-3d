import {test,expect} from '@playwright/test';
import {PerspectiveCamera,Vector3} from 'three';
import {frameBoard} from '../../apps/web/src/framing.js';

test.use({hasTouch:true});
test('touch arena fits the viewport and keeps every square clear of the HUD',async({page})=>{
  await page.goto('/');
  await page.locator('#play-local').tap();
  await expect(page.locator('#scene')).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
  await expect(page.locator('.topbar')).toBeHidden();
  await expect(page.locator('#asset-status')).toBeHidden();
  await expect(page.locator('#match-panel')).toBeHidden();
  for(const [width,height] of [[1366,768],[768,1024],[844,390],[320,568],[390,844]]){
    await page.setViewportSize({width,height});
    await expect.poll(()=>page.locator('#scene canvas').boundingBox()).toEqual({x:0,y:0,width,height});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    const camera=new PerspectiveCamera();
    frameBoard(camera,width,height);
    const project=(x,y,z)=>{
      const v=new Vector3(x,y,z).project(camera);
      return [(1+v.x)*width/2,(1-v.y)*height/2];
    };
    const points=[];
    for(const x of [-4,4])for(const z of [-4,4])points.push(project(x,.1,z));
    for(const [x,y] of points){
      expect(x).toBeGreaterThan(0);expect(x).toBeLessThan(width);
      expect(y).toBeGreaterThan(0);expect(y).toBeLessThan(height);
    }
    for(const control of await page.locator('.hud button:visible,.turn,#match-menu').all()){
      const rect=await control.boundingBox();
      expect(rect.height).toBeGreaterThanOrEqual(44);
      expect(rect.y+rect.height<points[0][1]||rect.y>points[1][1]||
        rect.x>points[3][0]||rect.x+rect.width<points[1][0]).toBeTruthy();
    }
    if(width===390){
      await page.screenshot({path:'test-results/royal-touch.png'});
      await page.touchscreen.tap(...project(.5,.52,2.5));
      await page.touchscreen.tap(...project(.5,.1,.5));
      await expect(page.locator('#turn-chip')).toHaveText('Black to move');
      page.once('dialog',d=>d.dismiss());
      await page.locator('#back-lobby').tap();
      await expect(page.locator('#count')).toHaveText('1');
      await page.locator('#match-menu').tap();
      await expect(page.locator('#moves')).toContainText('e4');
      await page.locator('#camera').tap();
      await expect(page.locator('#match-panel')).toBeHidden();
    }
  }
});

test('device preferences persist and leave the lobby free of WebGL work',async({page})=>{
  await page.goto('/');
  await expect(page.locator('canvas')).toHaveCount(0);
  const button=page.getByRole('button',{name:'Game preferences',exact:true});
  await button.focus();
  await page.keyboard.press('Enter');
  const prefs=page.locator('#preferences');
  await prefs.locator('[name=speed]').selectOption('disabled');
  await prefs.locator('[name=quality]').selectOption('low');
  await prefs.locator('[name=mute]').check();
  await prefs.locator('[name=coordinates]').uncheck();
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
  await page.reload();
  await expect(prefs.locator('[name=mute]')).toBeChecked();
  await page.locator('#play-local').click();
  await expect(page.locator('#scene')).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
  await expect(page.locator('.annotations span:visible')).toHaveCount(0);
  await page.locator('#match-menu').click();
  await page.locator('#match-panel [data-preferences]').click();
  await expect(prefs.locator('[name=quality]')).toHaveValue('low');
  await expect(prefs.locator('[name=speed]')).toHaveValue('disabled');
  await page.keyboard.press('Escape');
  await expect(page.locator('#match-panel')).toBeVisible();
});

test('keyboard selects a legal target, clears and plays with fast motion',async({page})=>{
  await page.goto('/');
  await page.locator('.account-actions [data-preferences]').click();
  await page.locator('[name=speed]').selectOption('fast');
  await page.locator('#preferences button').click();
  await page.locator('#play-local').click();
  const board=page.locator('#scene');
  await expect(board).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
  await page.evaluate(()=>{
    document.querySelector('#scene').addEventListener('arena:move-landed',e=>window.duration=e.detail.duration);
  });
  await page.keyboard.press('Tab');
  await board.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.target:visible')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(page.locator('.target:visible')).toHaveCount(0);
  for(const key of ['Enter','ArrowUp','ArrowUp','Enter'])await page.keyboard.press(key);
  await expect(page.locator('#moves')).toContainText('e4');
  await expect.poll(()=>page.evaluate(()=>window.duration)).toBe(506);
});
