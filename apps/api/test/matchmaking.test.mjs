import test,{before,after,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {startApp} from '../dist/app.js';

const origin=process.env.APP_ORIGIN||'http://localhost:5173';
const apps=[],bases=[],players=[];
let pool;
async function request(i,path,{player,body,allowedOrigin=origin}={}){
 const response=await fetch(bases[i]+path,{
  method:body===undefined?'GET':'POST',
  headers:{...(player?{Cookie:player.cookie}:{}),...(body===undefined?{}:{Origin:allowedOrigin,'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)
 });
 assert.equal(response.headers.get('cache-control'),'no-store');
 const raw=await response.text();
 return {status:response.status,data:raw?JSON.parse(raw):null,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function player(i=0){
 const suffix=randomUUID().slice(0,8),credentials={username:'Queue_'+suffix,email:'queue_'+suffix+'@example.test',password:'disposable-queue-password-123'};
 const r=await request(i,'/auth/register',{body:credentials});
 assert.equal(r.status,201);assert.ok(r.cookie);
 const p={id:r.data.id,cookie:r.cookie,...credentials};players.push(p);return p;
}
const join=(i,p,id,preset='5+3')=>request(i,'/matchmaking/join',{player:p,body:{requestId:id,timeControl:preset}});
const cancel=(i,p,id)=>request(i,'/matchmaking/cancel',{player:p,body:{requestId:id}});
const status=(i,p,id)=>request(i,'/matchmaking/'+id,{player:p});
function check(r,state){assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.state,state);return r.data;}
before(async()=>{
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:4});
 for(let i=0;i<2;i++){const app=await startApp(0);apps.push(app);bases.push('http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1');}
});
afterEach(async()=>{
 const ids=players.splice(0).map(p=>p.id);
 if(!ids.length)return;
 await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);
 await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);
 const buckets=ids.flatMap(id=>['matchmaking:join:'+id,'matchmaking:cancel:'+id,'account-challenge:avatar:'+id].map(key=>createHash('sha256').update(key).digest('hex')));
 await pool.query('DELETE FROM request_budgets WHERE bucket=ANY($1::char(64)[])',[buckets]);
});
after(async()=>{try{await Promise.all(apps.map(app=>app.close()));}finally{if(pool)await pool.end();}});

test('two APIs match once, preserve request IDs, authorize access, and play a real timed casual game',{timeout:30000},async()=>{
 const a=await player(0),b=await player(1),outsider=await player(0),ta=randomUUID(),tb=randomUUID();
 assert.equal((await join(0,null,ta)).status,401);
 assert.equal((await request(0,'/matchmaking/join',{player:a,body:{requestId:ta,timeControl:'5+3'},allowedOrigin:'https://invalid.example'})).status,403);
 assert.equal((await request(0,'/matchmaking/join',{player:a,body:{requestId:ta,timeControl:'5+3',rated:true}})).status,400);
 assert.equal((await join(0,a,ta,'untimed')).status,400);
 check(await join(0,a,ta),'waiting');
 check(await join(1,a,ta),'waiting');
 assert.equal((await join(1,a,ta,'3+2')).status,409);
 assert.equal((await join(1,a,randomUUID())).status,409);
 assert.equal((await status(1,outsider,ta)).status,404);
 const responses=await Promise.all([join(0,b,tb),join(1,b,tb),join(1,a,ta)]);
 assert.ok(responses.every(r=>r.status===200),JSON.stringify(responses));
 const ma=check(await status(0,a,ta),'matched'),mb=check(await status(1,b,tb),'matched');
 assert.equal(ma.gameId,mb.gameId);assert.ok(ma.gameId);
 assert.equal(check(await cancel(1,a,ta),'matched').gameId,ma.gameId);
 assert.equal((await join(0,a,randomUUID())).status,409);
 const count=await pool.query("SELECT count(*)::int n FROM games WHERE competition='casual' AND (white_id=$1 OR black_id=$1)",[a.id]);
 assert.equal(count.rows[0].n,1);
 assert.equal((await pool.query('SELECT count(*)::int n FROM game_invites WHERE game_id=$1',[ma.gameId])).rows[0].n,0);
 const path='/games/'+ma.gameId;
 assert.equal((await request(0,path,{player:outsider})).status,404);
 assert.equal((await request(0,'/games/open')).status,401);
 assert.deepEqual((await request(1,'/games/open',{player:outsider})).data,[]);
 for(const [i,p] of [[0,a],[1,b]]){
  const open=await request(i,'/games/open',{player:p});
  assert.equal(open.status,200);
  assert.deepEqual(open.data.map(g=>g.id),[ma.gameId]);
  assert.equal(open.data[0].state,'active');
  assert.equal(open.data[0].competition,'casual');
 }
 // Listing matches is not a board presence heartbeat.
 assert.equal((await pool.query('SELECT count(*)::int n FROM game_presence WHERE game_id=$1',[ma.gameId])).rows[0].n,0);
 const ga=(await request(0,path,{player:a})).data,gb=(await request(1,path,{player:b})).data;
 assert.equal(ga.state,'active');assert.equal(ga.competition,'casual');assert.equal(ga.rated,false);
 assert.equal(ga.clockMode,'automatic');assert.equal(ga.clock.initialMs,300000);assert.equal(ga.clock.incrementMs,3000);
 assert.notEqual(ga.myColor,gb.myColor);
 const white=ga.myColor==='w'?a:b,black=white===a?b:a;
 assert.equal((await request(1,path+'/moves',{player:black,body:{from:'e7',to:'e5',expectedVersion:ga.version,clientMoveId:randomUUID()}})).status,403);
 const moved=await request(0,path+'/moves',{player:white,body:{from:'e2',to:'e4',expectedVersion:ga.version,clientMoveId:randomUUID()}});
 assert.equal(moved.status,200);assert.equal(moved.data.moves[0].san,'e4');assert.equal(moved.data.clock.running,'b');
 const end=await request(1,path+'/resign',{player:black,body:{expectedVersion:moved.data.version}});
 assert.equal(end.status,200);assert.equal(end.data.state,'finished');
 assert.deepEqual((await request(0,'/games/open',{player:a})).data,[]);
 assert.deepEqual((await request(1,'/games/open',{player:b})).data,[]);
 const p=(await request(0,'/me/progression',{player:white})).data;
 assert.deepEqual(p.casual,{played:1,wins:1,losses:0,draws:0});
 assert.equal(p.ranked.gamesPlayed,0);assert.equal(p.ranked.enabled,false);assert.equal(p.rewards.xp,0);assert.equal(p.rewards.coins,0);
 check(await join(0,a,randomUUID()),'waiting');
});

test('incompatible presets, cancellation and expired tickets never create a game',{timeout:30000},async()=>{
 const a=await player(0),b=await player(1),ta=randomUUID(),tb=randomUUID();
 check(await join(0,a,ta,'3+2'),'waiting');
 check(await join(1,b,tb,'10+5'),'waiting');
 check(await cancel(1,a,ta),'cancelled');
 check(await join(0,a,ta,'3+2'),'cancelled');
 await pool.query("UPDATE matchmaking_tickets SET created_at=now()-interval '3 minutes',expires_at=now()-interval '1 minute' WHERE user_id=$1 AND request_id=$2",[b.id,tb]);
 check(await status(0,b,tb),'expired');
 const next=randomUUID();
 check(await join(0,b,next,'3+2'),'waiting');
 check(await join(1,b,tb,'10+5'),'expired');
 assert.equal((await pool.query('SELECT count(*)::int n FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[[a.id,b.id]])).rows[0].n,0);
});

test('revoked originating sessions cannot match and a new login can search',{timeout:30000},async()=>{
 const a=await player(0),b=await player(1),ta=randomUUID(),tb=randomUUID();
 check(await join(0,a,ta),'waiting');
 assert.equal((await request(1,'/auth/logout-all',{player:a,body:{}})).status,204);
 assert.equal((await status(0,a,ta)).status,401);
 check(await join(1,b,tb),'waiting');
 const login=await request(1,'/auth/login',{body:{email:a.email,password:a.password}});
 assert.equal(login.status,200);a.cookie=login.cookie;
 check(await status(0,a,ta),'cancelled');
 const next=randomUUID();
 const matched=check(await join(0,a,next),'matched');
 assert.equal(check(await status(1,b,tb),'matched').gameId,matched.gameId);
 // An older unfinished game must be discoverable even after 20 newer
 // completed records. Force its server clock to expire without a poll.
 await pool.query("UPDATE games SET created_at=clock_timestamp()-interval '1 day' WHERE id=$1",[matched.gameId]);
 await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,result,reason,created_at,ended_at) SELECT gen_random_uuid(),white_id,black_id,'finished',initial_fen,initial_fen,'1-0','resign',clock_timestamp(),clock_timestamp() FROM games CROSS JOIN generate_series(1,21) WHERE id=$1",[matched.gameId]);
 assert.equal((await request(1,'/games',{player:a})).data.some(g=>g.id===matched.gameId),false);
 assert.deepEqual((await request(0,'/games/open',{player:a})).data.map(g=>g.id),[matched.gameId]);
 await pool.query("UPDATE games SET white_ms=1,turn_started_at=clock_timestamp()-interval '2 seconds' WHERE id=$1",[matched.gameId]);
 assert.deepEqual((await request(1,'/games/open',{player:a})).data,[]);
 const expired=(await request(0,'/games/'+matched.gameId,{player:b})).data;
 assert.equal(expired.state,'finished');assert.equal(expired.reason,'timeout');assert.equal(expired.result,'0-1');
 check(await join(0,a,randomUUID()),'waiting');
});

test('cancel versus match has one atomic outcome, never a hidden resignation',{timeout:30000},async()=>{
 const a=await player(0),b=await player(1),ta=randomUUID(),tb=randomUUID();
 check(await join(0,a,ta),'waiting');
 const [c,j]=await Promise.all([cancel(0,a,ta),join(1,b,tb)]);
 assert.equal(c.status,200);assert.equal(j.status,200);
 const sa=await status(0,a,ta),sb=await status(1,b,tb);
 if(sa.data.state==='matched'){
  assert.equal(sb.data.state,'matched');assert.equal(c.data.state,'matched');assert.equal(sa.data.gameId,sb.data.gameId);
  assert.equal((await request(1,'/games/'+sa.data.gameId,{player:b})).data.state,'active');
 }else{
  check(sa,'cancelled');check(sb,'waiting');assert.equal(c.data.gameId,null);
 }
});

test('shared private seat cap is rechecked before matching a waiting opponent',{timeout:30000},async()=>{
 const a=await player(0),b=await player(1),ta=randomUUID(),tb=randomUUID();
 check(await join(0,a,ta),'waiting');
 for(let i=0;i<5;i++){
  const room=await request(i%2,'/games',{player:a,body:{}});
  assert.equal(room.status,201);
 }
 check(await join(1,b,tb),'waiting');
 assert.equal((await join(0,a,ta)).status,409);
 const open=(await request(0,'/games/open',{player:a})).data;
 assert.equal(open.length,5);assert.ok(open.every(g=>g.state==='waiting'));
 await pool.query("UPDATE games SET created_at=clock_timestamp()-interval '31 minutes' WHERE id=$1",[open[0].id]);
 assert.equal((await request(1,'/games/open',{player:a})).data.length,4);
 const cancelRoom=await request(0,'/games/'+open[1].id+'/resign',{player:a,body:{expectedVersion:open[1].version}});
 assert.equal(cancelRoom.status,200);assert.equal(cancelRoom.data.reason,'cancelled');
 assert.equal((await request(1,'/games/open',{player:a})).data.length,3);
 assert.equal((await pool.query("SELECT count(*)::int n FROM games WHERE competition='casual' AND (white_id=$1 OR black_id=$1)",[a.id])).rows[0].n,0);
});

test('stale queue heartbeat and cancellation before delayed join cannot create an unintended match',{timeout:30000},async()=>{
 const a=await player(0),b=await player(1),ta=randomUUID(),tb=randomUUID();
 check(await join(0,a,ta),'waiting');
 await pool.query("UPDATE matchmaking_tickets SET last_seen_at=clock_timestamp()-interval '26 seconds' WHERE user_id=$1 AND request_id=$2",[a.id,ta]);
 check(await status(1,a,ta),'expired');
 check(await join(1,b,tb),'waiting');
 check(await join(0,a,ta),'expired');
 const cancelled=randomUUID();
 check(await request(1,'/matchmaking/cancel',{player:a,body:{requestId:cancelled,timeControl:'5+3'}}),'cancelled');
 check(await join(0,a,cancelled),'cancelled');
 assert.equal((await pool.query("SELECT count(*)::int n FROM games WHERE competition='casual' AND (white_id=$1 OR black_id=$1)",[a.id])).rows[0].n,0);
 const paired=check(await join(0,a,randomUUID()),'matched');
 assert.equal(check(await status(1,b,tb),'matched').gameId,paired.gameId);
});

test('profile photo is bounded, metadata is stripped, and only authorized players see portraits and invitation previews',{timeout:30000},async()=>{
 const a=await player(0),b=await player(1),c=await player(0);
 const path='/me/avatar';
 const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCABgAGADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAUG/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AhAZ9eAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf/9k=','base64');
 const marker=Buffer.from('private-test-metadata');
 const header=Buffer.from([0xff,0xe1,0,marker.length+2]);
 const tagged=Buffer.concat([jpeg.subarray(0,2),header,marker,jpeg.subarray(2)]);
 const avatar='data:image/jpeg;base64,'+tagged.toString('base64');
 assert.equal((await request(0,path,{body:{avatar}})).status,401);
 assert.equal((await request(0,path,{player:a,body:{avatar},allowedOrigin:'https://invalid.example'})).status,403);
 for(const invalid of ['https://example.test/avatar.jpg','data:image/svg+xml;base64,PHN2Zz4=','data:image/jpeg;base64,AAAA']){
  assert.equal((await request(0,path,{player:a,body:{avatar:invalid}})).status,400);
 }
 const saved=await request(0,path,{player:a,body:{avatar}});
 assert.equal(saved.status,200);assert.match(saved.data.avatar,/^data:image\/jpeg;base64,/);
 const clean=Buffer.from(saved.data.avatar.split(',')[1],'base64');
 assert.equal(clean.includes(marker),false);
 assert.equal((await request(1,'/me',{player:a})).data.avatar,saved.data.avatar);
 const room=await request(0,'/games',{player:a,body:{}});
 assert.equal(room.status,201);
 const {game,invitation}=room.data,previewPath='/invitations/preview',playersPath='/games/'+game.id+'/players';
 assert.equal((await request(0,previewPath,{body:{token:invitation.token}})).status,401);
 assert.equal((await request(0,previewPath,{player:b,body:{token:'0'.repeat(64)}})).status,404);
 const preview=await request(1,previewPath,{player:b,body:{token:invitation.token}});
 assert.equal(preview.status,200);
 assert.deepEqual(preview.data,{username:a.username,avatar:saved.data.avatar,timeControl:'untimed'});
 assert.equal((await request(0,playersPath,{player:b})).status,404);
 assert.equal((await request(0,playersPath,{player:a})).data.white.avatar,saved.data.avatar);
 const joined=await request(1,'/invitations/redeem',{player:b,body:{token:invitation.token}});
 assert.equal(joined.status,200);
 assert.equal((await request(0,previewPath,{player:c,body:{token:invitation.token}})).status,404);
 assert.equal((await request(0,playersPath,{player:c})).status,404);
 const cards=(await request(1,playersPath,{player:b})).data;
 assert.deepEqual(cards,{white:{username:a.username,avatar:saved.data.avatar,id:a.id},black:{username:b.username,avatar:null,id:b.id}});
 assert.equal((await request(0,path,{player:a,body:{avatar:null}})).status,200);
 assert.equal((await request(1,playersPath,{player:b})).data.white.avatar,null);
});

test('ranked queue is disabled by default even for a verified account',{timeout:30000},async()=>{
 const a=await player(0);
 await pool.query('UPDATE users SET verified_at=clock_timestamp() WHERE id=$1',[a.id]);
 const r=await request(0,'/matchmaking/join',{player:a,body:{requestId:randomUUID(),timeControl:'5+3',competition:'ranked'}});
 assert.equal(r.status,403);assert.equal(r.data.message,'Ranked matchmaking is not open yet.');
 assert.equal((await request(1,'/me/progression',{player:a})).data.ranked.enabled,false);
});

test('live search renews beyond the old two minute deadline and remains cancellable',{timeout:30000},async()=>{
 const a=await player(),id=randomUUID();
 const initial=check(await join(0,a,id),'waiting');
 await pool.query("UPDATE matchmaking_tickets SET created_at=clock_timestamp()-interval '20 minutes',expires_at=clock_timestamp()+interval '10 seconds',last_seen_at=clock_timestamp() WHERE user_id=$1 AND request_id=$2",[a.id,id]);
 const renewed=check(await join(1,a,id),'waiting');
 assert.equal(renewed.requestId,initial.requestId);
 const r=await pool.query("SELECT extract(epoch FROM clock_timestamp()-created_at) AS age,extract(epoch FROM expires_at-clock_timestamp()) AS lease FROM matchmaking_tickets WHERE user_id=$1 AND request_id=$2",[a.id,id]);
 assert.ok(Number(r.rows[0].age)>1190);assert.ok(Number(r.rows[0].lease)>110);
 assert.deepEqual(renewed.queuedPlayers,[]);
 check(await cancel(0,a,id),'cancelled');check(await join(1,a,id),'cancelled');
});
test('server picks the closest skill rather than oldest and roster contains only real live players',{timeout:30000},async()=>{
 const a=await player(),b=await player(),c=await player(),offline=await player(),stale=await player();
 for(const [p,rating] of [[a,1000],[b,1300],[c,1250],[offline,1200],[stale,1700]])await pool.query('INSERT INTO ratings(user_id,rating,games_played) VALUES($1,$2,1)',[p.id,rating]);
 const ta=randomUUID(),tb=randomUUID(),tc=randomUUID(),ts=randomUUID();
 check(await join(0,a,ta),'waiting');check(await join(1,b,tb),'waiting');
 const roster=check(await join(0,b,tb),'waiting').queuedPlayers;
 assert.deepEqual(roster,[{username:a.username,avatar:null}]);
 check(await join(0,stale,ts),'waiting');
 await pool.query("UPDATE matchmaking_tickets SET last_seen_at=clock_timestamp()-interval '26 seconds' WHERE user_id=$1",[stale.id]);
 const refresh=check(await join(1,b,tb),'waiting');
 assert.deepEqual(refresh.queuedPlayers,[{username:a.username,avatar:null}]);
 const match=check(await join(0,c,tc),'matched');
 assert.equal(check(await status(1,b,tb),'matched').gameId,match.gameId);
 check(await status(1,a,ta),'waiting');check(await status(0,stale,ts),'expired');
});
test('casual skill starts neutral, incorporates real recent results, and expands the gap with waiting',{timeout:30000},async()=>{
 const a=await player(),b=await player(),c=await player();
 async function skill(p){return (await pool.query('SELECT arena_match_skill($1,false) AS skill',[p.id])).rows[0].skill;}
 assert.equal(await skill(a),1200);assert.equal(await skill(b),1200);
 const fen='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
 await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,competition,rated,clock_preset,clock_mode,white_ms,black_ms,result,reason,ended_at) SELECT gen_random_uuid(),$1,$2,'finished',$3,$3,'casual',false,'5+3','automatic',300000,300000,'1-0','checkmate',clock_timestamp() FROM generate_series(1,20)",[a.id,b.id,fen]);
 assert.ok(await skill(a)>1400);assert.ok(await skill(b)<1000);assert.equal(await skill(c),1200);
 assert.equal((await pool.query('SELECT count(*)::int n FROM ratings WHERE user_id=ANY($1::uuid[])',[[a.id,b.id]])).rows[0].n,0);
 const ta=randomUUID(),tb=randomUUID();check(await join(0,a,ta),'waiting');check(await join(1,b,tb),'waiting');
 // Simulate elapsed queue time while both clients keep sending heartbeats.
 await pool.query("UPDATE matchmaking_tickets SET created_at=clock_timestamp()-interval '150 seconds',last_seen_at=clock_timestamp(),expires_at=clock_timestamp()+interval '2 minutes' WHERE user_id=ANY($1::uuid[])",[[a.id,b.id]]);
 const m=check(await join(0,a,ta),'matched');
 assert.equal(check(await status(1,b,tb),'matched').gameId,m.gameId);
});
