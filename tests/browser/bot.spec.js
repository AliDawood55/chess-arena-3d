import {frameBoard} from '../../apps/web/src/framing.js';
import {test,expect} from '@playwright/test';
import * as THREE from 'three';
import {ENGINE_WORKER} from '../../apps/web/src/wasm-engine.js';
async function moveWhite(page){
  const box=await page.locator('#scene canvas').boundingBox();expect(box).not.toBeNull();
  const camera=new THREE.PerspectiveCamera();
  frameBoard(camera,box.width,box.height);
  const project=(square,y)=>{const p=new THREE.Vector3(square.charCodeAt(0)-97-3.5,y,4.5-Number(square[1])).project(camera);return {x:box.x+(p.x+1)*box.width/2,y:box.y+(1-p.y)*box.height/2};};
  const from=project('e2',.52),to=project('e4',.1);
  await page.mouse.click(from.x,from.y);await page.mouse.click(to.x,to.y);
}
test('local bot worker responds, and restart prevents a stale move',async({page})=>{
  // Exercise the original real JavaScript bot via the explicit unavailable-engine path.
  await page.route('**'+ENGINE_WORKER,route=>route.fulfill({status:404,contentType:'text/plain',body:'Engine unavailable'}));
  await page.goto('/');
  await page.locator('#lobby-difficulty').selectOption('medium');
  await page.locator('#play-ai').click();
  await expect(page.locator('#scene')).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
  await page.evaluate(()=>{window.landed=[];document.querySelector('#scene').addEventListener('arena:move-landed',e=>window.landed.push(e.detail));});
  await moveWhite(page);
  await expect(page.locator('#count')).toHaveText('2',{timeout:30000});
  await expect(page.locator('#status')).toHaveText('White to move');
  await expect(page.locator('#bot-engine')).toContainText('Local search');
  await expect.poll(()=>page.evaluate(()=>window.landed.length),{timeout:30000}).toBe(2);
  const landed=await page.evaluate(()=>window.landed);
  expect(landed[0]).toMatchObject({from:'e2',to:'e4'});
  expect(landed[1].from[1]).toMatch(/^[78]$/);
  await expect(page.locator('#scene')).toHaveAttribute('data-motion','idle');
  page.on('dialog',dialog=>dialog.accept());
  await page.locator('#new-game').click();
  await page.locator('#match-menu').click();
  await page.locator('#difficulty').selectOption('hard');
  await page.keyboard.press('Escape');
  // Deterministically hold the search after its UCI handshake. Other workers
  // are real. This is a cancellation test, not a substitute for real WASM CI.
  await page.unrouteAll({behavior:'wait'});
  await page.evaluate(enginePath=>{
    const NativeWorker=window.Worker;
    window.Worker=function(url,options){
      if(String(url)!==enginePath)return new NativeWorker(url,options);
      return {
        postMessage(command){
          const reply=this.onmessage;
          if(command==='uci')queueMicrotask(()=>reply({data:'id name Stockfish 19 Lite\nuciok'}));
          if(command==='isready')queueMicrotask(()=>reply({data:'readyok'}));
          if(command.startsWith('go ')){
            window.pendingEngine=true;
            window.lateEngineReply=()=>reply({data:'bestmove e7e5'});
          }
        },
        terminate(){window.engineTerminated=true;}
      };
    };
  },ENGINE_WORKER);
  await moveWhite(page);
  await expect(page.locator('#bot-engine')).toContainText('thinking');
  await page.waitForFunction(()=>window.pendingEngine===true);
  await page.locator('#new-game').click();
  await expect(page.locator('#count')).toHaveText('0');
  await page.waitForFunction(()=>window.engineTerminated===true);
  await page.evaluate(()=>window.lateEngineReply());
  await expect(page.locator('#count')).toHaveText('0');
  await expect(page.locator('#status')).toHaveText('White to move');
  await expect(page.locator('#scene')).toHaveAttribute('data-motion','idle');
});
