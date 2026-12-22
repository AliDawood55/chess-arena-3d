import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {Accounts} from '../dist/accounts.js';
import {Database} from '../dist/database.js';
import {Games} from '../dist/games.js';
import {MobileSessions,withNativeSession} from '../dist/mobile-sessions.js';
import {Progression} from '../dist/progression.js';
import {config} from '../dist/config.js';

test('native lobby and account routes share web state, preserve authorization and record presence transactionally',{timeout:60000},async()=>{
 const old=process.env.NODE_ENV;process.env.NODE_ENV='test';
 let app;const ids=[];
 try{
  app=await startApp(0,'127.0.0.1',{testNativeAuth:true});
  const db=app.get(Database),accounts=app.get(Accounts),games=app.get(Games),sessions=new MobileSessions(db,accounts),progress=app.get(Progression);
  const create=async()=>{
   const suffix=randomUUID().slice(0,8),email='native_lobby_'+suffix+'@example.test',password='disposable-native-lobby-password-123';
   const p=await accounts.register({username:'Lobby_'+suffix,email,password},null);ids.push(p.user.id);
   return {p,s:await sessions.login({email,password})};
  };
  const a=await create(),b=await create(),c=await create();
  const base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
  const call=async(who,path,body,headers={})=>{
   const response=await fetch(base+'/mobile'+path,{method:body===undefined?'GET':'POST',
    headers:{Authorization:'Bearer '+who.s.accessToken,...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)});
   const raw=await response.text();return {status:response.status,data:raw?JSON.parse(raw):null};
  };
  const ok=r=>{assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
  const me=ok(await call(a,'/me'));assert.deepEqual(me,a.p.user);
  assert.deepEqual(ok(await call(a,'/me/progression')),await progress.profile(a.p.user.id));
  assert.equal(ok(await call(a,'/me/boards')).selectedId,'royal-ivory');
  assert.equal((await call(a,'/me/boards',{boardId:'sandstone'})).status,403);
  assert.equal(ok(await call(a,'/me/boards',{boardId:'royal-ivory'})).selectedId,'royal-ivory');
  assert.equal((await call(a,'/me/avatar',{avatar:'https://example.test/photo.jpg'})).status,400);
  assert.equal(ok(await call(a,'/me/avatar',{avatar:null})).avatar,null);
  assert.equal(ok(await call(a,'/leaderboard?limit=1&offset=0')).limit,1);
  for(const path of ['/leaderboard?limit=1&limit=2','/leaderboard?limit=51','/leaderboard?token=fake'])assert.equal((await call(a,path)).status,400);
  assert.equal((await call(a,'/me',undefined,{Cookie:config().cookieName+'='+a.p.token})).status,403);
  const created=await call(a,'/games',{});assert.equal(created.status,201);
  const {game,invitation}=created.data,path='/games/'+game.id;
  assert.equal(ok(await call(a,'/games/open'))[0].id,game.id);
  assert.equal(ok(await call(c,'/games')).length,0);
  assert.equal((await call(c,path+'/players')).status,404);
  assert.equal(ok(await call(b,'/invitations/preview',{token:invitation.token})).username,a.p.user.username);
  assert.equal(ok(await call(b,'/invitations/redeem',{token:invitation.token})).state,'active');
  assert.equal(ok(await call(a,path+'/players')).black.username,b.p.user.username);
  assert.equal(ok(await call(a,path)).opponentPresent,null);
  assert.equal(ok(await call(b,path)).opponentPresent,true);
  assert.equal(ok(await call(a,path)).opponentPresent,true);
  const count=async()=>Number((await db.pool.query('SELECT count(*) n FROM game_presence WHERE game_id=$1',[game.id])).rows[0].n);
  assert.equal(await count(),2);
  await db.pool.query("UPDATE game_presence SET last_seen_at=clock_timestamp()-interval '1 minute' WHERE game_id=$1 AND color='w'",[game.id]);
  const before=(await db.pool.query("SELECT last_seen_at FROM game_presence WHERE game_id=$1 AND color='w'",[game.id])).rows[0].last_seen_at;
  const oldAccess=a.s.accessToken;
  a.s=await sessions.rotate(a.s.refreshToken);
  await assert.rejects(games.get(a.p.user.id,game.id,undefined,oldAccess),e=>e?.getStatus?.()===401);
  assert.equal((await db.pool.query("SELECT last_seen_at FROM game_presence WHERE game_id=$1 AND color='w'",[game.id])).rows[0].last_seen_at.getTime(),before.getTime());
  await assert.rejects(withNativeSession(db,a.p.user.id,oldAccess,client=>progress.selectBoard(a.p.user.id,{boardId:'royal-ivory'},client)),e=>e?.getStatus?.()===401);
  const logout=await call(a,'/auth/logout-all',{});assert.equal(logout.status,204);
  assert.equal((await call(a,'/me')).status,401);
  assert.equal((await fetch(base+'/me',{headers:{Cookie:config().cookieName+'='+a.p.token}})).status,401);
  assert.equal((await call(b,'/me')).status,200);
 }finally{
  try{if(app&&ids.length){const pool=app.get(Database).pool;await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}}
  finally{try{if(app)await app.close();}finally{if(old===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=old;}}
 }
});
