import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {ENGINE_WASM,ENGINE_WORKER} from '../../apps/web/src/wasm-engine.js';

async function finish(page,language='en'){
  await page.addInitScript(lang=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',language:lang})),language);
  await page.goto('/');
  await page.click('#play-local');
  await expect(page.locator('#analyse')).toHaveCount(0);
  for(const square of ['f2','f3','e7','e5','g2','g4','d8','h4'])await page.click('[data-square='+square+']');
  await page.click('#review');
  await expect(page.locator('#replay')).toBeVisible();
}
test('real WASM analysis, navigation, automatic playback and original PGN',async({page})=>{
  const engines=[];
  page.on('request',r=>{if(r.url().endsWith(ENGINE_WORKER))engines.push(r.url());});
  await finish(page);
  await expect(page.locator('#analyse')).toBeDisabled();
  await page.keyboard.press('Home');
  await expect(page.locator('#replay-ply')).toContainText('Ply 0 of 4');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-square=f3]')).toHaveAccessibleName('f3, White pawn');
  await page.click('#replay-play');
  await expect(page.locator('#replay-ply')).toContainText('Ply 2');
  await page.click('#replay-play');
  await page.locator('#replay-moves button').nth(2).click();
  expect(engines).toHaveLength(0);
  await page.click('#analyse');
  await expect(page.locator('#engine-report')).toContainText(/Mate in 1.*Black.*Depth \d+.*Qh4#/,{timeout:15000});
  await expect(page.locator('#suggestion-arrow path')).toHaveAttribute('d',/^M/);
  await page.screenshot({path:'test-results/replay-desktop.png'});
  await page.click('#replay-first');
  await expect(page.locator('#suggestion-arrow path')).not.toHaveAttribute('d',/^M/);
  const download=page.waitForEvent('download');
  await page.click('#replay-save');
  expect(await readFile(await (await download).path(),'utf8')).toContain('Qh4#');
  await page.click('#replay-close');
  await expect(page.locator('#result-title')).toHaveText('Black wins');
  await expect(page.locator('#count')).toHaveText('4');
});

test('missing engine and cancelled analysis leave replay playable',async({page})=>{
  await finish(page);
  await page.click('#replay-first');
  const started=page.waitForRequest(r=>r.url().endsWith(ENGINE_WORKER));
  await page.click('#analyse');
  await started;
  await page.click('#replay-next');
  await expect(page.locator('#engine-report')).toHaveText('Stockfish 19 Lite');
  await page.route('**'+ENGINE_WASM,r=>r.abort());
  await page.click('#analyse');
  await expect(page.locator('#engine-report')).toContainText('Engine unavailable',{timeout:10000});
  await page.click('#replay-last');
  await expect(page.locator('#replay-ply')).toContainText('Black wins');
});

test('Arabic mobile keeps SAN and directions through 2D and 3D review',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await finish(page,'ar');
  await page.click('#replay-first');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#replay-moves [aria-current]')).toHaveText('1. f3');
  await expect(page.locator('#replay-moves')).toHaveCSS('direction','ltr');
  await page.click('#match-menu');
  await page.click('#match-panel [data-preferences]');
  await page.selectOption('[name=view]','3d');
  await page.keyboard.press('Escape');await page.keyboard.press('Escape');
  await expect(page.locator('#scene')).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
  await page.click('#replay-next');
  await page.click('#analyse');
  await expect(page.locator('#engine-report')).toContainText('العمق',{timeout:15000});
  await expect(page.locator('#suggestion-arrow path')).toHaveAttribute('d',/^M/);
  for(const [width,height] of [[390,844],[844,390]]){
    await page.setViewportSize({width,height});
    const box=await page.locator('#replay').boundingBox();
    const scene=await page.locator('#scene').boundingBox();
    expect(scene.x+scene.width<=box.x||scene.y+scene.height<=box.y).toBeTruthy();
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    await expect(page.locator('#analyse')).toBeInViewport();
    await page.screenshot({path:'test-results/replay-ar-'+width+'.png'});
  }
});

test('timed AI replay never restarts clocks or dispatches another bot search',async({page})=>{
  await page.clock.install();
  await page.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d'})));
  await page.goto('/');
  await page.selectOption('#local-mode','automatic');
  await page.selectOption('#local-preset','3+0');
  await page.selectOption('#lobby-difficulty','easy');
  await page.click('#play-ai');
  for(const square of ['e2','e4'])await page.click('[data-square='+square+']');
  await expect(page.locator('#count')).toHaveText('2');
  await page.clock.fastForward(181000);
  await expect(page.locator('#result-title')).toHaveText('Black wins');
  const workers=[];
  page.on('worker',w=>workers.push(w.url()));
  await page.click('#review');
  await page.click('#replay-prev');
  await page.clock.fastForward(10000);
  await expect(page.locator('#replay-ply')).toContainText('Ply 1 of 2');
  await expect(page.locator('#white-clock')).toHaveText('0:00');
  await expect(page.locator('#count')).toHaveText('2');
  expect(workers).toEqual([]);
});
