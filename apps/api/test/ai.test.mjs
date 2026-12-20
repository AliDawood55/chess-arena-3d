import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {Chess} from 'chess.js';
import {startApp} from '../dist/app.js';
let app,base,pool,cookie,userId;
const origin=process.env.APP_ORIGIN||'http://localhost:5173',configured=!!process.env.STOCKFISH_PATH;
const post=(path,body,session=cookie,source=origin)=>fetch(base+path,{method:'POST',headers:{Origin:source,'Content-Type':'application/json',...(session?{Cookie:session}:{})},body:JSON.stringify(body)});
before(async()=>{
  app=await startApp(0);base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
  pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
  const suffix=randomUUID().slice(0,8);
  const res=await post('/auth/register',{username:'Engine_'+suffix,email:'engine_'+suffix+'@example.test',password:'test-only-engine-password-123'},null);
  assert.equal(res.status,201);cookie=res.headers.get('set-cookie').split(';')[0];userId=(await res.json()).id;
});
after(async()=>{if(pool){if(userId)await pool.query('DELETE FROM users WHERE id=$1',[userId]);await pool.end();}if(app)await app.close();});
test('AI endpoint requires authentication and exact Origin',async()=>{
  assert.equal((await post('/ai/move',{moves:[],difficulty:'hard'},null)).status,401);
  assert.equal((await post('/ai/move',{moves:[],difficulty:'hard'},cookie,'https://other.invalid')).status,403);
  const status=await (await fetch(base+'/ai/status')).json();
  assert.equal(status.stockfishConfigured,configured);assert.equal(status.localBot,true);
});
test('configured Stockfish returns a legal move; absent engine fails closed',async()=>{
  const response=await post('/ai/move',{moves:['e2e4'],difficulty:'hard'});
  if(!configured){assert.equal(response.status,503);return;}
  assert.equal(response.status,200);const result=await response.json();
  assert.equal(result.engine,'stockfish');const chess=new Chess();chess.move('e4');
  assert.ok(chess.move(result.move));
  assert.equal((await post('/ai/move',{moves:['e2e5'],difficulty:'hard'})).status,400);
  assert.equal((await post('/ai/move',{moves:['e2e4\nquit'],difficulty:'hard'})).status,400);
  assert.equal((await post('/ai/move',{moves:[],difficulty:'__proto__'})).status,400);
});
