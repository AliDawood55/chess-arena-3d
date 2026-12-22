// A bounded, reproducible mixed-workload profile, not a capacity test.
// Uses real isolated PostgreSQL, three API processes, accounts, sessions,
// legal moves, SSE and authoritative snapshots. No mocked engine or database.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {availableParallelism,totalmem} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {writeFile} from 'node:fs/promises';
import pg from 'pg';
import {Chess} from 'chess.js';
import {openEvents} from '../distributed/event-stream.mjs';

if(process.env.CI!=='true'||process.env.ARENA_DISPOSABLE_LOAD!=='1')throw Error('Requires an isolated disposable load CI database');
const poolSize=Number(process.env.ARENA_LOAD_POOL_SIZE);
assert.ok([2,6].includes(poolSize),'Expected pool size 2 or 6');
const origin=process.env.APP_ORIGIN;
assert.ok(origin);
const replicaCount=3,roomCount=6,rounds=8,readLanes=12,readsPerLane=6;
const opening=['e4','e5','Nf3','Nc6','Bb5','a6','Ba4','Nf6'];
const workers=[],streams=[],rooms=[],replicas=[];
const database=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:5000,statement_timeout:10000});
const latency={snapshot:[],move:[],press:[],retry:[],resign:[],writeAndHint:[]};
const statuses={};
let samplerStop,samplerTask,sampleError;
const sampled={samples:0,peakPoolWaiting:0,peakPoolWaitingPerReplica:0,peakPoolConnections:0,peakInflight:0,peakRssBytes:0,peakLifetimeLoopP99Ms:0,peakSseSubscriptions:0};

