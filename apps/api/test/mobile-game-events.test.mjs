import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {Accounts} from '../dist/accounts.js';
import {Database} from '../dist/database.js';
import {Games} from '../dist/games.js';
import {MobileSessions} from '../dist/mobile-sessions.js';

test('test-only native SSE requires current bearer and membership; rotation closes stream',{timeout:45000},async()=>{
 const old=process.env.NODE_ENV;process.env.NODE_ENV='test';
 let app;const ids=[],abort=new AbortController();
 try{
  app=await startApp(0,'127.0.0.1',{testNativeAuth:true});
  const db=app.get(Database),accounts=app.get(Accounts),games=app.get(Games),sessions=new MobileSessions(db,accounts);
  const create=async()=>{
   const suffix=randomUUID().slice(0,8),email='sse_'+suffix+'@example.test',password='disposable-sse-password-123';
   const p=await accounts.register({username:'Sse_'+suffix,email,password},null);ids.push(p.user.id);
   return {p,s:await sessions.login({email,password})};
  };
  const owner=await create(),other=await create();
  const {game}=await games.create(owner.p.user.id,{});
  const base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
  const url=base+'/mobile/games/'+game.id+'/events';
  const headers=token=>({Accept:'text/event-stream',Authorization:'Bearer '+token});
  const request=(token,extra={})=>fetch(url,{headers:{...headers(token),...extra},signal:AbortSignal.timeout(12000)});
  assert.equal((await request(owner.p.token)).status,401);
  assert.equal((await request(owner.s.refreshToken)).status,401);
  assert.equal((await request(other.s.accessToken)).status,404);
  assert.equal((await request(owner.s.accessToken,{Cookie:'arena_session='+owner.p.token})).status,403);
  const response=await fetch(url,{headers:headers(owner.s.accessToken),signal:abort.signal});
  assert.equal(response.status,200);
  const reader=response.body.getReader();
  const first=await reader.read();assert.match(new TextDecoder().decode(first.value),/event: ready/);
  await sessions.rotate(owner.s.refreshToken);
  const deadline=setTimeout(()=>abort.abort(),12000);
  try{let done=false;while(!done){const chunk=await reader.read();done=chunk.done;assert.ok(done,'revoked stream must not emit more frames');}}
  finally{clearTimeout(deadline);await reader.cancel().catch(()=>{});}
 }finally{
  abort.abort();
  try{if(app&&ids.length){const pool=app.get(Database).pool;await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}}
  finally{try{if(app)await app.close();}finally{if(old===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=old;}}
 }
});
