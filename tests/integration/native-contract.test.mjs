// Real cross-branch contract regression: shared renderer transport to
// a real loopback Nest API and PostgreSQL. The exchange below is a Node
// fixture standing in for native networking, NOT a mobile OS bridge.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createNativeTransport} from '../../apps/web/src/native-api-transport.js';

if(process.env.ARENA_NATIVE_CONTRACT_TEST!=='1'||process.env.NODE_ENV!=='test')throw Error('Explicit isolated contract test required');
const dbUrl=new URL(process.env.DATABASE_URL);
if(dbUrl.protocol!=='postgresql:'||dbUrl.hostname!=='127.0.0.1'||dbUrl.port!=='5432'||dbUrl.pathname!=='/arena_native_contract')throw Error('Disposable local contract database required');
const combined=process.env.ARENA_NATIVE_CONTRACT_COMBINED;
if(combined!==undefined&&combined!=='1')throw Error('Invalid combined contract test mode');
const backend=new URL(combined==='1'?'../../':'../../.native-backend-test/',import.meta.url);
const {startApp}=await import(new URL('apps/api/dist/app.js',backend));
const {Database}=await import(new URL('apps/api/dist/database.js',backend));
const {createGameEventDecoder}=await import(new URL('apps/web/src/native-event-stream.js',backend));
const root='/api/v1/mobile';
const fixed={
 'auth.register':['POST','/auth/register',false],
 'auth.login':['POST','/auth/login',false],
 'auth.logout':['POST','/auth/logout',false],
 'auth.deleteAccount':['POST','/auth/delete-account',true],
 'account.me':['GET','/me',true],
 'account.progression':['GET','/me/progression',true],
 'account.boards':['GET','/me/boards',true],
 'games.create':['POST','/games',true],
 'games.previewInvite':['POST','/invitations/preview',true],
 'games.redeemInvite':['POST','/invitations/redeem',true],
 'queue.join':['POST','/matchmaking/join',true],
 'queue.cancel':['POST','/matchmaking/cancel',true]
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const proof=/^ma_[0-9a-f]{64}$/;
const refreshProof=/^mr_[0-9a-f]{64}$/;
const post=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
async function expectResponse(response,status){
 assert.equal(response.status,status);
 return status===204?null:response.json();
}
function route(operation,params){
 if(Object.hasOwn(fixed,operation)){
  assert.deepEqual(params,{});
  return fixed[operation];
 }
 if(operation==='account.leaderboard'){
  assert.ok(Number.isInteger(params.limit)&&params.limit>=1&&params.limit<=50);
  assert.ok(Number.isInteger(params.offset)&&params.offset>=0&&params.offset<=10000);
  return ['GET','/leaderboard?limit='+params.limit+'&offset='+params.offset,true];
 }
 if(operation==='queue.status'){
  assert.match(params.requestId,uuid);
  return ['GET','/matchmaking/'+params.requestId,true];
 }
 if(['games.snapshot','games.players','games.move','games.resign','games.report'].includes(operation)){
  assert.match(params.gameId,uuid);
  const suffix={'games.snapshot':'','games.players':'/players','games.move':'/moves','games.resign':'/resign','games.report':'/report'}[operation];
  return [operation==='games.snapshot'||operation==='games.players'?'GET':'POST','/games/'+params.gameId+suffix,true];
 }
 throw Error('Operation not implemented by contract fixture');
}
function fixture(origin){
 let access=null,refresh=null;
 const calls=[],requests=new Map(),streams=new Map();
 const checkCredentials=data=>{
  assert.match(data.accessToken,proof);assert.match(data.refreshToken,refreshProof);
  assert.match(data.sessionId,uuid);
  assert.ok(Date.parse(data.accessExpiresAt)>Date.now());
  access=data.accessToken;refresh=data.refreshToken;
 };
 async function http(path,{method='GET',body,token,signal,headers={}}={}){
  return fetch(origin+root+path,{method,redirect:'error',credentials:'omit',
   headers:{Accept:'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},
   ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:signal??AbortSignal.timeout(15000)});
 }
 const exchange={
  async request({requestId,operation,params,body,deadlineMs}){
   assert.match(requestId,uuid);assert.ok(deadlineMs>0&&deadlineMs<=60000);
   calls.push(operation);
   const [method,path,authenticated]=route(operation,params);
   const controller=new AbortController();requests.set(requestId,controller);
   const timer=setTimeout(()=>controller.abort(),deadlineMs);
   try{
    const result=await http(path,{method,body:method==='POST'?(operation==='auth.logout'?{refreshToken:refresh}:body):undefined,
     token:authenticated?access:undefined,signal:controller.signal,
     headers:operation==='games.snapshot'&&params.knownVersion!==undefined?{'X-Game-Version':String(params.knownVersion)}:{}});
    assert.equal(result.headers.get('set-cookie'),null);
    assert.equal(result.headers.get('cache-control'),'no-store');
    const status=result.status;
    if(status===204){
     if(operation==='auth.logout'||operation==='auth.deleteAccount'){access=null;refresh=null;}
     return {status,body:null};
    }
    const data=await result.json();
    if(result.ok&&(operation==='auth.register'||operation==='auth.login')){
     checkCredentials(data);
     // Test redaction before crossing into the renderer adapter. No
     // persistence here; production native Keychain/Keystore is separate.
     return {status,body:JSON.stringify(data.user)};
    }
    return {status,body:JSON.stringify(data)};
   }finally{clearTimeout(timer);requests.delete(requestId);}
  },
  cancel(id){requests.get(id)?.abort();},
  async openEvents({streamId,gameId},notify){
   assert.match(streamId,uuid);assert.match(gameId,uuid);
   const controller=new AbortController();streams.set(streamId,controller);
   let reader,ready=false;
   const handshake=setTimeout(()=>controller.abort(),8000);
   try{
    const response=await http('/games/'+gameId+'/events',{token:access,signal:controller.signal,headers:{Accept:'text/event-stream'}});
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-type'),/^text\/event-stream/);
    reader=response.body.getReader();
    const decoder=createGameEventDecoder(event=>{
     if(controller.signal.aborted)return;
     if(event.type==='ready'){ready=true;clearTimeout(handshake);notify({type:'ready'});}
     else notify({type:'changed',version:JSON.parse(event.data).version});
    });
    while(!controller.signal.aborted){
     const part=await reader.read();
     if(part.done){decoder.finish();break;}
     decoder.push(part.value);
    }
    if(!controller.signal.aborted)notify({type:'error'});
   }catch{if(!controller.signal.aborted||!ready)notify({type:'error'});}
   finally{
    clearTimeout(handshake);
    try{await reader?.cancel();}catch{}
    try{reader?.releaseLock();}catch{}
    streams.delete(streamId);
   }
  },
  closeEvents(id){streams.get(id)?.abort();}
 };
 const client=createNativeTransport(exchange);
 return {client,calls,http,access:()=>access,refresh:()=>refresh,
  async rotate(){
   const result=await http('/auth/refresh',{method:'POST',body:{refreshToken:refresh}});
   checkCredentials(await expectResponse(result,200));
  },
  close(){client.close();for(const controller of streams.values())controller.abort();}
 };
}
function event(source,name,timeout=12000){
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{source.removeEventListener(name,receive);reject(Error('Missing '+name+' event'));},timeout);
  function receive(e){clearTimeout(timer);source.removeEventListener(name,receive);resolve(JSON.parse(e.data));}
  source.addEventListener(name,receive);
 });
}
test('shared native transport against two real backend replicas: auth, game, SSE, rotation, queue and erasure',{timeout:90000},async()=>{
 const apps=[],clients=[],ids=[];
 try{
  apps.push(await startApp(0,'127.0.0.1',{testNativeAuth:true}));
  apps.push(await startApp(0,'127.0.0.1',{testNativeAuth:true}));
  const origin=i=>'http://127.0.0.1:'+apps[i].getHttpServer().address().port;
  const a=fixture(origin(0)),b=fixture(origin(1));clients.push(a,b);
  const password='disposable-contract-password-123';
  const register=async f=>{
   const suffix=randomUUID().slice(0,8);
   const profile=await expectResponse(await f.client.request('/auth/register',post({username:'Contract_'+suffix,email:'contract_'+suffix+'@example.test',password})),201);
   ids.push(profile.id);
   assert.deepEqual(Object.keys(profile).sort(),['avatar','createdAt','email','emailVerified','id','username']);
   assert.deepEqual(await expectResponse(await f.client.request('/me'),200),profile);
   return profile;
  };
  const white=await register(a),black=await register(b);
  await expectResponse(await a.client.request('/me/progression'),200);
  await expectResponse(await a.client.request('/me/boards'),200);
  assert.equal((await expectResponse(await a.client.request('/leaderboard?limit=1&offset=0'),200)).limit,1);
  const {game,invitation}=await expectResponse(await a.client.request('/games',post({})),201);
  const path='/games/'+game.id;
  const preview=await expectResponse(await b.client.request('/invitations/preview',post({token:invitation.token})),200);
  assert.equal(preview.username,white.username);
  const active=await expectResponse(await b.client.request('/invitations/redeem',post({token:invitation.token})),200);
  assert.equal(active.state,'active');
  const source=b.client.openEvents(game.id);
  await event(source,'ready');
  const move={from:'e2',to:'e4',expectedVersion:active.version,clientMoveId:randomUUID()};
  const changed=event(source,'changed');
  const played=await expectResponse(await a.client.request(path+'/moves',post(move)),200);
  assert.equal(played.moves[0].san,'e4');
  assert.equal((await changed).version,played.version);
  const replay=await expectResponse(await a.client.request(path+'/moves',post(move)),200);
  assert.equal(replay.moves.length,1);
  const snapshot=await expectResponse(await b.client.request(path),200);
  assert.equal(snapshot.version,played.version);
  const unchanged=await expectResponse(await b.client.request(path,{headers:{'X-Game-Version':String(snapshot.version)}}),200);
  assert.equal(unchanged.unchanged,true);
  source.close();
  // A real web-cookie login on another replica must see the same game.
  const login=await fetch(origin(0)+'/api/v1/auth/login',{method:'POST',headers:{Origin:process.env.APP_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({email:black.email,password}),signal:AbortSignal.timeout(15000)});
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];await login.text();
  const web=await fetch(origin(0)+'/api/v1'+path,{headers:{Cookie:cookie},signal:AbortSignal.timeout(15000)});
  assert.equal(web.status,200);assert.equal((await web.json()).version,played.version);
  const oldAccess=a.access();
  await a.rotate();assert.notEqual(a.access(),oldAccess);
  assert.equal((await a.http('/me',{token:oldAccess})).status,401);
  assert.equal((await expectResponse(await a.client.request('/me'),200)).id,white.id);
  const rejected=await a.http('/me',{token:a.access(),headers:{Cookie:cookie}});
  assert.equal(rejected.status,403);
  // Finish the private match, then use the same queue across replicas.
  const done=await expectResponse(await b.client.request(path+'/resign',post({expectedVersion:played.version})),200);
  assert.equal(done.state,'finished');
  const report={reason:'other_fair_play'};
  assert.deepEqual(await expectResponse(await a.client.request(path+'/report',post(report)),202),{accepted:true});
  assert.deepEqual(await expectResponse(await a.client.request(path+'/report',post(report)),202),{accepted:true});
  assert.deepEqual(await expectResponse(await b.client.request(path+'/report',post(report)),202),{accepted:true});
  const reports=(await apps[0].get(Database).pool.query('SELECT reporter_id,subject_id,status FROM fair_play_reports WHERE game_id=$1',[game.id])).rows;
  assert.equal(reports.length,2);
  for(const row of reports){assert.equal(row.subject_id,row.reporter_id===white.id?black.id:white.id);assert.equal(row.status,'pending');}
  const q1={requestId:randomUUID(),timeControl:'3+2',competition:'casual'};
  const q2={...q1,requestId:randomUUID()};
  assert.equal((await expectResponse(await a.client.request('/matchmaking/join',post(q1)),200)).state,'waiting');
  await a.rotate();
  assert.equal((await expectResponse(await a.client.request('/matchmaking/join',post(q1)),200)).state,'waiting');
  const paired=await expectResponse(await b.client.request('/matchmaking/join',post(q2)),200);
  assert.equal(paired.state,'matched');
  assert.equal((await expectResponse(await a.client.request('/matchmaking/'+q1.requestId),200)).gameId,paired.gameId);
  const oldRefresh=a.refresh();
  await expectResponse(await a.client.request('/auth/delete-account',post({currentPassword:password,confirm:'DELETE'})),204);
  assert.equal((await a.client.request('/me')).status,401);
  assert.equal((await a.http('/auth/refresh',{method:'POST',body:{refreshToken:oldRefresh}})).status,401);
  const final=await expectResponse(await b.client.request('/games/'+paired.gameId),200);
  assert.equal(final.state,'finished');
  assert.ok([final.white,final.black].includes('Deleted player'));
  const bAccess=b.access(),bRefresh=b.refresh();
  await expectResponse(await b.client.request('/auth/logout',{method:'POST'}),204);
  assert.equal((await b.http('/me',{token:bAccess})).status,401);
  assert.equal((await b.http('/auth/refresh',{method:'POST',body:{refreshToken:bRefresh}})).status,401);
  // No native path or credential is derived from a renderer URL.
  const count=b.calls.length;
  assert.equal((await b.client.request('/ai/move',post({}))).status,503);
  assert.equal(b.calls.length,count);
 }finally{
  for(const client of clients)client.close();
  try{
   if(apps.length&&ids.length){
    const pool=apps[0].get(Database).pool;
    await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);
    await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);
   }
  }finally{await Promise.all(apps.map(app=>app.close()));}
 }
});
