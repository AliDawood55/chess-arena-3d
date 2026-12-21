import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {Database} from '../dist/database.js';
import {consume,boundary} from '../dist/http.js';
import {EventEmitter} from 'node:events';
import {config} from '../dist/config.js';

test('production requires HTTPS, protects cookies and shares atomic request budgets',async()=>{
  process.env.NODE_ENV='production';
  process.env.APP_ORIGIN='http://example.test';
  assert.throws(config,/HTTPS/);
  process.env.APP_ORIGIN='https://example.test';
  const app=await startApp(0);
  try{
    const base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
    const ready=await fetch(base+'/ready');
    assert.equal(ready.status,200);
    assert.match(ready.headers.get('content-security-policy'),/frame-ancestors 'none'/);
    assert.match(ready.headers.get('strict-transport-security'),/max-age/);
    const headers={Origin:process.env.APP_ORIGIN,'Content-Type':'application/json'};
    const logout=await fetch(base+'/auth/logout',{method:'POST',headers});
    const cookie=logout.headers.get('set-cookie');
    assert.ok(cookie.startsWith('__Host-arena_session=')&&cookie.includes('Secure')&&cookie.includes('HttpOnly'));
    for(const [body,code] of [['{',400],[JSON.stringify({text:'x'.repeat(17000)}),413]]){
      const res=await fetch(base+'/auth/login',{method:'POST',headers,body});
      assert.equal(res.status,code);
      assert.deepEqual(await res.json(),{message:'Invalid request body'});
    }
    const key=randomUUID();
    const allowed=await Promise.all(Array.from({length:5},()=>consume(app.get(Database),key,2,60)));
    assert.equal(allowed.filter(Boolean).length,2);
  }finally{await app.close();}
});

test('overload gate bounds admitted work and does not double-release slots',async()=>{
 const original=process.env.API_MAX_INFLIGHT;
 process.env.API_MAX_INFLIGHT='8';
 try{
  assert.equal(config().maxInflight,8);
  process.env.API_MAX_INFLIGHT='0';assert.throws(config,/API_MAX_INFLIGHT/);
  process.env.API_MAX_INFLIGHT='8';
  // Inject the required metrics collaborator explicitly, like startApp.
  // Its spies verify that the overload path records each rejection.
  let observed=0,rejected=0;
  const metrics={observe(){observed++;},rejectAdmission(){rejected++;}};
  const middleware=boundary({},metrics),responses=[];
  let admitted=0;
  function response(){
   const res=new EventEmitter();res.statusCode=200;res.headers={};
   res.set=(key,value)=>{if(typeof key==='object')Object.assign(res.headers,key);else res.headers[key]=value;return res;};
   res.status=code=>{res.statusCode=code;return res;};res.json=body=>{res.body=body;return res;};
   return res;
  }
  const send=async(path='/api/v1/me')=>{const res=response();await middleware({method:'GET',path},res,()=>{admitted++;});return res;};
  for(let i=0;i<8;i++)responses.push(await send());
  assert.equal(admitted,8);
  const excess=await send();assert.equal(excess.statusCode,503);assert.equal(excess.headers['Retry-After'],'1');
  assert.equal((await send('/api/v1/health')).statusCode,200);assert.equal(admitted,9);
  responses[0].emit('finish');responses[0].emit('close');
  assert.equal((await send()).statusCode,200);
  assert.equal((await send()).statusCode,503);
  assert.equal(admitted,10);
  assert.equal(observed,12);
  assert.equal(rejected,2);
 }finally{if(original===undefined)delete process.env.API_MAX_INFLIGHT;else process.env.API_MAX_INFLIGHT=original;}
});
