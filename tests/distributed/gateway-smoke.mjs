// ONLY against the isolated compose.distributed.yaml staging stack.
// Creates disposable accounts and deliberately stops one staging API container.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {openEvents} from './event-stream.mjs';
if(process.env.ARENA_DISPOSABLE_STACK!=='1')throw Error('Requires an explicitly disposable distributed staging stack');
const origin='http://127.0.0.1:8080',base=origin+'/api/v1';
const upstreams=new Set();
async function req(path,{cookie,body,version}={}){
 const response=await fetch(base+path,{method:body===undefined?'GET':'POST',
  headers:{...(cookie?{Cookie:cookie}:{}),...(version===undefined?{}:{'X-Game-Version':String(version)}),...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)});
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
const labels=JSON.parse(execFileSync('docker',['inspect','--format','{{json .Config.Labels}}',ids[0]],{encoding:'utf8'}));
assert.equal(labels['com.docker.compose.project'],'arena-distributed');
assert.equal(labels['com.docker.compose.service'],'api');
execFileSync('docker',['stop','-t','10',ids[0]],{stdio:'inherit'});
let recovered=false;upstreams.clear();
for(let attempt=0;attempt<20;attempt++){
 try{
  const response=await req(path,{cookie:a.cookie});
  if(response.ok){
   const snapshot=await response.json();
   assert.equal(snapshot.version,state.version);assert.equal(snapshot.fen,state.fen);recovered=true;
  }
 }catch(error){if(error?.name==='AssertionError')throw error;}
 if(recovered&&upstreams.size>=2)break;
 await delay(500);
}
assert.ok(recovered);assert.ok(upstreams.size>=2,'Both surviving replicas should serve the same game');
const resumedStream=await openEvents(base+path+'/events',a.cookie);
try{
 assert.deepEqual(await resumedStream.next(),{event:'ready',data:{}});
 const result=await req(path+'/resign',{cookie:b.cookie,body:{expectedVersion:state.version}});
 assert.equal(result.status,200);assert.equal((await result.json()).result,'1-0');
 assert.deepEqual(await resumedStream.next(),{event:'changed',data:{version:state.version+1}});
}finally{await resumedStream.close();}
console.log('GATEWAY_SMOKE '+JSON.stringify({initialReplicas:3,survivingReplicas:2,sessionPreserved:true,gamePreserved:true,staticAssets:true,unbufferedEvents:true,eventRecovery:true}));
