import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
const origin=process.env.ARENA_TEST_ORIGIN||'http://127.0.0.1:5173';
test('private timed match shows both clocks, resumes and resolves timeout on the server',async({browser})=>{
 test.setTimeout(150000);
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),ids=[];
 const a=await browser.newContext({viewport:{width:390,height:844}}),b=await browser.newContext({viewport:{width:1280,height:900}});
 async function register(context){
  await context.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({view:'2d'})));
  const suffix=randomUUID().slice(0,8);
  const response=await context.request.post(origin+'/api/v1/auth/register',{headers:{Origin:origin},data:{username:'Clock_'+suffix,email:'clock_'+suffix+'@example.test',password:'test-only-clock-password-123'}});
  expect(response.status()).toBe(201);const user=await response.json();ids.push(user.id);return user;
 }
 try{
  const white=await register(a),black=await register(b),left=await a.newPage(),right=await b.newPage();
  await left.goto(origin);await expect(left.locator('#account-name')).toHaveText(white.username);
  await left.locator('#play-friend').click();await left.locator('#friend-time-control').selectOption('3+2');await left.locator('#create-match').click();
  await expect(left.locator('#status')).toHaveText('Waiting for friend');
  await expect(left.locator('#match-clocks')).toBeHidden();
  await expect(left.locator('#friend-clock-summary')).toContainText('3+2');
  const link=await left.locator('#invite-link').inputValue();
  await right.goto(link);await expect(right.locator('#account-name')).toHaveText(black.username);await right.locator('#join-match').click();
  for(const page of [left,right]){
   await expect(page.locator('#match-clocks')).toBeVisible();
   await expect(page.locator('#white-clock-box')).toHaveClass(/clock-running/);
   await expect(page.locator('#black-clock')).toHaveText('3:00');
   await expect(page.locator('#match-screen')).toHaveAttribute('data-view','2d');
  }
  const id=new URL(left.url()).hash.slice(6);
  expect(id).toMatch(/^[a-f0-9-]{36}$/);
  await left.locator('#flat-grid button[data-square=e2]').click();await left.locator('#flat-grid button[data-square=e4]').click();
  for(const page of [left,right]){
   await expect(page.locator('#turn-chip')).toHaveText('Black to move');
   await expect(page.locator('#black-clock-box')).toHaveClass(/clock-running/);
  }
  await left.screenshot({path:'test-results/timed-match.png'});
  await right.reload();await expect(right.locator('#turn-chip')).toHaveText('Black to move');
  await expect(right.locator('#black-clock-box')).toHaveClass(/clock-running/);
  // Expire only this disposable game's clock in the CI test database.
  await pool.query("UPDATE games SET black_ms=1,turn_started_at=clock_timestamp()-interval '2 seconds' WHERE id=$1",[id]);
  for(const page of [left,right]){
   await expect(page.locator('#turn-chip')).toHaveText('White wins · Time',{timeout:30000});
   await expect(page.locator('#black-clock')).toHaveText('0:00');
   await expect(page.locator('#black-clock-box')).not.toHaveClass(/clock-running/);
   await expect(page.locator('#count')).toHaveText('1');
   await expect(page.locator('#reward-toast')).toBeHidden();
  }
 }finally{
  await a.close();await b.close();
  if(ids.length){await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}
  await pool.end();
 }
});
