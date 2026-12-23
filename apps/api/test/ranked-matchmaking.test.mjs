import test,{before,after,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {startApp} from '../dist/app.js';
import {calculateElo} from '../dist/progression.js';
import {applyReview,inspectReport} from '../dist/fair-play-review.js';
const origin=process.env.APP_ORIGIN||'http://localhost:5173';
const old=process.env.ARENA_RANKED_ENABLED,oldNode=process.env.NODE_ENV;
const apps=[],bases=[],ids=[];
let pool;
async function request(i,path,{p,body,originHeader=origin}={}){
 const r=await fetch(bases[i]+path,{method:body===undefined?'GET':'POST',
  headers:{...(p?{Cookie:p.cookie}:{}),...(body===undefined?{}:{Origin:originHeader,'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)});
 assert.equal(r.headers.get('cache-control'),'no-store');
 const raw=await r.text();return {status:r.status,data:raw?JSON.parse(raw):null,cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
async function player(i=0,{verified=true,rating=1200}={}){
 const suffix=randomUUID().slice(0,8),credentials={username:'Rated_'+suffix,email:'rated_'+suffix+'@example.test',password:'disposable-ranked-password-123'};
 const r=await request(i,'/auth/register',{body:credentials});
 assert.equal(r.status,201);assert.ok(r.cookie);
 const p={id:r.data.id,cookie:r.cookie,...credentials};ids.push(p.id);
 // Only isolated test fixtures bypass delivery. The real verification API
 // is covered by account-challenges.test; no production route sets verified_at.
 if(verified)await pool.query('UPDATE users SET verified_at=clock_timestamp() WHERE id=$1',[p.id]);
 if(rating!==1200)await pool.query('INSERT INTO ratings(user_id,rating) VALUES($1,$2)',[p.id,rating]);
 return p;
}
const join=(i,p,id,competition='ranked',timeControl='5+3')=>request(i,'/matchmaking/join',{p,body:{requestId:id,timeControl,competition}});
const status=(i,p,id)=>request(i,'/matchmaking/'+id,{p});
const cancel=(i,p,id)=>request(i,'/matchmaking/cancel',{p,body:{requestId:id}});
const snapshot=(i,p,id)=>request(i,'/games/'+id,{p});
function expectState(r,state){assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.state,state);return r.data;}
async function pair(a,b,timeControl='5+3'){
 const ta=randomUUID(),tb=randomUUID();
 expectState(await join(0,a,ta,'ranked',timeControl),'waiting');
 const matched=expectState(await join(1,b,tb,'ranked',timeControl),'matched');
 assert.equal(expectState(await status(0,a,ta),'matched').gameId,matched.gameId);
 return matched.gameId;
}
async function sides(a,b,id){
 const ga=expectState(await snapshot(0,a,id),'active'),gb=expectState(await snapshot(1,b,id),'active');
 assert.equal(ga.rated,true);assert.equal(ga.competition,'ranked');
 assert.notEqual(ga.myColor,gb.myColor);assert.ok(ga.clock);
 return {white:ga.myColor==='w'?a:b,black:ga.myColor==='w'?b:a,game:ga};
}
async function events(id){
 return (await pool.query('SELECT user_id,previous_rating,new_rating FROM rating_events WHERE game_id=$1 ORDER BY user_id',[id])).rows;
}
async function move(i,p,id,from,to,version,clientMoveId=randomUUID()){
 return request(i,'/games/'+id+'/moves',{p,body:{from,to,expectedVersion:version,clientMoveId}});
}
before(async()=>{
 process.env.ARENA_RANKED_ENABLED='1';process.env.NODE_ENV='test';
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:4});
 for(let i=0;i<2;i++){const app=await startApp(0);apps.push(app);bases.push('http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1');}
});
afterEach(async()=>{
 const users=ids.splice(0);
 if(!users.length)return;
 await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[users]);
 await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);
 const keys=users.flatMap(id=>['join','cancel'].map(action=>createHash('sha256').update('matchmaking:'+action+':'+id).digest('hex')));
 await pool.query('DELETE FROM request_budgets WHERE bucket=ANY($1::char(64)[])',[keys]);
});
after(async()=>{
 try{await Promise.all(apps.map(a=>a.close()));}
 finally{if(pool)await pool.end();if(old===undefined)delete process.env.ARENA_RANKED_ENABLED;else process.env.ARENA_RANKED_ENABLED=old;if(oldNode===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=oldNode;}
});

test('verified ranked queue is isolated from casual, rejects client ratings, and serializes pairing and checkmate settlement',{timeout:30000},async()=>{
 const a=await player(0),b=await player(1),c=await player(0,{verified:false});
 const ta=randomUUID(),tb=randomUUID(),tc=randomUUID();
 const denied=await join(1,c,tc);assert.equal(denied.status,403);assert.equal(denied.data.message,'Verify your email to play ranked.');
 assert.equal((await request(0,'/matchmaking/join',{p:a,body:{requestId:ta,timeControl:'5+3',competition:'ranked',rating:1}})).status,400);
 const prof=(await request(0,'/me/progression',{p:a})).data.ranked;
 assert.deepEqual(prof,{rating:1200,gamesPlayed:0,provisional:true,enabled:true,eligible:true,restricted:false});
 expectState(await join(0,a,ta),'waiting');
 expectState(await join(1,b,tb,'casual'),'waiting');
 assert.equal((await join(1,b,tb,'ranked')).status,409);
 expectState(await cancel(1,b,tb),'cancelled');
 const bid=randomUUID();
 const concurrent=await Promise.all([join(0,b,bid),join(1,b,bid),join(1,a,ta)]);
 assert.ok(concurrent.every(r=>r.status===200),JSON.stringify(concurrent));
 const ma=expectState(await status(0,a,ta),'matched'),mb=expectState(await status(1,b,bid),'matched');
 const id=ma.gameId;assert.equal(id,mb.gameId);
 assert.equal((await join(1,a,randomUUID(),'casual')).status,409);
 assert.equal((await snapshot(0,c,id)).status,404);
 const {white,black,game}=await sides(a,b,id);
 assert.deepEqual(game.rankedRatings,{white:1200,black:1200});assert.equal(game.ratingChange,null);
 let version=game.version;
 for(const [p,from,to] of [[white,'f2','f3'],[black,'e7','e5'],[white,'g2','g4']]){
  const r=await move(0,p,id,from,to,version);assert.equal(r.status,200);version=r.data.version;
 }
 const mid=randomUUID(),wins=await Promise.all([move(0,black,id,'d8','h4',version,mid),move(1,black,id,'d8','h4',version,mid)]);
 assert.ok(wins.every(r=>r.status===200),JSON.stringify(wins));
 const blackEnd=expectState(await snapshot(1,black,id),'finished'),whiteEnd=expectState(await snapshot(0,white,id),'finished');
 assert.equal(blackEnd.result,'0-1');assert.equal(blackEnd.reason,'checkmate');
 assert.deepEqual(blackEnd.ratingChange,{previous:1200,current:1216});
 assert.deepEqual(whiteEnd.ratingChange,{previous:1200,current:1184});
 assert.equal((await events(id)).length,2);
 assert.equal((await pool.query('SELECT count(*)::int n FROM game_settlements WHERE game_id=$1',[id])).rows[0].n,1);
 assert.equal((await pool.query('SELECT count(*)::int n FROM reward_events WHERE game_id=$1',[id])).rows[0].n,0);
 const progress=(await request(1,'/me/progression',{p:black})).data;
 assert.equal(progress.ranked.rating,1216);assert.equal(progress.ranked.gamesPlayed,1);assert.equal(progress.rewards.coins,0);assert.equal(progress.casual.played,0);
 const ladder=(await request(0,'/leaderboard?limit=50')).data;
 assert.equal(ladder.rankedEnabled,true);assert.ok(ladder.players.some(p=>p.username===black.username&&p.rating===1216));
 assert.ok(ladder.players.every(p=>!('email' in p)&&!('id' in p)));
 // Even though both request again, the recent-opponent cooldown prevents a rematch.
 expectState(await join(0,a,randomUUID()),'waiting');
 expectState(await join(1,b,randomUUID()),'waiting');
});

test('Elo window expands only when both players waited long enough and never exceeds 400',{timeout:30000},async()=>{
 const a=await player(0,{rating:1200}),b=await player(1,{rating:1400}),c=await player(0,{rating:1900});
 const ta=randomUUID(),tb=randomUUID(),tc=randomUUID();
 expectState(await join(0,a,ta),'waiting');expectState(await join(1,b,tb),'waiting');
 expectState(await join(0,c,tc),'waiting');
 await pool.query("UPDATE matchmaking_tickets SET created_at=clock_timestamp()-interval '31 seconds',last_seen_at=clock_timestamp() WHERE user_id=$1",[a.id]);
 expectState(await join(0,a,ta),'waiting');
 await pool.query("UPDATE matchmaking_tickets SET created_at=clock_timestamp()-interval '31 seconds',last_seen_at=clock_timestamp() WHERE user_id=$1",[b.id]);
 const m=expectState(await join(1,b,tb),'matched');
 assert.equal(expectState(await status(0,a,ta),'matched').gameId,m.gameId);
 expectState(await status(0,c,tc),'waiting');
 const state=expectState(await snapshot(0,a,m.gameId),'active');
 assert.deepEqual([state.rankedRatings.white,state.rankedRatings.black].sort((x,y)=>x-y),[1200,1400]);
 const d=await player(1,{rating:1200}),td=randomUUID();
 expectState(await join(1,d,td),'waiting');
 await pool.query("UPDATE matchmaking_tickets SET created_at=clock_timestamp()-interval '100 seconds',last_seen_at=clock_timestamp() WHERE user_id=ANY($1::uuid[])",[[c.id,d.id]]);
 expectState(await join(0,c,tc),'waiting');expectState(await join(1,d,td),'waiting');
});

test('ranked timeout and concurrent resignation settle one authoritative result',{timeout:30000},async()=>{
 const a=await player(0),b=await player(1);
 const id=await pair(a,b,'3+2'),{white,black,game}=await sides(a,b,id);
 await pool.query("UPDATE games SET white_ms=1,turn_started_at=clock_timestamp()-interval '2 seconds' WHERE id=$1",[id]);
 const [poll,resign,open]=await Promise.all([snapshot(0,white,id),request(1,'/games/'+id+'/resign',{p:black,body:{expectedVersion:game.version}}),request(0,'/games/open',{p:white})]);
 assert.equal(poll.status,200);assert.equal(resign.status,200);assert.equal(open.status,200);assert.deepEqual(open.data,[]);
 const w=expectState(await snapshot(0,white,id),'finished'),bEnd=expectState(await snapshot(1,black,id),'finished');
 assert.equal(w.reason,'timeout');assert.equal(w.result,'0-1');assert.deepEqual(w.ratingChange,{previous:1200,current:1184});
 assert.deepEqual(bEnd.ratingChange,{previous:1200,current:1216});assert.equal((await events(id)).length,2);
});

test('real threefold draw uses expected score rather than a fixed draw bonus',{timeout:30000},async()=>{
 const a=await player(0,{rating:1200}),b=await player(1,{rating:1250});
 const id=await pair(a,b,'10+5'),{white,black,game}=await sides(a,b,id);
 const start=game.rankedRatings,expected=calculateElo(start.white,start.black,.5);
 let version=game.version,final;
 for(let cycle=0;cycle<2;cycle++)for(const [p,from,to] of [[white,'g1','f3'],[black,'g8','f6'],[white,'f3','g1'],[black,'f6','g8']]){
  const r=await move(cycle,p,id,from,to,version);assert.equal(r.status,200);version=r.data.version;final=r.data;
 }
 assert.equal(final.state,'finished');assert.equal(final.result,'1/2-1/2');
 assert.deepEqual((await snapshot(0,white,id)).data.ratingChange,{previous:start.white,current:expected.white});
 assert.deepEqual((await snapshot(1,black,id)).data.ratingChange,{previous:start.black,current:expected.black});
 assert.equal((await events(id)).length,2);
});

test('private reports are owner-bound, idempotent, rate-limited and only explicit reviewed action restricts ranked access',{timeout:45000},async()=>{
 const a=await player(0),b=await player(1),c=await player(0);
 const id=await pair(a,b,'3+2'),{white,black,game}=await sides(a,b,id);
 const report=(i,p,gameId,reason='engine_assistance')=>request(i,'/games/'+gameId+'/report',{p,body:{reason}});
 assert.equal((await report(0,null,id)).status,401);
 assert.equal((await report(0,c,id)).status,404);
 assert.equal((await report(0,a,id)).status,409);
 assert.equal((await request(0,'/ai/move',{p:a,body:{moves:[],difficulty:'hard'}})).status,403);
 assert.equal((await request(1,'/ai/move',{p:b,body:{moves:[],difficulty:'easy'}})).status,403);
 const end=await request(0,'/games/'+id+'/resign',{p:black,body:{expectedVersion:game.version}});
 assert.equal(end.status,200);
 const [x,y]=await Promise.all([report(0,white,id),report(1,white,id,'rating_manipulation')]);
 assert.equal(x.status,202);assert.deepEqual(x.data,{accepted:true});assert.deepEqual(y.data,x.data);
 assert.equal((await report(0,white,id,'invalid')).status,400);
 assert.equal((await request(1,'/games/'+id+'/report',{p:white,body:{reason:'engine_assistance',subjectId:c.id}})).status,400);
 const row=(await pool.query('SELECT * FROM fair_play_reports WHERE game_id=$1',[id])).rows;
 assert.equal(row.length,1);assert.equal(row[0].subject_id,black.id);assert.equal(row[0].status,'pending');
 assert.equal((await pool.query('SELECT count(*)::int n FROM fair_play_signals WHERE game_id=$1 AND user_id=$2',[id,black.id])).rows[0].n,1);
 const before=(await request(1,'/me/progression',{p:black})).data.ranked;
 assert.equal(before.rating,1184);assert.equal(before.eligible,true);assert.equal(before.restricted,false);
 const evidence=await inspectReport(pool,row[0].id);assert.equal(evidence.report.game_id,id);assert.equal(evidence.signals.length,1);assert.ok(!('email' in evidence.report));assert.equal(evidence.pairSummary.windowDays,30);assert.ok(evidence.pairSummary.ranked.games>=1);assert.ok(evidence.pairSummary.ranked.earlyWins+evidence.pairSummary.ranked.earlyLosses>=1);assert.equal(evidence.engine,null);
 // Fill the rolling quota using completed isolated fixture games; no live
 // production fixture or API shortcut can create these stored rows.
 for(let k=0;k<5;k++){
  const gid=randomUUID();
  await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,result,reason,ended_at) SELECT $1,$2,$3,'finished',initial_fen,initial_fen,'1-0','resign',clock_timestamp() FROM games WHERE id=$4",[gid,white.id,c.id,id]);
  assert.equal((await report(k%2,white,gid)).status,k<4?202:429);
 }
 assert.equal((await report(1,white,id)).status,202);
 await applyReview(pool,row[0].id,'restrict','test-operator','Reviewed isolated fixture evidence',1);
 const restricted=(await request(0,'/me/progression',{p:black})).data.ranked;
 assert.equal(restricted.restricted,true);assert.equal(restricted.eligible,false);assert.equal(restricted.rating,1184);
 assert.equal((await join(0,black,randomUUID())).status,403);
 expectState(await join(1,black,randomUUID(),'casual'),'waiting');
 await applyReview(pool,row[0].id,'clear','test-operator','Clear isolated test restriction');
 assert.equal((await request(1,'/me/progression',{p:black})).data.ranked.eligible,true);
 assert.equal((await pool.query('SELECT count(*)::int n FROM fair_play_audit WHERE report_id=$1',[row[0].id])).rows[0].n,2);
 assert.equal((await events(id)).length,2);
});
