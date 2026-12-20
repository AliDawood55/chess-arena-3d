import {frameBoard} from '../../apps/web/src/framing.js';
import { test, expect } from '@playwright/test';
import * as THREE from 'three';

test('3D chess canvas renders and a legal local move changes the turn', async ({page}) => {
  const errors=[]; page.on('pageerror', error=>errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('#dashboard')).toBeVisible();
  await page.locator('#play-local').click();
  await expect(page.locator('#scene')).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
  await expect(page.locator('#scene canvas')).toBeVisible();
  await expect(page.locator('#status')).toHaveText('White to move');
  const canvas = page.locator('#scene canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const camera=new THREE.PerspectiveCamera();
  frameBoard(camera,box.width,box.height);
  function project(square, y) {
    const p = new THREE.Vector3(square.charCodeAt(0)-97-3.5,y,4.5-Number(square[1])).project(camera);
    return {x:box.x+(p.x+1)*box.width/2,y:box.y+(1-p.y)*box.height/2};
  }
  await page.evaluate(()=>{window.landed=[];document.querySelector('#scene').addEventListener('arena:move-landed',e=>window.landed.push(e.detail));});
  const pawn=project('e2',.52), target=project('e4',.1);
  await page.mouse.click(pawn.x,pawn.y);
  await page.mouse.click(target.x,target.y);
  await expect(page.locator('#status')).toHaveText('Black to move');
  await expect(page.locator('#moves')).toContainText('e4');
  await expect.poll(()=>page.evaluate(()=>window.landed)).toEqual([{from:'e2',to:'e4',duration:920}]);
  await expect(page.locator('#scene')).toHaveAttribute('data-motion','idle');
  page.once('dialog',d=>d.dismiss());
  await page.locator('#new-game').click();
  await expect(page.locator('#count')).toHaveText('1');
  await page.getByRole('button',{name:'Undo'}).click();
  await expect(page.locator('#status')).toHaveText('White to move');
  await expect(page.locator('#scene')).toHaveAttribute('data-motion','idle');
  expect(await page.evaluate(()=>window.landed.length)).toBe(1);
  await page.locator('#back-lobby').click();
  await expect(page.locator('#dashboard')).toBeVisible();
  await page.locator('#play-ai').click();
  await expect(page.locator('#difficulty')).toBeEnabled();
  await page.getByRole('button',{name:'New game'}).click();
  await expect(page.locator('#status')).toHaveText('White to move');
  expect(errors).toEqual([]);
});