async function all(tasks){
 const outcomes=await Promise.allSettled(tasks);
 const rejected=outcomes.find(item=>item.status==='rejected');
 if(rejected)throw rejected.reason;
 return outcomes.map(item=>item.value);
}
function launch(){
 return new Promise((resolve,reject)=>{
  const child=fork(new URL('../distributed/replica-child.mjs',import.meta.url),[],{
   env:{...process.env,NODE_ENV:'test',API_POOL_MAX:String(poolSize),API_MAX_INFLIGHT:'64',SHARED_RATE_LIMITS:'1',ARENA_METRICS_PORT:'0'},
   stdio:['ignore','inherit','inherit','ipc']
  });
  workers.push(child);
  const timer=setTimeout(()=>reject(Error('Replica startup timeout')),20000);
  child.once('error',error=>{clearTimeout(timer);reject(error);});
  child.once('exit',code=>{clearTimeout(timer);reject(Error('Replica exited during startup: '+code));});
  child.once('message',message=>{
   clearTimeout(timer);
   if(!message.port||!message.metricsPort){reject(Error('Expected API and metrics ports'));return;}
   resolve({child,base:'http://127.0.0.1:'+message.port+'/api/v1',metrics:'http://127.0.0.1:'+message.metricsPort+'/metrics'});
  });
 });
}
async function stop(child){
 if(child.exitCode!==null||child.signalCode!==null)return;
 const done=once(child,'exit');
 if(child.connected)child.disconnect();else child.kill();
 const timer=setTimeout(()=>child.kill('SIGKILL'),5000);
 try{await done;}finally{clearTimeout(timer);}
}
async function request(replica,path,{cookie,body,known,status=200,kind}={}){
 const start=performance.now();
 const response=await fetch(replica.base+path,{
  method:body===undefined?'GET':'POST',
  headers:{...(cookie?{Cookie:cookie}:{}),...(known===undefined?{}:{'X-Game-Version':String(known)}),
   ...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)
 });
 if(kind)statuses[response.status]=(statuses[response.status]??0)+1;
 // Consume all responses before asserting, without logging private data.
 const data=await response.json();
 if(kind)latency[kind].push(performance.now()-start);
 assert.equal(response.status,status,'Unexpected status for '+(kind??'fixture request'));
 return {data,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function player(replica){
 const suffix=randomUUID().slice(0,8);
 const result=await request(replica,'/auth/register',{
  body:{username:'Load_'+suffix,email:'load_'+suffix+'@example.test',password:'disposable-multi-room-load-password-123'},status:201
 });
 assert.ok(result.cookie);return result.cookie;
}
function expectedStates(mode){
 const chess=new Chess(),states=new Map(),moves=[];
 let version=1;
 const put=(awaiting=false,terminal=false)=>{
  const running=terminal||mode==='untimed'?null:awaiting?(chess.turn()==='w'?'b':'w'):chess.turn();
  states.set(version,{fen:chess.fen(),moves:[...moves],awaiting,running,state:terminal?'finished':'active',result:terminal?'1-0':null});
 };
 put();
 for(const san of opening){
  moves.push(chess.move(san).san);version++;put(mode==='manual');
  if(mode==='manual'){version++;put();}
 }
 version++;put(false,true);
 return {states,terminalVersion:version};
}
function verify(room,snapshot,side){
 const expected=room.states.get(snapshot.version);
 assert.ok(expected,'Unknown authoritative version');
 assert.equal(snapshot.id,room.id);
 assert.equal(snapshot.myColor,side);
 assert.equal(snapshot.fen,expected.fen);
 assert.equal(snapshot.state,expected.state);
 assert.equal(snapshot.result,expected.result);
 assert.equal(snapshot.awaitingClockPress,expected.awaiting);
 assert.equal(snapshot.clock?.running??null,expected.running);
 if(room.mode==='untimed')assert.equal(snapshot.clock,null);
 else{
  assert.ok(snapshot.clock&&snapshot.clock.whiteMs>=0&&snapshot.clock.blackMs>=0);
 }
 if(snapshot.unchanged===true)assert.equal(snapshot.moves,undefined);
 else assert.deepEqual(snapshot.moves.map(m=>m.san),expected.moves);
}
function route(room,round,offset=0){return replicas[(room.index+round+offset)%replicaCount];}
async function fixture(index){
 // Sequential setup avoids stressing password hashing. Measurements begin
 // after registration, invitation redemption and event subscriptions.
 const white=await player(replicas[index%replicaCount]);
 const black=await player(replicas[(index+1)%replicaCount]);
 const mode=['automatic','manual','untimed'][index%3];
 const settings=mode==='untimed'?{timeControl:'untimed'}:{timeControl:'10+5',clockMode:mode};
 const {data:created}=await request(replicas[index%replicaCount],'/games',{cookie:white,body:settings,status:201});
 const {data:joined}=await request(replicas[(index+1)%replicaCount],'/invitations/redeem',{cookie:black,body:{token:created.invitation.token}});
 const room={id:created.game.id,index,mode,white,black,version:1,path:'/games/'+created.game.id,...expectedStates(mode)};
 assert.equal(joined.version,1);verify(room,joined,'b');
 // One event-driven seat and one polling seat per room; keep the event
 // connection on a different replica from the normal writer when possible.
 room.events=await openEvents(replicas[(index+2)%replicaCount].base+room.path+'/events',black);
 streams.push(room.events);
 assert.deepEqual(await room.events.next(),{event:'ready',data:{}});
 return room;
}
async function mutate(room,replica,path,cookie,body,side,kind){
 const expected=room.version+1,begin=performance.now();
 const {data}=await request(replica,room.path+path,{cookie,body,kind});
 assert.equal(data.version,expected);
 verify(room,data,side);
 const hint=await room.events.next();
 assert.deepEqual(hint,{event:'changed',data:{version:expected}});
 latency.writeAndHint.push(performance.now()-begin);
 room.version=expected;
}
async function playRound(room,round){
 const expected=room.states.get(room.version);
 const chess=new Chess(expected.fen),played=chess.move(opening[round]),side=played.color;
 const cookie=side==='w'?room.white:room.black;
 const body={from:played.from,to:played.to,expectedVersion:room.version,clientMoveId:randomUUID()};
 await mutate(room,route(room,round),'/moves',cookie,body,side,'move');
 // Repeat the exact first move with its original id and stale version on
 // a different API. It must return the committed snapshot, not add a ply.
 if(round===0){
  const {data}=await request(route(room,round,1),room.path+'/moves',{cookie,body,kind:'retry'});
  assert.equal(data.version,room.version);verify(room,data,side);
 }
 if(room.mode==='manual'){
  await mutate(room,route(room,round,1),'/clock/press',cookie,{expectedVersion:room.version},side,'press');
 }
}
async function readLane(round,lane){
 for(let i=0;i<readsPerLane;i++){
  const room=rooms[(lane+i+round)%roomCount];
  // Alternate seats and rotate across replicas, rather than pinning a
  // session to a process. The known version is a client-side read hint.
  const side=(lane+i)%2?'w':'b',known=room.version;
  const {data}=await request(route(room,round,lane+i),room.path,{
   cookie:side==='w'?room.white:room.black,known,kind:'snapshot'
  });
  assert.ok(data.version>=known,'Snapshot went backwards');
  if(data.unchanged===true)assert.equal(data.version,known);
  verify(room,data,side);
 }
}
function scalar(text,name){
 const line=text.split('\n').find(value=>value.startsWith(name+' '));
 assert.ok(line,'Missing metric '+name);
 const value=Number(line.slice(name.length+1));
 assert.ok(Number.isFinite(value)&&value>=0,'Invalid metric '+name);
 return value;
}
async function sample(){
 const values=await all(replicas.map(async replica=>{
  const r=await fetch(replica.metrics,{signal:AbortSignal.timeout(5000)});
  assert.equal(r.status,200);const text=await r.text();
  assert.ok(text.length<64000);
  const get=name=>scalar(text,name);
  const value={waiting:get('arena_db_pool_waiting'),connections:get('arena_db_pool_connections'),
   inflight:get('arena_http_inflight'),rss:get('arena_process_rss_bytes'),
   loop:get('arena_event_loop_delay_p99_seconds')*1000,sse:get('arena_sse_subscriptions')};
  assert.ok(value.connections<=poolSize,'Ordinary pool exceeded configured max');
  assert.ok(value.sse<=16);
  return value;
 }));
 const sum=key=>values.reduce((n,v)=>n+v[key],0);
 const max=key=>Math.max(...values.map(v=>v[key]));
 sampled.samples++;
 sampled.peakPoolWaiting=Math.max(sampled.peakPoolWaiting,sum('waiting'));
 sampled.peakPoolWaitingPerReplica=Math.max(sampled.peakPoolWaitingPerReplica,max('waiting'));
 sampled.peakPoolConnections=Math.max(sampled.peakPoolConnections,sum('connections'));
 sampled.peakInflight=Math.max(sampled.peakInflight,sum('inflight'));
 sampled.peakRssBytes=Math.max(sampled.peakRssBytes,sum('rss'));
 sampled.peakLifetimeLoopP99Ms=Math.max(sampled.peakLifetimeLoopP99Ms,max('loop'));
 sampled.peakSseSubscriptions=Math.max(sampled.peakSseSubscriptions,sum('sse'));
}
function startSampler(){
 samplerStop=new AbortController();
 samplerTask=(async()=>{
  try{
   while(!samplerStop.signal.aborted){
    await sample();
    await delay(100,undefined,{signal:samplerStop.signal});
   }
  }catch(error){if(error?.name!=='AbortError')sampleError=error;}
 })();
}
async function stopSampler(){
 if(!samplerTask)return;
 samplerStop.abort();await samplerTask;samplerTask=null;
 if(sampleError)throw sampleError;
}
function stats(values){
 assert.ok(values.length);
 const sorted=[...values].sort((a,b)=>a-b);
 const percentile=p=>Number(sorted[Math.ceil(p*sorted.length)-1].toFixed(2));
 return {samples:sorted.length,p50Ms:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99),maxMs:percentile(1)};
}
try{
 assert.equal((await database.query('SELECT count(*)::int n FROM users')).rows[0].n,0,'Load fixture requires an empty database');
 replicas.push(...await all(Array.from({length:replicaCount},launch)));
 assert.equal(new Set(replicas.map(r=>r.child.pid)).size,replicaCount);
 for(const replica of replicas)await request(replica,'/ready');
 for(let i=0;i<roomCount;i++)rooms.push(await fixture(i));
 // A different room's authenticated player must not be able to read it.
 for(const room of rooms)await request(route(room,0),room.path,{cookie:rooms[(room.index+1)%roomCount].white,status:404});
 await sample();
 startSampler();
 const started=performance.now();
 for(let round=0;round<rounds;round++){
  await all([
   ...rooms.map(room=>playRound(room,round)),
   ...Array.from({length:readLanes},(_,lane)=>readLane(round,lane))
  ]);
 }
 await all(rooms.map(room=>mutate(room,route(room,rounds),'/resign',room.black,{expectedVersion:room.version},'b','resign')));
 const elapsed=performance.now()-started;
 await stopSampler();
 await sample();
 assert.equal(latency.snapshot.length,rounds*readLanes*readsPerLane);
 assert.equal(latency.move.length,roomCount*rounds);
 assert.equal(latency.press.length,2*rounds);
 assert.equal(latency.retry.length,roomCount);
 assert.equal(latency.resign.length,roomCount);
 assert.equal(latency.writeAndHint.length,roomCount*(rounds+1)+2*rounds);
 const count=Object.values(statuses).reduce((n,v)=>n+v,0);
 assert.deepEqual(statuses,{200:count});
 assert.equal(count,652);
 assert.equal(sampled.peakSseSubscriptions,roomCount);
 // Independent persisted-state check: no cross-room state, duplicate move
 // or stale version slipped through. All fixtures are genuine API games.
 const persisted=await database.query('SELECT g.id,g.state,g.version,g.current_fen,g.result,g.reason,g.awaiting_clock_press,(SELECT count(*)::int FROM game_moves m WHERE m.game_id=g.id) AS plies FROM games g');
 assert.equal(persisted.rows.length,roomCount);
 for(const room of rooms){
  const row=persisted.rows.find(r=>r.id===room.id);
  assert.ok(row);assert.equal(row.state,'finished');assert.equal(row.version,room.terminalVersion);
  assert.equal(row.result,'1-0');assert.equal(row.reason,'resign');assert.equal(row.awaiting_clock_press,false);
  assert.equal(row.current_fen,room.states.get(room.terminalVersion).fen);assert.equal(row.plies,rounds);
  const {data}=await request(route(room,rounds,2),room.path,{cookie:room.white});
  verify(room,data,'w');
 }
 for(const table of ['cosmetic_xp_events','rating_events','reward_events','game_settlements']){
  const {rows}=await database.query('SELECT count(*)::int n FROM '+table);assert.equal(rows[0].n,0);
 }
 const report={
  format:1,environment:{node:process.version,platform:process.platform,arch:process.arch,availableParallelism:availableParallelism(),hostMemoryBytes:totalmem()},
  configuration:{replicas:replicaCount,poolPerReplica:poolSize,ordinaryConnectionBudget:replicaCount*poolSize,
   additionalListenConnections:replicaCount,roomCount,accounts:roomCount*2,clockModes:{automatic:2,manual:2,untimed:2},
   sseSubscriptions:roomCount,rounds,readLanes,readsPerLane,sharedRateLimits:true},
  results:{requests:count,statuses,elapsedMs:Number(elapsed.toFixed(2)),requestsPerSecond:Number((count*1000/elapsed).toFixed(2)),
   latency:Object.fromEntries(Object.entries(latency).map(([kind,values])=>[kind,stats(values)])),sampled,
   verified:{roomIsolation:true,legalHistory:true,exactVersions:true,idempotentMoves:true,manualHandoffs:true,committedHints:true,casualRewardRules:true}}
 };
 console.log('MULTI_ROOM_PROFILE '+JSON.stringify(report));
 if(process.env.ARENA_LOAD_REPORT)await writeFile(process.env.ARENA_LOAD_REPORT,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
}finally{
 if(samplerTask){samplerStop.abort();await samplerTask;}
 try{await all(streams.map(s=>s.close()));}
 finally{try{await all(workers.map(stop));}finally{await database.end();}}
}
