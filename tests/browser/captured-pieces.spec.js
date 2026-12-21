import {test,expect} from '@playwright/test';
test('captured GLB pieces land in side trays, survive renderer changes and clear on undo/restart',async({page})=>{
 test.setTimeout(120000);
 await page.setViewportSize({width:1440,height:960});
 await page.goto('/');await page.locator('#play-local').click();
 const scene=page.locator('#scene');
 await expect(scene).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
 let cursor='e2';
 async function move(from,to,count){
  await scene.focus();
  for(const dest of [from,to]){
   const dx=dest.charCodeAt(0)-cursor.charCodeAt(0),dy=Number(dest[1])-Number(cursor[1]);
   for(let i=0;i<Math.abs(dx);i++)await page.keyboard.press(dx>0?'ArrowRight':'ArrowLeft');
   for(let i=0;i<Math.abs(dy);i++)await page.keyboard.press(dy>0?'ArrowUp':'ArrowDown');
   cursor=dest;await page.keyboard.press('Enter');
  }
  await expect(page.locator('#count')).toHaveText(String(count));
  await expect(scene).toHaveAttribute('data-motion','idle');
 }
 await move('e2','e4',1);await move('d7','d5',2);await move('e4','d5',3);
 await expect(scene).toHaveAttribute('data-captured-black','1');
 await expect(scene).toHaveAttribute('data-captured-white','0');
 await move('d8','d5',4);
 await expect(scene).toHaveAttribute('data-captured-black','1');
 await expect(scene).toHaveAttribute('data-captured-white','1');
 await page.screenshot({path:'test-results/captured-trays.png'});
 await page.locator('#match-menu').click();await page.locator('#match-panel [data-preferences]').click();
 await page.locator('#preferences [name=view]').selectOption('2d');await page.locator('#preferences button').click();await page.locator('#close-panel').click();
 await expect(page.locator('#flat-scene')).toHaveAttribute('data-captured-white','1');
 await expect(page.locator('[data-captured-color=b] .flat-capture-glyph')).toHaveCount(1);
 await expect(page.locator('[data-captured-color=w] .flat-capture-glyph')).toHaveCount(1);
 await page.getByRole('button',{name:'Undo',exact:true}).click();
 await expect(page.locator('#flat-scene')).toHaveAttribute('data-captured-white','0');
 await expect(page.locator('#flat-scene')).toHaveAttribute('data-captured-black','1');
 await page.once('dialog',d=>d.accept());await page.locator('#new-game').click();
 await expect(page.locator('#flat-scene')).toHaveAttribute('data-captured-black','0');
 await expect(page.locator('#flat-scene')).toHaveAttribute('data-captured-white','0');
});
