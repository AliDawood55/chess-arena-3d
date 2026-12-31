import {test,expect} from '@playwright/test';
import {PerspectiveCamera,Vector3} from 'three';
import {frameBoard} from '../../apps/web/src/framing.js';

async function start(page,mode){
 await page.goto('/');
 await page.selectOption('#local-mode',mode);
 await page.click('#play-local');
 await expect(page.locator('#scene')).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
}

async function playE4(page){
 await page.focus('#scene');
 for(const key of ['Enter','ArrowUp','ArrowUp','Enter'])await page.keyboard.press(key);
 await expect(page.locator('#count')).toHaveText('1');
 await expect(page.locator('#scene')).toHaveAttribute('data-motion','idle');
}

// Click the projected top surface, not the accessible HTML equivalent.
async function press(page,side){
 const {width,height}=page.viewportSize();
 const compact=width/height<1.18;
 const camera=new PerspectiveCamera();
 const black=(await page.locator('#scene').getAttribute('data-orientation'))==='b',sign=black?-1:1;
 frameBoard(camera,width,height,black,true);
 const point=new Vector3(side==='w'?-.79:.79,1.8,-.06)
   .applyAxisAngle(new Vector3(0,1,0),(black?Math.PI:0)+(compact?-.12:-.27))
   .add(new Vector3(sign*(compact?3.7:8.42),-.78,sign*(compact?5.95:1.22))).project(camera);
 const x=(point.x+1)*width/2,y=(1-point.y)*height/2;
 expect(await page.evaluate(([x,y])=>document.elementFromPoint(x,y)?.tagName,[x,y])).toBe('CANVAS');
 await page.mouse.click(x,y);
}

test('physical keys respect manual handoff and ticking reuses the shadow map',async({page})=>{
 await page.setViewportSize({width:1280,height:800});
 await start(page,'manual');
 const scene=page.locator('#scene');
 await expect(scene).toHaveAttribute('data-clock-uploads','2');
 await expect(page.locator('#white-clock-box')).toHaveClass(/on-turn/);
 await playE4(page);
 await expect(page.locator('#white-clock-box')).toBeEnabled();
 await scene.evaluate(el=>el.blur());
 await page.screenshot({path:'test-results/physical-clock.png'});
 const shadows=await scene.getAttribute('data-shadow-updates');
 const uploads=Number(await scene.getAttribute('data-clock-uploads'));
 await expect.poll(async()=>Number(await scene.getAttribute('data-clock-uploads'))).toBeGreaterThan(uploads);
 await expect(scene).toHaveAttribute('data-shadow-updates',shadows);
 await press(page,'b');
 await expect(page.locator('#white-clock-box')).toBeEnabled();
 await press(page,'w');
 await expect(page.locator('#black-clock-box')).toHaveClass(/clock-running/);
 await expect(page.locator('#white-clock-box')).toBeDisabled();
 await page.click('#undo');
 await page.click('#back-lobby');
 await page.selectOption('#local-mode','off');
 await page.click('#play-local');
 await expect(scene).toHaveAttribute('data-clock-visible','false');
 await expect(page.locator('#match-clocks')).toBeHidden();
});

test('compact automatic clock switches without accepting manual presses',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await start(page,'automatic');
 await playE4(page);
 await expect(page.locator('#black-clock-box')).toHaveClass(/clock-running/);
 await press(page,'b');
 await expect(page.locator('#black-clock-box')).toHaveClass(/clock-running/);
 await expect(page.locator('#black-clock-box')).toBeDisabled();
 await page.screenshot({path:'test-results/physical-clock-mobile.png'});
});
