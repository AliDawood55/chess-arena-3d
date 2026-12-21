import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {startApp} from '../dist/app.js';
let app,base,pool;
const origin=process.env.APP_ORIGIN||'http://localhost:5173';
const players=[];
const request=(path,{method='GET',body,session,allowedOrigin=origin}={})=>fetch(base+path,{method,headers:{...(method!=='GET'?{Origin:allowedOrigin}:{}),...(body?{'Content-Type':'application/json'}:{}),...(session?{Cookie:session}:{})},...(body?{body:JSON.stringify(body)}:{})});
async function player(){
  const suffix=randomUUID().slice(0,8);
  const response=await request('/auth/register',{method:'POST',body:{username:'Friend_'+suffix,email:'friend_'+suffix+'@example.test',password:'test-only-friend-password-123'}});
  assert.equal(response.status,201);const user=await response.json();const p={id:user.id,cookie:response.headers.get('set-cookie').split(';')[0],name:user.username};players.push(p);return p;
}
before(async()=>{app=await startApp(0);base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';pool=new pg.Pool({connectionString:process.env.DATABASE_URL});});
after(async()=>{if(pool){const ids=players.map(p=>p.id);await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);await pool.end();}if(app)await app.close();});
test('private invitation, membership, turn/version checks, idempotency and persisted result',async()=>{
  const a=await player(),b=await player(),c=await player();
  assert.equal((await request('/games',{method:'POST',body:{}})).status,401);
  const created=await request('/games',{method:'POST',body:{},session:a.cookie});assert.equal(created.status,201);
  const room=await created.json(),id=room.game.id,token=room.invitation.token;
  assert.equal(room.game.state,'waiting');assert.equal(room.game.myColor,'w');assert.equal(room.game.rated,false);
  assert.equal((await request('/games/'+id,{session:c.cookie})).status,404);
  assert.equal((await request('/invitations/redeem',{method:'POST',body:{token},session:a.cookie})).status,409);
  const joined=await request('/invitations/redeem',{method:'POST',body:{token},session:b.cookie});assert.equal(joined.status,200);const start=await joined.json();assert.equal(start.state,'active');assert.equal(start.myColor,'b');assert.equal(start.version,1);
  assert.equal((await request('/invitations/redeem',{method:'POST',body:{token},session:c.cookie})).status,409);
  assert.equal((await request('/invitations/redeem',{method:'POST',body:{token},session:b.cookie})).status,200);
  const path='/games/'+id+'/moves';
  const first={from:'e2',to:'e4',expectedVersion:1,clientMoveId:randomUUID()};
  assert.equal((await request(path,{method:'POST',body:{...first,from:'e7',to:'e5'},session:b.cookie})).status,403);
  assert.equal((await request(path,{method:'POST',body:{...first,to:'e5'},session:a.cookie})).status,400);
  assert.equal((await request(path,{method:'POST',body:first,session:a.cookie,allowedOrigin:'https://untrusted.invalid'})).status,403);
  const move=await request(path,{method:'POST',body:first,session:a.cookie});assert.equal(move.status,200);const after=await move.json();assert.equal(after.version,2);assert.equal(after.moves[0].san,'e4');
  const duplicate=await request(path,{method:'POST',body:first,session:a.cookie});assert.equal(duplicate.status,200);assert.equal((await duplicate.json()).moves.length,1);
  assert.equal((await request(path,{method:'POST',body:{...first,to:'e3'},session:a.cookie})).status,409);
  assert.equal((await request(path,{method:'POST',body:{from:'e7',to:'e5',expectedVersion:1,clientMoveId:randomUUID()},session:b.cookie})).status,409);
  const simultaneous=await Promise.all(['e5','e6'].map(to=>request(path,{method:'POST',body:{from:'e7',to,expectedVersion:2,clientMoveId:randomUUID()},session:b.cookie})));
  assert.deepEqual(simultaneous.map(r=>r.status).sort(),[200,409]);
  const recovered=await (await request('/games/'+id,{session:a.cookie})).json();assert.equal(recovered.version,3);assert.equal(recovered.moves.length,2);
  const list=await (await request('/games',{session:b.cookie})).json();assert.ok(list.some(g=>g.id===id));
  const resign=await request('/games/'+id+'/resign',{method:'POST',body:{expectedVersion:3},session:b.cookie});assert.equal(resign.status,200);const end=await resign.json();assert.equal(end.result,'1-0');assert.equal(end.state,'finished');assert.equal(end.rated,false);
});
test('expired links cannot be redeemed and waiting games can be cancelled',async()=>{
  const a=await player(),b=await player();
  const room=await (await request('/games',{method:'POST',body:{},session:a.cookie})).json();
  await pool.query("UPDATE game_invites SET expires_at=now()-interval '1 second' WHERE game_id=$1",[room.game.id]);
  assert.equal((await request('/invitations/redeem',{method:'POST',body:{token:room.invitation.token},session:b.cookie})).status,409);
  const response=await request('/games/'+room.game.id+'/resign',{method:'POST',body:{expectedVersion:0},session:a.cookie});
  assert.equal(response.status,200);assert.equal((await response.json()).reason,'cancelled');
});

test('one concurrent seat claim succeeds and polling remains member-only',async()=>{
  const [a,b,c]=await Promise.all([player(),player(),player()]);
  const {game,invitation}=await (await request('/games',{method:'POST',session:a.cookie,body:{}})).json();
  const claims=await Promise.all([b,c].map(p=>request('/invitations/redeem',{method:'POST',body:{token:invitation.token},session:p.cookie})));
  assert.deepEqual(claims.map(r=>r.status).sort(),[200,409]);
  const read=p=>fetch(base+'/games/'+game.id,{headers:{Cookie:p.cookie,'X-Game-Version':'1'}});
  const winner=claims[0].ok?b:c;
  assert.equal((await read(winner===b?c:b)).status,404);
  const snapshot=await (await read(winner)).json();
  assert.equal(snapshot.unchanged,true);assert.equal(snapshot.moves,undefined);
  assert.equal((await (await read(a)).json()).opponentPresent,true);
});

test('joining and creating use the same seat budget',async()=>{
  const [a,b]=await Promise.all([player(),player()]);
  const create=session=>request('/games',{method:'POST',session,body:{}});
  for(let i=0;i<5;i++)assert.equal((await create(a.cookie)).status,201);
  const room=await (await create(b.cookie)).json();
  assert.equal((await create(a.cookie)).status,409);
  const response=await request('/invitations/redeem',{method:'POST',session:a.cookie,body:{token:room.invitation.token}});
  assert.equal(response.status,409);
  const game=await (await request('/games/'+room.game.id,{session:b.cookie})).json();
  assert.equal(game.state,'waiting');
});

test('private clock presets are server-owned, start on join and survive retries',async()=>{
  const [a,b,c]=await Promise.all([player(),player(),player()]);
  const create=body=>request('/games',{method:'POST',session:a.cookie,body});
  assert.equal((await create({timeControl:'0+999999'})).status,400);
  assert.equal((await create({timeControl:123})).status,400);
  const blitz=await create({timeControl:'3+0',clockMode:'manual'});
  assert.equal(blitz.status,201);
  assert.equal((await blitz.json()).game.clock.incrementMs,0);
  const response=await create({timeControl:'3+2',whiteMs:999999999,incrementMs:999999});
  assert.equal(response.status,201);
  const {game,invitation}=await response.json(),id=game.id,path='/games/'+id;
  assert.equal(game.timeControl,'3+2');
  assert.deepEqual(game.clock,{whiteMs:180000,blackMs:180000,running:null,initialMs:180000,incrementMs:2000});
  assert.equal((await request(path,{session:c.cookie})).status,404);
  const waiting=await (await request(path,{session:a.cookie})).json();
  assert.deepEqual(waiting.clock,game.clock);
  const joined=await (await request('/invitations/redeem',{method:'POST',session:b.cookie,body:{token:invitation.token}})).json();
  assert.equal(joined.state,'active');assert.equal(joined.clock.running,'w');
  assert.equal(joined.clock.blackMs,180000);
  // Deterministic test of elapsed time; change only the isolated test row.
  await pool.query("UPDATE games SET turn_started_at=clock_timestamp()-interval '20 seconds' WHERE id=$1",[id]);
  const unchanged=await (await fetch(base+path,{headers:{Cookie:a.cookie,'X-Game-Version':String(joined.version)}})).json();
  assert.equal(unchanged.unchanged,true);assert.equal(unchanged.moves,undefined);
  assert.ok(unchanged.clock.whiteMs<=160000&&unchanged.clock.whiteMs>150000);
  const move={from:'e2',to:'e4',expectedVersion:joined.version,clientMoveId:randomUUID(),whiteMs:999999999,incrementMs:999999};
  const played=await request(path+'/moves',{method:'POST',session:a.cookie,body:move});
  assert.equal(played.status,200);const next=await played.json();
  assert.equal(next.clock.running,'b');assert.ok(next.clock.whiteMs<=162000&&next.clock.whiteMs>152000);
  const retry=await request(path+'/moves',{method:'POST',session:a.cookie,body:move});
  assert.equal(retry.status,200);const same=await retry.json();
  assert.equal(same.clock.whiteMs,next.clock.whiteMs);assert.equal(same.moves.length,1);
  assert.ok(same.clock.blackMs<=next.clock.blackMs);
  // A late move and a simultaneous poll cannot overwrite the timeout.
  await pool.query("UPDATE games SET black_ms=1000,turn_started_at=clock_timestamp()-interval '2 seconds' WHERE id=$1",[id]);
  const late={from:'e7',to:'e5',expectedVersion:next.version,clientMoveId:randomUUID()};
  const [poll,lateMove]=await Promise.all([request(path,{session:a.cookie}),request(path+'/moves',{method:'POST',session:b.cookie,body:late})]);
  assert.equal(poll.status,200);assert.ok([200,409].includes(lateMove.status));
  const end=await (await request(path,{session:b.cookie})).json();
  assert.equal(end.state,'finished');assert.equal(end.reason,'timeout');assert.equal(end.result,'1-0');
  assert.equal(end.version,next.version+1);assert.equal(end.moves.length,1);
  assert.equal(end.clock.blackMs,0);assert.equal(end.clock.running,null);
  assert.deepEqual((await (await request(path,{session:a.cookie})).json()).clock,end.clock);
  assert.equal((await pool.query('SELECT count(*)::int n FROM cosmetic_xp_events WHERE game_id=$1',[id])).rows[0].n,0);
  assert.equal((await pool.query('SELECT count(*)::int n FROM reward_events WHERE game_id=$1',[id])).rows[0].n,0);
});
test('bare-king timeout is a casual draw, and cancellation does not start a clock',async()=>{
 const [a,b]=await Promise.all([player(),player()]);
 const id=randomUUID(),fen='4k3/8/8/8/8/8/6R1/4K3 w - - 0 1';
 await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,clock_preset,white_ms,black_ms,turn_started_at) VALUES($1,$2,$3,'active',$4,$4,'5+3',1,300000,clock_timestamp()-interval '2 seconds')",[id,a.id,b.id,fen]);
 const end=await (await request('/games/'+id,{session:a.cookie})).json();
 assert.equal(end.result,'1/2-1/2');assert.equal(end.reason,'timeout');
 const {game}=await (await request('/games',{method:'POST',session:a.cookie,body:{timeControl:'15+10'}})).json();
 const cancelled=await (await request('/games/'+game.id+'/resign',{method:'POST',session:a.cookie,body:{expectedVersion:0}})).json();
 assert.equal(cancelled.state,'finished');assert.equal(cancelled.reason,'cancelled');assert.equal(cancelled.clock.whiteMs,900000);assert.equal(cancelled.clock.running,null);
});

