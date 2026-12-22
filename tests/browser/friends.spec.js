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
  test.setTimeout(240000);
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
    await expect(right.locator('#join-match')).toBeEnabled();
    // Joining must not depend on downloading or constructing WebGL assets.
    await expect(right.locator('#scene canvas')).toHaveCount(0);
    const accepted=right.waitForResponse(r=>r.url().endsWith('/api/v1/invitations/redeem')&&r.request().method()==='POST'&&r.status()===200,{timeout:30000});
    await right.locator('#join-match').click();
    const joined=await (await accepted).json();
    expect(joined.state).toBe('active');expect(joined.myColor).toBe('b');
    for(const page of [left,right]){
      await expect(page.locator('#analyse')).toHaveCount(0);
      await expect(page.locator('#review')).toBeHidden();
    }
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
    // Delay the lazy 3D module on reload. The saved board must be restored
    // from PostgreSQL independently of the graphics pipeline.
    let releaseModule,requestedModule=false;
    const moduleGate=new Promise(resolve=>{releaseModule=resolve;});
    const boardModule=/\/src\/board\.js(?:\?|$)/;
    const holdModule=async route=>{requestedModule=true;await moduleGate;await route.continue();};
    await right.route(boardModule,holdModule);
    try{
      await right.reload({waitUntil:'domcontentloaded'});
      await expect(right.locator('#status')).toHaveText('Black to move');
      await expect(right.locator('#moves')).toContainText('e4');
      await expect(right.locator('#match-screen')).toHaveAttribute('data-view','2d');
      await expect(right.locator('#flat-scene')).toBeVisible();
      await expect(right.locator('#flat-scene')).toHaveAttribute('data-orientation','b');
      await expect(right.locator('#flat-grid button[data-square=e4]')).toHaveAttribute('aria-label','e4, White pawn');
      await expect(right.locator('#flat-grid button[data-square=e2]')).toHaveAttribute('aria-label','e2, empty');
      await expect(right.locator('#scene canvas')).toHaveCount(0);
      await expect.poll(()=>requestedModule,{timeout:30000}).toBe(true);
      // Play from the restored position while the preferred renderer is blocked.
      await right.locator('#flat-grid button[data-square=e7]').click();
      await right.locator('#flat-grid button[data-square=e5]').click();
      await expect(right.locator('#moves')).toContainText('e5');
      await expect(left.locator('#moves')).toContainText('e5');
      await expect(left.locator('#turn-chip')).toHaveText('White to move');
    }finally{
      // This page owns only the module route. Removing interception before
      // continue() finishes lets Playwright resume the same request twice.
      releaseModule();
      await right.unrouteAll({behavior:'wait'});
    }
    // The initial part of this test still requires real 3D in both browsers.
    // After reload, a supported renderer may finish loading, or an actual
    // unavailable WebGL context must explicitly fall back to a playable board.
    await expect(right.locator('#match-screen')).toHaveAttribute('data-renderer-state',/^(ready|fallback)$/,{timeout:45000});
    if(await right.locator('#match-screen').getAttribute('data-renderer-state')==='fallback'){
      await expect(right.locator('#flat-note')).toContainText('3D unavailable');
      await expect(right.locator('#flat-grid button[data-square=e4]')).toHaveAttribute('aria-label','e4, White pawn');
    }else{
      await expect(right.locator('#match-screen')).toHaveAttribute('data-view','3d');
      await expect(right.locator('#scene canvas')).toBeVisible();
      await expect(right.locator('#scene')).toHaveAttribute('data-motion','idle');
      await expect(right.locator('#scene')).toHaveAttribute('data-orientation','b');
    }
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
    await expect(right.locator('#flat-grid button[data-square=e7]')).toHaveAttribute('aria-label','e7, empty');
    await expect(right.locator('#flat-grid button[data-square=e5]')).toHaveAttribute('aria-label','e5, Black pawn');
    await expect(right.locator('#moves')).toContainText('e5');
    await expect(right.locator('#turn-chip')).toHaveText('White to move');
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
    const writes=[];
    right.on('request',request=>{
      if(request.method()!=='GET'&&request.url().includes('/api/v1/'))writes.push(request.method());
    });
    await right.click('#review');
    await right.click('#replay-first');
    await expect(right.locator('#flat-grid button').first()).toHaveAttribute('data-square','h1');
    await expect(right.locator('[data-square=e7]')).toHaveAccessibleName('e7, Black pawn');
    await right.click('#replay-next');
    await expect(right.locator('#analyse')).toBeEnabled();
    await right.click('#replay-last');
    await expect(right.locator('[data-square=e5]')).toHaveAccessibleName('e5, Black pawn');
    await right.click('#replay-close');
    await expect(right.locator('#result-title')).toHaveText('White wins');
    expect(writes).toEqual([]);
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

