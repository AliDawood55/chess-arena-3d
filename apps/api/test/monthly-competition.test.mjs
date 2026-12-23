import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {startApp} from '../dist/app.js';
import {createMonthlyCompetition,freezeMonthlyCompetition,monthlyCalendar} from '../dist/monthly-competition.js';
import {isolatedNativeSchema} from './isolated-native-schema.mjs';
const origin='http://127.0.0.1:5173',month='2027-01',rulesVersion='royal-monthly-v1';
let app,pool,scope,base;
const req=(path,{cookie,body,requestOrigin=origin}={})=>fetch(base+path,{method:body===undefined?'GET':'POST',headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{Origin:requestOrigin,'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
const publicPath='/competitions/monthly/'+month,privatePath='/me'+publicPath;
const action=(a,what,version=rulesVersion)=>req(privatePath,{cookie:a.cookie,body:{action:what,rulesVersion:version}});
async function account(){
 const username='Cup_'+randomUUID().slice(0,8);
 const r=await req('/auth/register',{body:{username,email:username+'@example.test',password:'competition-test-password-123'}});
 assert.equal(r.status,201);return {...await r.json(),cookie:r.headers.get('set-cookie').split(';')[0]};
}
async function phase(name){
 const times=name==='registration'?[-3,1,2,3]:name==='check-in'?[-3,-2,1,2]:[-3,-2,-1,2];
 await pool.query("UPDATE monthly_competitions SET registration_opens_at=clock_timestamp()+$2::int*interval '1 hour',registration_closes_at=clock_timestamp()+$3::int*interval '1 hour',checkin_closes_at=clock_timestamp()+$4::int*interval '1 hour',first_round_at=clock_timestamp()+$5::int*interval '1 hour' WHERE month=$1",[month,...times]);
}
async function fixturePlayers(n,offset){
 const ids=Array.from({length:n},()=>randomUUID());
 await pool.query(`INSERT INTO users(id,username,username_normalized,email,password_hash,verified_at)
 SELECT id,'CupFx_'||left(replace(id::text,'-',''),16),lower('CupFx_'||left(replace(id::text,'-',''),16)),id::text||'@example.test','!synthetic-fixture!',clock_timestamp() FROM unnest($1::uuid[]) AS id`,[ids]);
 await pool.query(`INSERT INTO monthly_competition_entries(month,user_id,joined_at,checked_in_at)
 SELECT $1,id,clock_timestamp()+($3::int+ord)*interval '1 second',clock_timestamp() FROM unnest($2::uuid[]) WITH ORDINALITY AS a(id,ord)`,[month,ids,offset]);
 return ids;
}
before(async()=>{
 process.env.NODE_ENV='test';process.env.APP_ORIGIN=origin;process.env.ARENA_MONTHLY_ENABLED='1';
 scope=await isolatedNativeSchema();
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 app=await startApp(0);base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
});
after(async()=>{delete process.env.ARENA_MONTHLY_ENABLED;if(app)await app.close();if(pool)await pool.end();if(scope)await scope.close();});
test('UTC calendar, authenticated registration and versioned consent, freeze exactly 100 into 450 persistent fixtures',{timeout:30000},async()=>{
 const cal=monthlyCalendar(month);assert.equal(cal.firstRoundAt.toISOString(),'2027-01-11T17:00:00.000Z');
 await createMonthlyCompetition(pool,month);await phase('registration');
 let r=await req(publicPath);assert.equal(r.status,200);assert.equal((await r.json()).capacity,100);
 process.env.ARENA_MONTHLY_ENABLED='0';assert.equal((await req(publicPath)).status,404);process.env.ARENA_MONTHLY_ENABLED='1';
 assert.equal((await req(privatePath)).status,401);
 const a=await account(),b=await account();
 assert.equal((await action(a,'register')).status,403);
 await pool.query('UPDATE users SET verified_at=clock_timestamp() WHERE id=ANY($1::uuid[])',[[a.id,b.id]]);
 assert.equal((await action(a,'register','outdated')).status,400);
 assert.equal((await req(privatePath,{cookie:a.cookie,requestOrigin:'https://evil.invalid',body:{action:'register',rulesVersion}})).status,403);
 const duplicate=await Promise.all([action(a,'register'),action(a,'register')]);assert.deepEqual(duplicate.map(r=>r.status),[200,200]);
 assert.equal((await(await req(publicPath)).json()).registered,1);
 assert.equal((await action(b,'register')).status,200);
 assert.equal((await action(b,'withdraw')).status,200);
 assert.equal((await action(a,'check-in')).status,409);
 await phase('check-in');
 assert.equal((await action(b,'register')).status,409);
 assert.equal((await action(a,'check-in')).status,200);
 assert.equal((await action(a,'check-in')).status,200);
 assert.equal((await(await req(privatePath,{cookie:a.cookie})).json()).entry.checkedIn,true);
 const first=await fixturePlayers(98,1000);
 await phase('freeze');
 await assert.rejects(freezeMonthlyCompetition(pool,month),/Exactly 100/);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM monthly_competition_fixtures')).rows[0].n,0);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM monthly_competition_entries WHERE draw_number IS NOT NULL')).rows[0].n,0);
 const last=await fixturePlayers(3,2000);
 const result=await Promise.all([freezeMonthlyCompetition(pool,month),freezeMonthlyCompetition(pool,month)]);
 assert.ok(result.every(x=>x.phase==='scheduled'&&x.selected===100&&x.registered===102));
 const rows=(await pool.query('SELECT * FROM monthly_competition_fixtures WHERE month=$1 ORDER BY round_number,group_number,board_number',[month])).rows;
 assert.equal(rows.length,450);
 for(let round=1;round<=9;round++){
  const games=rows.filter(x=>x.round_number===round);
  assert.equal(games.length,50);assert.equal(new Set(games.flatMap(x=>[x.white_id,x.black_id])).size,100);
 }
 const entrants=(await pool.query('SELECT user_id,draw_number FROM monthly_competition_entries WHERE month=$1 AND draw_number IS NOT NULL',[month])).rows;
 const selected=new Set(entrants.map(x=>x.user_id));assert.equal(selected.size,100);
 assert.ok(selected.has(a.id)&&first.every(id=>selected.has(id))&&selected.has(last[0])&&!selected.has(last[1])&&!selected.has(last[2]));
 assert.equal(new Set(entrants.map(x=>x.draw_number)).size,100);
 const own=await(await req(privatePath,{cookie:a.cookie})).json();assert.equal(own.entry.selected,true);assert.equal(own.fixtures.length,9);
 assert.equal(own.fixtures.filter(x=>x.color==='white').length+own.fixtures.filter(x=>x.color==='black').length,9);
 assert.ok(own.fixtures.every(x=>x.timeControl==='15+10'));
 assert.equal((await action(a,'withdraw')).status,409);
 await freezeMonthlyCompetition(pool,month);
 assert.deepEqual((await pool.query('SELECT * FROM monthly_competition_fixtures WHERE month=$1 ORDER BY round_number,group_number,board_number',[month])).rows,rows);
 const exposed=await(await req(publicPath)).json();assert.equal(exposed.selected,100);assert.equal(exposed.entry,undefined);assert.equal(exposed.fixtures,undefined);
 console.log('MONTHLY_COMPETITION '+JSON.stringify({confirmed:100,waitlisted:2,fixtures:450,rounds:9,concurrentMatchesPerRound:50,duplicates:0}));
});
