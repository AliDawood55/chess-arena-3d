import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {Chess} from 'chess.js';
import {startApp} from '../dist/app.js';
import {calculateElo,matchReward} from '../dist/progression.js';
import {boardCatalog,boardCollection} from '../dist/boards.js';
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
test('trusted ranked fixtures settle Elo exactly once; new currency is held and unverified players receive no rating',async()=>{
  // Isolated legacy untimed fixture; public ranked creation uses timed matchmaking.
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
  assert.equal(p.rewards.xp,0);assert.equal(p.rewards.coins,0);
  assert.equal(q.rewards.xp,0);assert.equal(q.rewards.coins,0);
  assert.equal(p.achievements.find(x=>x.code==='first_ranked_win').unlocked,true);
  const events=await pool.query('SELECT count(*)::int AS n FROM reward_events WHERE game_id=$1',[g.id]);assert.equal(events.rows[0].n,0);
  const leaderboard=await (await request('/leaderboard?limit=50')).json();
  const entry=leaderboard.players.find(x=>x.username===a.username);assert.equal(entry.rating,1216);assert.ok(!('email' in entry));assert.ok(!('id' in entry));
  const denied=await createRanked(a,unverified);
  assert.equal((await request('/games/'+denied.id+'/resign',{method:'POST',session:unverified.cookie,body:{expectedVersion:0}})).status,200);
  assert.equal((await progress(a)).ranked.gamesPlayed,1);
  assert.equal((await progress(unverified)).rewards.xp,0);
});

test('every catalog level has a distinct design and precise unlock threshold',()=>{
 assert.equal(boardCatalog.length,10);
 assert.equal(new Set(boardCatalog.map(b=>b.id)).size,10);
 assert.equal(new Set(boardCatalog.map(b=>b.light+b.dark+b.frame)).size,10);
 for(const board of boardCatalog){
  const threshold=(board.level-1)*100;
  const unlocked=boardCollection(threshold,0,board.level);
  assert.equal(unlocked.level,board.level);assert.equal(unlocked.selectedId,board.id);
  assert.equal(unlocked.boards.filter(b=>b.unlocked).length,board.level);
  if(threshold>0){
   const locked=boardCollection(threshold-1,0,board.level);
   assert.equal(locked.nextUnlock.id,board.id);assert.equal(locked.nextUnlock.xpNeeded,1);
   assert.equal(locked.selectedId,'royal-ivory');
  }
 }
});
test('board collection is account-owned; server refuses locked boards and client-supplied levels',async()=>{
 const a=await player(),b=await player();
 const select=(p,body)=>request('/me/boards',{method:'POST',session:p?.cookie,body});
 const collection=async p=>(await (await request('/me/boards',{session:p.cookie})).json());
 assert.equal((await request('/me/boards')).status,401);
 assert.equal((await select(null,{boardId:'royal-ivory'})).status,401);
 assert.equal((await select(a,{boardId:'emerald-palace'})).status,403);
 assert.equal((await select(a,{boardId:'golden-crown',level:10,xp:10000})).status,400);
 assert.equal((await select(a,{boardId:'not-a-board'})).status,400);
 assert.equal((await collection(a)).boards.filter(x=>x.unlocked).length,1);
 // Isolated database fixture: seed previously trusted ranked XP at exact thresholds.
 const id=randomUUID(),fen=new Chess().fen();
 await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,competition,rated,result,reason,ended_at) VALUES($1,$2,$3,'finished',$4,$4,'ranked',true,'1-0','resign',now())",[id,a.id,b.id,fen]);
 await pool.query('INSERT INTO game_settlements(game_id) VALUES($1)',[id]);
 await pool.query('INSERT INTO reward_events(game_id,user_id,xp,coins) VALUES($1,$2,599,0)',[id,a.id]);
 assert.equal((await select(a,{boardId:'emerald-palace'})).status,403);
 await pool.query('UPDATE reward_events SET xp=600 WHERE game_id=$1 AND user_id=$2',[id,a.id]);
 const emerald=await select(a,{boardId:'emerald-palace'});assert.equal(emerald.status,200);
 assert.equal((await emerald.json()).selectedId,'emerald-palace');
 assert.equal((await select(b,{boardId:'emerald-palace'})).status,403);
 assert.equal((await collection(b)).selectedId,'royal-ivory');
 assert.equal((await select(a,{boardId:'golden-crown'})).status,403);
 await pool.query('UPDATE reward_events SET xp=900 WHERE game_id=$1 AND user_id=$2',[id,a.id]);
 assert.equal((await select(a,{boardId:'golden-crown'})).status,200);
 assert.equal((await collection(a)).selectedId,'golden-crown');
 assert.equal((await progress(a)).rewards.level,10);
 assert.equal((await select(a,{boardId:'sandstone'})).status,200);
 assert.equal((await collection(a)).selectedId,'sandstone');
 const foreign=await fetch(base+'/me/boards',{method:'POST',headers:{Origin:'https://untrusted.example',Cookie:a.cookie,'Content-Type':'application/json'},body:JSON.stringify({boardId:'royal-ivory'})});
 assert.equal(foreign.status,403);
});
async function completeLongGame(a,b){
 // This is a real legal 18-ply checkmate submitted through the normal friend API.
 const moves=['a3','a6','b3','b6','c3','c6','h3','h6','a4','a5','b4','b5','c4','c5','f3','e5','g4','Qh4#'];
 const chess=new Chess();let g=await privateGame(a,b),last;
 for(let i=0;i<moves.length;i++){
  const m=chess.move(moves[i]);
  last={from:m.from,to:m.to,expectedVersion:g.version,clientMoveId:randomUUID(),xp:999999};
  const r=await request('/games/'+g.id+'/moves',{method:'POST',session:(i%2===0?a:b).cookie,body:last});
  assert.equal(r.status,200,await r.clone().text());g=await r.json();
 }
 assert.ok(chess.isCheckmate());assert.equal(g.result,'0-1');
 const retry=await request('/games/'+g.id+'/moves',{method:'POST',session:b.cookie,body:last});
 assert.equal(retry.status,200);
 return g;
}
test('real completed friend games earn capped cosmetic XP without ranked currency or duplicate awards',async()=>{
 const a=await player(),b=await player(),c=await player(),d=await player(),e=await player();
 const first=await completeLongGame(a,b);
 assert.equal((await progress(a)).rewards.cosmeticXp,20);
 assert.equal((await progress(b)).rewards.xp,20);
 assert.equal((await pool.query('SELECT count(*)::int n FROM cosmetic_xp_events WHERE game_id=$1',[first.id])).rows[0].n,2);
 await completeLongGame(b,a); // same opponent, reversed colors
 assert.equal((await progress(a)).rewards.cosmeticXp,20);
 // Parallel matches against different players exercise the shared daily cap.
 await Promise.all([completeLongGame(a,c),completeLongGame(a,d),completeLongGame(a,e)]);
 const p=await progress(a);
 assert.equal(p.rewards.cosmeticXp,60);assert.equal(p.rewards.xp,60);
 assert.equal(p.rewards.coins,0);assert.equal(p.rewards.rankedXp,0);
 assert.equal(p.ranked.rating,1200);assert.equal(p.ranked.gamesPlayed,0);
 for(const other of [c,d,e])assert.equal((await progress(other)).rewards.cosmeticXp,20);
 const unfinished=await privateGame(a,b);
 assert.equal((await request('/games/'+unfinished.id+'/resign',{method:'POST',session:a.cookie,body:{expectedVersion:unfinished.version}})).status,200);
 assert.equal((await progress(a)).rewards.cosmeticXp,60);
});
