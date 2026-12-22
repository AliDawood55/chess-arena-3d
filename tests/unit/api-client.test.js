import test from 'node:test';
import assert from 'node:assert/strict';
import {apiPath,apiFetch,requestDeadline,gameEventsSupported,openGameEvents} from '../../apps/web/src/api-client.js';

test('API paths cannot leave the fixed application namespace',()=>{
 assert.equal(apiPath('/auth/login'),'/api/v1/auth/login');
 assert.equal(apiPath('/leaderboard?limit=20&offset=0'),'/api/v1/leaderboard?limit=20&offset=0');
 for(const path of ['https://evil.example/api','//evil.example','/../admin','/games/../admin','/%2e%2e/admin','/games%2fadmin','/games\\admin','/games#x','/games?x=\\y','/games?x=\n','/games?x= a','/','/games/','games',null]){
  assert.throws(()=>apiPath(path),TypeError,String(path));
 }
});

test('web transport preserves response, JSON body and version while forcing same-origin credentials',async t=>{
 const calls=[],response=new Response('{"ok":true}',{status:200});
 t.mock.method(globalThis,'fetch',async(...args)=>{calls.push(args);return response;});
 const signal=new AbortController().signal;
 assert.equal(await apiFetch('/games/test/moves',{method:'POST',headers:{'Content-Type':'application/json','X-Game-Version':'7'},body:'{"from":"e2","to":"e4"}',signal,credentials:'include',redirect:'follow',mode:'cors'}),response);
 assert.equal(calls.length,1);
 const [url,init]=calls[0];
 assert.equal(url,'/api/v1/games/test/moves');
 assert.equal(init.method,'POST');assert.equal(init.body,'{"from":"e2","to":"e4"}');
 assert.equal(init.headers.get('X-Game-Version'),'7');assert.equal(init.headers.get('Accept'),'application/json');
 assert.equal(init.signal,signal);
 assert.equal(init.credentials,'same-origin');assert.equal(init.mode,'same-origin');
 assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');
 for(const header of ['Authorization','Proxy-Authorization','Cookie','Origin','Sec-Fetch-Site']){
  assert.throws(()=>apiFetch('/me',{headers:{[header]:'untrusted'}}),TypeError);
 }
 assert.throws(()=>apiFetch('/me',{method:'DELETE'}),TypeError);
 assert.throws(()=>apiFetch('/me',{body:'x'}),TypeError);
 assert.throws(()=>apiFetch('//evil.example'),TypeError);
 assert.equal(calls.length,1);
});

test('HTTP failures and transport rejection never cause a hidden mutation retry',async t=>{
 let count=0;const conflict=new Response('{"message":"Version conflict"}',{status:409});
 t.mock.method(globalThis,'fetch',async()=>{if(++count===1)return conflict;throw new Error('network');});
 assert.equal(await apiFetch('/games/test/resign',{method:'POST',body:'{}'}),conflict);
 await assert.rejects(apiFetch('/games/test/resign',{method:'POST',body:'{}'}),/network/);
 assert.equal(count,2);
});

test('deadline and parent cancellation work without newer AbortSignal helpers',async()=>{
 const timeout=Object.getOwnPropertyDescriptor(AbortSignal,'timeout'),any=Object.getOwnPropertyDescriptor(AbortSignal,'any');
 try{
  Object.defineProperty(AbortSignal,'timeout',{configurable:true,value:undefined});
  Object.defineProperty(AbortSignal,'any',{configurable:true,value:undefined});
  const signal=requestDeadline(8);
  await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
  assert.equal(signal.reason.name,'TimeoutError');
  const parent=new AbortController(),child=requestDeadline(1000,parent.signal);
  parent.abort(new Error('cancelled'));assert.equal(child.reason,parent.signal.reason);
  assert.equal(requestDeadline(1000,parent.signal),parent.signal);
  assert.throws(()=>requestDeadline(Infinity),RangeError);
 }finally{
  if(timeout)Object.defineProperty(AbortSignal,'timeout',timeout);else delete AbortSignal.timeout;
  if(any)Object.defineProperty(AbortSignal,'any',any);else delete AbortSignal.any;
 }
});

test('web SSE stays cookie-based, game-scoped and has no token in its URL',()=>{
 const original=Object.getOwnPropertyDescriptor(globalThis,'EventSource');
 const calls=[];
 try{
  Object.defineProperty(globalThis,'EventSource',{configurable:true,value:class{constructor(...args){calls.push(args);}}});
  assert.equal(gameEventsSupported(),true);
  openGameEvents('00000000-0000-4000-8000-000000000001');
  assert.deepEqual(calls,[['/api/v1/games/00000000-0000-4000-8000-000000000001/events',{withCredentials:false}]]);
  assert.throws(()=>openGameEvents('test?token=secret'),TypeError);
  Object.defineProperty(globalThis,'EventSource',{configurable:true,value:undefined});
  assert.equal(gameEventsSupported(),false);
  assert.throws(()=>openGameEvents('00000000-0000-4000-8000-000000000001'),/unavailable/);
 }finally{
  if(original)Object.defineProperty(globalThis,'EventSource',original);else delete globalThis.EventSource;
 }
});
