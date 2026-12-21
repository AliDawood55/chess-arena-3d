import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
async function select2d(page){
 await page.locator('.account-actions [data-preferences]').click();
 await page.locator('#preferences [name=view]').selectOption('2d');
 await page.locator('#preferences button').click();
}
const cell=(page,square)=>page.locator('#flat-grid button[data-square="'+square+'"]');
async function move(page,from,to){await cell(page,from).click();await cell(page,to).click();}
test('classic board supports keyboard play, PGN download, and persistent preferences without WebGL',async({page})=>{
 const modelRequests=[];
 page.on('request',r=>{if(r.url().includes('/models/royal/'))modelRequests.push(r.url());});
 await page.setViewportSize({width:390,height:844});
 await page.goto('/');await select2d(page);await page.locator('#play-local').click();
 await expect(page.locator('#match-screen')).toHaveAttribute('data-view','2d');
 await expect(page.locator('#flat-grid button')).toHaveCount(64);
 await expect(page.locator('#scene canvas')).toHaveCount(0);
 await expect(cell(page,'e2')).toHaveAttribute('aria-label','e2, White pawn');
 await cell(page,'e2').focus();await page.keyboard.press('Enter');
 await expect(page.locator('#flat-grid .flat-legal')).toHaveCount(2);
 await page.keyboard.press('ArrowUp');await page.keyboard.press('ArrowUp');await page.keyboard.press('Enter');
 await expect(cell(page,'e4')).toHaveAttribute('aria-label','e4, White pawn');
 await expect(cell(page,'e2')).toHaveAttribute('aria-label','e2, empty');
 await expect(page.locator('#turn-chip')).toHaveText('Black to move');
 await expect(page.locator('#flat-grid .flat-last')).toHaveCount(2);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
 expect(modelRequests).toHaveLength(0);
 await page.screenshot({path:'test-results/classic-board-mobile.png'});
 await page.locator('#match-menu').click();
 const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#export-pgn').click()]);
 expect(download.suggestedFilename()).toBe('chess-arena-match.pgn');
 const pgn=await readFile(await download.path(),'utf8');
 expect(pgn).toContain('1. e4');expect(pgn).toContain('[Result "*"]');
 await page.reload();await page.locator('#play-local').click();
 await expect(page.locator('#match-screen')).toHaveAttribute('data-view','2d');
 await expect(page.locator('#scene canvas')).toHaveCount(0);
});
test('switching renderers and a lost WebGL context preserve the current position',async({page})=>{
 await page.goto('/');await select2d(page);await page.locator('#play-local').click();
 await move(page,'e2','e4');
 await page.locator('#match-menu').click();
 await page.locator('#match-panel [data-preferences]').click();
 await page.locator('#preferences [name=view]').selectOption('3d');
 await page.locator('#preferences button').click();
 await page.locator('#close-panel').click();
 await expect(page.locator('#match-screen')).toHaveAttribute('data-view','3d');
 await expect(page.locator('#scene')).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
 await expect(page.locator('#count')).toHaveText('1');
 await page.locator('#scene canvas').evaluate(canvas=>canvas.dispatchEvent(new Event('webglcontextlost',{cancelable:true})));
 await expect(page.locator('#match-screen')).toHaveAttribute('data-view','2d');
 await expect(page.locator('#flat-note')).toContainText('3D unavailable');
 await expect(cell(page,'e4')).toHaveAttribute('aria-label','e4, White pawn');
 await move(page,'e7','e5');await expect(page.locator('#count')).toHaveText('2');
 await page.locator('#undo').click();
 await expect(cell(page,'e7')).toHaveAttribute('aria-label','e7, Black pawn');
 await expect(page.locator('#count')).toHaveText('1');
});
test('unsupported WebGL automatically falls back to a playable AI match',async({page})=>{
 await page.addInitScript(()=>{
  const original=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(type,...args){
   return /webgl/i.test(type)?null:original.call(this,type,...args);
  };
 });
 await page.goto('/');
 await page.locator('#lobby-difficulty').selectOption('easy');
 await page.locator('#play-ai').click();
 await expect(page.locator('#match-screen')).toHaveAttribute('data-view','2d');
 await expect(page.locator('#flat-note')).toContainText('3D unavailable');
 await move(page,'e2','e4');
 await expect(page.locator('#count')).toHaveText('2',{timeout:30000});
 await expect(page.locator('#turn-chip')).toHaveText('White to move');
});
