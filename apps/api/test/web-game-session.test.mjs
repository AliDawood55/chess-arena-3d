import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
import {startApp} from '../dist/app.js';
import {Games} from '../dist/games.js';
import {webSessionCookie} from '../dist/web-session-guard.js';

test('game cookies reject ambiguous or malformed session proof',()=>{
 const token='a'.repeat(64),name='arena_session';
 assert.equal(webSessionCookie('other=x; '+name+'='+token,name),token);
 for(const value of [undefined,name+'=bad',name+'='+token+'; '+name+'='+token]){
  assert.throws(()=>webSessionCookie(value,name),error=>error.getStatus()===401);
 }
});

test('revoking a web session during a blocked move rolls back all game changes',{timeout:45000},async()=>{
 const app=await startApp(0),pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:3});
 const base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1',origin=process.env.APP_ORIGIN||'http://localhost:5173';
 const ids=[];let blocker,movePromise;
 const request=async(path,cookie,body,extra={})=>{
  const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)});
  return {status:r.status,cookie:r.headers.get('set-cookie')?.split(';')[0],body:await r.json()};
 };
 async function player(){
  const suffix=randomUUID().replaceAll('-','').slice(0,12);
  const r=await request('/auth/register',null,{username:'WebGuard_'+suffix,email:'webguard_'+suffix+'@example.test',password:'disposable-web-guard-test-123'});
  assert.equal(r.status,201,JSON.stringify(r.body));assert.ok(r.cookie);ids.push(r.body.id);return {id:r.body.id,cookie:r.cookie};
 }
 try{
  const a=await player(),b=await player();
  const created=await request('/games',a.cookie,{timeControl:'untimed'});assert.equal(created.status,201);
  const id=created.body.game.id,path='/games/'+id;
  const joined=await request('/invitations/redeem',b.cookie,{token:created.body.invitation.token});assert.equal(joined.status,200);
  const before=await request(path,a.cookie);assert.equal(before.status,200);
  assert.equal((await request(path,a.cookie+'; '+a.cookie)).status,401);
  const token=a.cookie.slice(a.cookie.indexOf('=')+1);
  const hash=createHash('sha256').update(token).digest('hex');
  blocker=await pool.connect();await blocker.query('BEGIN');
  const blockerPid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  await blocker.query('SELECT id FROM games WHERE id=$1 FOR UPDATE',[id]);
  const payload={from:'e2',to:'e4',expectedVersion:before.body.version,clientMoveId:randomUUID()};
  movePromise=request(path+'/moves',a.cookie,payload);
  // Prove the HTTP handler has passed authentication and reached a DB lock
  // before revocation, rather than relying on an arbitrary sleep.
  let waiting=false;
  for(let i=0;i<80;i++){
   const {rows}=await pool.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid)) AND query LIKE '%FOR UPDATE OF g%') AS waiting",[blockerPid]);
   if(rows[0].waiting){waiting=true;break;}
   await delay(15);
  }
  assert.equal(waiting,true,'Move reached the blocked game write lock');
  assert.equal((await pool.query('DELETE FROM sessions WHERE token_hash=$1',[hash])).rowCount,1);
  await blocker.query('COMMIT');blocker.release();blocker=undefined;
  const rejected=await movePromise;assert.equal(rejected.status,401);
  const persisted=await request(path,b.cookie);assert.equal(persisted.status,200);
  assert.equal(persisted.body.version,before.body.version);
  assert.equal(persisted.body.fen,before.body.fen);
  assert.equal(persisted.body.moves.length,0);
  assert.equal(Number((await pool.query('SELECT count(*) FROM game_moves WHERE game_id=$1',[id])).rows[0].count),0);
  // A new legitimate login must still be able to play, even after a
  // checked-out replay object was discarded by the failed transaction.
  const fresh=await request('/auth/login',null,{email:(await pool.query('SELECT email FROM users WHERE id=$1',[a.id])).rows[0].email,password:'disposable-web-guard-test-123'});
  assert.equal(fresh.status,200);assert.ok(fresh.cookie);
  const accepted=await request(path+'/moves',fresh.cookie,payload);
  assert.equal(accepted.status,200);assert.equal(accepted.body.moves.length,1);
  assert.equal(accepted.body.moves[0].san,'e4');
 }finally{
  if(blocker){await blocker.query('ROLLBACK').catch(()=>{});blocker.release();}
  await movePromise?.catch(()=>{});
  try{if(ids.length){await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}}
  finally{await pool.end();await app.close();}
 }
});

test('host poll blocked by invitation acceptance returns the new seat and version together',{timeout:15000},async()=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:3,lock_timeout:5000});
 const games=new Games({pool});
 const white=randomUUID(),black=randomUUID();
 const name=id=>'Seat_'+id.slice(0,12).replaceAll('-','');
 let writer,poll;
 try{
  for(const id of [white,black]){
   await pool.query('INSERT INTO users(id,username,username_normalized,email,password_hash) VALUES($1,$2,$3,$4,$5)',
    [id,name(id),name(id).toLowerCase(),name(id)+'@example.test','synthetic-seat-test']);
  }
  const {game}=await games.create(white,{timeControl:'untimed'});
  assert.equal(game.state,'waiting');assert.equal(game.black,null);
  writer=await pool.connect();
  await writer.query('BEGIN');
  // Hold the same uncommitted seat transition as redeem() while the host
  // polls with its last known waiting-room version.
  const updated=await writer.query("UPDATE games SET black_id=$2,state='active',version=version+1 WHERE id=$1 RETURNING pg_backend_pid() AS pid",[game.id,black]);
  poll=games.get(white,game.id,String(game.version));
  let waiting=false;
  for(let i=0;i<100;i++){
   const {rows}=await pool.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))) AS waiting',[updated.rows[0].pid]);
   if(rows[0].waiting){waiting=true;break;}
   await delay(20);
  }
  assert.ok(waiting,'Host read must overlap the pending join');
  await writer.query('COMMIT');writer.release();writer=undefined;
  const first=await poll;
  assert.equal(first.state,'active');
  assert.equal(first.version,game.version+1);
  assert.equal(first.black,name(black));
  const next=await games.get(white,game.id,String(first.version));
  assert.equal(next.unchanged,true);
  assert.equal(next.black,first.black);
 }finally{
  if(writer){await writer.query('ROLLBACK').catch(()=>{});writer.release();}
  await poll?.catch(()=>{});
  try{
   await pool.query('DELETE FROM games WHERE white_id=$1',[white]);
   await pool.query('DELETE FROM users WHERE id IN ($1,$2)',[white,black]);
  }finally{await pool.end();}
 }
});
