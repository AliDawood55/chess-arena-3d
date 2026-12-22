import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {Accounts} from '../dist/accounts.js';
import {Database} from '../dist/database.js';
import {Games} from '../dist/games.js';
import {MobileSessions} from '../dist/mobile-sessions.js';

test('native game test routes reuse authoritative chess and rollback a revoked proof',{timeout:60000},async()=>{
 const previous=process.env.NODE_ENV;process.env.NODE_ENV='test';
 let app;const ids=[];
 try{
  app=await startApp(0,'127.0.0.1',{testNativeAuth:true});
  const accounts=app.get(Accounts),db=app.get(Database),games=app.get(Games),sessions=new MobileSessions(db,accounts);
  const create=async()=>{
   const suffix=randomUUID().slice(0,8),email='native_game_'+suffix+'@example.test',password='disposable-native-game-password-123';
   const p=await accounts.register({username:'Game_'+suffix,email,password},null);ids.push(p.user.id);
   return {p,s:await sessions.login({email,password})};
  };
  const white=await create(),black=await create(),outsider=await create();
  const base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
  const request=(path,token,body,extra={})=>fetch(base+'/mobile'+path,{
   method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,...(body===undefined?{}:{'Content-Type':'application/json'}),...extra},
   ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)
  });
  const result=await request('/games',white.s.accessToken,{});assert.equal(result.status,201);
  const {game,invitation}=await result.json(),path='/games/'+game.id;
  const joined=await request('/invitations/redeem',black.s.accessToken,{token:invitation.token});assert.equal(joined.status,200);
  const active=await joined.json();assert.equal(active.state,'active');
  assert.equal((await request(path,outsider.s.accessToken)).status,404);
  assert.equal((await request(path,white.s.refreshToken)).status,401);
  assert.equal((await request(path,white.s.accessToken,undefined,{Cookie:'arena_session='+white.p.token})).status,403);
  const move={from:'e2',to:'e4',expectedVersion:active.version,clientMoveId:randomUUID()};
  assert.equal((await request(path+'/moves',black.s.accessToken,move)).status,403);
  const rotated=await sessions.rotate(white.s.refreshToken);
  // Bypass HTTP admission to exercise the transaction's final guard itself.
  await assert.rejects(games.move(white.p.user.id,game.id,move,white.s.accessToken),e=>e?.getStatus?.()===401);
  const unchanged=await games.get(white.p.user.id,game.id);assert.equal(unchanged.version,active.version);assert.equal(unchanged.moves.length,0);
  assert.equal((await request(path+'/moves',white.s.accessToken,move)).status,401);
  const legal=await request(path+'/moves',rotated.accessToken,move);assert.equal(legal.status,200);
  const played=await legal.json();assert.equal(played.moves.length,1);assert.equal(played.moves[0].san,'e4');
  const replay=await request(path+'/moves',rotated.accessToken,move);assert.equal(replay.status,200);
  assert.equal((await replay.json()).moves.length,1);
  const resignation=await request(path+'/resign',black.s.accessToken,{expectedVersion:played.version});assert.equal(resignation.status,200);
  assert.equal((await resignation.json()).state,'finished');
  assert.equal((await fetch(base+'/games/'+game.id,{headers:{Cookie:'arena_session='+white.p.token}})).status,200);
 }finally{
  try{if(app&&ids.length){const pool=app.get(Database).pool;await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}}
  finally{try{if(app)await app.close();}finally{if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}}
 }
});
