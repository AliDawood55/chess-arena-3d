import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import pg from 'pg';

const origin=process.env.ARENA_TEST_ORIGIN||'http://127.0.0.1:5173';
test('private matches receive live version hints and continue via polling when streaming is unavailable',async({browser})=>{
 const a=await browser.newContext(),b=await browser.newContext(),ids=[];
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 async function register(context){
  await context.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d'})));
  const suffix=randomUUID().slice(0,8);
  const response=await context.request.post(origin+'/api/v1/auth/register',{headers:{Origin:origin},data:{username:'Live_'+suffix,email:'live_'+suffix+'@example.test',password:'disposable-live-events-test-123'}});
  expect(response.status()).toBe(201);const user=await response.json();ids.push(user.id);return user;
 }
 const move=async(page,from,to)=>{
  await page.locator('#flat-grid button[data-square='+from+']').click();
  await page.locator('#flat-grid button[data-square='+to+']').click();
 };
 try{
  const white=await register(a),black=await register(b);
  const created=await a.request.post(origin+'/api/v1/games',{headers:{Origin:origin},data:{}});
  expect(created.status()).toBe(201);const {game,invitation}=await created.json();
  const joined=await b.request.post(origin+'/api/v1/invitations/redeem',{headers:{Origin:origin},data:{token:invitation.token}});
  expect(joined.status()).toBe(200);
  const left=await a.newPage(),right=await b.newPage(),url=origin+'/#game='+game.id;
  await Promise.all([left.goto(url),right.goto(url)]);
  await expect(left.locator('#account-name')).toHaveText(white.username);
  await expect(right.locator('#account-name')).toHaveText(black.username);
  for(const page of [left,right]){
   await expect(page.locator('#status')).toHaveText('White to move');
   await expect(page.locator('#friend-controls')).toHaveAttribute('data-transport','events',{timeout:30000});
   await expect(page.locator('#flat-scene')).toBeVisible();
  }
  await move(left,'e2','e4');
  await expect(right.locator('#friend-controls')).toHaveAttribute('data-event-version','2');
  await expect(right.locator('#status')).toHaveText('Black to move');
  await expect(right.locator('#moves')).toContainText('e4');
  let refused=0;
  await right.route('**/api/v1/games/*/events',route=>{
   refused++;return route.fulfill({status:503,contentType:'application/json',body:'{}'});
  });
  await right.reload({waitUntil:'domcontentloaded'});
  await expect(right.locator('#status')).toHaveText('Black to move');
  await expect.poll(()=>refused).toBeGreaterThan(0);
  await expect(right.locator('#friend-controls')).toHaveAttribute('data-transport','polling');
  await move(right,'e7','e5');
  await expect(left.locator('#friend-controls')).toHaveAttribute('data-event-version','3');
  await expect(left.locator('#status')).toHaveText('White to move');
  await move(left,'g1','f3');
  // No stream exists in the right tab; its authoritative polling recovers.
  await expect(right.locator('#count')).toHaveText('3');
  await expect(right.locator('#moves')).toContainText('Nf3');
  await expect(right.locator('#status')).toHaveText('Black to move');
  await expect(right.locator('#friend-controls')).toHaveAttribute('data-transport','polling');
  await right.unrouteAll({behavior:'wait'});
  await expect(right.locator('#friend-controls')).toHaveAttribute('data-transport','events',{timeout:35000});
  await expect(right.locator('#count')).toHaveText('3');
  const snapshot=await b.request.get(origin+'/api/v1/games/'+game.id);
  expect(snapshot.status()).toBe(200);
  expect((await snapshot.json()).moves.map(m=>m.san)).toEqual(['e4','e5','Nf3']);
 }finally{
  await a.close();await b.close();
  try{
   if(ids.length){await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}
  }finally{await pool.end();}
 }
});
