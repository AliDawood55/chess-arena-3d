import test from 'node:test';
import assert from 'node:assert/strict';
import {createNativeTransport} from '../../apps/web/src/native-api-transport.js';
import {nativeTransportSelected,installNativeTestExchange} from '../../apps/web/src/api-client.js';

const gameId='00000000-0000-4000-8000-000000000001';
const profile={id:gameId,username:'Player',email:'player@example.test',createdAt:'2026-01-01T00:00:00.000Z',emailVerified:false,avatar:null};
const json=(data,status=200)=>({status,body:JSON.stringify(data)});
const post=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
function fixture(respond=()=>json({ok:true})){
 const requests=[],cancelled=[],opened=[],closed=[];
 let notify;
 const transport=createNativeTransport({
  request(r){requests.push(r);return respond(r);},
  cancel(id){cancelled.push(id);},
  openEvents(r,fn){opened.push(r);notify=fn;},
  closeEvents(id){closed.push(id);}
 });
 return {transport,requests,cancelled,opened,closed,event:e=>notify(e)};
}
test('native exchange is not auto-selected or installable in web builds',()=>{
 assert.equal(nativeTransportSelected,false);
 assert.throws(()=>installNativeTestExchange({request(){},cancel(){}}),/denied/);
});
test('all native operations use fixed identifiers and preserve game version and request payload',async()=>{
 const x=fixture(r=>['auth.login','auth.register','account.me','account.avatar','auth.verifyConfirm'].includes(r.operation)?json(profile,r.operation==='auth.register'?201:200):['auth.logout','auth.logoutAll','auth.changePassword','auth.resetConfirm','auth.deleteAccount'].includes(r.operation)?{status:204,body:null}:['auth.resetRequest','auth.verifyRequest','games.report'].includes(r.operation)?json({accepted:true},202):json({ok:true},r.operation==='games.create'?201:200));
 const routes=[
  ['/auth/login',post({email:profile.email,password:'test-password-123'}),'auth.login'],
  ['/auth/register',post({username:profile.username,email:profile.email,password:'test-password-123'}),'auth.register'],
  ['/auth/logout',{method:'POST'},'auth.logout'],
  ['/auth/logout-all',{method:'POST'},'auth.logoutAll'],
  ['/auth/password/change',post({currentPassword:'test-password-123',newPassword:'test-password-456'}),'auth.changePassword'],
  ['/auth/password/reset/request',post({email:profile.email}),'auth.resetRequest'],
  ['/auth/password/reset/confirm',post({token:'a'.repeat(64),newPassword:'test-password-456'}),'auth.resetConfirm'],
  ['/auth/email/request',post({}),'auth.verifyRequest'],
  ['/auth/email/confirm',post({token:'a'.repeat(64)}),'auth.verifyConfirm'],
  ['/auth/delete-account',post({currentPassword:'test-password-123',confirm:'DELETE'}),'auth.deleteAccount'],
  ['/me',{},'account.me'],['/me/avatar',post({avatar:null}),'account.avatar'],
  ['/me/progression',{},'account.progression'],['/me/boards',{},'account.boards'],
  ['/me/boards',post({boardId:'royal-ivory'}),'account.selectBoard'],
  ['/leaderboard?limit=4&offset=8',{},'account.leaderboard'],
  ['/games',{},'games.list'],['/games/open',{},'games.open'],['/games',post({}),'games.create'],
  ['/games/'+gameId,{headers:{'X-Game-Version':'7'}},'games.snapshot'],
  ['/games/'+gameId+'/players',{},'games.players'],
  ['/games/'+gameId+'/moves',post({from:'e2',to:'e4',expectedVersion:7,clientMoveId:gameId}),'games.move'],
  ['/games/'+gameId+'/clock/press',post({expectedVersion:7}),'games.pressClock'],
  ['/games/'+gameId+'/resign',post({expectedVersion:7}),'games.resign'],
  ['/games/'+gameId+'/report',post({reason:'other_fair_play'}),'games.report'],
  ['/invitations/preview',post({token:'a'.repeat(64)}),'games.previewInvite'],
  ['/invitations/redeem',post({token:'a'.repeat(64)}),'games.redeemInvite'],
  ['/matchmaking/join',post({requestId:gameId,timeControl:'3+2',competition:'casual'}),'queue.join'],
  ['/matchmaking/cancel',post({requestId:gameId}),'queue.cancel'],
  ['/matchmaking/'+gameId,{},'queue.status']
 ];
 for(const [path,opts,op] of routes){
  const r=await x.transport.request(path,opts);assert.ok(r.ok,op);
  const sent=x.requests.at(-1);assert.equal(sent.operation,op);
  assert.deepEqual(Object.keys(sent).sort(),['body','deadlineMs','operation','params','requestId']);
  assert.match(sent.requestId,/^[a-f0-9-]{36}$/);
  if(op==='games.snapshot')assert.deepEqual(sent.params,{gameId,knownVersion:7});
  if(op==='account.leaderboard')assert.deepEqual(sent.params,{limit:4,offset:8});
  if(op==='games.move')assert.deepEqual(sent.body,JSON.parse(opts.body));
  if(op==='auth.logoutAll')assert.deepEqual(sent.body,{});
  if(r.status!==204)assert.ok(r.headers.get('content-type').includes('application/json'));
 }
 assert.equal(x.requests.length,routes.length);
 assert.equal(new Set(x.requests.map(x=>x.requestId)).size,routes.length);
});
test('unknown paths, methods, token queries and headers cannot reach native or web HTTP',async t=>{
 const x=fixture(),fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected fallback');});
 for(const [path,opts] of [['/ai/move',post({})],['/games/'+gameId+'/moderate',post({})],['/games/'+gameId+'?token=x',{}],['https://evil.test/me',{}],['/auth/refresh',post({refreshToken:'bad'})],['/me',post({})],['/games/../me',{}]]){
  assert.equal((await x.transport.request(path,opts)).status,503);
 }
 for(const path of ['/leaderboard?token=x','/leaderboard?limit=1&limit=2','/leaderboard?limit=51','/leaderboard?offset=10001','/leaderboard?limit=%31'])assert.throws(()=>x.transport.request(path),TypeError);
 for(const header of ['Authorization','Cookie','Origin','Sec-Fetch-Site','Host','X-Forwarded-For'])assert.throws(()=>x.transport.request('/me',{headers:{[header]:'bad'}}),TypeError);
 assert.throws(()=>x.transport.request('/me',{headers:{'X-Game-Version':'1'}}),TypeError);
 assert.throws(()=>x.transport.request('/games',{method:'POST',body:'{}'}),TypeError);
 assert.throws(()=>x.transport.request('/games',post({s:'x'.repeat(17000)})),TypeError);
 assert.throws(()=>x.transport.request('/auth/logout-all',post({userId:gameId})),TypeError);
 assert.equal(x.requests.length,0);assert.equal(fetch.mock.callCount(),0);
});
test('HTTP errors stay errors and credentials or malformed response envelopes never reach callers',async()=>{
 const conflict=fixture(()=>json({message:'Version conflict'},409));
 assert.equal((await conflict.transport.request('/games/'+gameId+'/moves',post({}))).status,409);
 assert.equal(conflict.requests.length,1);
 for(const response of [json({...profile,accessToken:'secret'}),json({data:{refresh_token:'secret'}}),{status:302,body:'{}'},{status:204,body:'{}'},{status:200,body:'not JSON'},{status:200,body:'x'.repeat(2*1024*1024+1)},{status:200,body:'{}',headers:{Cookie:'bad'}}]){
  const x=fixture(()=>response);await assert.rejects(x.transport.request('/me'),/Native transport unavailable/);assert.equal(x.requests.length,1);
 }
 const x=fixture(()=>json({game:{id:gameId},invitation:{token:'a'.repeat(64)}},201));
 assert.equal((await (await x.transport.request('/games',post({}))).json()).invitation.token,'a'.repeat(64));
});
test('cancellation and deadlines discard late replies, cancel once, and never retry mutations',async()=>{
 let release;
 const x=fixture(()=>new Promise(resolve=>{release=resolve;}));
 const c=new AbortController(),pending=x.transport.request('/games/'+gameId+'/moves',{...post({}),signal:c.signal,timeoutMs:1000});
 await tick();c.abort();await assert.rejects(pending,{name:'AbortError'});
 release(json({ok:true}));await tick();
 assert.equal(x.requests.length,1);assert.deepEqual(x.cancelled,[x.requests[0].requestId]);
 await assert.rejects(x.transport.request('/me',{signal:c.signal}),{name:'AbortError'});assert.equal(x.requests.length,1);
 const y=fixture(()=>new Promise(()=>{}));
 await assert.rejects(y.transport.request('/games', {...post({}),timeoutMs:5}),{name:'TimeoutError'});
 assert.equal(y.requests.length,1);assert.equal(y.cancelled.length,1);
 const z=fixture(()=>{throw Error('credential-bearing native error');});
 await assert.rejects(z.transport.request('/me'),/^Error: Native transport unavailable$/);
});
test('native event source emits only ready and integer version hints, closes stale streams and does not reconnect itself',async()=>{
 const x=fixture(),events=[];
 const s=x.transport.openEvents(gameId);
 s.addEventListener('ready',e=>events.push([e.type,JSON.parse(e.data)]));
 s.addEventListener('changed',e=>events.push([e.type,JSON.parse(e.data)]));
 s.onerror=()=>events.push(['error']);
 await tick();assert.equal(x.opened.length,1);assert.equal(x.opened[0].gameId,gameId);
 x.event({type:'ready'});x.event({type:'changed',version:8});x.event({type:'changed',version:9});
 assert.deepEqual(events,[['ready',{}],['changed',{version:8}],['changed',{version:9}]]);
 x.event({type:'changed',version:-1});x.event({type:'changed',version:10});s.close();
 assert.deepEqual(events.at(-1),['error']);assert.equal(events.length,4);assert.deepEqual(x.closed,[x.opened[0].streamId]);assert.equal(x.opened.length,1);
 const another=x.transport.openEvents(gameId);another.close();await tick();assert.equal(x.opened.length,1);
 const y=fixture();const second=y.transport.openEvents(gameId);let failed=0;second.onerror=()=>failed++;
 await tick();y.event({type:'changed',version:1});assert.equal(failed,1);assert.equal(y.closed.length,1);
});
test('closing transport cancels in-flight requests and live streams without exposing a new session',async()=>{
 const x=fixture(()=>new Promise(()=>{}));
 const p=x.transport.request('/me');x.transport.openEvents(gameId);await tick();x.transport.close();x.transport.close();
 await assert.rejects(p,{name:'AbortError'});assert.equal(x.cancelled.length,1);assert.equal(x.closed.length,1);
 assert.equal(x.transport.eventsSupported(),false);await assert.rejects(x.transport.request('/me'),/unavailable/);
});

