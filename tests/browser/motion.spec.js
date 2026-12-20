import {test,expect} from '@playwright/test';
import * as THREE from 'three';
async function moveWhite(page){
  const box=await page.locator('#scene canvas').boundingBox();expect(box).not.toBeNull();
  const camera=new THREE.PerspectiveCamera(box.width/box.height<1.2?48:34,box.width/box.height,.1,100);
  camera.position.set(7.4,10.4,12);camera.lookAt(0,.25,0);camera.updateMatrixWorld();
  const project=(square,y)=>{const p=new THREE.Vector3(square.charCodeAt(0)-97-3.5,y,4.5-Number(square[1])).project(camera);return {x:box.x+(p.x+1)*box.width/2,y:box.y+(1-p.y)*box.height/2};};
  const from=project('e2',.52),to=project('e4',.1);
  await page.mouse.click(from.x,from.y);await page.mouse.click(to.x,to.y);
}
test('reduced motion preserves gameplay without starting an animation',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.route('**/models/royal/manifest.json',r=>r.fulfill({status:404,body:'missing'}));
  await page.goto('/');await page.locator('#play-local').click();
  await expect(page.locator('#scene')).toHaveAttribute('data-assets','fallback');
  await page.evaluate(()=>{window.landed=[];document.querySelector('#scene').addEventListener('arena:move-landed',e=>window.landed.push(e.detail));});
  await moveWhite(page);
  await expect(page.locator('#moves')).toContainText('e4');
  await expect(page.locator('#status')).toHaveText('Black to move');
  await expect(page.locator('#scene')).toHaveAttribute('data-motion','idle');
  expect(await page.evaluate(()=>window.landed)).toEqual([]);
});
