import {test,expect} from '@playwright/test';
import {PerspectiveCamera,Vector3} from 'three';
import {frameBoard} from '../../apps/web/src/framing.js';

async function enter(page,{mode='off',...prefs}={}){
 await page.setViewportSize({width:1000,height:700});
 await page.addInitScript(p=>localStorage.setItem('arena.preferences.v1',JSON.stringify(p)),{quality:'low',mute:true,...prefs});
 await page.goto('/');
 await page.selectOption('#local-mode',mode);
 await page.click('#play-local');
 const scene=page.locator('#scene');
 await expect(scene).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
 await expect(scene).toHaveAttribute('data-orientation','w');
 return scene;
}
async function pawn(page){
 await page.locator('#scene').focus();
 for(const key of ['Enter','ArrowUp','ArrowUp','Enter'])await page.keyboard.press(key);
}
async function waitSide(scene,side){
 await expect(scene).toHaveAttribute('data-orientation',side);
 await expect(scene).toHaveAttribute('data-camera-motion','idle');
 await expect(scene).toHaveAttribute('data-motion','idle');
}
async function clickSquare(page,square,side,y){
 const box=await page.locator('#scene canvas').boundingBox();
 const camera=new PerspectiveCamera();
 frameBoard(camera,box.width,box.height,side==='b',false);
 const p=new Vector3(square.charCodeAt(0)-97-3.5,y,4.5-Number(square[1])).project(camera);
 await page.mouse.click(box.x+(1+p.x)*box.width/2,box.y+(1-p.y)*box.height/2);
}
test('local 3D camera follows both turns and resets correctly',async({page})=>{
 const scene=await enter(page,{speed:'fast'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await scene.evaluate(host=>{
   window.turnTrace=[];
   new MutationObserver(()=>window.turnTrace.push([host.dataset.motion,host.dataset.cameraMotion,host.dataset.orientation]))
    .observe(host,{attributes:true,attributeFilter:['data-motion','data-camera-motion','data-orientation']});
 });
 await pawn(page);
 await waitSide(scene,'b');
 await expect(scene).toHaveAttribute('data-last-move','e2e4');
 expect(await page.evaluate(()=>window.turnTrace.some(([m,c,s])=>m==='moving'&&c==='turning'&&s==='w'))).toBe(true);
 // Project the black side, proving the actual camera changed, not just its label.
 await clickSquare(page,'e7','b',.52);await clickSquare(page,'e5','b',.1);
 await waitSide(scene,'w');
 await expect(scene).toHaveAttribute('data-last-move','e7e5');
 await expect(page.locator('#count')).toHaveText('2');
 await page.click('#undo');await waitSide(scene,'b');
 await page.once('dialog',d=>d.accept());await page.click('#new-game');
 await waitSide(scene,'w');
 await expect(page.locator('#count')).toHaveText('0');
 expect(errors).toEqual([]);
});
test('manual clock keeps the mover perspective until handoff',async({page})=>{
 const scene=await enter(page,{mode:'manual',speed:'fast'});
 await pawn(page);
 await expect(page.locator('#count')).toHaveText('1');
 await waitSide(scene,'w');
 await expect(page.locator('#white-clock-box')).toBeEnabled();
 await page.click('#white-clock-box');await waitSide(scene,'b');
 await pawn(page);await expect(page.locator('#count')).toHaveText('2');await waitSide(scene,'b');
 await page.click('#black-clock-box');await waitSide(scene,'w');
});
test('reduced motion changes the perspective without animating',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 const scene=await enter(page);
 await pawn(page);await waitSide(scene,'b');
 await pawn(page);await waitSide(scene,'w');
 await expect(page.locator('#count')).toHaveText('2');
});
test('fixed camera option and bot keep the white viewpoint',async({page})=>{
 const scene=await enter(page,{localCamera:false,speed:'disabled'});
 await pawn(page);await waitSide(scene,'w');
 await expect(page.locator('#count')).toHaveText('1');
 await page.once('dialog',d=>d.accept());await page.click('#back-lobby');
 await page.locator('.account-actions [data-preferences]').click();
 await page.locator('[name=localCamera]').check();
 await page.keyboard.press('Escape');
 await page.selectOption('#lobby-difficulty','easy');await page.click('#play-ai');
 await waitSide(scene,'w');await pawn(page);
 await expect(page.locator('#count')).toHaveText('2');await waitSide(scene,'w');
});
