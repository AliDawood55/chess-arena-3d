import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium,expect} from '@playwright/test';
import {request as httpRequest} from 'node:http';
import {resolve} from 'node:path';

if(process.platform!=='win32'||!process.argv[2])throw Error('Run the packaged Windows launcher on Windows');
const child=spawn(resolve(process.argv[2]),['--no-browser'],{stdio:['ignore','pipe','inherit'],windowsHide:true});
let browser,timer;
try{
 const origin=await new Promise((resolve,reject)=>{
  let output='';
  timer=setTimeout(()=>reject(Error('Launcher startup timeout')),20000);
  child.on('error',reject);child.on('exit',code=>reject(Error('Launcher exited: '+code)));
  child.stdout.on('data',chunk=>{
   output+=chunk.toString();
   const match=/ARENA_URL=(http:\/\/127\.0\.0\.1:\d+)/.exec(output);
   if(match){clearTimeout(timer);resolve(match[1]);}
  });
 });
 assert.equal((await fetch(origin+'/')).status,200);
 assert.equal((await fetch(origin+'/models/royal/board.glb',{method:'HEAD'})).status,200);
 assert.equal((await fetch(origin+'/api/v1/me')).status,404);
 assert.equal((await fetch(origin+'/RoyalArena.exe')).status,404);
 assert.equal((await fetch(origin+'/../RoyalArena.exe')).status,404);
 assert.equal((await fetch(origin+'/',{method:'POST'})).status,405);
 const wrongHost=await new Promise((resolve,reject)=>{
  const request=httpRequest(origin+'/',{headers:{Host:'example.invalid'}},response=>{response.resume();resolve(response.statusCode);});
  request.on('error',reject);request.end();
 });
 assert.equal(wrongHost,400);
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext();
 const external=[],api=[];
 await context.route('**/*',route=>{
  const url=route.request().url();
  if(!url.startsWith(origin+'/')){external.push(url);return route.abort();}
  if(url.startsWith(origin+'/api/'))api.push(url);
  return route.continue();
 });
 const page=await context.newPage();
 await page.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',speed:'disabled',mute:true})));
 await page.goto(origin);
 await expect(page.locator('#dashboard')).toBeVisible();
 await page.click('#play-local');
 await page.click('#flat-grid [data-square=e2]');
 await page.click('#flat-grid [data-square=e4]');
 await expect(page.locator('#moves')).toContainText('e4');
 await expect(page.locator('#status')).toHaveText('Black to move');
 assert.deepEqual(external,[]);assert.deepEqual(api,[]);
 await context.close();
 console.log('Windows packaged launcher and offline legal move verified');
}finally{
 clearTimeout(timer);
 await browser?.close();
 if(child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done;}
}
