// ONLY against the isolated compose.distributed.yaml staging stack.
// Creates disposable accounts and deliberately stops one staging API container.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
import {openEvents} from './event-stream.mjs';
if(process.env.ARENA_DISPOSABLE_STACK!=='1')throw Error('Requires an explicitly disposable distributed staging stack');
const origin='http://127.0.0.1:8080',base=origin+'/api/v1';
const upstreams=new Set();
async function req(path,{cookie,body,version,timeout=15000}={}){
 const response=await fetch(base+path,{method:body===undefined?'GET':'POST',
  headers:{...(cookie?{Cookie:cookie}:{}),...(version===undefined?{}:{'X-Game-Version':String(version)}),...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(timeout)});
 if(response.ok){
  const upstream=response.headers.get('x-arena-upstream')?.split(',').at(-1).trim();
  if(upstream)upstreams.add(upstream);
 }
 return response;
}
async function player(){
 const suffix=randomUUID().slice(0,8),response=await req('/auth/register',{body:{username:'Gateway_'+suffix,email:'gateway_'+suffix+'@example.test',password:'disposable-gateway-test-123'}});
 assert.equal(response.status,201);
 return {id:(await response.json()).id,cookie:response.headers.get('set-cookie').split(';')[0]};
}
const html=await fetch(origin);
assert.equal(html.status,200);assert.match(await html.text(),/Chess Arena/);
assert.match(html.headers.get('content-security-policy'),/frame-ancestors 'none'/);
const manifest=await fetch(origin+'/models/royal/manifest.json');assert.equal(manifest.status,200);assert.equal(Object.keys((await manifest.json()).files).length,14);
const a=await player(),b=await player();
const created=await req('/games',{cookie:a.cookie,body:{timeControl:'10+5'}});assert.equal(created.status,201);
const {game,invitation}=await created.json(),path='/games/'+game.id;
const stream=await openEvents(base+path+'/events',a.cookie);
let start,joined;
try{
 assert.deepEqual(await stream.next(),{event:'ready',data:{}});
 joined=await req('/invitations/redeem',{cookie:b.cookie,body:{token:invitation.token}});assert.equal(joined.status,200);
 start=await joined.json();
 assert.deepEqual(await stream.next(),{event:'changed',data:{version:1}});
}finally{await stream.close();}
for(let i=0;i<30;i++){
 const response=await req('/me',{cookie:a.cookie});assert.equal(response.status,200);assert.equal((await response.json()).id,a.id);
 if(upstreams.size>=3)break;
}
assert.equal(upstreams.size,3,'Expected all three upstream replicas to serve authenticated requests');
const played=await req(path+'/moves',{cookie:a.cookie,body:{from:'e2',to:'e4',expectedVersion:start.version,clientMoveId:randomUUID()}});
assert.equal(played.status,200);const state=await played.json();
const ids=execFileSync('docker',['compose','-f','compose.distributed.yaml','ps','-q','api'],{encoding:'utf8'}).trim().split(/\s+/);
assert.equal(ids.length,3);
// Kill the replica that actually owns a live stream, not an arbitrary
// container. Verify the stream closes and that a fresh one really delivers
// the next committed version through a surviving API.
const interrupted=await openEvents(base+path+'/events',a.cookie);
let stoppedAddress;
try{
 assert.deepEqual(await interrupted.next(),{event:'ready',data:{}});
 assert.match(interrupted.upstream||'',/^\d+\.\d+\.\d+\.\d+:3000$/);
 stoppedAddress=interrupted.upstream;
 const containers=JSON.parse(execFileSync('docker',['inspect',...ids],{encoding:'utf8'}));
 const target=containers.find(c=>Object.values(c.NetworkSettings.Networks).some(n=>n.IPAddress+':3000'===stoppedAddress));
 assert.ok(target,'Expected the stream owner to be one of the disposable replicas');
 assert.equal(target.Config.Labels['com.docker.compose.project'],'arena-distributed');
 assert.equal(target.Config.Labels['com.docker.compose.service'],'api');
 execFileSync('docker',['stop','-t','10',target.Id],{stdio:'inherit',timeout:20000});
 try{assert.equal(await interrupted.next(5000),null,'Stopped stream must end');}
 catch(error){if(error?.name!=='TypeError')throw error;}
}finally{await interrupted.close();}
const started=performance.now(),deadline=started+15000;
const transient=new Set([502,503,504]);
const networkError=error=>['TypeError','AbortError','TimeoutError'].includes(error?.name);
let recovered=false,readFailures=0,streamFailures=0;upstreams.clear();
while(performance.now()<deadline){
 const remaining=Math.floor(deadline-performance.now());if(remaining<=0)break;
 let response;
 try{response=await req(path,{cookie:a.cookie,timeout:Math.min(4000,remaining)});}
 catch(error){if(!networkError(error))throw error;readFailures++;}
 if(response){
  if(response.ok){
   const snapshot=await response.json();
   assert.equal(snapshot.version,state.version);assert.equal(snapshot.fen,state.fen);recovered=true;
   assert.ok(!upstreams.has(stoppedAddress),'Stopped replica cannot serve a recovered snapshot');
  }else{
   const status=response.status;await response.body?.cancel();
   assert.ok(transient.has(status),'Unexpected recovery HTTP status '+status);readFailures++;
  }
 }
 if(recovered&&upstreams.size>=2)break;
 await delay(250);
}
assert.ok(recovered);assert.ok(upstreams.size>=2,'Both surviving replicas should serve the same game');
let resumedStream;
while(performance.now()<deadline){
 const remaining=Math.floor(deadline-performance.now());if(remaining<=0)break;
 try{resumedStream=await openEvents(base+path+'/events',a.cookie,{connectTimeout:Math.min(4000,remaining)});break;}
 catch(error){
  // Only a bounded retry of the read-only SSE handshake. Authentication,
  // MIME/header errors and failed event delivery are still hard failures.
  if(!transient.has(error?.status)&&!networkError(error))throw error;
  streamFailures++;await delay(250);
 }
}
assert.ok(resumedStream,'Event stream must recover within the 15s post-stop budget');
let recoveryMs;
try{
 assert.notEqual(resumedStream.upstream,stoppedAddress);
 const remaining=Math.floor(deadline-performance.now());
 assert.ok(remaining>0,'SSE recovery exceeded deadline');
 assert.deepEqual(await resumedStream.next(remaining),{event:'ready',data:{}});
 recoveryMs=Math.round(performance.now()-started);
 assert.ok(recoveryMs<=15000);
 // Do not retry a mutation automatically. It must succeed exactly once.
 const result=await req(path+'/resign',{cookie:b.cookie,body:{expectedVersion:state.version}});
 assert.equal(result.status,200);const finished=await result.json();
 assert.equal(finished.result,'1-0');assert.equal(finished.version,state.version+1);
 assert.deepEqual(await resumedStream.next(),{event:'changed',data:{version:state.version+1}});
}finally{await resumedStream.close();}
console.log('GATEWAY_SMOKE '+JSON.stringify({initialReplicas:3,survivingReplicas:2,sessionPreserved:true,gamePreserved:true,staticAssets:true,unbufferedEvents:true,eventRecovery:true,interruptedActiveStream:true,recoveryMs,readFailures,streamFailures,recoveryBudgetMs:15000}));
