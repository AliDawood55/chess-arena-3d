import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {Accounts} from '../dist/accounts.js';
import {Database} from '../dist/database.js';
import {Games} from '../dist/games.js';
import {FairPlay} from '../dist/fair-play.js';
import {MobileSessions} from '../dist/mobile-sessions.js';

test('native and web fair-play reports share private idempotency, quotas and transactional authorization',{timeout:60000},async()=>{
 const previous=process.env.NODE_ENV;process.env.NODE_ENV='test';
 const apps=[],ids=[];
 try{
  apps.push(await startApp(0,'127.0.0.1',{testNativeAuth:true}));
  apps.push(await startApp(0,'127.0.0.1',{testNativeAuth:true}));
  const db=apps[0].get(Database),accounts=apps[0].get(Accounts),games=apps[0].get(Games),fair=apps[0].get(FairPlay),sessions=new MobileSessions(db,accounts);
  const create=async()=>{
   const suffix=randomUUID().slice(0,8),email='native_fair_'+suffix+'@example.test',password='disposable-fair-play-password-123';
   const p=await accounts.register({username:'Fair_'+suffix,email,password},null);ids.push(p.user.id);
   return {id:p.user.id,web:p.token,s:await sessions.login({email,password})};
  };
  const a=await create(),b=await create(),outside=await create();
  const reason={reason:'other_fair_play'};
  const base=i=>'http://127.0.0.1:'+apps[i].getHttpServer().address().port+'/api/v1';
  const request=async(i,id,token,body=reason,headers={})=>{
   const response=await fetch(base(i)+'/mobile/games/'+id+'/report',{method:'POST',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
   assert.equal(response.headers.get('set-cookie'),null);assert.equal(response.headers.get('cache-control'),'no-store');
   return {status:response.status,body:await response.json()};
  };
  const expect=(result,status)=>{assert.equal(result.status,status,JSON.stringify(result.body));if(status===202)assert.deepEqual(result.body,{accepted:true});};
  const newGame=async()=>{
   const created=await games.create(a.id,{});
   return games.redeem(b.id,{token:created.invitation.token});
  };
  const finished=async()=>{const g=await newGame();return games.resign(b.id,g.id,{expectedVersion:g.version});};
  const count=async(id,user)=>Number((await db.pool.query('SELECT count(*) n FROM fair_play_reports WHERE game_id=$1 AND reporter_id=$2',[id,user])).rows[0].n);
  const active=await newGame();
  expect(await request(0,active.id,a.s.accessToken),409);
  expect(await request(0,active.id,outside.s.accessToken),404);
  expect(await request(0,active.id,a.s.refreshToken),401);
  expect(await request(0,active.id,a.s.accessToken,{...reason,subjectId:outside.id}),400);
  expect(await request(0,active.id,a.s.accessToken,reason,{Cookie:'arena_session='+a.web}),403);
  await games.resign(b.id,active.id,{expectedVersion:active.version});
  const old=a.s.accessToken;a.s=await sessions.rotate(a.s.refreshToken);
  // This bypasses HTTP admission to prove that a stale credential rolls
  // back the write inside the service transaction.
  await assert.rejects(fair.report(a.id,active.id,reason,old),e=>e?.getStatus?.()===401);
  assert.equal(await count(active.id,a.id),0);
  expect(await request(1,active.id,old),401);
  const simultaneous=await Promise.all([request(0,active.id,a.s.accessToken),request(1,active.id,b.s.accessToken)]);
  for(const r of simultaneous)expect(r,202);
  expect(await request(1,active.id,a.s.accessToken),202);
  await assert.rejects(fair.report(a.id,active.id,reason,old),e=>e?.getStatus?.()===401);
  assert.equal(await count(active.id,a.id),1);assert.equal(await count(active.id,b.id),1);
  const rows=(await db.pool.query('SELECT reporter_id,subject_id,status FROM fair_play_reports WHERE game_id=$1',[active.id])).rows;
  assert.equal(rows.length,2);
  for(const row of rows){assert.equal(row.subject_id,row.reporter_id===a.id?b.id:a.id);assert.equal(row.status,'pending');}
  assert.equal((await games.get(a.id,active.id)).state,'finished');
  const restrictions=(await db.pool.query('SELECT ranked_restricted_until FROM users WHERE id=ANY($1::uuid[])',[[a.id,b.id]])).rows;
  assert.ok(restrictions.every(row=>row.ranked_restricted_until===null));
  // Four further web/native reports consume the same quota, not a
  // separate mobile budget. The sixth is rejected; duplicate stays safe.
  for(let i=0;i<4;i++){
   const g=await finished();
   if(i===0)assert.deepEqual(await fair.report(a.id,g.id,reason),{accepted:true});
   else expect(await request(i%2,g.id,a.s.accessToken),202);
  }
  const sixth=await finished();
  expect(await request(1,sixth.id,a.s.accessToken),429);
  assert.equal(await count(sixth.id,a.id),0);
  expect(await request(0,active.id,a.s.accessToken),202);
 }finally{
  try{if(apps.length&&ids.length){const pool=apps[0].get(Database).pool;await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}}
  finally{try{await Promise.all(apps.map(app=>app.close()));}finally{if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}}
 }
});
