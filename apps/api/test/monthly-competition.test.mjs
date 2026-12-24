import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {startApp} from '../dist/app.js';
import {createMonthlyCompetition,freezeMonthlyCompetition,monthlyCalendar} from '../dist/monthly-competition.js';
import {isolatedNativeSchema} from './isolated-native-schema.mjs';
const origin='http://127.0.0.1:5173',month='2027-01',rulesVersion='royal-monthly-v2';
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
 let r=await req(publicPath);assert.equal(r.status,200);const firstView=await r.json();assert.equal(firstView.capacity,100);
 const observed=Date.parse(firstView.serverNow),dbNow=Number((await pool.query('SELECT extract(epoch FROM clock_timestamp())*1000 AS at')).rows[0].at);
 assert.ok(Number.isFinite(observed)&&observed<=dbNow&&dbNow-observed<30000,'Countdown anchor comes from database time');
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
 assert.equal((await ready(next,first.white_id)).status,409);
 await pool.query("UPDATE monthly_competition_fixtures SET reviewed_at=clock_timestamp()-interval '6 minutes' WHERE month=$1 AND round_number=1",[month]);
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

test('persisted knockout plays every stage, honors appeals, publishes one champion and season points',{timeout:90000},async()=>{
 const {randomBytes,createHash}=await import('node:crypto');
 const {monthlySchedule,monthlyQualification}=await import('../../../packages/chess-core/competition.js');
 const {reconcileMonthlyBracket,publishMonthlyChampion}=await import('../dist/monthly-bracket.js');
 const {drainMonthlyFixtures,reviewMonthlyFixture}=await import('../dist/monthly-live.js');
 const {decideMonthlyAppeal}=await import('../dist/monthly-appeals.js');
 const {applyReview}=await import('../dist/fair-play-review.js');
 const {runMonthlyAnalysis,queueMonthlyAnalysis}=await import('../scripts/monthly-engine.mjs');
 const {Chess}=await import('chess.js');
 const cup='2027-02',p='/competitions/monthly/'+cup,own='/me'+p;
 await createMonthlyCompetition(pool,cup);
 await pool.query("UPDATE monthly_competitions SET registration_opens_at=clock_timestamp()-interval '3 hours',registration_closes_at=clock_timestamp()-interval '2 hours',checkin_closes_at=clock_timestamp()-interval '1 hour',first_round_at=clock_timestamp()+interval '1 hour' WHERE month=$1",[cup]);
 await pool.query("INSERT INTO monthly_competition_entries(month,user_id,checked_in_at) SELECT $1,user_id,clock_timestamp() FROM monthly_competition_entries WHERE month=$2 AND draw_number IS NOT NULL",[cup,month]);
 await freezeMonthlyCompetition(pool,cup);
 const players=(await pool.query('SELECT user_id AS id,seed_rating AS rating,draw_number AS "drawNumber" FROM monthly_competition_entries WHERE month=$1 AND draw_number IS NOT NULL',[cup])).rows;
 const schedule=monthlySchedule(players),matches=schedule.rounds.flatMap(r=>r.matches);
 process.env.ARENA_MONTHLY_ENABLED='0';
 // Explicit synthetic group evidence in an isolated schema. The knockout
 // below uses real API-created games and server-owned outcomes.
 let results,q;
 for(let seed=1;seed<20000;seed++){
  let n=seed;results=matches.map(m=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return {matchId:m.id,result:(n>>>16)%2?'1-0':'0-1',kind:'forfeit'};});
  q=monthlyQualification(schedule,results);if(q.status==='qualified')break;
 }
 assert.equal(q.status,'qualified');
 await pool.query(`UPDATE monthly_competition_fixtures f SET reviewed_at=clock_timestamp()-interval '6 minutes',reviewed_kind='forfeit',reviewed_result=x.result,reviewer='fixture',review_reason='Synthetic group test evidence'
 FROM jsonb_to_recordset($2::jsonb) AS x("matchId" text,result text) WHERE f.month=$1 AND f.fixture_id=x."matchId"`,[cup,JSON.stringify(results)]);
 const qualifiedIds=q.players.map(x=>x.id),cookies=new Map();
 const sessionRows=qualifiedIds.map(id=>{const token=randomBytes(32).toString('hex');cookies.set(id,'arena_session='+token);return {id,hash:createHash('sha256').update(token).digest('hex')};});
 await pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) SELECT id,hash,clock_timestamp()+interval '1 hour' FROM jsonb_to_recordset($1::jsonb) AS s(id uuid,hash text)",[JSON.stringify(sessionRows)]);
 const actor=(f,action,user,body)=>req(own+'/'+action,{cookie:cookies.get(user),body:{fixtureId:f.fixture_id,...body}});
 const review=async(f,decision='accept')=>reviewMonthlyFixture(pool,cup,f.fixture_id,decision,'test-arbiter','Reviewed isolated knockout game evidence');
 let firstRound=await Promise.all([reconcileMonthlyBracket(pool,cup),reconcileMonthlyBracket(pool,cup)]);
 assert.equal(firstRound.reduce((n,r)=>n+r.created,0),8);
 process.env.ARENA_MONTHLY_ENABLED='1';
 let started=0,seriesGames=0,appealTested=false,reportTested=false,extraPair='K1-1';
 const oldState=process.env.ARENA_MONTHLY_ENABLED;
 try{
  for(let round=10;round<=13;round++){
   for(let index=0;index<8;index++){
    const current=(await pool.query("SELECT * FROM monthly_competition_fixtures WHERE month=$1 AND round_number=$2 AND game_id IS NULL AND reviewed_at IS NULL ORDER BY board_number",[cup,round])).rows;
    if(!current.length)break;
    if(index===0)assert.equal(current.length,2**(13-round));
    assert.ok(current.every(f=>f.series_index===index));
    await pool.query("UPDATE monthly_competition_fixtures SET scheduled_at=clock_timestamp()+interval '2 minutes' WHERE month=$1 AND round_number=$2 AND game_id IS NULL",[cup,round]);
    for(const f of current)for(const user of [f.white_id,f.black_id])assert.equal((await actor(f,'ready',user,{})).status,200);
    process.env.ARENA_MONTHLY_ENABLED='0';
    await pool.query("UPDATE monthly_competition_fixtures SET scheduled_at=clock_timestamp()-interval '1 second' WHERE month=$1 AND round_number=$2 AND game_id IS NULL",[cup,round]);
    const activated=await drainMonthlyFixtures(pool);assert.equal(activated.started,current.length);assert.equal(activated.failed,0);
    assert.equal((await drainMonthlyFixtures(pool)).started,0);
    process.env.ARENA_MONTHLY_ENABLED='1';
    const live=(await pool.query("SELECT f.*,g.clock_preset,g.white_ms,g.black_ms FROM monthly_competition_fixtures f JOIN games g ON g.id=f.game_id WHERE f.month=$1 AND f.round_number=$2 AND f.series_index=$3 ORDER BY f.board_number",[cup,round,index])).rows;
    assert.equal(live.length,current.length);
    for(const f of live){
     const preset=index<2?'15+10':index<4?'5+3':'3+2';
     assert.equal(f.clock_preset,preset);assert.equal(f.white_ms,Number(preset.split('+')[0])*60000);
     const loser=index%2===0?f.black_id:f.white_id;
     let version=0;
     if(!reportTested){
      const chess=new Chess();
      for(const san of ['e4','e5','Nf3','Nc6','Bb5','a6','Ba4','Nf6','O-O','Be7','Re1','b5']){
       const m=chess.move(san),user=m.color==='w'?f.white_id:f.black_id;
       const played=await req('/games/'+f.game_id+'/moves',{cookie:cookies.get(user),body:{from:m.from,to:m.to,expectedVersion:version,clientMoveId:randomUUID()}});
       assert.equal(played.status,200);version++;
      }
     }
     const r=await req('/games/'+f.game_id+'/resign',{cookie:cookies.get(loser),body:{expectedVersion:version}});
     assert.equal(r.status,200);assert.equal((await r.json()).result,index%2===0?'1-0':'0-1');
     if(!reportTested){
      const report=await req('/games/'+f.game_id+'/report',{cookie:cookies.get(loser),body:{reason:'engine_assistance'}});
      assert.equal(report.status,202);
      await assert.rejects(review(f),/pending fair-play/);
      const reportId=(await pool.query('SELECT id FROM fair_play_reports WHERE game_id=$1',[f.game_id])).rows[0].id;
      await applyReview(pool,reportId,'dismiss','test-reviewer','Synthetic report dismissed after evidence review');
      await assert.rejects(review(f),/engine evidence/);
      await queueMonthlyAnalysis(pool);await queueMonthlyAnalysis(pool);
      let complete=false;
      // Deterministic engine fixture for DB concurrency tests; a separate
      // test exercises the real hash-verified Stockfish executable.
      const engineFactory=async()=>({search:async(fen,move)=>{const legal=new Chess(fen).moves({verbose:true})[0];return {best:move||legal.from+legal.to+(legal.promotion||''),score:{type:'cp',value:0}};},close:async()=>{}});
      for(let i=0;i<70&&!complete;i++){
       await Promise.all([runMonthlyAnalysis(pool,{engineFactory}),runMonthlyAnalysis(pool,{engineFactory})]);
       complete=(await pool.query("SELECT state FROM monthly_competition_analysis WHERE game_id=$1",[f.game_id])).rows[0]?.state==='complete';
      }
      assert.ok(complete,'Durable engine job did not finish');
      const evidence=(await pool.query('SELECT evidence,attempts FROM monthly_competition_analysis WHERE game_id=$1',[f.game_id])).rows[0];
      assert.equal(evidence.attempts,1);assert.equal(evidence.evidence.plies,12);assert.equal(evidence.evidence.players.w.samples+evidence.evidence.players.b.samples,4);
      reportTested=true;
     }
     const isExtra=f.fixture_id.startsWith(extraPair+'-')&&index<4;
     await review(f,isExtra?'1/2-1/2':'accept');
     if(!appealTested){
      assert.equal((await actor(f,'appeal',loser,{reason:'Synthetic disagreement with adjudication'})).status,200);
      await assert.rejects(decideMonthlyAppeal(pool,cup,f.fixture_id,loser,'deny','test-arbiter','Same reviewer must be rejected'),/independent/);
      assert.equal((await actor(f,'appeal',loser,{reason:'Synthetic duplicate appeal submission'})).status,200);
      // Even after time maturity, a pending appeal blocks a successor.
      await pool.query("UPDATE monthly_competition_fixtures SET reviewed_at=clock_timestamp()-interval '6 minutes' WHERE month=$1 AND fixture_id=$2",[cup,f.fixture_id]);
      assert.equal((await reconcileMonthlyBracket(pool,cup)).created,0);
      await decideMonthlyAppeal(pool,cup,f.fixture_id,loser,'1/2-1/2','appeal-reviewer','Independent review upholds synthetic draw');
      appealTested=true;
     }
     started++;seriesGames++;
    }
    await pool.query("UPDATE monthly_competition_fixtures SET reviewed_at=clock_timestamp()-interval '6 minutes' WHERE month=$1 AND round_number=$2 AND reviewed_at IS NOT NULL",[cup,round]);
    // Worker and CLI share exactly the same transaction and deterministic bracket.
    await Promise.all([reconcileMonthlyBracket(pool,cup),reconcileMonthlyBracket(pool,cup)]);
   }
  }
 }finally{process.env.ARENA_MONTHLY_ENABLED=oldState;}
 assert.equal(started,34);assert.equal(seriesGames,34);assert.ok(appealTested&&reportTested);
 const table=await(await req(p+'/standings')).json();
 assert.equal(table.bracket.status,'final-review');assert.equal(table.bracket.champion,null);
 assert.deepEqual([1,2,3,4].map(r=>table.bracket.rounds.filter(x=>x.round===r).length),[8,4,2,1]);
 assert.ok(table.bracket.rounds.every(x=>x.status==='decided'));
 await assert.rejects(publishMonthlyChampion(pool,cup,'test-publisher','Verified all synthetic final evidence'),/24-hour/);
 await pool.query("UPDATE monthly_competition_fixtures SET reviewed_at=clock_timestamp()-interval '25 hours' WHERE month=$1 AND series_index IS NOT NULL",[cup]);
 const published=await Promise.all([publishMonthlyChampion(pool,cup,'test-publisher','Verified all synthetic final evidence'),publishMonthlyChampion(pool,cup,'test-publisher','Verified all synthetic final evidence')]);
 assert.equal(published[0].championId,published[1].championId);
 const count=(await pool.query('SELECT count(*)::int AS n FROM monthly_competition_placements WHERE month=$1',[cup])).rows[0].n;assert.equal(count,100);
 const summary=await(await req(p)).json();assert.equal(summary.champion.month,cup);assert.equal(summary.leaderboard[0].points,100);assert.equal(summary.leaderboard[1].points,70);
 assert.equal((await(await req(p+'/standings')).json()).bracket.status,'published');
 assert.equal((await reconcileMonthlyBracket(pool,cup)).status,'published');
 console.log('MONTHLY_KNOCKOUT '+JSON.stringify({liveGames:started,rounds:[8,4,2,1],reviewedAppeal:true,fairPlayReportGate:true,publishedChampions:1,placements:count,season:'2027-Q1'}));
});

