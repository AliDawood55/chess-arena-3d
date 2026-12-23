import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
const origin=process.env.ARENA_TEST_ORIGIN||'http://127.0.0.1:5173';
// Live-match screenshots are documentation, not screenshot assertions.
// Opt in on a developer machine; shared CI must exercise the complete
// online protocol without blocking on a Chromium compositor capture.
async function preview(page,path){
 if(process.env.ARENA_ONLINE_PREVIEWS!=='1')return;
 try{await page.screenshot({path,timeout:10000,animations:'disabled'});}
 catch(error){
  if(error?.name!=='TimeoutError')throw error;
  console.warn('[online-preview] optional capture timed out: '+path);
 }
}
async function register(context){
 const suffix=randomUUID().slice(0,8),credentials={username:'Online_'+suffix,email:'online_'+suffix+'@example.test',password:'disposable-browser-online-123'};
 const response=await context.request.post(origin+'/api/v1/auth/register',{headers:{Origin:origin},data:credentials});
 expect(response.status()).toBe(201);
 return credentials;
}
async function open(context,user,language='en',presentation='immersive'){
 const page=await context.newPage();
 await page.addInitScript(({language,presentation})=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',language,presentation})),{language,presentation});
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
 // This scenario combines two real accounts, portraits, a negative queue
 // match, responsive layouts and a forced connection failure. Keep each
 // phase bounded separately; the server's 120s search lease is unchanged.
 test.setTimeout(360000);
 const left=await browser.newContext({viewport:{width:1280,height:900}}),right=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 try{
  const {pa,pb,aa,ba}=await test.step('Create two authenticated players and save their portraits',async()=>{
   const a=await register(left),b=await register(right);
   const [pa,pb]=await Promise.all([open(left,a),open(right,b,'ar','competitive')]);
   const [aa,ba]=await Promise.all([upload(pa,'#aa5533'),upload(pb,'#2255bb')]);
   expect(aa).not.toBe(ba);
   return {pa,pb,aa,ba};
  },{timeout:60000});
  await test.step('Reject mismatched presets, cancel one ticket and pair matching presets',async()=>{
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
  await preview(pa,'test-results/online-search.png');
  // Two real accounts, mismatched presets: both tickets must wait.
  const secondJoin=pb.waitForResponse(r=>r.url().endsWith('/api/v1/matchmaking/join')&&r.status()===200);
  await pb.locator('#play-online').click();
  const secondTicket=await (await secondJoin).json();
  expect(secondTicket.state).toBe('waiting');expect(secondTicket.gameId).toBeNull();
  expect((await (await left.request.get(origin+'/api/v1/matchmaking/'+firstTicket.requestId)).json()).state).toBe('waiting');
  await expect(pb.locator('#search-time-description')).toContainText('5 دقائق');
  expect(await pb.locator('#online-search-dialog').evaluate(dialog=>dialog.scrollWidth<=dialog.clientWidth+1)).toBe(true);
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
  },{timeout:75000});
  const {gamePath,move}=await test.step('Verify one authoritative match, both layouts and committed move',async()=>{
  const id=new URL(pa.url()).hash;
  expect(id).toMatch(/^#game=[a-f0-9-]{36}$/);expect(new URL(pb.url()).hash).toBe(id);
  const gamePath='/api/v1/games/'+id.slice(6);
  const ga=await (await left.request.get(origin+gamePath)).json(),gb=await (await right.request.get(origin+gamePath)).json();
  expect(ga.competition).toBe('casual');expect(ga.rated).toBe(false);expect(ga.myColor).not.toBe(gb.myColor);
  await expect(pa.locator('#match-title')).toHaveText('Public online match');
  await expect(pb.locator('#match-title')).toHaveText('مباراة عامة عبر الإنترنت');
  await preview(pa,'test-results/online-match-desktop.png');
  await preview(pb,'test-results/online-match-mobile-ar.png');
  const white=ga.myColor==='w'?left:right;
  const move=await white.request.post(origin+gamePath+'/moves',{headers:{Origin:origin},data:{from:'e2',to:'e4',expectedVersion:ga.version,clientMoveId:randomUUID()}});
  expect(move.status()).toBe(200);
  for(const page of [pa,pb])await expect(page.locator('#moves')).toContainText('e4');
  await expect(pa.locator('#match-screen')).toHaveAttribute('data-presentation','immersive');
  await expect(pb.locator('#match-screen')).toHaveAttribute('data-presentation','competitive');
  await expect(pb.locator('#score-sheet')).toBeVisible();
  await expect(pb.locator('#sheet-moves')).toContainText('e4');
  return {gamePath,move};
  },{timeout:60000});
  await test.step('Recover authenticated snapshot after HTTP 503 and reload',async()=>{
  const gameURL=origin+gamePath;
  const failSnapshot=route=>route.fulfill({status:503,contentType:'application/json',body:'{}'});
  const failedRead=pa.waitForResponse(r=>r.url()===gameURL&&r.request().method()==='GET'&&r.status()===503,{timeout:30000});
  await pa.route(gameURL,failSnapshot);
  await pa.evaluate(()=>window.dispatchEvent(new Event('online')));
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
  },{timeout:65000});
  await test.step('Return to lobby, resolve an existing match conflict, resume and explicitly resign',async()=>{
   const state=await move.json(),gameId=gamePath.split('/').at(-1),gameURL=origin+gamePath;
   const panel=pa.locator('#unfinished-matches'),row=panel.locator('[data-game-id="'+gameId+'"].unfinished-match');
   // Navigating away or returning to the site never resigns the match.
   await pa.locator('#back-lobby').click();
   await expect(panel).toBeVisible();
   await expect(row.getByRole('button',{name:'Resume match',exact:true})).toBeEnabled();
   await pa.goto(origin);
   await expect(panel).toBeVisible();
   await expect(row).toContainText('Match in progress');
   const leftState=await (await left.request.get(gameURL)).json();
   expect(leftState.version).toBe(state.version);
   await pb.locator('#back-lobby').click();
   await expect(pb.locator('#unfinished-matches')).toBeVisible();
   await expect(pb.getByRole('button',{name:'استئناف المباراة',exact:true})).toBeVisible();
   await expect(pb.getByRole('button',{name:'إنهاء المباراة (استسلام)',exact:true})).toBeVisible();
   expect(await pb.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   // A new search cannot bypass an active match: a real 409 now leads
   // straight to the actionable panel rather than a dead-end modal.
   const conflict=pa.waitForResponse(r=>r.url().endsWith('/api/v1/matchmaking/join')&&r.status()===409);
   await pa.locator('#play-online').click();await conflict;
   await expect(pa.locator('#online-search-dialog')).toBeHidden();
   await expect(pa.locator('#unfinished-status')).toHaveText('Choose a match to resume or end.');
   await expect(pa.locator('#unfinished-heading')).toBeFocused();
   await row.getByRole('button',{name:'Resume match',exact:true}).click();
   await expect(pa.locator('#match-screen')).toBeVisible();
   await expect(pa.locator('#moves')).toContainText('e4');
   expect(new URL(pa.url()).hash).toBe('#game='+gameId);
   // Opponent resumes the same board too.
   await pb.getByRole('button',{name:'استئناف المباراة',exact:true}).click();
   await expect(pb.locator('#moves')).toContainText('e4');
   await pa.locator('#back-lobby').click();
   await expect(row).toBeVisible();
   const endButton=row.getByRole('button',{name:'End match (resign)',exact:true});
   pa.once('dialog',dialog=>dialog.dismiss());
   await endButton.click();
   expect((await (await left.request.get(gameURL)).json()).state).toBe('active');
   // Only explicit confirmation sends the authorized versioned write.
   pa.once('dialog',dialog=>dialog.accept());
   const ended=pa.waitForResponse(r=>r.url()===gameURL+'/resign'&&r.request().method()==='POST'&&r.status()===200);
   await endButton.click();
   const final=await (await ended).json();
   expect(final.state).toBe('finished');expect(final.reason).toBe('resign');
   expect(final.result).toBe(leftState.myColor==='w'?'0-1':'1-0');
   await expect(pa.locator('#unfinished-status')).toHaveText('The match has ended. Its result is saved.');
   await expect(row).toHaveCount(0);
   await expect(pb.locator('#result-dialog')).toBeVisible();
   await expect(pb.locator('#result-score')).toHaveText(final.result.replace('-','–'));
   await expect(pb.locator('#result-last')).toHaveText('1. e4');
   await expect(pb.locator('#result-captures')).toHaveText('0');
   expect(await pb.locator('#result-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
   // The old match no longer occupies the player's public slot.
   const next=pa.waitForResponse(r=>r.url().endsWith('/api/v1/matchmaking/join')&&r.status()===200);
   await pa.locator('#play-online').click();
   expect((await (await next).json()).state).toBe('waiting');
   await pa.locator('#search-cancel').click();
   await expect(pa.locator('#online-search-dialog')).toHaveAttribute('data-search-phase','cancelled');
   await pa.locator('#search-cancel').click();
  },{timeout:85000});
 }finally{await Promise.all([left.close(),right.close()]);}
});
test('cancel search and reload do not silently create a replacement search',async({browser})=>{
 const context=await browser.newContext();
 try{
  const user=await register(context),page=await open(context,user);
  await page.locator('#public-time-control').selectOption('3+2');
  const waiting=page.waitForResponse(r=>r.url().endsWith('/api/v1/matchmaking/join')&&r.status()===200);
  await page.locator('#play-online').click();
  const ticket=await (await waiting).json();expect(ticket.state).toBe('waiting');
  const restored=page.waitForResponse(r=>r.url().endsWith('/api/v1/matchmaking/'+ticket.requestId)&&r.request().method()==='GET'&&r.status()===200);
  await page.reload();
  await restored;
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
  // A stale ticket in session storage must never create a new queue entry.
  const me=await (await context.request.get(origin+'/api/v1/me')).json();
  const missingId=randomUUID();
  await page.evaluate(({owner,id})=>sessionStorage.setItem('arena.public-search.v1',JSON.stringify({owner,id,preset:'3+2',competition:'casual',cancelling:false})),{owner:me.id,id:missingId});
  const missing=page.waitForResponse(r=>r.url().endsWith('/api/v1/matchmaking/'+missingId)&&r.status()===404);
  await page.reload();await missing;
  await expect(page.locator('#online-search-dialog')).toHaveAttribute('data-search-phase','missing');
  await expect(page.locator('#search-action-hint')).toContainText('previous search could not be recovered');
  await page.locator('#search-cancel').click();
  await expect(page.locator('#online-search-dialog')).toBeHidden();
  expect((await context.request.get(origin+'/api/v1/matchmaking/'+missingId)).status()).toBe(404);

  // Exercise real credential rotation on the same disposable account.
  const oldCookie=(await context.cookies(origin)).filter(cookie=>cookie.httpOnly).map(cookie=>cookie.name+'='+cookie.value).join('; ');
  expect(oldCookie.length>0).toBe(true);
  await page.locator('#lobby-profile').click();
  // Account settings intentionally start collapsed. Open the visible
  // disclosure instead of attempting to click a hidden button.
  const settings=page.locator('#connected-account-settings');
  const changePassword=page.locator('#account-change-password');
  await expect(settings).toHaveJSProperty('open',false);
  await expect(changePassword).toBeHidden();
  await settings.locator(':scope > summary').click();
  await expect(settings).toHaveJSProperty('open',true);
  await expect(changePassword).toBeVisible();
  await expect(changePassword).toBeEnabled();
  await changePassword.click();
  await expect(page.locator('#account-change-dialog')).toBeVisible();
  const newPassword='disposable-browser-rotated-456';
  await page.locator('#account-current-password').fill(user.password);
  await page.locator('#account-new-password').fill(newPassword);
  await page.locator('#account-repeat-password').fill('different-browser-password-789');
  await page.locator('#account-change-submit').click();
  await expect(page.locator('#account-change-dialog-status')).toHaveText('New passwords do not match.');
  await page.locator('#account-repeat-password').fill(newPassword);
  const rotated=page.waitForResponse(r=>r.url().endsWith('/api/v1/auth/password/change')&&r.status()===200);
  await page.locator('#account-change-submit').click();await rotated;
  await expect(page.locator('#account-change-dialog-status')).toHaveText('Password changed. Your other sessions were signed out.');
  expect((await context.request.get(origin+'/api/v1/me')).status()).toBe(200);
  expect((await fetch(origin+'/api/v1/me',{headers:{Cookie:oldCookie}})).status).toBe(401);
  await expect(page.locator('#account-current-password')).toHaveValue('');
  await page.locator('#account-change-close').click();
  await expect(page.locator('#account-change-password')).toBeEnabled();
  await page.locator('#profile-dialog').press('Escape');
  await page.locator('#sign-out').click();
  await expect(page.locator('#account-name')).toHaveText('Guest player');
  await page.locator('#sign-in').click();
  await page.locator('#account-forgot-password').click();
  await expect(page.locator('#account-reset-request-form')).toBeVisible();
  await expect(page.locator('#account-reset-dialog').getByRole('textbox',{name:'Email for account recovery',exact:true})).toBeFocused();
  await page.locator('#account-reset-use-token').click();
  await expect(page.locator('#account-reset-confirm-form')).toBeVisible();
  await page.locator('#account-reset-close').click();
  await expect(page.locator('#account-dialog')).toBeVisible();
  await page.locator('#email').fill(user.email);
  await page.locator('#password').fill(newPassword);
  await page.locator('#auth-submit').click();
  await expect(page.locator('#account-name')).toHaveText(user.username);
  await page.locator('#sign-out').click();
  await expect(page.locator('#account-name')).toHaveText('Guest player');

  // A canonical fragment only prefills a token; it never auto-confirms.
  const proof='0'.repeat(64);let automaticConfirms=0;
  page.on('request',r=>{if(r.url().endsWith('/api/v1/auth/password/reset/confirm'))automaticConfirms++;});
  await page.goto('about:blank');await page.goto(origin+'/#reset-password='+proof);
  await expect(page.locator('#account-reset-dialog')).toBeVisible();
  await expect(page.locator('#account-reset-token')).toHaveValue(proof);
  expect(await page.evaluate(()=>location.hash)).toBe('');
  await page.locator('#account-reset-close').click();
  await expect(page.locator('#account-reset-token')).toHaveValue('');
  expect(automaticConfirms).toBe(0);
 }finally{await context.close();}
});