test('lost invitation response recovers the same committed match without a second seat claim',async({browser})=>{
  const a=await browser.newContext(),b=await browser.newContext();
  const engineRequests=[];
  for(const context of [a,b])context.on('request',r=>{if(r.url().includes('/engine/stockfish-'))engineRequests.push(r.url());});
  try{
    for(const context of [a,b])await context.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d'})));
    const aName=await register(a),bName=await register(b);
    const left=await a.newPage(),right=await b.newPage();
    await left.goto(origin);await expect(left.locator('#account-name')).toHaveText(aName);
    await left.locator('#play-friend').click();await left.locator('#create-match').click();
    await expect(left.locator('#status')).toHaveText('Waiting for friend');
    const link=await left.locator('#invite-link').inputValue();
    let attempts=0,committed=null;
    await right.route('**/api/v1/invitations/redeem',async route=>{
      attempts++;
      if(attempts!==1){await route.continue();return;}
      // The real server processes the join. Simulate loss of only its reply.
      const reply=await route.fetch();
      expect(reply.status()).toBe(200);committed=await reply.json();
      await reply.dispose();await route.abort('failed');
    });
    await right.goto(link);await expect(right.locator('#account-name')).toHaveText(bName);
    await right.locator('#join-match').click();
    await expect(right.locator('#status')).toHaveText('White to move',{timeout:30000});
    await expect(left.locator('#status')).toHaveText('White to move');
    expect(attempts).toBe(2);
    expect(committed.state).toBe('active');expect(committed.version).toBe(1);
    expect(new URL(right.url()).hash).toBe('#game='+committed.id);
    expect(new URL(left.url()).hash).toBe('#game='+committed.id);
    const current=await right.context().request.get(origin+'/api/v1/games/'+committed.id);
    expect(current.status()).toBe(200);
    const snapshot=await current.json();
    expect(snapshot.version).toBe(1);expect(snapshot.myColor).toBe('b');expect(snapshot.moves).toHaveLength(0);
    await expect(right.locator('#friend-message')).toHaveText('');
    await right.reload();await expect(right.locator('#status')).toHaveText('White to move');
    await expect(right.locator('#flat-scene')).toHaveAttribute('data-orientation','b');
    expect(engineRequests).toHaveLength(0);
  }finally{await a.close();await b.close();}
});

test('saved friend match remains playable when WebGL is unavailable on resume',async({browser})=>{
  const a=await browser.newContext(),b=await browser.newContext();
  try{
    const aName=await register(a),bName=await register(b);
    const created=await a.request.post(origin+'/api/v1/games',{headers:{Origin:origin},data:{}});
    expect(created.status()).toBe(201);const {game,invitation}=await created.json();
    const joined=await b.request.post(origin+'/api/v1/invitations/redeem',{headers:{Origin:origin},data:{token:invitation.token}});
    expect(joined.status()).toBe(200);
    const moved=await a.request.post(origin+'/api/v1/games/'+game.id+'/moves',{headers:{Origin:origin},data:{from:'e2',to:'e4',expectedVersion:1,clientMoveId:randomUUID()}});
    expect(moved.status()).toBe(200);
    const right=await b.newPage();
    await right.addInitScript(()=>{
      const original=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...args){return /webgl/i.test(type)?null:original.call(this,type,...args);};
    });
    await right.goto(origin+'/#game='+game.id);
    await expect(right.locator('#account-name')).toHaveText(bName);
    await expect(right.locator('#status')).toHaveText('Black to move');
    await expect(right.locator('#match-screen')).toHaveAttribute('data-renderer-state','fallback',{timeout:45000});
    await expect(right.locator('#flat-note')).toContainText('3D unavailable');
    await expect(right.locator('#flat-scene')).toHaveAttribute('data-orientation','b');
    await expect(right.locator('#flat-grid button[data-square=e4]')).toHaveAttribute('aria-label','e4, White pawn');
    await right.locator('#flat-grid button[data-square=e7]').click();
    await right.locator('#flat-grid button[data-square=e5]').click();
    await expect(right.locator('#status')).toHaveText('White to move');
    const saved=await a.request.get(origin+'/api/v1/games/'+game.id);
    expect(saved.status()).toBe(200);const snapshot=await saved.json();
    expect(snapshot.moves.map(m=>m.san)).toEqual(['e4','e5']);
    expect(snapshot.white).toBe(aName);expect(snapshot.black).toBe(bName);
  }finally{await a.close();await b.close();}
});
