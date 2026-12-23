import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {Accounts} from '../dist/accounts.js';
import {Database} from '../dist/database.js';
import {Games} from '../dist/games.js';
import {Matchmaking} from '../dist/matchmaking.js';
import {Progression} from '../dist/progression.js';
import {FairPlay} from '../dist/fair-play.js';
import {MobileSessions} from '../dist/mobile-sessions.js';
import {config} from '../dist/config.js';
import {isolatedNativeSchema} from './isolated-native-schema.mjs';

test('native account erasure rolls back on failure, revokes credentials, and preserves opponent history and ratings',{timeout:60000},async()=>{
 const env=['NODE_ENV','ARENA_RANKED_ENABLED','TRUST_LOOPBACK_PROXY','TRUST_PROXY_IP'];
 const previous=Object.fromEntries(env.map(k=>[k,process.env[k]]));
 process.env.NODE_ENV='test';process.env.ARENA_RANKED_ENABLED='1';delete process.env.TRUST_LOOPBACK_PROXY;delete process.env.TRUST_PROXY_IP;
 const apps=[],ids=[];let isolated;
 const hash=v=>createHash('sha256').update(v).digest('hex');
 try{
  isolated=await isolatedNativeSchema();
  apps.push(await startApp(0,'127.0.0.1',{testNativeAuth:true}));
  apps.push(await startApp(0,'127.0.0.1',{testNativeAuth:true}));
  const db=apps[0].get(Database),accounts=apps[0].get(Accounts),games=apps[0].get(Games),queue=apps[0].get(Matchmaking),progress=apps[0].get(Progression),fair=apps[0].get(FairPlay),sessions=new MobileSessions(db,accounts);
  const create=async()=>{
   const suffix=randomUUID().slice(0,8),username='Erase_'+suffix,email='erase_'+suffix+'@example.test',password='disposable-account-erasure-123';
   const p=await accounts.register({username,email,password},null);ids.push(p.user.id);
   return {p,s:await sessions.login({email,password}),username,email,password,id:p.user.id};
  };
  const a=await create(),b=await create(),c=await create(),another=await sessions.login({email:a.email,password:a.password});
  const base=i=>'http://127.0.0.1:'+apps[i].getHttpServer().address().port+'/api/v1';
  const call=async(i,path,token,body,extra={})=>{
   const r=await fetch(base(i)+'/mobile'+path,{method:body===undefined?'GET':'POST',
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...extra},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)});
   assert.equal(r.headers.get('set-cookie'),null);assert.equal(r.headers.get('cache-control'),'no-store');
   const raw=await r.text();return {status:r.status,data:raw?JSON.parse(raw):null};
  };
  const expect=(r,status)=>{assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
  const deletion={currentPassword:a.password,confirm:'DELETE'},path='/auth/delete-account';
  const waiting=await games.create(a.id,{});
  const privateGame=await games.create(a.id,{timeControl:'10+0'});
  const active=await games.redeem(c.id,{token:privateGame.invitation.token});
  const history=await games.create(c.id,{});
  const joined=await games.redeem(a.id,{token:history.invitation.token});
  await games.resign(a.id,joined.id,{expectedVersion:joined.version});
  await fair.report(c.id,joined.id,{reason:'other_fair_play'});
  await db.pool.query("INSERT INTO cosmetic_xp_events(game_id,user_id,opponent_id,xp) VALUES($1,$2,$3,20)",[joined.id,c.id,a.id]);
  await db.pool.query("INSERT INTO cosmetic_xp_events(game_id,user_id,opponent_id,xp) VALUES($1,$2,$3,20)",[joined.id,a.id,c.id]);
  await db.pool.query('UPDATE users SET verified_at=clock_timestamp(),avatar_jpeg=$2 WHERE id=$1',[a.id,'data:image/jpeg;base64,AAAA']);
  await db.pool.query('UPDATE users SET verified_at=clock_timestamp() WHERE id=$1',[b.id]);
  const request={requestId:randomUUID(),timeControl:'5+3',competition:'ranked'};
  assert.equal((await queue.join(a.id,a.s.accessToken,request,true)).state,'waiting');
  const paired=await queue.join(b.id,b.p.token,{...request,requestId:randomUUID()});assert.equal(paired.state,'matched');
  const ranked=await games.get(b.id,paired.gameId);
  await db.pool.query("INSERT INTO account_challenges(user_id,purpose,email,token_hash,expires_at) VALUES($1,'reset_password',$2,$3,clock_timestamp()+interval '5 minutes')",[a.id,a.email,hash(randomUUID())]);
  await db.pool.query("INSERT INTO shop_purchases(user_id,pack_id,price) VALUES($1,'frostborn',60)",[a.id]);
  await db.pool.query("INSERT INTO shop_equipment(user_id,pack_id) VALUES($1,'frostborn')",[a.id]);
  const before=await progress.profile(c.id);
  expect(await call(0,path,a.s.accessToken,deletion,{'X-Forwarded-For':'192.0.2.138'}),403);
  expect(await call(0,path,a.s.accessToken,{...deletion,confirm:'NO'}),400);
  expect(await call(0,path,a.s.accessToken,{...deletion,currentPassword:'incorrect-erasure-password-123'}),401);
  expect(await call(0,path,a.s.refreshToken,deletion),401);
  expect(await call(0,path,a.s.accessToken,deletion,{Cookie:config().cookieName+'='+a.p.token}),403);
  expect(await call(0,path,a.s.accessToken,{...deletion,userId:b.id}),400);
  // A forced failure after finalization must roll back every game and settlement.
  await assert.rejects(accounts.deleteNativeAccount(deletion,a.s.accessToken,a.id,async(client,user)=>{await games.closeForAccountDeletion(client,user);throw Error('injected rollback');}),/injected rollback/);
  assert.equal((await games.get(c.id,active.id)).state,'active');
  assert.equal((await games.get(b.id,paired.gameId)).state,'active');
  assert.equal((await games.get(a.id,waiting.game.id)).state,'waiting');
  assert.equal((await sessions.authenticate(a.s.accessToken)).userId,a.id);
  expect(await call(1,path,a.s.accessToken,deletion),204);
  const row=(await db.pool.query('SELECT * FROM users WHERE id=$1',[a.id])).rows[0];
  assert.ok(row.deleted_at);assert.match(row.username,/^Deleted_[a-f0-9]{16}$/);assert.notEqual(row.username,a.username);
  assert.notEqual(row.email,a.email);assert.equal(row.password_hash,'!deleted!');
  assert.equal(row.avatar_jpeg,null);assert.equal(row.verified_at,null);assert.equal(row.ranked_restricted_until,null);
  for(const table of ['sessions','mobile_sessions','account_challenges','matchmaking_tickets','ratings','rating_events','reward_events','cosmetic_xp_events','user_achievements','fair_play_signals','shop_purchases','shop_equipment']){
   assert.equal(Number((await db.pool.query('SELECT count(*) n FROM '+table+' WHERE user_id=$1',[a.id])).rows[0].n),0,table);
  }
  assert.equal(Number((await db.pool.query('SELECT count(*) n FROM mobile_refresh_tokens WHERE session_id=ANY($1::uuid[])',[[a.s.sessionId,another.sessionId]])).rows[0].n),0);
  assert.equal(Number((await db.pool.query('SELECT count(*) n FROM fair_play_reports WHERE reporter_id=$1 OR subject_id=$1',[a.id])).rows[0].n),0);
  assert.equal((await db.pool.query('SELECT state,result,reason FROM games WHERE id=$1',[waiting.game.id])).rows[0].reason,'cancelled');
  const after=await games.get(c.id,active.id);
  assert.equal(after.state,'finished');assert.equal(after.reason,'resign');assert.equal(after.result,'0-1');assert.equal(after.white,'Deleted player');
  assert.equal((await games.players(c.id,active.id)).white.avatar,null);
  const retained=await games.get(c.id,joined.id);assert.equal(retained.state,'finished');assert.equal(retained.black,'Deleted player');
  assert.equal((await progress.profile(c.id)).rewards.cosmeticXp,before.rewards.cosmeticXp);
  const end=await games.get(b.id,paired.gameId);assert.equal(end.state,'finished');assert.equal(end.reason,'resign');
  assert.equal(end.version,ranked.version+1);assert.equal(end.ratingChange.current,1216);
  assert.equal(Number((await db.pool.query('SELECT count(*) n FROM game_settlements WHERE game_id=$1',[paired.gameId])).rows[0].n),1);
  expect(await call(0,'/me',a.s.accessToken),401);
  expect(await call(1,'/me',another.accessToken),401);
  expect(await call(1,'/auth/refresh',undefined,{refreshToken:another.refreshToken}),401);
  expect(await call(0,path,a.s.accessToken,deletion),401);
  assert.equal((await fetch(base(0)+'/me',{headers:{Cookie:config().cookieName+'='+a.p.token}})).status,401);
  expect(await call(0,'/auth/login',undefined,{email:a.email,password:a.password}),401);
  await assert.rejects(games.create(a.id,{}),e=>e?.getStatus?.()===401);
  await assert.rejects(games.redeem(b.id,{token:waiting.invitation.token}),e=>e?.getStatus?.()===404);
  await assert.rejects(fair.report(c.id,joined.id,{reason:'other_fair_play'}),e=>e?.getStatus?.()===409);
  expect(await call(0,'/auth/register',undefined,{username:row.username,email:row.email,password:a.password}),400);
  const fresh=await accounts.register({username:a.username,email:a.email,password:a.password},null);
  ids.push(fresh.user.id);assert.notEqual(fresh.user.id,a.id);assert.equal((await games.list(fresh.user.id)).length,0);
  assert.equal((await progress.profile(fresh.user.id)).ranked.gamesPlayed,0);
  expect(await call(1,'/me',b.s.accessToken),200);
  const ordinary=await startApp(0);apps.push(ordinary);
  expect(await call(2,path,b.s.accessToken,{currentPassword:b.password,confirm:'DELETE'},{Origin:config().appOrigin}),404);
  assert.equal((await sessions.authenticate(b.s.accessToken)).userId,b.id);
 }finally{
  try{await Promise.all(apps.map(app=>app.close()));}
  finally{try{await isolated?.close();}finally{for(const k of env){if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}}}
 }
});
