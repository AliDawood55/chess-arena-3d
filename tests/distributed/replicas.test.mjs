import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import pg from 'pg';
import {openEvents} from './event-stream.mjs';

const origin=process.env.APP_ORIGIN||'http://127.0.0.1:5173';
const workers=[],users=[];
function launch(){
 return new Promise((resolve,reject)=>{
  const child=fork(new URL('./replica-child.mjs',import.meta.url),[],{
   env:{...process.env,NODE_ENV:'test',APP_ORIGIN:origin,API_POOL_MAX:'6',API_MAX_INFLIGHT:'64',SHARED_RATE_LIMITS:'1',ARENA_METRICS_PORT:'0'},
   stdio:['ignore','inherit','inherit','ipc']
  });
  workers.push(child);
  const timer=setTimeout(()=>reject(Error('Replica did not start')),20000);
  child.once('error',error=>{clearTimeout(timer);reject(error);});
  child.once('exit',code=>{clearTimeout(timer);reject(Error('Replica exited: '+code));});
  child.once('message',message=>{clearTimeout(timer);resolve({child,base:'http://127.0.0.1:'+message.port+'/api/v1',metrics:'http://127.0.0.1:'+message.metricsPort+'/metrics'});});
 });
}
async function stop(child){
 if(child.exitCode!==null||child.signalCode!==null)return;
 const done=once(child,'exit');
 if(child.connected)child.disconnect();else child.kill();
 const timer=setTimeout(()=>child.kill('SIGKILL'),5000);
 try{await done;}finally{clearTimeout(timer);}
}
function budget(replica,key,limit){
 return new Promise((resolve,reject)=>{
  const id=randomUUID(),child=replica.child;
  const timer=setTimeout(()=>{child.off('message',onMessage);reject(Error('Budget timeout'));},10000);
  function onMessage(message){
   if(message.id!==id)return;clearTimeout(timer);child.off('message',onMessage);
   if(message.error)reject(Error(message.error));else resolve(message.allowed);
  }
  child.on('message',onMessage);child.send({kind:'budget',id,key,limit});
 });
}
function request(replica,path,{cookie,body,version}={}){
 return fetch(replica.base+path,{method:body===undefined?'GET':'POST',
  headers:{...(cookie?{Cookie:cookie}:{}),...(version===undefined?{}:{'X-Game-Version':String(version)}),...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
}
async function register(replica){
 const suffix=randomUUID().slice(0,8);
 const response=await request(replica,'/auth/register',{body:{username:'Scale_'+suffix,email:'scale_'+suffix+'@example.test',password:'test-only-distributed-password-123'}});
 assert.equal(response.status,201);
 const user=await response.json();users.push(user.id);
 return {id:user.id,cookie:response.headers.get('set-cookie').split(';')[0]};
}
test('three independent replicas share authoritative state, admission budgets and recovery',{timeout:120000},async()=>{
 assert.ok(process.env.DATABASE_URL,'Use an isolated migrated test database');
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2}),streams=[];
 const subscribe=async(replica,path,cookie)=>{
  const stream=await openEvents(replica.base+path+'/events',cookie);streams.push(stream);
  assert.deepEqual(await stream.next(),{event:'ready',data:{}});return stream;
 };
 try{
  const replicas=await Promise.all([launch(),launch(),launch()]);
  assert.equal(new Set(replicas.map(r=>r.child.pid)).size,3);
  for(const replica of replicas)assert.equal((await request(replica,'/ready')).status,200);
  const [a,b,c]=await Promise.all(replicas.map(register));
  for(const replica of replicas)assert.equal((await (await request(replica,'/me',{cookie:a.cookie})).json()).id,a.id);
  const created=await request(replicas[0],'/games',{cookie:a.cookie,body:{timeControl:'10+5'}});
  assert.equal(created.status,201);
  const {game,invitation}=await created.json(),path='/games/'+game.id;
  const join=await request(replicas[1],'/invitations/redeem',{cookie:b.cookie,body:{token:invitation.token}});
  assert.equal(join.status,200);const joined=await join.json();
  assert.equal(joined.version,1);
  assert.equal((await request(replicas[2],path,{cookie:c.cookie})).status,404);
  await request(replicas[0],path,{cookie:a.cookie});
  const remote=await (await request(replicas[2],path,{cookie:b.cookie,version:1})).json();
  assert.equal(remote.unchanged,true);assert.equal(remote.opponentPresent,true);
  // Verify the private stream boundary, including same-origin enforcement.
  const eventUrl=replicas[2].base+path+'/events';
  for(const [headers,status] of [
   [{Accept:'text/event-stream'},401],
   [{Accept:'text/event-stream',Cookie:c.cookie},404],
   [{Accept:'text/event-stream',Cookie:b.cookie,Origin:'https://untrusted.invalid'},403],
   [{Accept:'text/event-stream',Cookie:b.cookie,'Sec-Fetch-Site':'cross-site'},403],
   [{Accept:'application/json',Cookie:b.cookie},400]
  ]){
   const denied=await fetch(eventUrl,{headers,signal:AbortSignal.timeout(10000)});
   assert.equal(denied.status,status);await denied.text();
  }
  const events=await subscribe(replicas[2],path,b.cookie);
  const second=await subscribe(replicas[2],path,b.cookie);
  const scrape=async()=>{const response=await fetch(replicas[2].metrics,{signal:AbortSignal.timeout(5000)});assert.equal(response.status,200);return response.text();};
  const subscribed=await scrape();
  assert.match(subscribed,/^arena_sse_subscriptions 2$/m);
  assert.match(subscribed,/^arena_sse_listener_connected 1$/m);
  const capped=await fetch(eventUrl,{headers:{Accept:'text/event-stream',Cookie:b.cookie},signal:AbortSignal.timeout(10000)});
  assert.equal(capped.status,429);await capped.text();await second.close();
  // A rolled-back version change must never escape as a notification.
  const rolled=await pool.connect();
  try{
   await rolled.query('BEGIN');
   await rolled.query('UPDATE games SET version=10001 WHERE id=$1',[game.id]);
  }finally{try{await rolled.query('ROLLBACK');}finally{rolled.release();}}
  const notificationStarted=performance.now();
  const move={from:'e2',to:'e4',expectedVersion:1,clientMoveId:randomUUID()};
  const writes=await Promise.all(replicas.map(replica=>request(replica,path+'/moves',{cookie:a.cookie,body:move})));
  for(const response of writes){assert.equal(response.status,200);assert.equal((await response.json()).moves.length,1);}
  assert.deepEqual(await events.next(),{event:'changed',data:{version:2}});
  const notifyElapsedMs=Number((performance.now()-notificationStarted).toFixed(2));
  // A spurious wake-up is not an authoritative game version.
  await pool.query("SELECT pg_notify('arena_game_version_v1',$1)",[game.id+':10001']);
  const competing=await Promise.all(['e5','e6'].map((to,i)=>request(replicas[i],path+'/moves',{cookie:b.cookie,body:{from:'e7',to,expectedVersion:2,clientMoveId:randomUUID()}})));
  assert.deepEqual(competing.map(r=>r.status).sort(),[200,409]);
  const state=await (await request(replicas[2],path,{cookie:a.cookie})).json();
  assert.equal(state.version,3);assert.equal(state.moves.length,2);
  assert.deepEqual(await events.next(),{event:'changed',data:{version:3}});
  const eventMetrics=await scrape();
  const sent=Number(eventMetrics.match(/^arena_sse_changed_sent_total (\d+)$/m)?.[1]);
  assert.ok(sent>=2);assert.ok(!eventMetrics.includes(game.id));
  await events.close();
  const budgetKey='replica-test:'+randomUUID();
  const slots=await Promise.all(Array.from({length:30},(_,i)=>budget(replicas[i%3],budgetKey,7)));
  assert.equal(slots.filter(Boolean).length,7);
  // Bounded closed-loop load against a deliberately contended shared game.
  // Measurements describe this runner only; they are not a production capacity claim.
  const latencies=[];let completed=0;
  const count=240,concurrency=16,started=performance.now();
  await Promise.all(Array.from({length:concurrency},async(_,worker)=>{
   for(let i=worker;i<count;i+=concurrency){
    const begin=performance.now();
    const response=await request(replicas[i%3],path,{cookie:i%2?a.cookie:b.cookie,version:state.version});
    assert.equal(response.status,200);
    const value=await response.json();assert.equal(value.unchanged,true);assert.equal(value.opponentPresent,true);
    latencies.push(performance.now()-begin);completed++;
   }
  }));
  const elapsed=performance.now()-started;latencies.sort((a,b)=>a-b);
  const percentile=p=>Number(latencies[Math.ceil(latencies.length*p)-1].toFixed(2));
  console.log('DISTRIBUTED_LOAD '+JSON.stringify({requests:completed,concurrency,replicas:3,errors:0,requestsPerSecond:Number((1000*completed/elapsed).toFixed(2)),p50Ms:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99)}));
  // One process disappears, including its long-lived stream. A surviving
  // process can establish a new subscription and the same authorized state.
  const interrupted=await subscribe(replicas[0],path,a.cookie);
  await stop(replicas[0].child);
  try{assert.equal(await interrupted.next(),null);}
  catch(error){assert.equal(error?.name,'TypeError');assert.match(String(error),/terminated|socket|closed/i);}
  await interrupted.close();
  const recoveredEvents=await subscribe(replicas[1],path,a.cookie);
  const resumed=await (await request(replicas[1],path,{cookie:a.cookie})).json();
  assert.equal(resumed.fen,state.fen);assert.equal(resumed.version,state.version);
  const ended=await request(replicas[2],path+'/resign',{cookie:b.cookie,body:{expectedVersion:state.version}});
  assert.equal(ended.status,200);assert.equal((await ended.json()).result,'1-0');
  assert.deepEqual(await recoveredEvents.next(),{event:'changed',data:{version:4}});await recoveredEvents.close();
  const progress=await (await request(replicas[1],'/me/progression',{cookie:a.cookie})).json();
  assert.equal(progress.casual.wins,1);assert.equal(progress.rewards.xp,0);
  // Repetition depends on the complete move history, even when a warm
  // replay cache alternates between replicas and one response is lost.
  const repeat=await (await request(replicas[1],'/games',{cookie:a.cookie,body:{timeControl:'untimed'}})).json();
  const repeatPath='/games/'+repeat.game.id;
  assert.equal((await request(replicas[2],'/invitations/redeem',{cookie:b.cookie,body:{token:repeat.invitation.token}})).status,200);
  const cycle=[['g1','f3'],['g8','f6'],['f3','g1'],['f6','g8']];
  const moves=[...cycle,...cycle];let repeatVersion=1;
  const disconnected=await subscribe(replicas[1],repeatPath,a.cookie);await disconnected.close();
  for(let i=0;i<moves.length;i++){
   const [from,to]=moves[i],cookie=i%2?b.cookie:a.cookie;
   const payload={from,to,expectedVersion:repeatVersion,clientMoveId:randomUUID()};
   const response=await request(replicas[1+i%2],repeatPath+'/moves',{cookie,body:payload});
   assert.equal(response.status,200);const next=await response.json();repeatVersion++;
   assert.equal(next.version,repeatVersion);assert.equal(next.moves.length,i+1);
   if(i===2){
    // Treat the first result as lost. Repeat the identical mutation against
    // the other replica and prove that the committed move is not duplicated.
    const retry=await request(replicas[2],repeatPath+'/moves',{cookie,body:payload});
    assert.equal(retry.status,200);const same=await retry.json();
    assert.equal(same.version,repeatVersion);assert.equal(same.moves.length,i+1);
   }
   if(i===3){
    const back=await subscribe(replicas[2],repeatPath,a.cookie);
    const recovered=await (await request(replicas[2],repeatPath,{cookie:a.cookie,version:1})).json();
    assert.equal(recovered.version,repeatVersion);assert.equal(recovered.moves.length,4);await back.close();
   }
   if(i<moves.length-1)assert.equal(next.state,'active');
   else{assert.equal(next.state,'finished');assert.equal(next.result,'1/2-1/2');assert.equal(next.reason,'draw');}
  }
  assert.equal(Number((await pool.query('SELECT count(*) FROM game_moves WHERE game_id=$1',[repeat.game.id])).rows[0].count),8);
  // The handoff state is shared across surviving replicas as well.
  const manual=await (await request(replicas[1],'/games',{cookie:a.cookie,body:{timeControl:'5+0',clockMode:'manual'}})).json();
  const manualPath='/games/'+manual.game.id;
  await request(replicas[2],'/invitations/redeem',{cookie:b.cookie,body:{token:manual.invitation.token}});
  const pending=await (await request(replicas[1],manualPath+'/moves',{cookie:a.cookie,body:{from:'e2',to:'e4',expectedVersion:1,clientMoveId:randomUUID()}})).json();
  assert.equal(pending.awaitingClockPress,true);assert.equal(pending.clock.running,'w');
  assert.equal((await request(replicas[2],manualPath+'/moves',{cookie:b.cookie,body:{from:'e7',to:'e5',expectedVersion:2,clientMoveId:randomUUID()}})).status,409);
  const presses=await Promise.all(replicas.slice(1).map(replica=>request(replica,manualPath+'/clock/press',{cookie:a.cookie,body:{expectedVersion:2}})));
  assert.deepEqual(presses.map(r=>r.status).sort(),[200,409]);
  const handoff=await (await request(replicas[2],manualPath,{cookie:b.cookie})).json();
  assert.equal(handoff.awaitingClockPress,false);assert.equal(handoff.clock.running,'b');assert.equal(handoff.version,3);
  // Existing streams cannot continue to disclose version changes after
  // session revocation, even when the mutation occurs on another process.
  const revoked=await subscribe(replicas[1],manualPath,a.cookie);
  assert.equal((await request(replicas[1],'/auth/logout-all',{cookie:a.cookie,body:{}})).status,204);
  assert.equal((await request(replicas[2],'/me',{cookie:a.cookie})).status,401);
  const terminal=await request(replicas[2],manualPath+'/resign',{cookie:b.cookie,body:{expectedVersion:3}});
  assert.equal(terminal.status,200);
  for(;;){
   const event=await revoked.next();if(event===null)break;
   assert.equal(event.event,'changed');assert.ok(event.data.version<=3,'Revoked session received a new version');
  }
  await revoked.close();
  console.log('REALTIME_SMOKE '+JSON.stringify({replicas:3,commitOnly:true,crossReplica:true,authorization:true,perUserCap:true,reconnected:true,revocation:true,writeAndNotificationMs:notifyElapsedMs}));
 }finally{
  await Promise.all(streams.map(stream=>stream.close()));
  await Promise.all(workers.map(stop));
  try{
   if(users.length){
    await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[users]);
    await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);
   }
  }finally{await pool.end();}
 }
});
