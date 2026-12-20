import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {Chess} from 'chess.js';
import {startApp} from '../dist/app.js';
import {calculateElo,matchReward} from '../dist/progression.js';
let app,base,pool;
const origin=process.env.APP_ORIGIN||'http://localhost:5173',players=[];
const request=(path,{method='GET',body,session}={})=>fetch(base+path,{method,headers:{...(method!=='GET'?{Origin:origin}:{}),...(body?{'Content-Type':'application/json'}:{}),...(session?{Cookie:session}:{})},...(body?{body:JSON.stringify(body)}:{})});
async function player(verified=false){
  const suffix=randomUUID().slice(0,8);
  const response=await request('/auth/register',{method:'POST',body:{username:'Progress_'+suffix,email:'progress_'+suffix+'@example.test',password:'test-only-progression-pass-123'}});
  assert.equal(response.status,201);const user=await response.json();const p={id:user.id,cookie:response.headers.get('set-cookie').split(';')[0],username:user.username};players.push(p);
  if(verified)await pool.query('UPDATE users SET verified_at=now() WHERE id=$1',[p.id]);return p;
}
async function progress(p){const response=await request('/me/progression',{session:p.cookie});assert.equal(response.status,200);return response.json();}
async function privateGame(a,b){
  const r=await request('/games',{method:'POST',session:a.cookie,body:{rated:true,competition:'ranked',xp:9000}});assert.equal(r.status,201);
  const created=await r.json();assert.equal(created.game.rated,false);
  const joined=await request('/invitations/redeem',{method:'POST',session:b.cookie,body:{token:created.invitation.token}});assert.equal(joined.status,200);return joined.json();
}
async function foolsMate(a,b,g){
  let last;
  for(const [p,from,to] of [[a,'f2','f3'],[b,'e7','e5'],[a,'g2','g4'],[b,'d8','h4']]){
    last={from,to,expectedVersion:g.version,clientMoveId:randomUUID(),xp:999999};
    const response=await request('/games/'+g.id+'/moves',{method:'POST',session:p.cookie,body:last});assert.equal(response.status,200);g=await response.json();
  }
  assert.equal(g.result,'0-1');
  const duplicate=await request('/games/'+g.id+'/moves',{method:'POST',session:b.cookie,body:last});assert.equal(duplicate.status,200);
  return g;
}
before(async()=>{app=await startApp(0);base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';pool=new pg.Pool({connectionString:process.env.DATABASE_URL});});
after(async()=>{if(pool){const ids=players.map(p=>p.id);await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);await pool.end();}if(app)await app.close();});
test('Elo and reward math are deterministic',()=>{
  assert.deepEqual(calculateElo(1200,1200,1),{white:1216,black:1184});
  assert.deepEqual(calculateElo(1200,1200,0.5),{white:1200,black:1200});
  assert.ok(calculateElo(1600,1200,0).white<1584);
  assert.deepEqual(matchReward(1),{xp:30,coins:10});
});
test('casual games produce real W/L stats and one-time badges, not rating or currency',async()=>{
  const a=await player(),b=await player();
  assert.equal((await request('/me/progression')).status,401);
  await foolsMate(a,b,await privateGame(a,b));
  await foolsMate(a,b,await privateGame(a,b));
  const p=await progress(b),q=await progress(a);
  assert.deepEqual(p.casual,{played:2,wins:2,losses:0,draws:0});
  assert.deepEqual(q.casual,{played:2,wins:0,losses:2,draws:0});
  assert.equal(p.rewards.xp,0);assert.equal(p.rewards.coins,0);assert.equal(p.ranked.rating,1200);assert.equal(p.ranked.gamesPlayed,0);
  assert.equal(p.achievements.filter(x=>x.unlocked).length,2);
  assert.equal(q.achievements.filter(x=>x.unlocked).length,1);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM user_achievements WHERE user_id=$1',[b.id])).rows[0].n,2);
  const leaderboard=await (await request('/leaderboard?limit=50')).json();assert.ok(!leaderboard.players.some(x=>x.username===b.username));
  assert.equal((await request('/leaderboard?limit=999')).status,400);
});
test('trusted ranked fixtures settle exactly once; unverified players receive no rating or XP',async()=>{
  // Direct DB insert models a future trusted matchmaker; no public endpoint can create these rows.
  const a=await player(true),b=await player(true),unverified=await player();
  const createRanked=async(white,black)=>{
    const id=randomUUID(),fen=new Chess().fen();
    await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,competition,rated) VALUES($1,$2,$3,'active',$4,$4,'ranked',true)",[id,white.id,black.id,fen]);
    return {id,version:0};
  };
  const g=await createRanked(a,b);
  const resign=()=>request('/games/'+g.id+'/resign',{method:'POST',session:b.cookie,body:{expectedVersion:0}});
  const responses=await Promise.all([resign(),resign()]);assert.deepEqual(responses.map(x=>x.status),[200,200]);
  const p=await progress(a),q=await progress(b);
  assert.equal(p.ranked.rating,1216);assert.equal(q.ranked.rating,1184);
  assert.equal(p.ranked.gamesPlayed,1);assert.equal(q.ranked.gamesPlayed,1);
  assert.equal(p.rewards.xp,30);assert.equal(p.rewards.coins,10);
  assert.equal(q.rewards.xp,10);assert.equal(q.rewards.coins,3);
  assert.equal(p.achievements.find(x=>x.code==='first_ranked_win').unlocked,true);
  const events=await pool.query('SELECT count(*)::int AS n FROM reward_events WHERE game_id=$1',[g.id]);assert.equal(events.rows[0].n,2);
  const leaderboard=await (await request('/leaderboard?limit=50')).json();
  const entry=leaderboard.players.find(x=>x.username===a.username);assert.equal(entry.rating,1216);assert.ok(!('email' in entry));assert.ok(!('id' in entry));
  const denied=await createRanked(a,unverified);
  assert.equal((await request('/games/'+denied.id+'/resign',{method:'POST',session:unverified.cookie,body:{expectedVersion:0}})).status,200);
  assert.equal((await progress(a)).ranked.gamesPlayed,1);
  assert.equal((await progress(unverified)).rewards.xp,0);
});
