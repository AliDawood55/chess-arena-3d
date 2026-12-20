import {test,expect} from '@playwright/test';
import * as THREE from 'three';

test('real Blender GLBs are loaded into the playable board, then a move changes state',async({page})=>{
  test.skip(process.env.CI_ROYAL_REQUIRED!=='1','Run art:generate and set CI_ROYAL_REQUIRED=1 to verify generated art.');
  test.setTimeout(120000);
  await page.setViewportSize({width:1440,height:960});
  const assets=[];
  page.on('response',r=>{if(r.url().includes('/models/royal/')&&r.url().endsWith('.glb')&&r.ok())assets.push(r.url().split('/').at(-1));});
  await page.goto('/');
  await page.locator('#play-local').click();
  const scene=page.locator('#scene');
  await expect(scene).toHaveAttribute('data-assets','royal',{timeout:45000});
  await expect(page.locator('#asset-status')).toHaveText('ROYAL ARENA / BLENDER GLB');
  expect(new Set(assets).size).toBe(14);
  await expect(page.locator('#status')).toHaveText('White to move');
  await page.waitForTimeout(250);
  await page.screenshot({path:'test-results/royal-preview.png',fullPage:true});
  const box=await scene.locator('canvas').boundingBox();expect(box).not.toBeNull();
  expect(box.height).toBeGreaterThan(650);
  const camera=new THREE.PerspectiveCamera(box.width/box.height<1.2?48:34,box.width/box.height,.1,100);
  camera.position.set(7.4,10.4,12);camera.lookAt(0,.25,0);camera.updateMatrixWorld();
  const project=(square,y)=>{const p=new THREE.Vector3(square.charCodeAt(0)-97-3.5,y,4.5-Number(square[1])).project(camera);return {x:box.x+(p.x+1)*box.width/2,y:box.y+(1-p.y)*box.height/2};};
  const from=project('e2',.52),to=project('e4',.1);
  await page.mouse.click(from.x,from.y);await page.mouse.click(to.x,to.y);
  await expect(page.locator('#status')).toHaveText('Black to move');
  await expect(page.locator('#moves')).toContainText('e4');
  await expect(scene).toHaveAttribute('data-assets','royal');
  await page.waitForTimeout(250);
  await page.screenshot({path:'test-results/royal-after-move.png',fullPage:true});
});
test('missing asset files preserve a playable procedural board',async({page})=>{
  await page.route('**/models/royal/manifest.json',r=>r.fulfill({status:404,body:'missing'}));
  await page.goto('/');
  await page.locator('#play-local').click();
  await expect(page.locator('#scene')).toHaveAttribute('data-assets','fallback');
  await expect(page.locator('#scene canvas')).toBeVisible();
  await expect(page.locator('#status')).toHaveText('White to move');
});
