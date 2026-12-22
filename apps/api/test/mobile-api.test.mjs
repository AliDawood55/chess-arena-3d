import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {config} from '../dist/config.js';
import {Database} from '../dist/database.js';
import {Games} from '../dist/games.js';
import {mobileGuard} from '../dist/mobile-proof.js';
import {openEvents} from '../../../tests/distributed/event-stream.mjs';

const apps=[],bases=[],ids=[],streams=[];
const origin=process.env.APP_ORIGIN||'http://localhost:5173',nativeOrigin='https://localhost';
const proxy='192.0.2.123';
const previous=Object.fromEntries(['NODE_ENV','ARENA_MOBILE_ENABLED','TRUST_LOOPBACK_PROXY','SHARED_RATE_LIMITS'].map(k=>[k,process.env[k]]));
let pool;
before(async()=>{
 process.env.NODE_ENV='test';process.env.ARENA_MOBILE_ENABLED='1';process.env.TRUST_LOOPBACK_PROXY='1';process.env.SHARED_RATE_LIMITS='1';
 for(let i=0;i<2;i++){const app=await startApp(0);apps.push(app);bases.push('http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1');}
 pool=apps[0].get(Database).pool;
});
after(async()=>{
 try{await Promise.allSettled(streams.map(s=>s.close()));if(pool&&ids.length){
  await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);
  await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);
 }}finally{await Promise.all(apps.map(a=>a.close()));for(const [k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;}
});
async function req(i,path,{body,method=body===undefined?'GET':'POST',token,cookie,from,site,extra={}}={}){
 const mobile=path.startsWith('/mobile/'),o=from===undefined?(mobile?nativeOrigin:origin):from;
 const headers={'X-Forwarded-For':proxy,...(o===null?{}:{Origin:o}),...(site?{'Sec-Fetch-Site':site}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...extra};
 const response=await fetch(bases[i]+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)});
 const raw=await response.text();
 return {status:response.status,data:raw?JSON.parse(raw):null,headers:response.headers,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function player(mobile,i=0){
 const suffix=randomUUID().slice(0,8),body={username:'Mob_'+suffix,email:'mob_'+suffix+'@example.test',password:'disposable-mobile-http-pass-123'};
 const r=await req(i,(mobile?'/mobile':'')+'/auth/register',{body});assert.equal(r.status,201);
 const user=mobile?r.data.user:r.data;ids.push(user.id);
 if(mobile){assert.equal(r.cookie,undefined);assert.match(r.data.accessToken,/^ma_/);assert.equal(r.headers.get('cache-control'),'no-store');}
 return {id:user.id,...body,...(mobile?{access:r.data.accessToken,refresh:r.data.refreshToken,session:r.data.sessionId}:{cookie:r.cookie})};
}
const nativeReq=(i,path,p,body,extra={})=>req(i,'/mobile'+path,{token:p.access,body,...extra});
const webReq=(i,path,p,body)=>req(i,path,{cookie:p.cookie,body});
async function refresh(p){
 const r=await req(1,'/mobile/auth/refresh',{body:{refreshToken:p.refresh},from:'capacitor://localhost'});
 assert.equal(r.status,200);assert.equal(r.data.sessionId,p.session);p.access=r.data.accessToken;p.refresh=r.data.refreshToken;
}
async function stream(i,id,p){
 const s=await openEvents(bases[i]+'/mobile/games/'+id+'/events',null,{headers:{Origin:nativeOrigin,Authorization:'Bearer '+p.access,'X-Forwarded-For':proxy}});
 streams.push(s);assert.deepEqual(await s.next(),{event:'ready',data:{}});return s;
}
test('mobile admission is exact, no cookie fallback, no production activation, no web CORS exemption',{timeout:30000},async()=>{
 const p=await player(true),w=await player(false);
 for(const from of ['https://evil.invalid','null',null,'https://localhost:444','capacitor://localhost/']){
  const r=await req(0,'/mobile/me',{token:p.access,from});assert.equal(r.status,403);assert.equal(r.headers.get('access-control-allow-origin'),null);
 }
 assert.equal((await nativeReq(0,'/me',p,undefined,{cookie:w.cookie})).status,403);
 assert.equal((await req(0,'/mobile/me',{token:w.cookie.split('=')[1]})).status,401);
 assert.equal((await req(0,'/me',{token:p.access})).status,401);
 assert.equal((await req(0,'/me',{cookie:w.cookie,from:nativeOrigin})).status,403);
 assert.equal((await req(0,'/auth/logout',{cookie:w.cookie,body:{},from:nativeOrigin})).status,403);
 assert.equal((await req(0,'/me',{cookie:w.cookie,site:'cross-site'})).status,403);
 assert.equal((await req(0,'/Mobile/me',{token:p.access,from:nativeOrigin})).status,404);
 const preflight=await req(0,'/mobile/me',{method:'OPTIONS',extra:{'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'authorization,x-game-version'}});
 assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),nativeOrigin);
 assert.equal(preflight.headers.get('access-control-allow-credentials'),null);assert.equal(preflight.headers.get('access-control-allow-methods'),'GET');
 assert.equal((await req(0,'/mobile/me',{method:'OPTIONS',extra:{'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'cookie'}})).status,403);
 assert.equal((await req(0,'/mobile/me',{method:'OPTIONS',extra:{'Access-Control-Request-Method':'DELETE'}})).status,404);
 assert.equal((await nativeReq(0,'/me',p)).data.id,p.id);assert.equal((await webReq(0,'/me',w)).status,200);
 assert.equal((await nativeReq(0,'/me',p,undefined,{from:'capacitor://localhost',site:'cross-site'})).status,200);
 assert.equal((await nativeReq(0,'/me/avatar',p,{avatar:null})).status,200);
 const old=process.env.NODE_ENV,web=process.env.APP_ORIGIN;
 try{process.env.NODE_ENV='production';process.env.APP_ORIGIN='https://arena.example';assert.throws(()=>config(),/Mobile release/);}
 finally{process.env.NODE_ENV=old;if(web===undefined)delete process.env.APP_ORIGIN;else process.env.APP_ORIGIN=web;}
});
test('web and mobile share one queue and board, rotation retains queue identity and revokes old SSE',{timeout:45000},async()=>{
 const p=await player(true),w=await player(false,1),outsider=await player(true,1);
 const id=randomUUID(),search={requestId:id,timeControl:'5+3',competition:'casual'};
 const first=await nativeReq(0,'/matchmaking/join',p,search);assert.equal(first.status,200);assert.equal(first.data.state,'waiting');
 const oldAccess=p.access;await refresh(p);
 assert.equal((await req(0,'/mobile/me',{token:oldAccess})).status,401);
 const heartbeat=await nativeReq(1,'/matchmaking/join',p,search);assert.equal(heartbeat.status,200);assert.equal(heartbeat.data.state,'waiting');
 const matched=await webReq(1,'/matchmaking/join',w,{...search,requestId:randomUUID()});
 assert.equal(matched.status,200);assert.equal(matched.data.state,'matched');
 const g=matched.data.gameId,path='/games/'+g;
 const status=await nativeReq(0,'/matchmaking/'+id,p);assert.equal(status.data.gameId,g);
 const saved=await nativeReq(0,'/games/open',p);assert.ok(saved.data.some(x=>x.id===g));
 const initial=await nativeReq(0,path,p);assert.equal(initial.status,200);
 assert.equal((await nativeReq(1,path,outsider)).status,404);
 await assert.rejects(openEvents(bases[1]+'/mobile'+path+'/events',null,{headers:{Origin:nativeOrigin,Authorization:'Bearer '+outsider.access,'X-Forwarded-For':proxy}}),e=>e.status===404);
 const s=await stream(1,g,p);
 const white=initial.data.myColor==='w'?p:w,black=white===p?w:p;
 const play=(who,move)=>who===p?nativeReq(0,path+'/moves',p,move):webReq(0,path+'/moves',w,move);
 const moved=await play(white,{from:'e2',to:'e4',expectedVersion:initial.data.version,clientMoveId:randomUUID()});
 assert.equal(moved.status,200);assert.deepEqual(await s.next(),{event:'changed',data:{version:moved.data.version}});
 await refresh(p);
 const reply=await play(black,{from:'e7',to:'e5',expectedVersion:moved.data.version,clientMoveId:randomUUID()});
 assert.equal(reply.status,200);assert.equal(await s.next(),null);await s.close();
 const newStream=await stream(1,g,p);
 // Simulate an access proof revoked after controller admission, before
 // the game transaction commits. The guarded write must roll back.
 const stale=p.access;await refresh(p);
 await assert.rejects(apps[0].get(Games).resign(p.id,g,{expectedVersion:reply.data.version},mobileGuard(p.id,stale)),e=>e.getStatus?.()===401);
 const still=await nativeReq(0,path,p);assert.equal(still.data.version,reply.data.version);assert.equal(still.data.state,'active');
 const finished=await nativeReq(0,path+'/resign',p,{expectedVersion:reply.data.version});
 assert.equal(finished.status,200);assert.equal(finished.data.state,'finished');
 assert.equal(await newStream.next(),null);await newStream.close();
 assert.equal((await webReq(1,path,w)).data.result,finished.data.result);
 assert.equal((await nativeReq(1,'/games/open',p)).data.length,0);
});
test('native password replacement and logout-all revoke the other device and web sessions',{timeout:30000},async()=>{
 const p=await player(true),login=await req(1,'/auth/login',{body:{email:p.email,password:p.password}});
 assert.equal(login.status,200);const old=p.access;
 const changed=await nativeReq(0,'/auth/password/change',p,{currentPassword:p.password,newPassword:'disposable-new-mobile-password-456'});
 assert.equal(changed.status,200);assert.equal(changed.data.user.id,p.id);
 assert.equal((await req(1,'/mobile/me',{token:old})).status,401);
 assert.equal((await req(1,'/me',{cookie:login.cookie})).status,401);
 assert.equal((await req(1,'/mobile/auth/refresh',{body:{refreshToken:p.refresh}})).status,401);
 p.access=changed.data.accessToken;p.refresh=changed.data.refreshToken;
 const another=await req(0,'/auth/login',{body:{email:p.email,password:'disposable-new-mobile-password-456'}});
 assert.equal(another.status,200);
 assert.equal((await nativeReq(1,'/auth/logout-all',p,{})).status,204);
 assert.equal((await req(0,'/me',{cookie:another.cookie})).status,401);
 assert.equal((await nativeReq(0,'/me',p)).status,401);
});
