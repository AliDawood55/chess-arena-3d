import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {startApp} from '../dist/app.js';
import {Accounts} from '../dist/accounts.js';
import {Database} from '../dist/database.js';
import {MobileSessions} from '../dist/mobile-sessions.js';
import {MonthlyCompetition,createMonthlyCompetition,freezeMonthlyCompetition} from '../dist/monthly-competition.js';
import {drainMonthlyFixtures,reviewMonthlyFixture} from '../dist/monthly-live.js';
import {isolatedNativeSchema} from './isolated-native-schema.mjs';
import {createNativeTransport} from '../../web/src/native-api-transport.js';

test('native tournament: explicit opt-in, session rollback, shared web matches and appeals',{timeout:90000},async()=>{
 const keys=['NODE_ENV','APP_ORIGIN','ARENA_MONTHLY_ENABLED','ARENA_NATIVE_MONTHLY_ENABLED','ARENA_MONTHLY_ENGINE_ENABLED'];
 const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 Object.assign(process.env,{NODE_ENV:'test',APP_ORIGIN:'http://127.0.0.1:5173',ARENA_MONTHLY_ENABLED:'1',ARENA_NATIVE_MONTHLY_ENABLED:'1',ARENA_MONTHLY_ENGINE_ENABLED:'0'});
 let scope,app,transport,reader,streamAbort;
 try{
  scope=await isolatedNativeSchema();
  app=await startApp(0,'127.0.0.1',{testNativeAuth:true});
  const db=app.get(Database),pool=db.pool,sessions=new MobileSessions(db,app.get(Accounts)),competition=app.get(MonthlyCompetition);
  const base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1',month='2030-01',rulesVersion='royal-monthly-v2';
  const pub='/competitions/monthly/'+month,own='/me'+pub;
  const request=(path,token,body,extra={})=>fetch(base+'/mobile'+path,{method:body===undefined?'GET':'POST',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)});
  const web=(path,cookie,body)=>fetch(base+path,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,...(body===undefined?{}:{Origin:process.env.APP_ORIGIN,'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)});
  async function expect(response,status){const r=await response;assert.equal(r.status,status);return r.json();}
  const seed='MobCup_'+randomUUID().slice(0,8),registration={username:seed,email:seed+'@example.test',password:'disposable-mobile-cup-password-123'};
  let proof=await expect(request('/auth/register',null,registration),201);
  const user=proof.user.id;
  const outsider=await sessions.register({username:'OutCup_'+randomUUID().slice(0,8),email:randomUUID()+'@example.test',password:registration.password});
  await createMonthlyCompetition(pool,month);
  async function phase(times){
   await pool.query("UPDATE monthly_competitions SET registration_opens_at=clock_timestamp()+$2::int*interval '1 minute',registration_closes_at=clock_timestamp()+$3::int*interval '1 minute',checkin_closes_at=clock_timestamp()+$4::int*interval '1 minute',first_round_at=clock_timestamp()+$5::int*interval '1 minute' WHERE month=$1",[month,...times]);
  }
  await phase([-240,60,120,180]);
  await expect(request('/competitions/monthly',null),401);
  await expect(request(pub,proof.refreshToken),401);
  await expect(request(pub,proof.accessToken,undefined,{Origin:process.env.APP_ORIGIN}),403);
  await expect(request(pub+'?token=bad',proof.accessToken),404);
  await expect(request('/staff/monthly',proof.accessToken),404);
  process.env.ARENA_NATIVE_MONTHLY_ENABLED='0';
  await expect(request(pub,proof.accessToken),404);
  process.env.ARENA_NATIVE_MONTHLY_ENABLED='1';
  await expect(request(own,proof.accessToken,{action:'register',rulesVersion}),403);
  await pool.query('UPDATE users SET verified_at=clock_timestamp() WHERE id=$1',[user]);
  const previous=proof.accessToken;proof={...proof,...await sessions.rotate(proof.refreshToken)};
  // Direct service invocation bypasses initial HTTP authentication only in
  // this test. The final native guard must roll back the actual insertion.
  await assert.rejects(competition.act(null,month,{action:'register',rulesVersion},{userId:user,accessToken:previous}),e=>e?.getStatus?.()===401);
  assert.equal(Number((await pool.query('SELECT count(*) FROM monthly_competition_entries')).rows[0].count),0);
  await expect(request(own,previous,{action:'register',rulesVersion}),401);
  // The shared renderer uses typed operations. This fixture stands in for
  // OS networking and never returns the bearer/refresh proof to the renderer.
  const calls=[];
  const operations={
   'monthly.current':['GET','/competitions/monthly'],
   'monthly.view':['GET',pub],'monthly.standings':['GET',pub+'/standings'],
   'monthly.own':['GET',own],'monthly.act':['POST',own],
   'monthly.ready':['POST',own+'/ready'],'monthly.appeal':['POST',own+'/appeal']
  };
  transport=createNativeTransport({cancel(){},async request({operation,params,body}){
   calls.push(operation);assert.ok(Object.hasOwn(operations,operation));
   assert.deepEqual(params,operation==='monthly.current'?{}:{month});
   const [method,path]=operations[operation];assert.equal(body===null,method==='GET');
   const r=await request(path,proof.accessToken,method==='POST'?body:undefined);
   assert.equal(r.headers.get('set-cookie'),null);return {status:r.status,body:await r.text()};
  }});
  const post=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const native=async(path,body,status=200)=>expect(transport.request(path,body===undefined?{}:post(body)),status);
  assert.equal((await native('/competitions/monthly')).month,month);
  assert.equal((await native(pub)).entry,undefined);
  await native(own,{action:'register',rulesVersion:'royal-monthly-v1'},409);
  await native(own,{action:'register',rulesVersion});
  assert.equal((await native(own,{action:'register',rulesVersion})).registered,1);
  await native(own,{action:'withdraw',rulesVersion});
  assert.equal((await native(own)).entry,null);
  await native(own,{action:'register',rulesVersion});
  await phase([-240,-60,60,120]);
  assert.equal((await native(own,{action:'check-in',rulesVersion})).entry.checkedIn,true);
  // Only the other 99 players are synthetic roster fixtures; this mobile
  // participant registered and checked in through the real HTTP API.
  const ids=Array.from({length:99},()=>randomUUID());
  await pool.query("INSERT INTO users(id,username,username_normalized,email,password_hash,verified_at) SELECT id,'CupMobile_'||left(replace(id::text,'-',''),12),lower('CupMobile_'||left(replace(id::text,'-',''),12)),id::text||'@example.test','!synthetic-fixture!',clock_timestamp() FROM unnest($1::uuid[]) AS id",[ids]);
  await pool.query('INSERT INTO monthly_competition_entries(month,user_id,checked_in_at) SELECT $1,id,clock_timestamp() FROM unnest($2::uuid[]) AS id',[month,ids]);
  await phase([-240,-180,-60,2]);
  assert.equal((await freezeMonthlyCompetition(pool,month)).selected,100);
  const fixture=(await pool.query('SELECT * FROM monthly_competition_fixtures WHERE month=$1 AND round_number=1 AND (white_id=$2 OR black_id=$2)',[month,user])).rows[0];
  const opponent=fixture.white_id===user?fixture.black_id:fixture.white_id,token=randomBytes(32).toString('hex'),cookie='arena_session='+token;
  await pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,clock_timestamp()+interval '1 hour')",[opponent,createHash('sha256').update(token).digest('hex')]);
  assert.equal((await native(own)).fixtures.length,9);
  assert.equal((await native(pub+'/standings')).settled,0);
  await expect(request(own+'/ready',outsider.accessToken,{fixtureId:fixture.fixture_id}),409);
  await native(own+'/ready',{fixtureId:fixture.fixture_id});
  await expect(web(own+'/ready',cookie,{fixtureId:fixture.fixture_id}),200);
  await pool.query("UPDATE monthly_competition_fixtures SET scheduled_at=clock_timestamp()-interval '1 second' WHERE month=$1 AND fixture_id=$2",[month,fixture.fixture_id]);
  await drainMonthlyFixtures(pool);
  let game;
  for(let i=0;i<30&&!game;i++){
   game=(await pool.query('SELECT game_id FROM monthly_competition_fixtures WHERE month=$1 AND fixture_id=$2',[month,fixture.fixture_id])).rows[0].game_id;
   if(!game)await delay(200);
  }
  assert.ok(game);
  const path='/games/'+game;
  assert.equal((await native(own)).fixtures[0].gameId,game);
  assert.equal((await expect(request(path,proof.accessToken),200)).competition,'tournament');
  assert.ok((await expect(request('/games/open',proof.accessToken),200)).some(g=>g.id===game));
  await expect(request(path,outsider.accessToken),404);
  process.env.ARENA_NATIVE_MONTHLY_ENABLED='0';
  await expect(request(path,proof.accessToken),404);
  assert.ok(!(await expect(request('/games/open',proof.accessToken),200)).some(g=>g.id===game));
  process.env.ARENA_NATIVE_MONTHLY_ENABLED='1';
  streamAbort=new AbortController();
  const stream=await fetch(base+'/mobile'+path+'/events',{headers:{Authorization:'Bearer '+proof.accessToken,Accept:'text/event-stream'},signal:streamAbort.signal});
  assert.equal(stream.status,200);reader=stream.body.getReader();let buffer='';
  async function frame(pattern){
   const timer=setTimeout(()=>streamAbort.abort(),10000);
   try{while(!pattern.test(buffer)){const chunk=await reader.read();assert.equal(chunk.done,false);buffer+=new TextDecoder().decode(chunk.value);}buffer='';}
   finally{clearTimeout(timer);}
  }
  await frame(/event: ready/);
  const mobileWhite=fixture.white_id===user,moveList=[['f2','f3'],['e7','e5'],['g2','g4'],['d8','h4']];
  for(let i=0;i<moveList.length;i++){
   const [from,to]=moveList[i],body={from,to,expectedVersion:i,clientMoveId:randomUUID()};
   const mobileTurn=(i%2===0)===mobileWhite;
   const result=await expect(mobileTurn?request(path+'/moves',proof.accessToken,body):web(path+'/moves',cookie,body),200);
   assert.equal(result.version,i+1);assert.equal(result.moves.length,i+1);
   if(i===0)await frame(/"version":1/);
   if(i===3){assert.equal(result.result,'0-1');assert.equal(result.reason,'checkmate');}
  }
  await reader.cancel();reader=null;streamAbort.abort();
  assert.equal((await native(pub+'/standings')).settled,0);
  await reviewMonthlyFixture(pool,month,fixture.fixture_id,'accept','test-arbiter','Verified synthetic mobile match');
  assert.equal((await native(pub+'/standings')).settled,1);
  const appeal={fixtureId:fixture.fixture_id,reason:'Please verify this synthetic game result.'};
  await native(own+'/appeal',appeal);
  await native(own+'/appeal',appeal);
  assert.equal(Number((await pool.query('SELECT count(*) FROM monthly_competition_appeals')).rows[0].count),1);
  assert.equal((await native(own)).fixtures[0].appealStatus,'pending');
  await expect(request(path+'/report',proof.accessToken,{reason:'other_fair_play'}),409);
  assert.equal(Number((await pool.query('SELECT count(*) FROM rating_events')).rows[0].count),0);
  assert.ok(calls.includes('monthly.appeal')&&calls.includes('monthly.ready'));
  await sessions.revoke(proof.refreshToken);
  await native(own,undefined,401);
 }finally{
  streamAbort?.abort();await reader?.cancel().catch(()=>{});transport?.close();
  try{if(app)await app.close();}finally{try{await scope?.close();}finally{for(const k of keys){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}}}
 }
});
