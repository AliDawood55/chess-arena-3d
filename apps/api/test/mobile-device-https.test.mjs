import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {request} from 'node:https';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {Database} from '../dist/database.js';
import {validateDeviceEnvironment,readDeviceTls} from '../scripts/native-device-test.mjs';

test('native device harness refuses non-disposable databases and unsafe environment',()=>{
 const env={NODE_ENV:'test',ARENA_NATIVE_DEVICE_TEST:'1',APP_ORIGIN:'http://127.0.0.1:5173',
  DATABASE_URL:'postgresql://arena_native_device_test:fixture@127.0.0.1:55432/arena_native_device_test',
  ARENA_DEVICE_TLS_CERT:join(tmpdir(),'cert.pem'),ARENA_DEVICE_TLS_KEY:join(tmpdir(),'key.pem')};
 assert.equal(validateDeviceEnvironment(env).databaseUrl,env.DATABASE_URL);
 for(const change of [{NODE_ENV:'production'},{ARENA_NATIVE_DEVICE_TEST:'0'},{APP_ORIGIN:'https://example.com'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'},
  {TRUST_LOOPBACK_PROXY:'1'},{TRUST_PROXY_IP:'127.0.0.1'},{ARENA_METRICS_PORT:'0'},
  {DATABASE_URL:env.DATABASE_URL.replace('55432','5432')},{DATABASE_URL:env.DATABASE_URL.replace('/arena_native_device_test','/arena')},
  {DATABASE_URL:env.DATABASE_URL+'?host=example.com'},{ARENA_DEVICE_TLS_KEY:'relative.pem'}]){
  assert.throws(()=>validateDeviceEnvironment({...env,...change}));
 }
});
function call(port,path,{ca,body,token,host='127.0.0.1'}={}){
 return new Promise((resolve,reject)=>{
  const req=request({hostname:host,port,path:'/api/v1'+path,method:body===undefined?'GET':'POST',ca,
   headers:{Accept:'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},
   timeout:12000},res=>{
   const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('error',reject);
   res.on('end',()=>{try{const raw=Buffer.concat(chunks).toString();resolve({status:res.statusCode,headers:res.headers,data:raw?JSON.parse(raw):null});}catch(error){reject(error);}});
  });
  req.on('error',reject);req.on('timeout',()=>req.destroy(Error('TLS fixture deadline')));
  req.end(body===undefined?undefined:JSON.stringify(body));
 });
}
test('real loopback TLS native API preserves certificate verification and shares game state with ordinary web replica',{timeout:60000},async()=>{
 const previous=process.env.NODE_ENV,apps=[],ids=[];
 const dir=await realpath(await mkdtemp(join(tmpdir(),'arena-device-tls-')));
 try{
  process.env.NODE_ENV='test';
  const keyPath=join(dir,'key.pem'),certPath=join(dir,'cert.pem');
  // Ephemeral test certificate; no private key is committed or reused.
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=arena-device-test',
   '-addext','subjectAltName=IP:127.0.0.1','-keyout',keyPath,'-out',certPath],{stdio:'ignore'});
  const tls=await readDeviceTls(certPath,keyPath);
  await assert.rejects(startApp(0,'0.0.0.0',{testNativeAuth:true,testTls:tls}),/loopback/);
  await assert.rejects(startApp(0,'127.0.0.1',{testTls:tls}),/loopback/);
  process.env.NODE_ENV='production';
  // A non-HTTPS APP_ORIGIN may fail earlier; neither case can open a listener.
  await assert.rejects(startApp(0,'127.0.0.1',{testNativeAuth:true,testTls:tls}));
  process.env.NODE_ENV='test';
  apps.push(await startApp(0,'127.0.0.1',{testNativeAuth:true,testTls:tls}));
  apps.push(await startApp(0,'127.0.0.1'));
  const port=apps[0].getHttpServer().address().port;
  const web='http://127.0.0.1:'+apps[1].getHttpServer().address().port+'/api/v1';
  await assert.rejects(call(port,'/mobile/me'),error=>['DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN'].includes(error.code));
  const ca=await readFile(certPath);
  const suffix=randomUUID().slice(0,8),password='disposable-native-tls-password-123';
  const body={username:'Tls_'+suffix,email:'tls_'+suffix+'@example.test',password};
  const registered=await call(port,'/mobile/auth/register',{ca,body});
  if(registered.data?.user?.id)ids.push(registered.data.user.id);
  assert.equal(registered.status,201);assert.equal(registered.headers['set-cookie'],undefined);
  assert.match(registered.data.accessToken,/^ma_[a-f0-9]{64}$/);
  assert.equal((await call(port,'/mobile/me',{ca,token:registered.data.accessToken})).data.id,registered.data.user.id);
  assert.equal((await fetch(web+'/mobile/me',{headers:{Authorization:'Bearer '+registered.data.accessToken}})).status,404);
  const created=await call(port,'/mobile/games',{ca,token:registered.data.accessToken,body:{}});
  assert.equal(created.status,201);
  const login=await fetch(web+'/auth/login',{method:'POST',headers:{Origin:process.env.APP_ORIGIN||'http://localhost:5173','Content-Type':'application/json'},body:JSON.stringify({email:body.email,password})});
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];await login.text();
  const snapshot=await fetch(web+'/games/'+created.data.game.id,{headers:{Cookie:cookie}});
  assert.equal(snapshot.status,200);assert.equal((await snapshot.json()).id,created.data.game.id);
  const logout=await call(port,'/mobile/auth/logout',{ca,body:{refreshToken:registered.data.refreshToken}});
  assert.equal(logout.status,204);
  assert.equal((await call(port,'/mobile/me',{ca,token:registered.data.accessToken})).status,401);
 }finally{
  try{if(apps.length&&ids.length){const pool=apps[0].get(Database).pool;await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}}
  finally{try{for(const app of apps)app.getHttpServer().closeAllConnections?.();await Promise.all(apps.map(app=>app.close()));}finally{await rm(dir,{recursive:true,force:true});if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}}
 }
});
