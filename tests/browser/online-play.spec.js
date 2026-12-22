import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
const origin=process.env.ARENA_TEST_ORIGIN||'http://127.0.0.1:5173';
async function register(context){
 const suffix=randomUUID().slice(0,8),credentials={username:'Online_'+suffix,email:'online_'+suffix+'@example.test',password:'disposable-browser-online-123'};
 const response=await context.request.post(origin+'/api/v1/auth/register',{headers:{Origin:origin},data:credentials});
 expect(response.status()).toBe(201);
 return credentials;
}
async function open(context,user,language='en'){
 const page=await context.newPage();
 await page.addInitScript(lang=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',language:lang})),language);
 await page.goto(origin);
 await expect(page.locator('#account-name')).toHaveText(user.username);
 return page;
}
async function upload(page,color){
 await page.locator('#lobby-profile').click();
 const png=await page.evaluate(color=>{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=120;
  const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,120,120);
  return canvas.toDataURL('image/png').split(',')[1];
 },color);
 await page.locator('#avatar-file').setInputFiles({name:'portrait.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 await expect(page.locator('#profile-avatar img')).toBeVisible();
 await expect(page.locator('#profile-avatar img')).toHaveJSProperty('naturalWidth',96);
 const data=await page.locator('#profile-avatar img').getAttribute('src');
 await page.locator('#profile-dialog').press('Escape');
 await expect(page.locator('#profile-dialog')).toBeHidden();
 return data;
}
test('real queue pairs two authenticated browsers automatically and shows each saved portrait in both games',async({browser})=>{
 test.setTimeout(120000);
 const left=await browser.newContext({viewport:{width:1280,height:900}}),right=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 try{
  const a=await register(left),b=await register(right);
  const pa=await open(left,a),pb=await open(right,b,'ar');
  const aa=await upload(pa,'#aa5533'),ba=await upload(pb,'#2255bb');
  expect(aa).not.toBe(ba);
  await pa.locator('#public-time-control').selectOption('15+10');
  await pb.locator('#public-time-control').selectOption('5+3');
  await expect(pa.locator('#public-time-hint')).toContainText('Each player gets 15 minutes, plus 10 seconds');
  await expect(pb.locator('#public-time-hint')).toContainText('نظام الوقت نفسيهما');
  const firstJoin=pa.waitForResponse(r=>r.url().endsWith('/api/v1/matchmaking/join')&&r.status()===200);
  await pa.locator('#play-online').click();
  const firstTicket=await (await firstJoin).json();expect(firstTicket.state).toBe('waiting');
  await expect(pa.locator('#online-search-dialog')).toBeVisible();
  await expect(pa.locator('#search-self-avatar img')).toHaveAttribute('src',aa);
  await expect(pa.locator('#online-search-status')).toHaveText('Searching for a real opponent…');
  await expect(pa.locator('#search-compatibility')).toContainText('same match type and time control');
  await expect(pa.locator('#search-countdown')).toHaveText(/^Search time remaining: [0-2]:[0-5][0-9]$/);
  await pa.screenshot({path:'test-results/online-search.png'});
  // Two real accounts, mismatched presets: both tickets must wait.
  const secondJoin=pb.waitForResponse(r=>r.url().endsWith('/api/v1/matchmaking/join')&&r.status()===200);
  await pb.locator('#play-online').click();
  const secondTicket=await (await secondJoin).json();
  expect(secondTicket.state).toBe('waiting');expect(secondTicket.gameId).toBeNull();
  expect((await (await left.request.get(origin+'/api/v1/matchmaking/'+firstTicket.requestId)).json()).state).toBe('waiting');
  await expect(pb.locator('#search-time-description')).toContainText('5 دقائق');
  await pb.locator('#search-cancel').click();
  await expect(pb.locator('#online-search-dialog')).toHaveAttribute('data-search-phase','cancelled');
  await pb.locator('#search-cancel').click();
  await expect(pb.locator('#online-search-dialog')).toBeHidden();
  await pb.locator('#public-time-control').selectOption('15+10');
  await pb.locator('#play-online').click();
  for(const page of [pa,pb]){
   await expect(page.locator('#online-search-dialog')).toBeHidden();
   await expect(page.locator('#match-screen')).toBeVisible();
   await expect(page.locator('#match-clocks')).toBeVisible();
   await expect(page.locator('#flat-grid')).toBeVisible();
   await expect(page.locator('#white-seat img')).toBeVisible();
   await expect(page.locator('#black-seat img')).toBeVisible();
   const images=await Promise.all(['white','black'].map(side=>page.locator('#'+side+'-seat img').getAttribute('src')));
   expect(new Set(images)).toEqual(new Set([aa,ba]));
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  }
  const id=new URL(pa.url()).hash;
  expect(id).toMatch(/^#game=[a-f0-9-]{36}$/);expect(new URL(pb.url()).hash).toBe(id);
  const gamePath='/api/v1/games/'+id.slice(6);
  const ga=await (await left.request.get(origin+gamePath)).json(),gb=await (await right.request.get(origin+gamePath)).json();
  expect(ga.competition).toBe('casual');expect(ga.rated).toBe(false);expect(ga.myColor).not.toBe(gb.myColor);
  await expect(pa.locator('#match-title')).toHaveText('Public online match');
  await expect(pb.locator('#match-title')).toHaveText('مباراة عامة عبر الإنترنت');
  await pa.screenshot({path:'test-results/online-match-desktop.png'});
  await pb.screenshot({path:'test-results/online-match-mobile-ar.png'});
  const white=ga.myColor==='w'?left:right;
  const move=await white.request.post(origin+gamePath+'/moves',{headers:{Origin:origin},data:{from:'e2',to:'e4',expectedVersion:ga.version,clientMoveId:randomUUID()}});
  expect(move.status()).toBe(200);
  for(const page of [pa,pb])await expect(page.locator('#moves')).toContainText('e4');
  const gameURL=origin+gamePath;
  const failSnapshot=route=>route.fulfill({status:503,contentType:'application/json',body:'{}'});
  const failedRead=pa.waitForResponse(r=>r.url()===gameURL&&r.request().method()==='GET'&&r.status()===503,{timeout:30000});
  await pa.route(gameURL,failSnapshot);
  await failedRead;
  await expect(pa.locator('#match-notice')).toContainText('Reconnecting…');
  await pa.unroute(gameURL,failSnapshot);
  const recoveredRead=pa.waitForResponse(r=>r.url()===gameURL&&r.request().method()==='GET'&&r.status()===200,{timeout:30000});
  await pa.evaluate(()=>window.dispatchEvent(new Event('online')));
  await recoveredRead;
  await expect(pa.locator('#match-notice')).not.toContainText('Reconnecting…');
  await expect(pa.locator('#moves')).toContainText('e4');
  await pb.reload();
  await expect(pb.locator('#match-screen')).toBeVisible();
  await expect(pb.locator('#moves')).toContainText('e4');
  const state=await move.json();
  const end=await left.request.post(origin+gamePath+'/resign',{headers:{Origin:origin},data:{expectedVersion:state.version}});
  expect(end.status()).toBe(200);
 }finally{await left.close();await right.close();}
});
test('cancel search and reload do not silently create a replacement search',async({browser})=>{
 const context=await browser.newContext();
 try{
  const user=await register(context),page=await open(context,user);
  await page.locator('#public-time-control').selectOption('3+2');
  const waiting=page.waitForResponse(r=>r.url().endsWith('/api/v1/matchmaking/join')&&r.status()===200);
  await page.locator('#play-online').click();
  const ticket=await (await waiting).json();expect(ticket.state).toBe('waiting');
  await page.reload();
  await expect(page.locator('#online-search-dialog')).toBeVisible();
  await page.locator('#search-cancel').click();
  await expect(page.locator('#online-search-status')).toHaveText('Search cancelled.');
  await page.locator('#search-cancel').click();
  await expect(page.locator('#online-search-dialog')).toBeHidden();
  const status=await context.request.get(origin+'/api/v1/matchmaking/'+ticket.requestId);
  expect((await status.json()).state).toBe('cancelled');
  await page.reload();
  await expect(page.locator('#online-search-dialog')).toBeHidden();
  await expect(page.locator('#dashboard')).toBeVisible();
 }finally{await context.close();}
});
