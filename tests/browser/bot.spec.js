import {frameBoard} from '../../apps/web/src/framing.js';
import {test,expect} from '@playwright/test';
import * as THREE from 'three';
async function moveWhite(page){
  const box=await page.locator('#scene canvas').boundingBox();expect(box).not.toBeNull();
  const camera=new THREE.PerspectiveCamera();
  frameBoard(camera,box.width,box.height);
  const project=(square,y)=>{const p=new THREE.Vector3(square.charCodeAt(0)-97-3.5,y,4.5-Number(square[1])).project(camera);return {x:box.x+(p.x+1)*box.width/2,y:box.y+(1-p.y)*box.height/2};};
  const from=project('e2',.52),to=project('e4',.1);
  await page.mouse.click(from.x,from.y);await page.mouse.click(to.x,to.y);
}
test('local bot worker responds, and restart prevents a stale move',async({page})=>{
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
  // Delay the remote request so reset definitely happens while a result is pending.
  await page.route('**/api/v1/ai/move',async route=>{await new Promise(r=>setTimeout(r,1200));await route.fulfill({status:503,contentType:'application/json',body:'{}'}).catch(()=>{});});
  await moveWhite(page);
  await expect(page.locator('#bot-engine')).toContainText('thinking');
  await page.locator('#new-game').click();
  await expect(page.locator('#count')).toHaveText('0');
  await page.waitForTimeout(1600);
  await expect(page.locator('#count')).toHaveText('0');
  await expect(page.locator('#status')).toHaveText('White to move');
  await expect(page.locator('#scene')).toHaveAttribute('data-motion','idle');
});
