import {test,expect} from '@playwright/test';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {join,resolve,sep,extname} from 'node:path';
import {createGame} from '@arena/chess-core';
import {nativeOutput} from '../../apps/web/scripts/native-distribution.mjs';

const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.webp':'image/webp','.png':'image/png','.glb':'model/gltf-binary'};
async function serve(mode){
 const root=nativeOutput(mode),requests=[];
 const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname;requests.push(path);
  const file=resolve(root,'.'+(path==='/'?'/index.html':path));
  if(!file.startsWith(root+sep)||req.method!=='GET'){res.writeHead(404).end();return;}
  try{
   const bytes=await readFile(file);
   res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream',
    'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; worker-src 'self' blob:; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});
   res.end(bytes);
  }catch{res.writeHead(404).end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {origin:'http://127.0.0.1:'+server.address().port,requests,close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();})};
}
for(const mode of ['native-bundled','native-test']){
 test(mode+' built artifact plays all local AI difficulties without engine or API requests',async({browser})=>{
  test.skip(process.env.CI_ROYAL_REQUIRED!=='1','Generate art and both native builds first; set CI_ROYAL_REQUIRED=1.');
  test.setTimeout(120000);
  const server=await serve(mode),context=await browser.newContext();
  const external=[];
  try{
   await context.route('**/*',route=>{
    if(!route.request().url().startsWith(server.origin+'/')){external.push(route.request().url());return route.abort();}
    return route.continue();
   });
   const page=await context.newPage();
   await page.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',speed:'disabled',mute:true})));
   for(const difficulty of ['easy','medium','hard']){
    await page.goto(server.origin);
    await expect(page.locator('#dashboard')).toBeVisible();
    await expect(page.locator('a[href^="/engine/"]')).toHaveCount(0);
    await page.selectOption('#lobby-difficulty',difficulty);
    await page.click('#play-ai');
    await page.click('#flat-grid [data-square=e2]');await page.click('#flat-grid [data-square=e4]');
    await expect(page.locator('#count')).toHaveText('2',{timeout:20000});
    await expect(page.locator('#bot-engine')).toHaveText(difficulty==='easy'?'Local random':'Local search');
    const san=(await page.locator('#moves li').first().textContent()).trim().split(/\s+/);
    const game=createGame();expect(san[0]).toBe('e4');
    expect(game.move(san[0])).toBeTruthy();expect(game.move(san[1])).toBeTruthy();expect(game.turn()).toBe('w');
   }
   await page.goto(server.origin);await page.click('#play-local');
   for(const square of ['f2','f3','e7','e5','g2','g4','d8','h4'])await page.click('#flat-grid [data-square='+square+']');
   await page.click('#review');await expect(page.locator('#replay')).toBeVisible();
   await page.click('#replay-first');await expect(page.locator('#replay-ply')).toContainText('Ply 0 of 4');
   await expect(page.locator('#analyse')).toBeDisabled();
   await expect(page.locator('#engine-report')).toHaveText('Advanced analysis is unavailable in this build.');
   await page.click('#replay-next');await expect(page.locator('#replay-ply')).toContainText('Ply 1 of 4');
   expect(server.requests.filter(path=>/^(?:\/api\/|\/engine\/)|\.wasm$|\.nnue$/i.test(path))).toEqual([]);
   expect(external).toEqual([]);
  }finally{await context.close();await server.close();}
 });
}


test('native startup keeps the same 2D game playable while Royal assets are pending',async({browser})=>{
 test.skip(process.env.CI_ROYAL_REQUIRED!=='1','Generate real native assets first.');
 test.setTimeout(120000);
 const server=await serve('native-bundled'),context=await browser.newContext();
 let release,manifestRequested=false;
 const hold=new Promise(resolve=>{release=resolve;});
 try{
  await context.route('**/models/royal/manifest.json',async route=>{manifestRequested=true;await hold;await route.continue();});
  const page=await context.newPage();
  await page.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'3d',speed:'disabled',mute:true})));
  await page.goto(server.origin);
  await page.click('#play-local');
  await expect(page.locator('#flat-grid')).toBeVisible();
  await expect.poll(()=>manifestRequested).toBe(true);
  await expect(page.locator('#scene canvas')).toHaveCount(0);
  await page.click('#flat-grid [data-square=e2]');
  await page.click('#flat-grid [data-square=e4]');
  await expect(page.locator('#moves')).toContainText('e4');
  await expect(page.locator('#status')).toHaveText('Black to move');
  await expect(page.locator('#scene canvas')).toHaveCount(0);
  release();
  await expect(page.locator('#scene')).toHaveAttribute('data-assets','royal',{timeout:60000});
  await expect(page.locator('#match-screen')).toHaveAttribute('data-view','3d');
  await expect(page.locator('#moves')).toContainText('e4');
  await expect(page.locator('#status')).toHaveText('Black to move');
  expect(page.url()).toBe(server.origin+'/');
 }finally{release();await context.close();await server.close();}
});
