import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {Database} from '../dist/database.js';
import {Accounts} from '../dist/accounts.js';
import {MobileSessions} from '../dist/mobile-sessions.js';
import {config} from '../dist/config.js';

test('native and web queue share matchmaking, preserve rotated families, reject revoked searches and enforce ranked eligibility',{timeout:60000},async()=>{
 const previous=process.env.NODE_ENV,ranked=process.env.ARENA_RANKED_ENABLED;
 process.env.NODE_ENV='test';process.env.ARENA_RANKED_ENABLED='1';
 const apps=[],ids=[];
 try{
  apps.push(await startApp(0,'127.0.0.1',{testNativeAuth:true}));
  apps.push(await startApp(0,'127.0.0.1',{testNativeAuth:true}));
  const db=apps[0].get(Database),accounts=apps[0].get(Accounts),sessions=new MobileSessions(db,accounts);
  const player=async()=>{
   const suffix=randomUUID().slice(0,8),email='native_queue_'+suffix+'@example.test',password='disposable-native-queue-password-123';
   const p=await accounts.register({username:'Queue_'+suffix,email,password},null);ids.push(p.user.id);
   return {id:p.user.id,cookie:config().cookieName+'='+p.token,session:await sessions.login({email,password}),email,password};
  };
  const request=async(i,p,path,body,native=true,headers={})=>{
   const base='http://127.0.0.1:'+apps[i].getHttpServer().address().port+'/api/v1';
   const response=await fetch(base+(native?'/mobile':'')+'/matchmaking/'+path,{method:body===undefined?'GET':'POST',
    headers:{...(native?{Authorization:'Bearer '+p.session.accessToken}:{Cookie:p.cookie}),...(body===undefined?{}:{'Content-Type':'application/json',...(!native?{Origin:config().appOrigin}:{})}),...headers},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)});
   const raw=await response.text();return {status:response.status,data:raw?JSON.parse(raw):null};
  };
  const state=(r,s)=>{assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.state,s);return r.data;};
  const a=await player(),b=await player();
  const qa={requestId:randomUUID(),timeControl:'3+2',competition:'casual'};
  const qb={requestId:randomUUID(),timeControl:'3+2',competition:'casual'};
  state(await request(0,a,'join',qa),'waiting');
  const oldAccess=a.session.accessToken;
  a.session=await sessions.rotate(a.session.refreshToken);
  assert.equal((await request(0,{session:{accessToken:oldAccess}},qa.requestId)).status,401);
  state(await request(1,a,'join',qa),'waiting');
  const matched=state(await request(1,b,'join',qb,false),'matched');
  assert.equal(state(await request(0,a,qa.requestId),'matched').gameId,matched.gameId);
  assert.equal((await request(0,a,qa.requestId,undefined,true,{Cookie:a.cookie})).status,403);
  const c=await player(),d=await player();
  const qc={requestId:randomUUID(),timeControl:'15+10',competition:'casual'};
  const qd={requestId:randomUUID(),timeControl:'15+10',competition:'casual'};
  state(await request(0,c,'join',qc),'waiting');
  await sessions.revoke(c.session.refreshToken);
  assert.equal((await request(1,c,qc.requestId)).status,401);
  state(await request(1,d,'join',qd,false),'waiting');
  c.session=await sessions.login({email:c.email,password:c.password});
  state(await request(0,c,qc.requestId),'cancelled');
  state(await request(0,d,'cancel',{requestId:qd.requestId},false),'cancelled');
  const e=await player(),f=await player();
  const qe={requestId:randomUUID(),timeControl:'10+5',competition:'ranked'},qf={requestId:randomUUID(),timeControl:'10+5',competition:'ranked'};
  assert.equal((await request(0,e,'join',qe)).status,403);
  await db.pool.query('UPDATE users SET verified_at=clock_timestamp() WHERE id=ANY($1::uuid[])',[[e.id,f.id]]);
  state(await request(0,e,'join',qe),'waiting');
  const rated=state(await request(1,f,'join',qf,false),'matched');
  const row=(await db.pool.query('SELECT rated,competition FROM games WHERE id=$1',[rated.gameId])).rows[0];
  assert.deepEqual(row,{rated:true,competition:'ranked'});
 }finally{
  try{if(apps.length&&ids.length){const pool=apps[0].get(Database).pool;await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}}
  finally{try{await Promise.all(apps.map(app=>app.close()));}finally{if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;if(ranked===undefined)delete process.env.ARENA_RANKED_ENABLED;else process.env.ARENA_RANKED_ENABLED=ranked;}}
 }
});