test('operation-specific status contracts reject false success and preserve legitimate no-content responses',async()=>{
 const cases=[
  ['/me',{}, {status:204,body:null}],
  ['/auth/delete-account',post({currentPassword:'test-password-123',confirm:'DELETE'}),json({ok:true})],
  ['/auth/logout',{method:'POST'},json({ok:true},202)],
  ['/auth/register',post({}),json(profile,200)],
  ['/games',post({}),json({game:{id:gameId}},200)],
  ['/games/'+gameId+'/report',post({reason:'other_fair_play'}),json({accepted:true},200)],
  ['/games/'+gameId+'/report',post({reason:'other_fair_play'}),json({accepted:false},202)],
  ['/auth/email/request',post({}),json({accepted:false},202)],
  ['/auth/password/reset/request',post({}),json({accepted:true})]
 ];
 for(const [path,options,reply] of cases){
  const x=fixture(()=>reply);
  await assert.rejects(x.transport.request(path,options),/Native transport unavailable/);
  assert.equal(x.requests.length,1);
 }
 const good=fixture(()=>({status:204,body:null}));
 assert.equal((await good.transport.request('/auth/delete-account',post({currentPassword:'test-password-123',confirm:'DELETE'}))).status,204);
});
test('credential values under unrelated keys, in arrays and error text are rejected without logging',async()=>{
 const access='ma_'+'a'.repeat(64),refresh='mr_'+'b'.repeat(64);
 for(const reply of [json({message:'debug '+access},503),json({data:[{nested:refresh}]}),json({[access]:'x'}),json([refresh]),json({...profile,avatar:access})]){
  const x=fixture(()=>reply);
  const path=reply.status===503?'/me':'/me/progression';
  await assert.rejects(x.transport.request(path),/Native transport unavailable/);
 }
 const duplicate=fixture(()=>({status:200,body:'{"note":"'+access+'","note":"safe"}'}));
 const response=await duplicate.transport.request('/me/progression');
 assert.equal(await response.text(),'{"note":"safe"}');
 const error=fixture(()=>json({message:'Game changed; refresh snapshot',extra:'internal'},409));
 assert.deepEqual(await (await error.transport.request('/games/'+gameId+'/moves',post({}))).json(),{message:'Game changed; refresh snapshot'});
});

