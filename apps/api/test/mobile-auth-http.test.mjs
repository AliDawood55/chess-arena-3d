import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {Accounts} from '../dist/accounts.js';
import {Database} from '../dist/database.js';

test('native HTTP test gate, exact origins, rotation and web isolation',{timeout:30000},async()=>{
 const old={NODE_ENV:process.env.NODE_ENV,ARENA_NATIVE_AUTH_TEST:process.env.ARENA_NATIVE_AUTH_TEST};
 process.env.NODE_ENV='test';process.env.ARENA_NATIVE_AUTH_TEST='1';
 let app,id;
 try{
  app=await startApp(0);
  const base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
  const suffix=randomUUID().slice(0,8),email='mobilehttp_'+suffix+'@example.test',password='disposable-mobile-http-password';
  const registered=await app.get(Accounts).register({username:'Mobile_'+suffix,email,password},null);id=registered.user.id;
  const request=(path,{origin='capacitor://localhost',body,headers={},method=body===undefined?'GET':'POST'}={})=>fetch(base+path,{method,headers:{Origin:origin,...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
  const preflight=await request('/mobile/auth/login',{method:'OPTIONS',headers:{'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}});
  assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),'capacitor://localhost');assert.equal(preflight.headers.get('access-control-allow-credentials'),null);
  assert.equal((await request('/mobile/auth/login',{origin:'https://evil.invalid',body:{email,password}})).status,403);
  assert.equal((await request('/mobile/auth/login',{body:{email,password},headers:{Cookie:'arena_session='+registered.token}})).status,403);
  const login=await request('/mobile/auth/login',{body:{email,password}});assert.equal(login.status,200);assert.equal(login.headers.get('set-cookie'),null);assert.equal(login.headers.get('cache-control'),'no-store');
  const session=await login.json(),headers={Authorization:'Bearer '+session.accessToken};
  assert.equal((await request('/mobile/me',{headers})).status,200);
  assert.equal((await request('/me',{headers,origin:process.env.APP_ORIGIN||'http://localhost:5173'})).status,401);
  const rotated=await request('/mobile/auth/refresh',{body:{refreshToken:session.refreshToken}});assert.equal(rotated.status,200);const next=await rotated.json();
  assert.equal((await request('/mobile/me',{headers})).status,401);
  assert.equal((await request('/mobile/auth/logout',{body:{refreshToken:next.refreshToken}})).status,204);
  assert.equal((await request('/mobile/me',{headers:{Authorization:'Bearer '+next.accessToken}})).status,401);
  delete process.env.ARENA_NATIVE_AUTH_TEST;
  assert.equal((await request('/mobile/auth/login',{origin:process.env.APP_ORIGIN||'http://localhost:5173',body:{email,password}})).status,404);
 }finally{
  try{if(app&&id)await app.get(Database).pool.query('DELETE FROM users WHERE id=$1',[id]);}finally{if(app)await app.close();for(const [k,v] of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;}
 }
});
