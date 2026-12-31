import {test,expect} from '@playwright/test';
import {PerspectiveCamera,Vector3} from 'three';
import {frameBoard} from '../../apps/web/src/framing.js';

async function start(page,options={}){
  await page.addInitScript(p=>localStorage.setItem('arena.preferences.v1',JSON.stringify(p)),options);
  await page.goto('/');
  await page.click('#play-local');
  const scene=page.locator('#scene');
  if(options.view!=='2d')await expect(scene).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
  return scene;
}
function point(page,square){
  const {width,height}=page.viewportSize(),camera=new PerspectiveCamera();
  frameBoard(camera,width,height);
  const v=new Vector3(square.charCodeAt(0)-97-3.5,.42,4.5-Number(square[1])).project(camera);
  return [(v.x+1)*width/2,(1-v.y)*height/2];
}

test('orbit returning to the same point never selects a piece, camera reset restores keyboard focus',async({page})=>{
  const scene=await start(page);
  const [x,y]=point(page,'e2');
  await page.mouse.move(x,y);await page.mouse.down();
  await page.mouse.move(x+14,y);await page.mouse.move(x,y);await page.mouse.up();
  await expect(page.locator('.target:visible')).toHaveCount(0);
  await page.click('#match-menu');
  await page.locator('#camera').press('Enter');
  await expect(scene).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.target:visible')).toHaveCount(2);
});

test('check and mate markers survive renderer changes and clear with keyboard undo',async({page})=>{
  await start(page,{view:'2d',language:'ar'});
  const cell=s=>page.locator('[data-square='+s+']');
  for(const sq of ['f2','f3','e7','e5','g2','g4','d8','h4'])await cell(sq).click();
  await expect(cell('e1')).toHaveAccessibleName(/كش مات/);
  await expect(cell('e1')).toHaveClass(/flat-check/);
  await page.click('#review');
  await page.click('#match-menu');
  await page.click('#match-panel [data-preferences]');
  await page.selectOption('[name=view]','3d');
  await page.keyboard.press('Escape');await page.keyboard.press('Escape');
  const scene=page.locator('#scene');
  await expect(scene).toHaveAttribute('data-checked','e1');
  await expect(scene).toHaveAttribute('data-last-move','d8h4');
  await page.locator('#undo').press('Enter');
  await expect(scene).toBeFocused();
  await expect(scene).toHaveAttribute('data-checked','');
  await expect(scene).toHaveAttribute('data-last-move','g2g4');
});

test('switching to reduced motion during travel settles the destination and removes old hints',async({page})=>{
  const scene=await start(page,{speed:'smooth'});
  await scene.focus();
  for(const k of ['Enter','ArrowUp','ArrowUp','Enter'])await page.keyboard.press(k);
  await expect(scene).toHaveAttribute('data-motion','moving');
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(scene).toHaveAttribute('data-motion','idle');
  await expect(scene).toHaveAttribute('data-last-move','e2e4');
  await expect(page.locator('.target:visible')).toHaveCount(0);
  await expect(page.locator('#count')).toHaveText('1');
});

test('Arabic landscape clock handoff is touch sized and does not cover the back rank',async({browser})=>{
  const context=await browser.newContext({hasTouch:true,viewport:{width:568,height:320}});
  try{
    const page=await context.newPage();
    await page.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({language:'ar',view:'2d'})));
    await page.goto('/');await page.selectOption('#local-mode','manual');await page.tap('#play-local');
    await page.tap('[data-square=e2]');await page.tap('[data-square=e4]');
    const button=page.locator('#white-clock-box'),clock=await button.boundingBox();
    expect(clock.height).toBeGreaterThanOrEqual(44);
    expect(clock.y+clock.height).toBeLessThan((await page.locator('#flat-grid').boundingBox()).y);
    await button.tap();
    await expect(page.locator('#turn-chip')).toHaveText('الدور للأسود');
  }finally{await context.close();}
});

test('short audio cues release promptly and zero volume starts no more oscillators',async({page})=>{
  await page.addInitScript(()=>{
    window.stops=[];
    const stop=OscillatorNode.prototype.stop;
    OscillatorNode.prototype.stop=function(when){
      window.stops.push(when-this.context.currentTime);
      return stop.call(this,when);
    };
  });
  await start(page,{view:'2d'});
  await page.click('[data-square=e2]');
  expect(await page.evaluate(()=>window.stops.at(-1))).toBeLessThan(.14);
  await page.click('#match-menu');await page.click('#match-panel [data-preferences]');
  await page.locator('[name=volume]').press('Home');
  await page.keyboard.press('Escape');await page.keyboard.press('Escape');
  const count=await page.evaluate(()=>window.stops.length);
  await page.click('[data-square=e4]');
  await expect(page.locator('#count')).toHaveText('1');
  expect(await page.evaluate(()=>window.stops.length)).toBe(count);
});

// Independent games keep software-rendered Chromium from spending the entire
// test budget on 26 moves and hundreds of individual keyboard events.
// All moves, special-rule assertions, rebuild checks and capture checks remain.
const specialLines=[
  ['castling','e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1g1 d7d6 f1e1',0,0],
  ['en passant','e2e4 a7a6 e4e5 d7d5 e5d6 c7d6',1,1],
  ['capture promotions','a2a4 h7h5 a4a5 h5h4 a5a6 h4h3 a6b7 h3g2 b7a8q g2h1q a8b8',3,2]
];
for(const [name,sequence,black,white] of specialLines){
 test('animated roots remain playable after '+name,async({page})=>{
  // Scope the extra software-rendering budget to these real-GLB sequences.
  test.setTimeout(180000);
  await page.setViewportSize({width:900,height:640});
  const scene=await start(page,{speed:'fast',quality:'low',mute:true,localCamera:false});
  const initial=await scene.getAttribute('data-piece-rebuilds');
  expect(initial).toBeTruthy();
  let cursor='e2';
  for(const move of sequence.split(' ')){
   await test.step(move,async()=>{
    await scene.focus();
    for(const dest of [move.slice(0,2),move.slice(2,4)]){
     const dx=dest.charCodeAt(0)-cursor.charCodeAt(0),dy=dest[1]-cursor[1];
     for(let i=0;i<Math.abs(dx);i++)await page.keyboard.press(dx>0?'ArrowRight':'ArrowLeft');
     for(let i=0;i<Math.abs(dy);i++)await page.keyboard.press(dy>0?'ArrowUp':'ArrowDown');
     cursor=dest;await page.keyboard.press('Enter');
    }
    if(move[4])await page.click('#promotion [value=q]');
    await expect(scene).toHaveAttribute('data-last-move',move.slice(0,4));
    await expect(scene).toHaveAttribute('data-motion','idle');
   });
  }
  await expect(scene).toHaveAttribute('data-piece-rebuilds',initial);
  await expect(scene).toHaveAttribute('data-captured-black',String(black));
  await expect(scene).toHaveAttribute('data-captured-white',String(white));
  // Preserve coverage of restarting a played game and clearing both trays.
  page.once('dialog',dialog=>dialog.accept());
  await page.click('#new-game');
  await expect(page.locator('#count')).toHaveText('0');
  await expect(scene).toHaveAttribute('data-captured-black','0');
  await expect(scene).toHaveAttribute('data-captured-white','0');
  await expect(scene).toHaveAttribute('data-motion','idle');
 });
}
