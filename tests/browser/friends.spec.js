import {frameBoard} from '../../apps/web/src/framing.js';
import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import * as THREE from 'three';
const origin=process.env.ARENA_TEST_ORIGIN||'http://127.0.0.1:5173';
async function register(context){
  const suffix=randomUUID().slice(0,8);
  const response=await context.request.post(origin+'/api/v1/auth/register',{headers:{Origin:origin},data:{username:'Browser_'+suffix,email:'browser_friend_'+suffix+'@example.test',password:'test-only-friend-password-123'}});
  expect(response.status()).toBe(201);return (await response.json()).username;
}
async function moveWhite(page){
  const box=await page.locator('#scene canvas').boundingBox();expect(box).not.toBeNull();
  const camera=new THREE.PerspectiveCamera();
  frameBoard(camera,box.width,box.height);
  const project=(square,y)=>{const p=new THREE.Vector3(square.charCodeAt(0)-97-3.5,y,4.5-Number(square[1])).project(camera);return {x:box.x+(p.x+1)*box.width/2,y:box.y+(1-p.y)*box.height/2};};
  const from=project('e2',.52),to=project('e4',.1);
  await page.mouse.click(from.x,from.y);await page.mouse.click(to.x,to.y);
}
test('two accounts join via private link, see the same move, reconnect and resign',async({browser})=>{
  test.setTimeout(180000);
  const a=await browser.newContext({viewport:{width:1280,height:900}}),b=await browser.newContext({viewport:{width:1280,height:900}});
  try{
    const aName=await register(a),bName=await register(b);
    const left=await a.newPage(),right=await b.newPage();
    await left.goto(origin);await expect(left.locator('#account-name')).toHaveText(aName);
    await left.locator('#play-friend').click();
    await left.locator('#create-match').click();await expect(left.locator('#status')).toHaveText('Waiting for friend');
    const link=await left.locator('#invite-link').inputValue();expect(link).toMatch(/#invite=[a-f0-9]{64}$/);
    await expect(left.locator('#whatsapp-share')).toHaveAttribute('href',/^https:\/\/wa\.me\/\?text=/);
    await right.goto(link);await expect(right.locator('#account-name')).toHaveText(bName);
    await right.locator('#join-match').click();
    await expect(right.locator('#status')).toHaveText('White to move');
    await expect(left.locator('#status')).toHaveText('White to move');
    await expect(left.locator('#friend-players')).toContainText(bName);
    await expect(left.locator('#scene')).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
    await expect(right.locator('#scene')).toHaveAttribute('data-assets',/^(royal|fallback)$/,{timeout:45000});
    for(const page of [left,right])await page.evaluate(()=>{window.landed=[];document.querySelector('#scene').addEventListener('arena:move-landed',e=>window.landed.push(e.detail));});
    await expect(right.locator('#scene')).toHaveAttribute('data-orientation','b');
    await expect(right.locator('#match-notice')).toContainText('You play Black');
    await right.screenshot({path:'test-results/black-side.png'});
    await moveWhite(left);
    await expect(left.locator('#status')).toHaveText('Black to move');
    await expect(right.locator('#status')).toHaveText('Black to move');
    await expect(right.locator('#moves')).toContainText('e4');
    for(const page of [left,right]){
      await expect.poll(()=>page.evaluate(()=>window.landed),{timeout:30000}).toEqual([{from:'e2',to:'e4',duration:920}]);
      await expect(page.locator('#scene')).toHaveAttribute('data-motion','idle');
    }
    await right.reload();await expect(right.locator('#status')).toHaveText('Black to move');await expect(right.locator('#moves')).toContainText('e4');
    await expect(right.locator('#scene')).toHaveAttribute('data-motion','idle');
    for(const page of [left,right]){
      await expect(page.locator('#local-actions')).toBeHidden();
      await expect(page.locator('#match-panel')).toBeHidden();
    }
    await right.locator('#match-menu').click();
    await right.locator('#match-panel [data-preferences]').click();
    await right.locator('#preferences [name=view]').selectOption('2d');
    await right.locator('#preferences button').click();
    await right.locator('#close-panel').click();
    await expect(right.locator('#flat-scene')).toHaveAttribute('data-orientation','b');
    await expect(right.locator('#flat-grid button').first()).toHaveAttribute('data-square','h1');
    await right.locator('#flat-grid button[data-square=e7]').click();
    await right.locator('#flat-grid button[data-square=e5]').click();
    await expect(right.locator('#moves')).toContainText('e5');
    await expect(left.locator('#moves')).toContainText('e5');
    await expect(left.locator('#turn-chip')).toHaveText('White to move');
    await right.locator('#match-menu').click();
    right.on('dialog',d=>d.accept());
    // A server-confirmed terminal snapshot refreshes the reward collection even
    // before returning to the lobby. Resignation must not invent earned XP.
    const refreshed=Promise.all([left,right].map(page=>page.waitForResponse(r=>r.url().endsWith('/api/v1/me/boards')&&r.request().method()==='GET'&&r.status()===200,{timeout:30000})));
    await right.locator('#resign-match').click();
    await expect(right.locator('#status')).toHaveText('White wins');
    await expect(left.locator('#status')).toHaveText('White wins');
    for(const response of await refreshed)expect((await response.json()).xp).toBe(0);
    await expect(left.locator('#reward-toast')).toBeHidden();
    await expect(right.locator('#reward-toast')).toBeHidden();
    await expect(left.locator('#result-title')).toHaveText('White wins');
    await left.locator('#result-home').click();
    await left.getByRole('button',{name:'My profile'}).click();
    await expect(left.locator('#progression-data')).toBeVisible();
    await expect(left.locator('#progress-wins')).toHaveText('1');
    await expect(left.locator('#progress-coins')).toHaveText('0');
    await expect(left.locator('#progress-ranked')).toHaveText('0');
    await left.getByRole('button',{name:'Close profile'}).click();
    await expect(left.locator('#lobby-wins')).toHaveText('1');
    await expect(left.locator('#lobby-recent .recent-match')).toHaveCount(1);
    await left.locator('#lobby-recent .recent-match').first().click();
    await expect(left.locator('#status')).toHaveText('White wins');
  }finally{await a.close();await b.close();}
});
