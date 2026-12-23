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

test('50 real tournament games activate exactly once across two pools; authoritative moves and review gate',{timeout:45000},async()=>{
 const {randomBytes,createHash}=await import('node:crypto');
 const {drainMonthlyFixtures,reviewMonthlyFixture}=await import('../dist/monthly-live.js');
 const fixtures=(await pool.query('SELECT * FROM monthly_competition_fixtures WHERE month=$1 AND round_number=1 ORDER BY fixture_id',[month])).rows;
 assert.equal(fixtures.length,50);
 const ids=fixtures.flatMap(f=>[f.white_id,f.black_id]),cookies=new Map();
 const sessionRows=ids.map(id=>{const token=randomBytes(32).toString('hex');cookies.set(id,'arena_session='+token);return {id,hash:createHash('sha256').update(token).digest('hex')};});
 await pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) SELECT id,hash,clock_timestamp()+interval '1 hour' FROM jsonb_to_recordset($1::jsonb) AS s(id uuid,hash text)",[JSON.stringify(sessionRows)]);
 const outsider=await account();
 const ready=(f,user)=>req(privatePath+'/ready',{cookie:cookies.get(user),body:{fixtureId:f.fixture_id}});
 await pool.query("UPDATE monthly_competition_fixtures SET scheduled_at=clock_timestamp()+interval '2 minutes' WHERE month=$1 AND round_number=1",[month]);
 assert.equal((await req(privatePath+'/ready',{cookie:outsider.cookie,body:{fixtureId:fixtures[0].fixture_id}})).status,409);
 assert.equal((await req(privatePath+'/ready',{cookie:cookies.get(ids[0]),body:{fixtureId:fixtures[0].fixture_id,gameId:randomUUID()}})).status,400);
 const t0=performance.now();
 // Independent authenticated requests, rather than a direct SQL ready update.
 for(let i=0;i<fixtures.length;i+=10){
  const results=await Promise.all(fixtures.slice(i,i+10).flatMap(f=>[ready(f,f.white_id),ready(f,f.black_id)]));
  assert.deepEqual(results.map(r=>r.status),Array(results.length).fill(200));
 }
 assert.equal((await ready(fixtures[0],ids[0])).status,200);
 assert.deepEqual(await drainMonthlyFixtures(pool),{selected:0,started:0,failed:0});
 // Disable the periodic timer during this deliberately concurrent drain;
 // the same worker function is called from two independent pools.
 process.env.ARENA_MONTHLY_ENABLED='0';
 const replica=new pg.Pool({connectionString:process.env.DATABASE_URL,max:5});
 try{
  await pool.query("UPDATE monthly_competition_fixtures SET scheduled_at=clock_timestamp()-interval '1 second' WHERE month=$1 AND round_number=1",[month]);
  const startedAt=performance.now();
  const counts=await Promise.all([drainMonthlyFixtures(pool),drainMonthlyFixtures(replica)]);
  assert.equal(counts.reduce((n,x)=>n+x.started,0),50);
  assert.equal(counts.reduce((n,x)=>n+x.failed,0),0);
  assert.equal((await drainMonthlyFixtures(pool)).started,0);
  console.log('MONTHLY_LIVE_ACTIVATION '+JSON.stringify({games:50,players:100,workerPools:2,activationMs:Math.round(performance.now()-startedAt),readyAndActivationMs:Math.round(performance.now()-t0)}));
 }finally{await replica.end();process.env.ARENA_MONTHLY_ENABLED='1';}
 const active=(await pool.query("SELECT f.*,g.state,g.competition,g.rated,g.clock_mode,g.white_ms,g.black_ms FROM monthly_competition_fixtures f JOIN games g ON g.id=f.game_id WHERE f.month=$1 AND f.round_number=1 ORDER BY f.fixture_id",[month])).rows;
 assert.equal(active.length,50);assert.equal(new Set(active.map(f=>f.game_id)).size,50);
 assert.equal(new Set(active.flatMap(f=>[f.white_id,f.black_id])).size,100);
 assert.ok(active.every(f=>f.state==='active'&&f.competition==='tournament'&&!f.rated&&f.white_ms===900000&&f.black_ms===900000&&f.clock_mode==='automatic'));
 const getGame=(f,user)=>req('/games/'+f.game_id,{cookie:cookies.get(user)});
 const move=(f,user,from,to,expectedVersion)=>req('/games/'+f.game_id+'/moves',{cookie:cookies.get(user),body:{from,to,expectedVersion,clientMoveId:randomUUID()}});
 const first=active[0],other=active[1];
 assert.equal((await req('/games/'+first.game_id,{cookie:outsider.cookie})).status,404);
 assert.equal((await getGame(first,other.white_id)).status,404);
 assert.equal((await req('/games',{cookie:cookies.get(first.white_id),body:{timeControl:'15+10'}})).status,409);
 assert.equal((await req('/matchmaking/join',{cookie:cookies.get(first.white_id),body:{requestId:randomUUID(),timeControl:'5+3',competition:'casual'}})).status,409);
 assert.equal((await move(first,first.white_id,'e2','e5',0)).status,400);
 assert.equal((await move(first,first.black_id,'e7','e5',0)).status,403);
 let own=await(await req(privatePath,{cookie:cookies.get(first.white_id)})).json();
 assert.equal(own.fixtures[0].gameId,first.game_id);assert.equal(own.fixtures[0].gameState,'active');
 const open=await(await req('/games/open',{cookie:cookies.get(first.white_id)})).json();assert.ok(open.some(g=>g.id===first.game_id&&g.competition==='tournament'));
 await assert.rejects(reviewMonthlyFixture(pool,month,first.fixture_id,'accept','test-arbiter','Synthetic review before result'),/not finished/);
 // All 50 clocks remain live as real server moves arrive from both seats.
 for(let i=0;i<active.length;i+=10){
  const r=await Promise.all(active.slice(i,i+10).map(f=>move(f,f.white_id,f===first?'f2':'e2',f===first?'f3':'e4',0)));
  assert.deepEqual(r.map(x=>x.status),Array(r.length).fill(200));
  const s=await Promise.all(active.slice(i,i+10).map(f=>move(f,f.black_id,'e7','e5',1)));
  assert.deepEqual(s.map(x=>x.status),Array(s.length).fill(200));
 }
 assert.equal((await move(first,first.white_id,'g2','g4',2)).status,200);
 const mate=await move(first,first.black_id,'d8','h4',3);assert.equal(mate.status,200);
 const final=await mate.json();assert.equal(final.state,'finished');assert.equal(final.result,'0-1');assert.equal(final.reason,'checkmate');
 for(let i=1;i<active.length;i+=10){
  const results=await Promise.all(active.slice(i,i+10).map(f=>req('/games/'+f.game_id+'/resign',{cookie:cookies.get(f.black_id),body:{expectedVersion:2}})));
  assert.deepEqual(results.map(r=>r.status),Array(results.length).fill(200));
 }
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM games WHERE competition='tournament' AND state='finished'")).rows[0].n,50);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM rating_events')).rows[0].n,0);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM reward_events')).rows[0].n,0);
 let standings=await(await req(publicPath+'/standings')).json();
 assert.equal(standings.settled,0);assert.ok(standings.groups.flatMap(g=>g.players).every(p=>p.points===0));
 const next=(await pool.query('SELECT * FROM monthly_competition_fixtures WHERE month=$1 AND round_number=2 AND (white_id=$2 OR black_id=$2)',[month,first.white_id])).rows[0];
 await pool.query("UPDATE monthly_competition_fixtures SET scheduled_at=clock_timestamp()+interval '2 minutes' WHERE month=$1 AND round_number=2",[month]);
 assert.equal((await ready(next,first.white_id)).status,409);
 await reviewMonthlyFixture(pool,month,first.fixture_id,'accept','test-arbiter','Verified synthetic checkmate result');
 await assert.rejects(reviewMonthlyFixture(pool,month,first.fixture_id,'accept','test-arbiter','Duplicate synthetic review'),/already reviewed/);
 standings=await(await req(publicPath+'/standings')).json();assert.equal(standings.settled,1);
 assert.equal(standings.groups.flatMap(g=>g.players).reduce((n,p)=>n+p.points,0),1);
 for(const f of active.slice(1))await reviewMonthlyFixture(pool,month,f.fixture_id,'accept','test-arbiter','Verified synthetic resignation result');
 standings=await(await req(publicPath+'/standings')).json();
 assert.equal(standings.settled,50);assert.equal(standings.qualification.status,'pending');
 assert.equal(standings.groups.flatMap(g=>g.players).reduce((n,p)=>n+p.points,0),50);
 assert.equal((await ready(next,first.white_id)).status,200);
 // A missing opponent does not receive a fabricated game or result.
 await pool.query("UPDATE monthly_competition_fixtures SET scheduled_at=clock_timestamp()-interval '6 minutes' WHERE month=$1 AND fixture_id=$2",[month,next.fixture_id]);
 assert.equal((await drainMonthlyFixtures(pool)).started,0);
 await reviewMonthlyFixture(pool,month,next.fixture_id,'0-0','test-arbiter','Synthetic missed game adjudicated');
 const missed=(await pool.query('SELECT game_id,reviewed_result FROM monthly_competition_fixtures WHERE month=$1 AND fixture_id=$2',[month,next.fixture_id])).rows[0];
 assert.deepEqual(missed,{game_id:null,reviewed_result:'0-0'});
 // Exercise the actual periodic worker (not a manual drain) for round two.
 const auto=(await pool.query('SELECT * FROM monthly_competition_fixtures WHERE month=$1 AND round_number=2 AND fixture_id<>$2 ORDER BY fixture_id LIMIT 1',[month,next.fixture_id])).rows[0];
 assert.equal((await ready(auto,auto.white_id)).status,200);
 assert.equal((await ready(auto,auto.black_id)).status,200);
 await pool.query("UPDATE monthly_competition_fixtures SET scheduled_at=clock_timestamp()-interval '1 second' WHERE month=$1 AND fixture_id=$2",[month,auto.fixture_id]);
 let autoGame=null;
 for(let i=0;i<40&&!autoGame;i++){
  await new Promise(resolve=>setTimeout(resolve,200));
  autoGame=(await pool.query('SELECT game_id FROM monthly_competition_fixtures WHERE month=$1 AND fixture_id=$2',[month,auto.fixture_id])).rows[0].game_id;
 }
 assert.ok(autoGame,'Periodic worker did not activate the due match');
 // Only this disposable game gets a shortened clock to exercise expiry.
 await pool.query("UPDATE games SET white_ms=1,turn_started_at=clock_timestamp()-interval '1 second' WHERE id=$1",[autoGame]);
 const expired=await(await req('/games/'+autoGame,{cookie:cookies.get(auto.white_id)})).json();
 assert.equal(expired.state,'finished');assert.equal(expired.result,'0-1');assert.equal(expired.reason,'timeout');
 assert.equal((await pool.query('SELECT reviewed_at FROM monthly_competition_fixtures WHERE game_id=$1',[autoGame])).rows[0].reviewed_at,null);
 console.log('MONTHLY_LIVE_RESULTS '+JSON.stringify({finishedFirstRound:50,reviewedFirstRound:50,serverMoves:102,ratingsChanged:0,missedFixtureReviewed:true,automaticRoundTwo:true,timeoutProvisional:true}));
});
