// Isolated, real-HTTP workload. Synthetic verified users and sessions avoid
// measuring password hashing. No production data, public load target or
// authentication/rate-limit bypass. Calendar shifts are fixture setup only.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {availableParallelism,totalmem} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {writeFile} from 'node:fs/promises';
import pg from 'pg';
import {Chess} from 'chess.js';
import {createMonthlyCompetition,freezeMonthlyCompetition} from '../../apps/api/dist/monthly-competition.js';
import {openEvents} from '../distributed/event-stream.mjs';

if(process.env.CI!=='true'||process.env.NODE_ENV!=='test'||process.env.ARENA_DISPOSABLE_LOAD!=='1')throw Error('Requires an isolated disposable CI database');
const url=new URL(process.env.DATABASE_URL||'');
assert.ok(['postgres:','postgresql:'].includes(url.protocol)&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&!url.searchParams.has('host')&&!url.searchParams.has('port'),'Loopback database required');
const count=Number(process.env.ARENA_LOAD_PLAYERS||100);
assert.ok([100,1000].includes(count),'Use 100 or 1000 synthetic players');
const origin=process.env.APP_ORIGIN;
assert.ok(origin&&new URL(origin).origin===origin);
const month='2030-01',rulesVersion='royal-monthly-v2',cupPath='/me/competitions/monthly/'+month;
const lanes=count===100?100:120,replicaCount=3,poolSize=6,inflightLimit=128;
const pool=new pg.Pool({connectionString:url.href,max:2,connectionTimeoutMillis:5000,statement_timeout:10000});
const workers=[],live=[],streams=[],rooms=[],players=[];
const latency={},statuses={},sampling={samples:0,peakPoolWaiting:0,peakPoolConnections:0,peakRssBytes:0,peakSse:0,peakServerInflight:0,peakEventLoopP99Ms:0};
let activeRequests=0,peakClientInflight=0,sampler=null,sampleError=null,sampleStop=null;
const metricsNames=['arena_db_pool_waiting','arena_db_pool_connections','arena_process_rss_bytes','arena_sse_subscriptions','arena_http_inflight','arena_event_loop_delay_p99_seconds'];

