import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startApp} from '../dist/app.js';
import {Database} from '../dist/database.js';
import {config} from '../dist/config.js';

test('native registration, verification, password change and recovery reuse account protections',{timeout:60000},async()=>{
 const names=['NODE_ENV','ARENA_LOCAL_MAIL_DIR','TRUST_LOOPBACK_PROXY','TRUST_PROXY_IP'];
 const previous=Object.fromEntries(names.map(key=>[key,process.env[key]]));
 const mailbox=await mkdtemp(join(tmpdir(),'arena-native-mail-'));
 process.env.NODE_ENV='test';process.env.ARENA_LOCAL_MAIL_DIR=mailbox;
 process.env.TRUST_LOOPBACK_PROXY='1';delete process.env.TRUST_PROXY_IP;
 // Use a dedicated synthetic proxy IP in this isolated test only. This
 // avoids contention with the web test files' shared loopback IP budgets.
 const ip='192.0.2.137',apps=[],ids=[];
 const digest=v=>createHash('sha256').update(v).digest('hex');
 try{
  apps.push(await startApp(0,'127.0.0.1',{testNativeAuth:true}));
  apps.push(await startApp(0,'127.0.0.1',{testNativeAuth:true}));
  const db=apps[0].get(Database),base=i=>'http://127.0.0.1:'+apps[i].getHttpServer().address().port+'/api/v1';
  const call=async(i,path,body,token,extra={})=>{
   const response=await fetch(base(i)+'/mobile'+path,{method:body===undefined?'GET':'POST',
    headers:{'X-Forwarded-For':ip,...(body===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{}),...extra},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)});
   assert.equal(response.headers.get('set-cookie'),null);
   assert.equal(response.headers.get('cache-control'),'no-store');
   const raw=await response.text();return {status:response.status,data:raw?JSON.parse(raw):null};
  };
  const expect=(r,status)=>{assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
  const suffix=randomUUID().slice(0,8),email='native_recovery_'+suffix+'@example.test',password='disposable-native-original-123';
  const body={username:'Recover_'+suffix,email,password};
  const registered=await call(0,'/auth/register',body);
  if(registered.data?.user?.id)ids.push(registered.data.user.id);
  const a=expect(registered,201),id=a.user.id;
  assert.match(a.accessToken,/^ma_[a-f0-9]{64}$/);assert.match(a.refreshToken,/^mr_[a-f0-9]{64}$/);
  assert.equal(a.user.emailVerified,false);
  const count=async table=>Number((await db.pool.query('SELECT count(*) AS n FROM '+table+' WHERE user_id=$1',[id])).rows[0].n);
  assert.equal(await count('sessions'),0);assert.equal(await count('mobile_sessions'),1);
  expect(await call(1,'/auth/register',body),409);
  expect(await call(0,'/auth/email/request',{},a.accessToken,{Origin:config().appOrigin}),403);
  expect(await call(0,'/auth/email/request',{},a.refreshToken),401);
  expect(await call(0,'/auth/email/request',{},a.accessToken),202);
  const message=async purpose=>{
   const all=await Promise.all((await readdir(mailbox)).map(async name=>JSON.parse(await readFile(join(mailbox,name),'utf8'))));
   const item=all.find(m=>m.recipient===email&&m.purpose===purpose);
   assert.ok(item);assert.match(item.token,/^[a-f0-9]{64}$/);
   const fragment=purpose==='verify_email'?'verify-email':'reset-password';
   assert.equal(item.link,config().appOrigin+'/#'+fragment+'='+item.token);
   const row=(await db.pool.query('SELECT token_hash FROM account_challenges WHERE user_id=$1 AND purpose=$2',[id,purpose])).rows[0];
   assert.equal(row.token_hash,digest(item.token));return item;
  };
  const verify=await message('verify_email');
  assert.equal(expect(await call(1,'/auth/email/confirm',{token:verify.token},a.accessToken),200).emailVerified,true);
  expect(await call(0,'/auth/email/confirm',{token:verify.token},a.accessToken),400);
  const second=expect(await call(1,'/auth/login',{email,password}),200);
  const web=await fetch(base(0)+'/auth/login',{method:'POST',headers:{Origin:config().appOrigin,'Content-Type':'application/json'},body:JSON.stringify({email,password}),signal:AbortSignal.timeout(12000)});
  assert.equal(web.status,200);const cookie=web.headers.get('set-cookie').split(';')[0];await web.text();
  assert.equal(await count('sessions'),1);
  const next='disposable-native-changed-456';
  expect(await call(0,'/auth/password/change',{currentPassword:'incorrect-password-123',newPassword:next},a.accessToken),401);
  expect(await call(0,'/auth/password/change',{currentPassword:password,newPassword:next},a.accessToken),204);
  assert.equal(await count('sessions'),0);assert.equal(await count('mobile_sessions'),0);
  expect(await call(1,'/me',undefined,second.accessToken),401);
  assert.equal((await fetch(base(1)+'/me',{headers:{Cookie:cookie}})).status,401);
  expect(await call(1,'/auth/login',{email,password}),401);
  const after=expect(await call(1,'/auth/login',{email,password:next}),200);
  assert.equal(after.user.emailVerified,true);
  expect(await call(0,'/auth/password/reset/request',{email},after.accessToken),403);
  const unknown=expect(await call(0,'/auth/password/reset/request',{email:'unknown_'+suffix+'@example.test'}),202);
  assert.deepEqual(expect(await call(1,'/auth/password/reset/request',{email}),202),unknown);
  const reset=await message('reset_password'),final='disposable-native-reset-789';
  expect(await call(0,'/auth/password/reset/confirm',{token:reset.token,newPassword:final}),204);
  expect(await call(1,'/auth/password/reset/confirm',{token:reset.token,newPassword:final}),400);
  expect(await call(1,'/auth/refresh',{refreshToken:after.refreshToken}),401);
  expect(await call(1,'/auth/login',{email,password:next}),401);
  const restored=expect(await call(0,'/auth/login',{email,password:final}),200);
  assert.equal(restored.user.id,id);assert.equal(restored.user.emailVerified,true);
  // An ordinary app never exposes the test routes.
  const ordinary=await startApp(0);apps.push(ordinary);
  expect(await call(2,'/me',undefined,restored.accessToken),404);
 }finally{
  try{
   if(apps.length){
    const pool=apps[0].get(Database).pool;
    if(ids.length)await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);
    const keys=['account:'+ip,'mobile-refresh:'+ip,'native-account-ip:'+ip,...['verify-request','verify-confirm','reset-request','reset-confirm'].map(x=>'account-challenge:'+x+':ip:'+ip)];
    await pool.query('DELETE FROM request_budgets WHERE bucket=ANY($1::char(64)[])',[keys.map(digest)]);
   }
  }finally{
   try{await Promise.all(apps.map(app=>app.close()));}
   finally{await rm(mailbox,{recursive:true,force:true});for(const key of names)if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}
  }
 }
});
