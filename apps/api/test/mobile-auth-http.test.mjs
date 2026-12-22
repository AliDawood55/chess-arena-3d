import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {Accounts} from '../dist/accounts.js';
import {Database} from '../dist/database.js';
import {MobileSessions} from '../dist/mobile-sessions.js';

test('explicit loopback native auth contract rotates, revokes and isolates web credentials',{timeout:60000},async()=>{
 const old=process.env.NODE_ENV;process.env.NODE_ENV='test';
 let app,id;
 try{
  app=await startApp(0,'127.0.0.1',{testNativeAuth:true});
  const accounts=app.get(Accounts),db=app.get(Database),sessions=new MobileSessions(db,accounts);
  const suffix=randomUUID().slice(0,8),email='http_native_'+suffix+'@example.test',password='disposable-native-http-password-123';
  const p=await accounts.register({username:'Native_'+suffix,email,password},null);id=p.user.id;
  const base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
  const post=(path,body,headers={})=>fetch(base+'/mobile/auth/'+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  const input={email,password};
  for(const headers of [{Origin:'capacitor://localhost'},{Cookie:'arena_session='+p.token},{Authorization:'Bearer '+p.token},{'Sec-Fetch-Site':'same-origin'}]){
   assert.equal((await post('login',input,headers)).status,403);
  }
  assert.equal((await post('login?extra=1',input)).status,404);
  assert.equal((await post('refresh',{refreshToken:p.token})).status,400);
  const response=await post('login',input);assert.equal(response.status,200);
  assert.equal(response.headers.get('set-cookie'),null);assert.equal(response.headers.get('cache-control'),'no-store');
  const first=await response.json();assert.equal(first.user.id,id);
  const rotated=await post('refresh',{refreshToken:first.refreshToken});assert.equal(rotated.status,200);
  const second=await rotated.json();assert.equal(second.sessionId,first.sessionId);
  await assert.rejects(sessions.authenticate(first.accessToken));
  assert.equal((await sessions.authenticate(second.accessToken)).userId,id);
  assert.equal((await post('logout',{refreshToken:second.refreshToken})).status,204);
  await assert.rejects(sessions.authenticate(second.accessToken));
  assert.equal((await post('refresh',{refreshToken:second.refreshToken})).status,401);
  assert.equal((await fetch(base+'/me',{headers:{Cookie:'arena_session='+p.token}})).status,200);
 }finally{
  try{if(app&&id)await app.get(Database).pool.query('DELETE FROM users WHERE id=$1',[id]);}
  finally{try{if(app)await app.close();}finally{if(old===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=old;}}
 }
});
