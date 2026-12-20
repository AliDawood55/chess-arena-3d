import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {Database} from '../dist/database.js';
import {consume} from '../dist/http.js';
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
