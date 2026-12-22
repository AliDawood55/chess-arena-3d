// Isolated final-candidate profile: real PostgreSQL and three independent
// APIs. No live database, mock match, real account, or deployment.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import {writeFile} from 'node:fs/promises';
import {availableParallelism,totalmem} from 'node:os';
import pg from 'pg';
if(process.env.CI!=='true'||process.env.ARENA_DISPOSABLE_FINAL_REVIEW!=='1'||process.env.NODE_ENV!=='test')throw Error('Requires isolated final review CI database');
const origin=process.env.APP_ORIGIN,poolSize=Number(process.env.ARENA_LOAD_POOL_SIZE);
assert.ok(origin);assert.ok([2,6].includes(poolSize));
const db=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,statement_timeout:10000});
const children=[],replicas=[],players=[],latency={},statusCounts={};
let peakWaiting=0,peakRss=0;
async function all(tasks){const results=await Promise.allSettled(tasks);const failure=results.find(x=>x.status==='rejected');if(failure)throw failure.reason;return results.map(x=>x.value);}
function launch(){
 return new Promise((resolve,reject)=>{
  const child=fork(new URL('../distributed/replica-child.mjs',import.meta.url),[],{env:{...process.env,NODE_ENV:'test',ARENA_RANKED_ENABLED:'1',API_POOL_MAX:String(poolSize),API_MAX_INFLIGHT:'64',SHARED_RATE_LIMITS:'1',ARENA_METRICS_PORT:'0'},stdio:['ignore','inherit','inherit','ipc']});
  children.push(child);const timer=setTimeout(()=>reject(Error('API startup timeout')),20000);
  child.once('error',e=>{clearTimeout(timer);reject(e);});child.once('exit',code=>{clearTimeout(timer);reject(Error('API exited '+code));});
  child.once('message',m=>{clearTimeout(timer);assert.ok(m.port&&m.metricsPort);resolve({base:'http://127.0.0.1:'+m.port+'/api/v1',metrics:'http://127.0.0.1:'+m.metricsPort+'/metrics',child});});
 });
}
async function stop(child){if(child.exitCode!==null||child.signalCode!==null)return;const done=once(child,'exit');if(child.connected)child.disconnect();else child.kill();const timer=setTimeout(()=>child.kill('SIGKILL'),5000);try{await done;}finally{clearTimeout(timer);}}
async function request(i,path,{p,body,known,code=200,kind,originHeader=origin}={}){
 const start=performance.now(),response=await fetch(replicas[i%3].base+path,{
  method:body===undefined?'GET':'POST',headers:{...(p?{Cookie:p.cookie}:{}),...(known===undefined?{}:{'X-Game-Version':String(known)}),...(body===undefined?{}:{Origin:originHeader,'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)});
 const raw=await response.text();
 assert.equal(response.headers.get('cache-control'),'no-store');
 if(kind){(latency[kind]??=[]).push(performance.now()-start);statusCounts[response.status]=(statusCounts[response.status]??0)+1;}
 assert.equal(response.status,code,'Unexpected '+path.replace(/[a-f0-9-]{36}/g,':id')+' status');
 return {data:raw?JSON.parse(raw):null,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function sample(){
 for(const replica of replicas){
  const r=await fetch(replica.metrics,{signal:AbortSignal.timeout(5000)});assert.equal(r.status,200);const text=await r.text();
  const number=name=>Number(text.match(new RegExp('^'+name+' ([0-9.eE+-]+)$','m'))?.[1]??0);
  peakWaiting=Math.max(peakWaiting,number('arena_db_pool_waiting'));
  peakRss=Math.max(peakRss,number('arena_process_rss_bytes'));
  for(const p of players){assert.ok(!text.includes(p.id)&&!text.includes(p.username)&&!text.includes(p.cookie));}
 }
}
function stats(values){const sorted=[...values].sort((a,b)=>a-b),at=q=>Number(sorted[Math.ceil(q*sorted.length)-1].toFixed(2));return {count:sorted.length,p50Ms:at(.5),p95Ms:at(.95),p99Ms:at(.99),maxMs:at(1)};}
async function wave(mode){
 const tickets=players.map(()=>randomUUID()),join=(i,shift)=>request(i+shift,'/matchmaking/join',{p:players[i],body:{requestId:tickets[i],timeControl:'5+3',competition:mode},kind:mode+'Join'});
 const results=await all(players.flatMap((_,i)=>[join(i,0),join(i,1)]));
 assert.ok(results.every(x=>['waiting','matched'].includes(x.data.state)));
 const states=await all(players.map((p,i)=>request(i+2,'/matchmaking/'+tickets[i],{p,kind:mode+'Status'})));
 assert.ok(states.every(x=>x.data.state==='matched'));
 const groups=new Map();
 for(let i=0;i<states.length;i++){const id=states[i].data.gameId;assert.ok(id);if(!groups.has(id))groups.set(id,[]);groups.get(id).push(players[i]);}
 assert.equal(groups.size,players.length/2);
 for(const pair of groups.values())assert.equal(pair.length,2);
 const entries=[...groups];
 const snapshots=await all(entries.map(([id,pair],i)=>request(i,'/games/'+id,{p:pair[0],kind:mode+'Snapshot'})));
 for(let i=0;i<entries.length;i++){const [id,pair]=entries[i],s=snapshots[i].data;assert.equal(s.competition,mode);assert.equal(s.rated,mode==='ranked');assert.equal(s.state,'active');assert.equal(s.id,id);assert.equal(s.version,0);assert.ok(s.clock);assert.notEqual(pair[0].id,pair[1].id);}
 const outsider=players.find(p=>!entries[0][1].includes(p)),[firstId,firstPair]=entries[0];
 await request(1,'/games/'+firstId,{p:outsider,code:404});
 await request(2,'/games/'+firstId+'/players',{p:outsider,code:404});
 if(mode==='ranked')await request(0,'/ai/move',{p:firstPair[0],body:{moves:[],difficulty:'hard'},code:403});
 await sample();
 await all(entries.map(([id,pair],i)=>request(i,'/games/'+id+'/resign',{p:pair[1],body:{expectedVersion:0},kind:mode+'Finish'})));
 const persisted=await db.query('SELECT id,state,rated,competition FROM games WHERE id=ANY($1::uuid[])',[entries.map(([id])=>id)]);
 assert.equal(persisted.rows.length,entries.length);assert.ok(persisted.rows.every(x=>x.state==='finished'&&x.competition===mode&&x.rated===(mode==='ranked')));
 return {ids:entries.map(([id])=>id),firstId,firstPair,outsider};
}
try{
 assert.equal((await db.query('SELECT count(*)::int n FROM users')).rows[0].n,0);
 replicas.push(...await all(Array.from({length:3},launch)));
 assert.equal(new Set(replicas.map(x=>x.child.pid)).size,3);
 for(let i=0;i<3;i++)await request(i,'/ready');
 // Sixteen sequential real registrations stay inside the shared IP budget.
 for(let i=0;i<16;i++){
  const suffix=randomUUID().slice(0,8),username='Final_'+suffix;
  const r=await request(i,'/auth/register',{body:{username,email:'final_'+suffix+'@example.test',password:'disposable-final-review-123'},code:201});
  assert.ok(r.cookie);players.push({id:r.data.id,username,cookie:r.cookie});
 }
 await db.query('UPDATE users SET verified_at=clock_timestamp() WHERE id=ANY($1::uuid[])',[players.map(p=>p.id)]);
 const started=performance.now();
 const casual=await wave('casual');
 const ranked=await wave('ranked');
 const n=await db.query('SELECT count(*)::int n FROM rating_events WHERE game_id=ANY($1::uuid[])',[ranked.ids]);assert.equal(n.rows[0].n,16);
 assert.equal((await db.query('SELECT count(*)::int n FROM rating_events WHERE game_id=ANY($1::uuid[])',[casual.ids])).rows[0].n,0);
 assert.equal((await db.query('SELECT count(*)::int n FROM game_settlements')).rows[0].n,8);
 assert.equal((await db.query('SELECT count(*)::int n FROM reward_events')).rows[0].n,0);
 const reportPath='/games/'+ranked.firstId+'/report',p=ranked.firstPair[0],body={reason:'rating_manipulation'};
 await request(0,reportPath,{body,code:401});
 await request(1,reportPath,{p:ranked.outsider,body,code:404});
 await request(2,reportPath,{p,body,originHeader:'https://invalid.example',code:403});
 await request(0,reportPath,{p,body:{...body,subjectId:ranked.outsider.id},code:400});
 await request(1,reportPath,{p,body:{reason:'x'.repeat(17000)},code:413});
 await all([request(0,reportPath,{p,body,code:202,kind:'report'}),request(2,reportPath,{p,body,code:202,kind:'report'})]);
 assert.equal((await db.query('SELECT count(*)::int n FROM fair_play_reports')).rows[0].n,1);
 assert.equal((await db.query('SELECT count(*)::int n FROM fair_play_audit')).rows[0].n,0);
 await request(2,'/fair-play/reports',{p,code:404});
 await sample();
 const elapsed=performance.now()-started,measured=Object.values(statusCounts).reduce((a,b)=>a+b,0);
 const report={format:1,environment:{node:process.version,availableParallelism:availableParallelism(),hostMemoryBytes:totalmem()},configuration:{replicas:3,poolPerReplica:poolSize,players:16,casualGames:8,rankedGames:8,concurrentJoinRequests:32},results:{measuredRequests:measured,statusCounts,elapsedMs:Math.round(elapsed),latency:Object.fromEntries(Object.entries(latency).map(([k,v])=>[k,stats(v)])),sampledPeakRssBytes:peakRss,sampledPeakPoolWaiting:peakWaiting,verified:{uniqueMatches:true,casualRatingIsolation:true,rankedExactSettlement:true,reportIdempotency:true,reportQuotaCoveredByApiSuite:true,privateDataRedaction:true,oversizeRejected:true,originChecked:true,externalEngineDetection:false}}};
 console.log('FINAL_QUEUE_PROFILE '+JSON.stringify(report));
 if(process.env.ARENA_FINAL_REPORT)await writeFile(process.env.ARENA_FINAL_REPORT,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
}finally{try{await all(children.map(stop));}finally{await db.end();}}
