import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
const origin=process.env.ARENA_TEST_ORIGIN||'http://127.0.0.1:5173';
async function register(context,pool,verified){
 const suffix=randomUUID().slice(0,8),credentials={username:'RankBrowser_'+suffix,email:'rank_browser_'+suffix+'@example.test',password:'disposable-ranked-browser-123'};
 const response=await context.request.post(origin+'/api/v1/auth/register',{headers:{Origin:origin},data:credentials});
 expect(response.status()).toBe(201);const user=await response.json();
 if(verified)await pool.query('UPDATE users SET verified_at=clock_timestamp() WHERE id=$1',[user.id]);
 return user;
}
async function open(context,user,lang='en'){
 const page=await context.newPage();
 await page.addInitScript(language=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d',language})),lang);
 await page.goto(origin);await expect(page.locator('#account-name')).toHaveText(user.username);
 await page.locator('#public-competition').selectOption('ranked');
 await page.locator('#public-time-control').selectOption('10+5');
 return page;
}
test('verified players enter the same ranked game, see Elo and receive authoritative results',{timeout:120000},async({browser})=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1}),ids=[];
 const contexts=await Promise.all([browser.newContext({viewport:{width:1280,height:900}}),browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),browser.newContext()]);
 try{
  const a=await register(contexts[0],pool,true);ids.push(a.id);
  const b=await register(contexts[1],pool,true);ids.push(b.id);
  const c=await register(contexts[2],pool,false);ids.push(c.id);
  const pa=await open(contexts[0],a),pb=await open(contexts[1],b,'ar'),pc=await open(contexts[2],c);
  await pc.locator('#play-online').click();await expect(pc.locator('#online-search-status')).toHaveText('Verify your email to play ranked.');
  await pc.locator('#search-cancel').click();await expect(pc.locator('#dashboard')).toBeVisible();
  await pa.locator('#play-online').click();await expect(pa.locator('#search-competition')).toHaveText('Ranked · Elo');
  await expect(pa.locator('#online-search-status')).toHaveText('Searching for a real opponent…');
  await pa.screenshot({path:'test-results/ranked-search.png'});
  await pb.locator('#play-online').click();
  for(const page of [pa,pb]){
   await expect(page.locator('#match-screen')).toBeVisible();
   await expect(page.locator('#white-seat')).toContainText('1200');
   await expect(page.locator('#black-seat')).toContainText('1200');
  }
  await expect(pa.locator('#match-title')).toHaveText('Ranked online match');
  await expect(pb.locator('#match-title')).toHaveText('مباراة مصنّفة عبر الإنترنت');
  const hash=new URL(pa.url()).hash;expect(hash).toMatch(/^#game=[a-f0-9-]{36}$/);expect(new URL(pb.url()).hash).toBe(hash);
  const path=origin+'/api/v1/games/'+hash.slice(6);
  const ga=await (await contexts[0].request.get(path)).json();
  expect(ga.rated).toBe(true);expect(ga.competition).toBe('ranked');
  const end=await contexts[1].request.post(path+'/resign',{headers:{Origin:origin},data:{expectedVersion:ga.version}});
  expect(end.status()).toBe(200);
  await expect(pa.locator('#result-rating')).toContainText('1216');
  await expect(pa.locator('#result-rating')).toContainText('+16');
  await expect(pb.locator('#result-rating')).toContainText('1184');
  await expect(pb.locator('#result-rating')).toContainText('-16');
  await pa.screenshot({path:'test-results/ranked-result.png'});
  await expect(pa.locator('#fair-play-report')).toBeVisible();
  await pa.locator('#fair-play-reason').selectOption('rating_manipulation');
  await pa.locator('#fair-play-send').click();
  await expect(pa.locator('#fair-play-status')).toHaveText('Report received for private review.');
  await expect(pa.locator('#fair-play-send')).toBeDisabled();
  expect((await pool.query('SELECT count(*)::int n FROM fair_play_reports WHERE game_id=$1',[hash.slice(6)])).rows[0].n).toBe(1);
 }finally{
  await Promise.all(contexts.map(c=>c.close()));
  if(ids.length){await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}
  await pool.end();
 }
});