async function batch(items,fn,width=lanes){
 const output=[];
 for(let i=0;i<items.length;i+=width){
  const settled=await Promise.allSettled(items.slice(i,i+width).map((item,k)=>fn(item,i+k)));
  const failure=settled.find(r=>r.status==='rejected');if(failure)throw failure.reason;
  output.push(...settled.map(r=>r.value));
 }
 return output;
}
function launch(){
 return new Promise((resolve,reject)=>{
  const child=fork(new URL('../distributed/replica-child.mjs',import.meta.url),[],{
   env:{...process.env,NODE_ENV:'test',APP_ORIGIN:origin,API_POOL_MAX:String(poolSize),API_MAX_INFLIGHT:String(inflightLimit),
    SHARED_RATE_LIMITS:'1',TRUST_LOOPBACK_PROXY:'1',TRUST_PROXY_IP:'',ARENA_METRICS_PORT:'0',
    ARENA_MONTHLY_ENABLED:'1',ARENA_MONTHLY_STAFF_ENABLED:'0',ARENA_MONTHLY_ENGINE_ENABLED:'0'},
   stdio:['ignore','inherit','inherit','ipc']
  });
  // An empty TRUST_PROXY_IP is normalized to undefined by config().
  workers.push(child);
  const timer=setTimeout(()=>reject(Error('Replica startup timeout')),30000);
  child.once('error',e=>{clearTimeout(timer);reject(e);});
  child.once('exit',code=>{clearTimeout(timer);reject(Error('Replica exited during startup: '+code));});
  child.once('message',m=>{
   clearTimeout(timer);
   if(!m.port||!m.metricsPort){reject(Error('Missing API or metrics port'));return;}
   resolve({child,base:'http://127.0.0.1:'+m.port+'/api/v1',metrics:'http://127.0.0.1:'+m.metricsPort+'/metrics'});
  });
 });
}
async function stop(child,crash=false){
 if(child.exitCode!==null||child.signalCode!==null)return;
 const done=once(child,'exit');
 if(crash)child.kill('SIGKILL');else if(child.connected)child.disconnect();else child.kill();
 const deadline=setTimeout(()=>child.kill('SIGKILL'),5000);
 try{await done;}finally{clearTimeout(deadline);}
}
const route=(i,offset=0)=>live[(i+offset)%live.length];
async function request(replica,path,player,{body,known,expected=200,kind}={}){
 const start=performance.now();activeRequests++;peakClientInflight=Math.max(peakClientInflight,activeRequests);
 try{
  const response=await fetch(replica.base+path,{method:body===undefined?'GET':'POST',headers:{
   ...(player?{Cookie:player.cookie,'X-Forwarded-For':player.ip}:{}),
   ...(known===undefined?{}:{'X-Game-Version':String(known)}),
   ...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'})
  },...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});
  const data=await response.json();
  if(kind){statuses[response.status]=(statuses[response.status]||0)+1;(latency[kind]??=[]).push(performance.now()-start);}
  assert.equal(response.status,expected,'Unexpected HTTP status for '+(kind||'fixture'));
  return data;
 }finally{activeRequests--;}
}
async function sample(){
 const values=await Promise.all(live.map(async r=>{
  const response=await fetch(r.metrics,{signal:AbortSignal.timeout(5000)});
  assert.equal(response.status,200);const content=await response.text();
  assert.ok(content.length<64000);
  return metricsNames.map(name=>{
   const line=content.split('\n').find(l=>l.startsWith(name+' '));
   assert.ok(line,'Missing metric '+name);const value=Number(line.slice(name.length+1));
   assert.ok(Number.isFinite(value)&&value>=0);return value;
  });
 }));
 assert.ok(values.every(v=>v[1]<=poolSize&&v[3]<=16&&v[4]<=inflightLimit));
 const sum=i=>values.reduce((n,v)=>n+v[i],0);
 sampling.samples++;
 for(const [key,value] of Object.entries({peakPoolWaiting:sum(0),peakPoolConnections:sum(1),peakRssBytes:sum(2),peakSse:sum(3),peakServerInflight:sum(4),peakEventLoopP99Ms:Math.max(...values.map(v=>v[5]))*1000}))sampling[key]=Math.max(sampling[key],value);
}
function startSampling(){
 sampleStop=new AbortController();
 sampler=(async()=>{
  try{while(!sampleStop.signal.aborted){await sample();await delay(250,undefined,{signal:sampleStop.signal});}}
  catch(error){if(error?.name!=='AbortError')sampleError=error;}
 })();
}
async function stopSampling(){
 if(!sampler)return;sampleStop.abort();await sampler;sampler=null;
 if(sampleError)throw sampleError;
}
async function phase(times){
 await pool.query("UPDATE monthly_competitions SET registration_opens_at=clock_timestamp()+$2::int*interval '1 minute',registration_closes_at=clock_timestamp()+$3::int*interval '1 minute',checkin_closes_at=clock_timestamp()+$4::int*interval '1 minute',first_round_at=clock_timestamp()+$5::int*interval '1 minute' WHERE month=$1",[month,...times]);
}
async function seedPlayers(){
 for(let i=0;i<count;i++){
  const id=randomUUID(),token=randomBytes(32).toString('hex'),name='Pressure_'+String(i).padStart(4,'0');
  // Benchmark-reserved addresses; only the loopback fixture proxy supplies
  // them. The real shared per-IP and per-user rate limits remain enabled.
  players.push({id,name,email:name.toLowerCase()+'@example.test',hash:createHash('sha256').update(token).digest('hex'),cookie:'arena_session='+token,ip:'198.18.'+Math.floor(i/250)+'.'+(i%250+1)});
 }
 const seed=players.map(({id,name,email,hash})=>({id,name,email,hash}));
 await pool.query("INSERT INTO users(id,username,username_normalized,email,password_hash,verified_at) SELECT id,name,lower(name),email,'!synthetic-load-only!',clock_timestamp() FROM jsonb_to_recordset($1::jsonb) AS p(id uuid,name text,email text)",[JSON.stringify(seed)]);
 await pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) SELECT id,hash,clock_timestamp()+interval '1 hour' FROM jsonb_to_recordset($1::jsonb) AS p(id uuid,hash text)",[JSON.stringify(seed)]);
}
const reference=new Chess(),cycle=['Nf3','Nf6','Ng1','Ng8','Nf3','Nf6','Ng1','Ng8'];
const states=[{fen:reference.fen(),moves:[],state:'active',result:null}],planned=[];
for(const san of cycle){
 const m=reference.move(san);planned.push(m);
 states.push({fen:reference.fen(),moves:[...states.at(-1).moves,m.san],state:reference.isGameOver()?'finished':'active',result:reference.isDraw()?'1/2-1/2':null});
}
assert.equal(states.at(-1).result,'1/2-1/2');
function verify(room,data,step,side){
 const expected=states[step];assert.equal(data.id,room.id);assert.equal(data.myColor,side);
 assert.equal(data.competition,room.competition);assert.equal(data.rated,false);
 assert.equal(data.version,room.baseVersion+step);assert.equal(data.fen,expected.fen);
 assert.equal(data.state,expected.state);assert.equal(data.result,expected.result);
 if(data.unchanged===true)assert.equal(data.moves,undefined);
 else assert.deepEqual(data.moves.map(m=>m.san),expected.moves);
 if(room.competition==='tournament'){
  assert.ok(data.clock&&data.clock.whiteMs>=0&&data.clock.blackMs>=0);
  assert.equal(data.clock.running,step===8?null:step%2?'b':'w');
 }else assert.equal(data.clock,null);
}
async function subscribe(room,replica){
 const stream=await openEvents(replica.base+room.path+'/events',room.black.cookie);
 streams.push(stream);room.stream=stream;room.streamReplica=replica;
 assert.deepEqual(await stream.next(),{event:'ready',data:{}});
}
async function pollAll(step,offset=0){
 await batch(rooms.flatMap(room=>[{room,side:'w',player:room.white},{room,side:'b',player:room.black}]),async({room,side,player},i)=>{
  const known=side==='w'?room.baseVersion+step:Math.max(0,room.baseVersion+step-1);
  const data=await request(route(i,offset),room.path,player,{known,kind:'snapshot'});
  verify(room,data,step,side);
  if(side==='w')assert.equal(data.unchanged,true);
 });
}
function percentile(values){
 const sorted=[...values].sort((a,b)=>a-b);
 const at=p=>Number(sorted[Math.ceil(p*sorted.length)-1].toFixed(2));
 return {samples:sorted.length,p50Ms:at(.5),p95Ms:at(.95),p99Ms:at(.99),maxMs:at(1)};
}
try{
 for(const table of ['users','games','monthly_competitions'])assert.equal(Number((await pool.query('SELECT count(*) FROM '+table)).rows[0].count),0,'Disposable database must be empty');
 await seedPlayers();
 live.push(...await batch(Array.from({length:replicaCount}),()=>launch(),replicaCount));
 assert.equal(new Set(live.map(r=>r.child.pid)).size,replicaCount);
 for(const r of live)await request(r,'/ready',null);
 await sample();startSampling();
 await createMonthlyCompetition(pool,month);await phase([-240,60,120,180]);
 const cupPlayers=players.slice(0,100);
 await batch(cupPlayers,(player,i)=>request(route(i),cupPath,player,{body:{action:'register',rulesVersion},kind:'registration'}));
 await phase([-240,-60,60,120]);
 await batch(cupPlayers,(player,i)=>request(route(i,1),cupPath,player,{body:{action:'check-in',rulesVersion},kind:'checkIn'}));
 await phase([-240,-180,-60,8]);
 const frozen=await freezeMonthlyCompetition(pool,month);assert.equal(frozen.selected,100);
 const fixtures=(await pool.query('SELECT * FROM monthly_competition_fixtures WHERE month=$1 AND round_number=1 ORDER BY fixture_id',[month])).rows;
 assert.equal(fixtures.length,50);
 assert.equal(Number((await pool.query('SELECT count(*) FROM monthly_competition_fixtures WHERE month=$1',[month])).rows[0].count),450);
 const byId=new Map(players.map(p=>[p.id,p]));
 const readiness=fixtures.flatMap(f=>[f.white_id,f.black_id].map(id=>({fixture:f,player:byId.get(id)})));
 await batch(readiness,({fixture,player},i)=>request(route(i,2),cupPath+'/ready',player,{body:{fixtureId:fixture.fixture_id},kind:'readiness'}));
 const activationStart=performance.now();
 await pool.query("UPDATE monthly_competition_fixtures SET scheduled_at=clock_timestamp()-interval '1 second' WHERE month=$1 AND round_number=1",[month]);
 let active;
 for(;;){
  active=(await pool.query("SELECT f.game_id AS id,g.version,f.white_id,f.black_id FROM monthly_competition_fixtures f JOIN games g ON g.id=f.game_id WHERE f.month=$1 AND f.round_number=1 AND g.state='active' ORDER BY f.fixture_id",[month])).rows;
  if(active.length===50)break;
  assert.ok(performance.now()-activationStart<60000,'Tournament activation deadline exceeded');await delay(200);
 }
 const activationMs=performance.now()-activationStart;
 for(const f of active)rooms.push({id:f.id,path:'/games/'+f.id,baseVersion:f.version,white:byId.get(f.white_id),black:byId.get(f.black_id),competition:'tournament'});
 // Larger profile adds 450 private matches through the actual invite API.
 // All 500 rooms are active together; HTTP concurrency stays bounded.
 const pairs=[];
 for(let i=100;i<count;i+=2)pairs.push([players[i],players[i+1]]);
 const extras=await batch(pairs,async([white,black],i)=>{
  const created=await request(route(i),'/games',white,{body:{timeControl:'untimed'},expected:201,kind:'createPrivate'});
  const joined=await request(route(i,1),'/invitations/redeem',black,{body:{token:created.invitation.token},kind:'joinPrivate'});
  const room={id:created.game.id,path:'/games/'+created.game.id,baseVersion:joined.version,white,black,competition:'private'};
  verify(room,joined,0,'b');return room;
 },Math.min(lanes,60));
 rooms.push(...extras);
 assert.equal(rooms.length,count/2);
 assert.equal(new Set(rooms.flatMap(r=>[r.white.id,r.black.id])).size,count);
 for(const [i,room] of rooms.slice(0,9).entries())await subscribe(room,route(i));
 const denied=await fetch(route(0).base+rooms[0].path,{headers:{Cookie:rooms[1].white.cookie},signal:AbortSignal.timeout(10000)});
 assert.equal(denied.status,404);await denied.text();
 await pollAll(0);
 const measuredStart=performance.now(),requestStart=Object.values(statuses).reduce((a,b)=>a+b,0);
 let failoverMs=null;
 for(let step=1;step<=planned.length;step++){
  const move=planned[step-1],side=move.color;
  await batch(rooms,async(room,i)=>{
   const player=side==='w'?room.white:room.black;
   const body={from:move.from,to:move.to,expectedVersion:room.baseVersion+step-1,clientMoveId:randomUUID()};
   const writer=route(i,step);
   const data=await request(writer,room.path+'/moves',player,{body,kind:'move'});
   verify(room,data,step,side);
   if(step===1){
    // Simulate an application-level lost response; reuse the exact ID.
    const same=await request(route(i,step+1),room.path+'/moves',player,{body,kind:'retry'});
    verify(room,same,step,side);
   }
   if(room.stream){
    const event=await room.stream.next(15000);
    assert.deepEqual(event,{event:'changed',data:{version:room.baseVersion+step}});
   }
  });
  await pollAll(step,step);
  if(step===4){
   await stopSampling();
   const victim=live.shift(),victimRooms=rooms.filter(r=>r.stream&&r.streamReplica===victim);
   assert.ok(victimRooms.length);
   const started=performance.now();await stop(victim.child,true);
   // Every connection to the failed process must close. No game data is
   // held only by the crashed process. Reconnect using authenticated reads.
   for(const room of victimRooms){
    try{assert.equal(await room.stream.next(5000),null);}
    catch(e){assert.ok(['TypeError','AbortError'].includes(e?.name),String(e));}
    await room.stream.close();room.stream=null;
   }
   for(const [i,room] of victimRooms.entries())await subscribe(room,route(i));
   await pollAll(step,1);failoverMs=performance.now()-started;
   await sample();startSampling();
  }
 }
 const elapsed=performance.now()-measuredStart;
 await stopSampling();await sample();
 const persisted=(await pool.query('SELECT g.id,g.state,g.version,g.current_fen,g.result,g.reason,(SELECT count(*)::int FROM game_moves m WHERE m.game_id=g.id) AS plies FROM games g')).rows;
 assert.equal(persisted.length,rooms.length);const byGame=new Map(persisted.map(g=>[g.id,g]));
 for(const room of rooms){
  const g=byGame.get(room.id);assert.ok(g);assert.equal(g.state,'finished');assert.equal(g.version,room.baseVersion+8);
  assert.equal(g.current_fen,states[8].fen);assert.equal(g.result,'1/2-1/2');assert.equal(g.reason,'draw');assert.equal(g.plies,8);
 }
 assert.equal(Number((await pool.query('SELECT count(*) FROM monthly_competition_fixtures WHERE month=$1 AND game_id IS NOT NULL',[month])).rows[0].count),50);
 assert.equal(Number((await pool.query('SELECT count(*) FROM monthly_competition_fixtures WHERE month=$1 AND reviewed_at IS NOT NULL',[month])).rows[0].count),0);
 for(const table of ['rating_events','reward_events','game_settlements'])assert.equal(Number((await pool.query('SELECT count(*) FROM '+table)).rows[0].count),0);
 assert.equal(Number((await pool.query("SELECT count(*) FROM cosmetic_xp_events e JOIN games g ON g.id=e.game_id WHERE g.competition='tournament'")).rows[0].count),0);
 const total=Object.values(statuses).reduce((a,b)=>a+b,0);
 assert.equal(latency.move.length,rooms.length*8);assert.equal(latency.retry.length,rooms.length);
 assert.equal(latency.snapshot.length,count*10);
 const report={format:1,profile:count,configuration:{syntheticAccounts:count,activeRooms:rooms.length,tournamentRooms:50,privateRooms:extras.length,
  concurrentHttpBound:lanes,replicasBeforeFailure:replicaCount,replicasAfterFailure:live.length,poolPerReplica:poolSize,inflightLimit,streamedRooms:9,
  node:process.version,availableParallelism:availableParallelism(),hostMemoryBytes:totalmem()},
  results:{activationMs:Math.round(activationMs),failoverAndFullRecoveryMs:Math.round(failoverMs),peakClientInflight,requests:total,statuses,
   gameplayElapsedMs:Math.round(elapsed),gameplayRequestsPerSecond:Number(((total-requestStart)*1000/elapsed).toFixed(2)),
   latency:Object.fromEntries(Object.entries(latency).map(([key,values])=>[key,percentile(values)])),sampling,
   verified:{actualTournamentRegistrationAndReadiness:true,all450Fixtures:true,oneRound50Games:true,exactHistory:true,duplicateSuppression:true,replicaCrashRecovery:true,tournamentResultsProvisional:true,noTournamentXpOrRankedRewards:true,threefoldRepetition:true}}};
 console.log('TOURNAMENT_PRESSURE '+JSON.stringify(report));
 if(process.env.ARENA_LOAD_REPORT)await writeFile(process.env.ARENA_LOAD_REPORT,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
}finally{
 try{await stopSampling();}finally{
  await Promise.allSettled(streams.map(s=>s.close()));
  await Promise.allSettled(workers.map(w=>stop(w)));
  await pool.end();
 }
}