test('manual clocks keep the mover running, enforce membership and hand off once',async()=>{
 const [a,b,c]=await Promise.all([player(),player(),player()]);
 const create=body=>request('/games',{method:'POST',session:a.cookie,body});
 assert.equal((await create({timeControl:'untimed',clockMode:'manual'})).status,400);
 assert.equal((await create({timeControl:'5+0',clockMode:'client'})).status,400);
 const response=await create({timeControl:'5+3',clockMode:'manual'});
 assert.equal(response.status,201);
 const {game,invitation}=await response.json(),id=game.id,path='/games/'+id;
 const press=(p,expectedVersion,extra={})=>request(path+'/clock/press',{method:'POST',session:p?.cookie,body:{expectedVersion,...extra}});
 const move=(p,from,to,expectedVersion,clientMoveId=randomUUID())=>request(path+'/moves',{method:'POST',session:p.cookie,body:{from,to,expectedVersion,clientMoveId}});
 const read=async p=>(await (await request(path,{session:p.cookie})).json());
 assert.equal(game.clockMode,'manual');assert.equal(game.awaitingClockPress,false);assert.equal(game.clock.running,null);
 assert.equal((await press(a,0)).status,409);
 const join=await request('/invitations/redeem',{method:'POST',session:b.cookie,body:{token:invitation.token}});
 assert.equal(join.status,200);const initial=await join.json();
 assert.equal(initial.clock.running,'w');assert.equal(initial.version,1);
 assert.equal((await press(a,1)).status,409);
 await pool.query("UPDATE games SET turn_started_at=clock_timestamp()-interval '20 seconds' WHERE id=$1",[id]);
 const moveId=randomUUID(),played=await move(a,'e2','e4',1,moveId);
 assert.equal(played.status,200);const pending=await played.json();
 assert.equal(pending.version,2);assert.equal(pending.awaitingClockPress,true);assert.equal(pending.clock.running,'w');
 assert.ok(pending.clock.whiteMs<=280000&&pending.clock.whiteMs>270000);assert.equal(pending.clock.blackMs,300000);
 assert.equal(pending.fen.split(' ')[1],'b');
 assert.equal((await press(null,2)).status,401);
 assert.equal((await press(c,2)).status,404);
 assert.equal((await press(b,2)).status,403);
 assert.equal((await press(a,2,{whiteMs:999999})).status,400);
 assert.equal((await move(b,'e7','e5',2)).status,409);
 assert.equal((await move(a,'e4','e5',2)).status,409);
 const retry=await (await move(a,'e2','e4',1,moveId)).json();
 assert.equal(retry.version,2);assert.equal(retry.moves.length,1);
 // Both sides see the pending state after a fresh read, including on reconnect.
 assert.equal((await read(b)).awaitingClockPress,true);
 await pool.query("UPDATE games SET turn_started_at=clock_timestamp()-interval '10 seconds' WHERE id=$1",[id]);
 const presses=await Promise.all([press(a,2),press(a,2)]);
 assert.deepEqual(presses.map(r=>r.status).sort(),[200,409]);
 const switched=await read(b);
 assert.equal(switched.version,3);assert.equal(switched.moves.length,1);assert.equal(switched.awaitingClockPress,false);
 assert.equal(switched.clock.running,'b');assert.ok(switched.clock.whiteMs<=273000&&switched.clock.whiteMs>260000);
 assert.equal((await press(b,3)).status,409);
 const second=await (await move(b,'e7','e5',3)).json();
 assert.equal(second.version,4);assert.equal(second.clock.running,'b');assert.equal(second.awaitingClockPress,true);
 // A player who moved but did not press in time loses, despite FEN naming the opponent.
 await pool.query("UPDATE games SET black_ms=1,turn_started_at=clock_timestamp()-interval '2 seconds' WHERE id=$1",[id]);
 const [poll,late]=await Promise.all([request(path,{session:a.cookie}),press(b,4)]);
 assert.equal(poll.status,200);assert.equal(late.status,200);
 const end=await read(a);assert.equal(end.state,'finished');assert.equal(end.reason,'timeout');assert.equal(end.result,'1-0');
 assert.equal(end.version,5);assert.equal(end.clock.blackMs,0);assert.equal(end.clock.running,null);assert.equal(end.awaitingClockPress,false);assert.equal(end.moves.length,2);
 assert.equal((await pool.query('SELECT count(*)::int n FROM cosmetic_xp_events WHERE game_id=$1',[id])).rows[0].n,0);
});
test('manual fixed-time game ends on checkmate without requiring a final press',async()=>{
 const a=await player(),b=await player();
 const created=await request('/games',{method:'POST',session:a.cookie,body:{timeControl:'10+0',clockMode:'manual'}});
 assert.equal(created.status,201);const {game,invitation}=await created.json(),path='/games/'+game.id;
 assert.equal(game.clock.initialMs,600000);assert.equal(game.clock.incrementMs,0);
 let state=await (await request('/invitations/redeem',{method:'POST',session:b.cookie,body:{token:invitation.token}})).json();
 const moves=[['f2','f3'],['e7','e5'],['g2','g4'],['d8','h4']];
 for(let i=0;i<moves.length;i++){
  const p=i%2?b:a,[from,to]=moves[i];
  const r=await request(path+'/moves',{method:'POST',session:p.cookie,body:{from,to,expectedVersion:state.version,clientMoveId:randomUUID()}});
  assert.equal(r.status,200);state=await r.json();
  if(i===moves.length-1)break;
  assert.equal(state.awaitingClockPress,true);
  const pressed=await request(path+'/clock/press',{method:'POST',session:p.cookie,body:{expectedVersion:state.version}});
  assert.equal(pressed.status,200);state=await pressed.json();
 }
 assert.equal(state.reason,'checkmate');assert.equal(state.result,'0-1');assert.equal(state.awaitingClockPress,false);assert.equal(state.clock.running,null);
});