test('qualification ties create real balanced playoff games, not arbitrary qualifiers',{timeout:45000},async()=>{
 const {randomBytes,createHash}=await import('node:crypto');
 const {monthlySchedule,monthlyQualification}=await import('../../../packages/chess-core/competition.js');
 const {reconcileMonthlyBracket}=await import('../dist/monthly-bracket.js');
 const {drainMonthlyFixtures,reviewMonthlyFixture}=await import('../dist/monthly-live.js');
 const cup='2027-03',p='/competitions/monthly/'+cup,own='/me'+p;
 await createMonthlyCompetition(pool,cup);
 await pool.query("UPDATE monthly_competitions SET registration_opens_at=clock_timestamp()-interval '3 hours',registration_closes_at=clock_timestamp()-interval '2 hours',checkin_closes_at=clock_timestamp()-interval '1 hour',first_round_at=clock_timestamp()+interval '1 hour' WHERE month=$1",[cup]);
 await pool.query("INSERT INTO monthly_competition_entries(month,user_id,checked_in_at) SELECT $1,user_id,clock_timestamp() FROM monthly_competition_entries WHERE month=$2 AND draw_number IS NOT NULL",[cup,month]);
 await freezeMonthlyCompetition(pool,cup);
 const players=(await pool.query('SELECT user_id AS id,seed_rating AS rating,draw_number AS "drawNumber" FROM monthly_competition_entries WHERE month=$1 AND draw_number IS NOT NULL',[cup])).rows;
 const schedule=monthlySchedule(players),matches=schedule.rounds.flatMap(r=>r.matches);
 let results,tie;
 for(let seed=1;seed<20000;seed++){
  let n=seed;const candidate=matches.map(m=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return {matchId:m.id,result:(n>>>16)%2?'1-0':'0-1',kind:'forfeit'};});
  const q=monthlyQualification(schedule,candidate);
  if(q.status==='playoff'&&q.ties.length===1&&q.ties[0].players.length===2&&monthlyQualification(schedule,candidate,{playoffOrders:{[q.ties[0].key]:q.ties[0].players.slice().sort()}}).status==='qualified'){results=candidate;tie=q.ties[0];break;}
 }
 assert.ok(tie,'Expected synthetic two-player qualification tie');
 process.env.ARENA_MONTHLY_ENABLED='0';
 await pool.query(`UPDATE monthly_competition_fixtures f SET reviewed_at=clock_timestamp()-interval '6 minutes',reviewed_kind='forfeit',reviewed_result=x.result,reviewer='fixture',review_reason='Synthetic group test evidence'
 FROM jsonb_to_recordset($2::jsonb) AS x("matchId" text,result text) WHERE f.month=$1 AND f.fixture_id=x."matchId"`,[cup,JSON.stringify(results)]);
 assert.equal((await reconcileMonthlyBracket(pool,cup)).created,1);
 assert.equal((await reconcileMonthlyBracket(pool,cup)).created,0);
 process.env.ARENA_MONTHLY_ENABLED='1';
 const cookies=new Map(),winner=tie.players.slice().sort()[0];
 const sessionRows=tie.players.map(id=>{const token=randomBytes(32).toString('hex');cookies.set(id,'arena_session='+token);return {id,hash:createHash('sha256').update(token).digest('hex')};});
 await pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) SELECT id,hash,clock_timestamp()+interval '1 hour' FROM jsonb_to_recordset($1::jsonb) AS s(id uuid,hash text)",[JSON.stringify(sessionRows)]);
 const oldChampion=(await(await req(p)).json()).champion;
 assert.equal(oldChampion.month,'2027-02');
 let first;
 for(let i=0;i<2;i++){
  const f=(await pool.query('SELECT * FROM monthly_competition_fixtures WHERE month=$1 AND tie_index=$2',[cup,i])).rows[0];
  assert.ok(f);assert.equal(f.time_control,'5+3');
  if(i===0)first=f;else{assert.equal(f.white_id,first.black_id);assert.equal(f.black_id,first.white_id);}
  await pool.query("UPDATE monthly_competition_fixtures SET scheduled_at=clock_timestamp()+interval '2 minutes' WHERE month=$1 AND fixture_id=$2",[cup,f.fixture_id]);
  for(const user of tie.players)assert.equal((await req(own+'/ready',{cookie:cookies.get(user),body:{fixtureId:f.fixture_id}})).status,200);
  process.env.ARENA_MONTHLY_ENABLED='0';
  await pool.query("UPDATE monthly_competition_fixtures SET scheduled_at=clock_timestamp()-interval '1 second' WHERE month=$1 AND fixture_id=$2",[cup,f.fixture_id]);
  assert.equal((await drainMonthlyFixtures(pool)).started,1);
  process.env.ARENA_MONTHLY_ENABLED='1';
  const gameId=(await pool.query('SELECT game_id FROM monthly_competition_fixtures WHERE month=$1 AND fixture_id=$2',[cup,f.fixture_id])).rows[0].game_id;
  const loser=tie.players.find(id=>id!==winner);
  const resign=await req('/games/'+gameId+'/resign',{cookie:cookies.get(loser),body:{expectedVersion:0}});
  assert.equal(resign.status,200);
  await reviewMonthlyFixture(pool,cup,f.fixture_id,'accept','test-arbiter','Reviewed synthetic tie playoff game');
  assert.equal((await reconcileMonthlyBracket(pool,cup)).created,0);
  await pool.query("UPDATE monthly_competition_fixtures SET reviewed_at=clock_timestamp()-interval '6 minutes' WHERE month=$1 AND fixture_id=$2",[cup,f.fixture_id]);
  await reconcileMonthlyBracket(pool,cup);
 }
 const standings=await(await req(p+'/standings')).json();
 assert.equal(standings.qualification.status,'qualified');
 assert.equal(standings.qualification.playoffs[0].resolved,true);
 assert.equal(standings.bracket.rounds.length,8);
 assert.equal((await(await req(p)).json()).champion.month,'2027-02');
 console.log('MONTHLY_QUALIFICATION_PLAYOFF '+JSON.stringify({liveGames:2,reversedColors:true,qualified:16,knockoutPairs:8,previousChampionPreserved:true}));
});