test('monthly participant operations are bounded and no staff action reaches the native bridge',async()=>{
 const x=fixture(),month='2030-01',pub='/competitions/monthly/'+month,own='/me'+pub,fixtureId='G10-R9-B5';
 const allowed=[
  ['/competitions/monthly',{},'monthly.current'],[pub,{},'monthly.view'],[pub+'/standings',{},'monthly.standings'],
  [own,{},'monthly.own'],[own,post({action:'register',rulesVersion:'royal-monthly-v2'}),'monthly.act'],
  [own+'/ready',post({fixtureId}),'monthly.ready'],[own+'/appeal',post({fixtureId:'Tgroup-10-first-G3',reason:'Please review this result.'}),'monthly.appeal']
 ];
 for(const [path,options,operation] of allowed){
  assert.ok((await x.transport.request(path,options)).ok);
  assert.equal(x.requests.at(-1).operation,operation);
  assert.deepEqual(x.requests.at(-1).params,operation==='monthly.current'?{}:{month});
 }
 for(const path of ['/staff/monthly',pub+'/ready',own+'/standings',own+'/ready?x=1','/competitions/monthly/2025-01','/competitions/monthly/2030-13','/competitions/monthly/../me']){
  assert.equal((await x.transport.request(path)).status,503);
 }
 for(const [path,body] of [[own,{action:'publish',rulesVersion:'royal-monthly-v2'}],[own,{action:'register',rulesVersion:'invalid'}],[own+'/ready',{fixtureId:'../games'}],[own+'/ready',{fixtureId,userId:gameId}],[own+'/appeal',{fixtureId,reason:'short'}]]){
  assert.throws(()=>x.transport.request(path,post(body)),TypeError);
 }
 assert.throws(()=>x.transport.request(pub,{headers:{'X-Game-Version':'1'}}),TypeError);
 assert.equal(x.requests.length,7);x.transport.close();
});
