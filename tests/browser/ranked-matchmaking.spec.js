import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
const origin=process.env.ARENA_TEST_ORIGIN||'http://127.0.0.1:5173';
// A screenshot is documentation, not an assertion. Keep compositor work
// outside required CI behavior and never let it consume a ranked ticket.
async function preview(page,path){
 if(process.env.ARENA_ONLINE_PREVIEWS!=='1')return;
 try{await page.screenshot({path,timeout:8000,animations:'disabled'});}
 catch(error){
  if(error?.name!=='TimeoutError')throw error;
  console.warn('[ranked-preview] optional capture timed out: '+path);
 }
}
async function phase(label,timeout,fn){
 const start=performance.now();
 console.log('[ranked] '+label);
 const value=await test.step(label,fn,{timeout});
 console.log('[ranked] '+label+' completed in '+Math.round(performance.now()-start)+'ms');
 return value;
}
async function register(context,pool,verified){
 const suffix=randomUUID().slice(0,8),credentials={username:'RankBrowser_'+suffix,email:'rank_browser_'+suffix+'@example.test',password:'disposable-ranked-browser-123'};
 const response=await context.request.post(origin+'/api/v1/auth/register',{headers:{Origin:origin},data:credentials,timeout:15000});
 expect(response.status()).toBe(201);const user=await response.json();
 if(verified)await pool.query('UPDATE users SET verified_at=clock_timestamp() WHERE id=$1',[user.id]);
 return user;
}
async function open(context,user,lang='en'){
 const page=await context.newPage();
 page.setDefaultTimeout(15000);
 page.setDefaultNavigationTimeout(30000);
 await page.addInitScript(language=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',language})),lang);
 await page.goto(origin);await expect(page.locator('#account-name')).toHaveText(user.username);
 await page.locator('#public-competition').selectOption('ranked');
 await page.locator('#public-time-control').selectOption('10+5');
 return page;
}
test('verified players enter the same ranked game, see Elo and receive authoritative results',{timeout:300000},async({browser})=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:5000,statement_timeout:15000,lock_timeout:10000}),ids=[];
 const contexts=await Promise.all([browser.newContext({viewport:{width:1280,height:900}}),browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),browser.newContext()]);
 try{
  // Keep each protocol phase bounded. The overall budget covers three
  // authenticated browsers on a loaded CI runner, not a longer server lease.
  const {pa,pb,pc}=await phase('Register and open three real accounts',75000,async()=>{
   const a=await register(contexts[0],pool,true);ids.push(a.id);
   const b=await register(contexts[1],pool,true);ids.push(b.id);
   const c=await register(contexts[2],pool,false);ids.push(c.id);
   const [pa,pb,pc]=await Promise.all([open(contexts[0],a),open(contexts[1],b,'ar'),open(contexts[2],c)]);
   return {pa,pb,pc};
  });
  await phase('Unverified account cannot enter ranked',35000,async()=>{
   await pc.locator('#play-online').click();
   await expect(pc.locator('#online-search-status')).toHaveText('Verify your email to play ranked.');
   await pc.locator('#search-cancel').click();
   await expect(pc.locator('#dashboard')).toBeVisible();
   // The negative test is complete; free its compositor before pairing.
   await contexts[2].close();
  });
  const {path,hash}=await phase('Pair verified players in one ranked game',75000,async()=>{
   await pa.locator('#play-online').click();
   await expect(pa.locator('#search-competition')).toHaveText('Ranked · Elo');
   await expect(pa.locator('#online-search-status')).toHaveText('Searching for a real opponent…');
   await preview(pa,'test-results/ranked-search.png');
   await pb.locator('#play-online').click();
   await Promise.all([pa,pb].map(async page=>{
    await expect(page.locator('#match-screen')).toBeVisible();
    await expect(page.locator('#white-seat')).toContainText('1200');
    await expect(page.locator('#black-seat')).toContainText('1200');
   }));
   await expect(pa.locator('#match-title')).toHaveText('Ranked online match');
   await expect(pb.locator('#match-title')).toHaveText('مباراة مصنّفة عبر الإنترنت');
   const hash=new URL(pa.url()).hash;
   expect(hash).toMatch(/^#game=[a-f0-9-]{36}$/);
   expect(new URL(pb.url()).hash).toBe(hash);
   return {hash,path:origin+'/api/v1/games/'+hash.slice(6)};
  });
  await phase('Server resignation and authoritative Elo in both browsers',45000,async()=>{
   const snapshot=await contexts[0].request.get(path,{timeout:15000});
   expect(snapshot.status()).toBe(200);
   const ga=await snapshot.json();
   expect(ga.rated).toBe(true);expect(ga.competition).toBe('ranked');
   const end=await contexts[1].request.post(path+'/resign',{headers:{Origin:origin},data:{expectedVersion:ga.version},timeout:15000});
   expect(end.status()).toBe(200);
   await Promise.all([
    (async()=>{await expect(pa.locator('#result-rating')).toContainText('1216');await expect(pa.locator('#result-rating')).toContainText('+16');})(),
    (async()=>{await expect(pb.locator('#result-rating')).toContainText('1184');await expect(pb.locator('#result-rating')).toContainText('-16');})()
   ]);
   for(const page of [pa,pb]){
    await expect(page.locator('#result-last')).toHaveText('—');
    await expect(page.locator('#result-captures')).toHaveText('0');
    expect(await page.locator('#result-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
   }
   await preview(pa,'test-results/ranked-result.png');
  });
  await phase('Private fair-play report is acknowledged and persisted exactly once',45000,async()=>{
   await expect(pa.locator('#fair-play-report')).toBeVisible();
   await pa.locator('#fair-play-reason').selectOption('rating_manipulation');
   const [report]=await Promise.all([
    pa.waitForResponse(r=>r.url()===path+'/report'&&r.request().method()==='POST',{timeout:20000}),
    pa.locator('#fair-play-send').click()
   ]);
   expect(report.status()).toBe(202);
   expect(await report.json()).toEqual({accepted:true});
   await expect(pa.locator('#fair-play-status')).toHaveText('Report received for private review.');
   await expect(pa.locator('#fair-play-send')).toBeDisabled();
   expect((await pool.query('SELECT count(*)::int n FROM fair_play_reports WHERE game_id=$1',[hash.slice(6)])).rows[0].n).toBe(1);
  });
 }finally{
  try{await Promise.all(contexts.map(c=>c.close()));}
  finally{
   try{if(ids.length){await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}}
   finally{await pool.end();}
  }
 }
});