test('organizer recovery reschedules only unstarted fixtures and preserves audited history',{timeout:15000},async()=>{
 const {rescheduleMonthlyFixture,cancelMonthlyCompetition}=await import('../dist/monthly-operations.js');
 const cup='2027-03';
 const f=(await pool.query("SELECT * FROM monthly_competition_fixtures WHERE month=$1 AND series_index=0 ORDER BY fixture_id LIMIT 1",[cup])).rows[0];
 assert.ok(f);
 await pool.query('UPDATE monthly_competition_fixtures SET white_ready_at=clock_timestamp(),black_ready_at=clock_timestamp() WHERE month=$1 AND fixture_id=$2',[cup,f.fixture_id]);
 const at=new Date(Date.now()+20*60000).toISOString();
 const rescheduled=await rescheduleMonthlyFixture(pool,cup,f.fixture_id,at,'test-operator','Synthetic outage recovery reschedule');
 assert.equal(rescheduled.scheduledAt.toISOString(),at);
 const after=(await pool.query('SELECT scheduled_at,white_ready_at,black_ready_at FROM monthly_competition_fixtures WHERE month=$1 AND fixture_id=$2',[cup,f.fixture_id])).rows[0];
 assert.equal(after.scheduled_at.toISOString(),at);assert.equal(after.white_ready_at,null);assert.equal(after.black_ready_at,null);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM monthly_competition_operations WHERE month=$1 AND action='reschedule'",[cup])).rows[0].n,1);
 const played=(await pool.query('SELECT fixture_id FROM monthly_competition_fixtures WHERE month=$1 AND game_id IS NOT NULL LIMIT 1',[cup])).rows[0];
 await assert.rejects(rescheduleMonthlyFixture(pool,cup,played.fixture_id,at,'test-operator','Synthetic invalid reschedule attempt'),/unstarted/);
 await assert.rejects(cancelMonthlyCompetition(pool,'2027-02','test-operator','Cannot cancel published synthetic month'),/published/);
 const next='2027-04';await createMonthlyCompetition(pool,next);
 assert.deepEqual(await cancelMonthlyCompetition(pool,next,'test-operator','Insufficient synthetic confirmed participants'),{cancelled:true});
 assert.deepEqual(await cancelMonthlyCompetition(pool,next,'test-operator','Duplicate synthetic cancellation request'),{cancelled:true});
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM monthly_competition_operations WHERE month=$1 AND action='cancel'",[next])).rows[0].n,1);
 assert.equal((await(await req('/competitions/monthly/'+next)).json()).phase,'cancelled');
});

test('tournament resignation and flag fall against a bare king are provisional draws', {timeout:15000}, async()=>{
 const white=await account(),black=await account();
 // Synthetic endgame position in the isolated test schema, not a live fixture.
 const fen='7k/8/8/8/8/8/2Q5/K7 w - - 0 1';
 for(const timedOut of [false,true]){
  const id=randomUUID();
  await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,competition,rated,clock_preset,white_ms,black_ms,turn_started_at,clock_mode) VALUES($1,$2,$3,'active',$4,$4,'tournament',false,'15+10',$5,900000,clock_timestamp(),'automatic')",[id,white.id,black.id,fen,timedOut?1:900000]);
  const r=await req('/games/'+id+'/resign',{cookie:white.cookie,body:{expectedVersion:0}});
  assert.equal(r.status,200);const game=await r.json();assert.equal(game.result,'1/2-1/2');
  assert.equal(game.state,'finished');assert.ok(['timeout','resign'].includes(game.reason));
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM rating_events WHERE game_id=$1',[id])).rows[0].n,0);
 }
});
