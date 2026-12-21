// Real isolated PostgreSQL + API + independent expiry worker processes.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
import {Chess} from 'chess.js';
import {startApp} from '../../apps/api/dist/app.js';
import {openEvents} from '../distributed/event-stream.mjs';

if(process.env.CI!=='true'||process.env.ARENA_DISPOSABLE_EXPIRY!=='1')throw Error('Requires the isolated expiry CI database');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:3});
const worker=fileURLToPath(new URL('../../apps/api/scripts/expire-games.mjs',import.meta.url));
const origin=process.env.APP_ORIGIN;
const exec=promisify(execFile);
let app,api,stream,held,daemon,daemonExit;
const initialFen=new Chess().fen();
async function request(path,cookie,body,status=200){
 const response=await fetch(api+path,{method:body===undefined?'GET':'POST',
  headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
 assert.equal(response.status,status,path);
 return {data:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function player(){
 const suffix=randomUUID().slice(0,8);
 const r=await request('/auth/register',null,{username:'Expiry_'+suffix,email:'expiry_'+suffix+'@example.test',password:'disposable-clock-expiry-pass-123'},201);
 assert.ok(r.cookie);return {id:r.data.id,cookie:r.cookie};
}
async function create(a,settings){
 return (await request('/games',a.cookie,settings,201)).data;
}
async function game(a,b,settings){
 const room=await create(a,settings);
 return (await request('/invitations/redeem',b.cookie,{token:room.invitation.token})).data;
}
async function move(g,player,from,to){
 return (await request('/games/'+g.id+'/moves',player.cookie,{from,to,expectedVersion:g.version,clientMoveId:randomUUID()})).data;
}
async function press(g,player){
 return (await request('/games/'+g.id+'/clock/press',player.cookie,{expectedVersion:g.version})).data;
}
async function row(id){
 const {rows}=await pool.query('SELECT id,state,version,result,reason,white_ms,black_ms,awaiting_clock_press,turn_started_at,ended_at FROM games WHERE id=$1',[id]);
 assert.equal(rows.length,1);return rows[0];
}
async function forceDue(id,side){
 // Change only balances in this disposable fixture, not version or history.
 await pool.query("UPDATE games SET white_ms=$2,black_ms=$3,turn_started_at=clock_timestamp()-interval '2 seconds' WHERE id=$1",[id,side==='w'?1:300000,side==='b'?1:300000]);
}
async function synthetic(a,b,{fen=initialFen,whiteMs=1,age=2000}={}){
 const id=randomUUID();
 await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,clock_preset,white_ms,black_ms,turn_started_at) VALUES($1,$2,$3,'active',$4,$4,'3+0',$5,180000,clock_timestamp()-$6::integer*interval '1 millisecond')",[id,a.id,b.id,fen,whiteMs,age]);
 return id;
}
function parseSweep(stdout){
 const line=stdout.split('\n').find(line=>line.startsWith('EXPIRY_SWEEP '));
 assert.ok(line,'Missing worker output');
 const {selected,expired,failed,elapsedMs}=JSON.parse(line.slice('EXPIRY_SWEEP '.length));
 assert.ok(Number.isInteger(selected)&&selected>=0&&selected<=16);
 assert.ok(Number.isInteger(expired)&&expired>=0&&expired<=selected);
 assert.ok(Number.isInteger(failed)&&failed>=0&&expired+failed<=selected);
 assert.ok(Number.isFinite(elapsedMs)&&elapsedMs>=0);
 return {selected,expired,failed};
}
async function sweep(expectFailure=false){
 let output;
 try{
  output=await exec(process.execPath,[worker,'--once'],{timeout:30000,env:process.env});
 }catch(error){
  if(!expectFailure)throw error;
  assert.equal(error.code,1);return parseSweep(error.stdout);
 }
 assert.ok(!expectFailure,'Expected nonzero exit on malformed row');
 return parseSweep(output.stdout);
}
async function finished(id,version,result,flagged){
 const g=await row(id);
 assert.equal(g.state,'finished');assert.equal(g.version,version);
 assert.equal(g.reason,'timeout');assert.equal(g.result,result);
 assert.equal(flagged==='w'?g.white_ms:g.black_ms,0);
 assert.equal(g.awaiting_clock_press,false);assert.equal(g.turn_started_at,null);
 assert.ok(g.ended_at instanceof Date);
 return g;
}
try{
 assert.ok(origin);
 assert.equal((await pool.query('SELECT count(*)::int n FROM users')).rows[0].n,0);
 assert.equal((await pool.query("SELECT count(*)::int n FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE c.relname='games_active_clock_due_idx' AND i.indisvalid")).rows[0].n,1);
 process.env.ARENA_RANKED_ENABLED='1';
 app=await startApp(0,'127.0.0.1');
 api='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
 const [a,b,c,d]=await Promise.all([player(),player(),player(),player()]);
 let manual=await game(a,b,{timeControl:'5+0',clockMode:'manual'});
 manual=await move(manual,a,'e2','e4');
 assert.equal(manual.clock.running,'w');assert.equal(manual.awaitingClockPress,true);
 stream=await openEvents(api+'/games/'+manual.id+'/events',b.cookie);
 assert.deepEqual(await stream.next(),{event:'ready',data:{}});
 await forceDue(manual.id,'w');

 let auto=await game(a,b,{timeControl:'3+2'});
 auto=await move(auto,a,'e2','e4');assert.equal(auto.clock.running,'b');
 await forceDue(auto.id,'b');
 const draw=await synthetic(a,b,{fen:'4k3/8/8/8/8/8/6R1/4K3 w - - 0 1'});
 const safe=await game(a,b,{timeControl:'15+0'});
 // White is running; black's tiny balance must not flag the game early.
 await pool.query("UPDATE games SET black_ms=1,turn_started_at=clock_timestamp()-interval '2 seconds' WHERE id=$1",[safe.id]);
 const waiting=(await create(a,{timeControl:'5+0'})).game;
 const untimed=await game(c,d,{timeControl:'untimed'});
 let locked=await game(c,d,{timeControl:'5+3',clockMode:'manual'});
 locked=await move(locked,c,'e2','e4');locked=await press(locked,c);
 locked=await move(locked,d,'e7','e5');
 assert.equal(locked.clock.running,'b');assert.equal(locked.awaitingClockPress,true);
 await forceDue(locked.id,'b');

 // Keep a due row locked while two independent Node worker processes run.
 // No HTTP snapshots of the due rooms: the worker itself must persist flags.
 held=await pool.connect();
 await held.query('BEGIN');
 await held.query('SELECT id FROM games WHERE id=$1 FOR UPDATE',[locked.id]);
 const concurrent=await Promise.all([sweep(),sweep()]);
 assert.equal(concurrent.reduce((n,v)=>n+v.expired,0),3);
 assert.equal(concurrent.reduce((n,v)=>n+v.failed,0),0);
 await finished(manual.id,manual.version+1,'0-1','w');
 await finished(auto.id,auto.version+1,'1-0','b');
 await finished(draw,1,'1/2-1/2','w');
 assert.deepEqual(await stream.next(),{event:'changed',data:{version:manual.version+1}});
 await stream.close();stream=null;
 assert.equal((await row(locked.id)).state,'active');
 assert.equal((await row(safe.id)).version,safe.version);
 assert.equal((await row(waiting.id)).state,'waiting');
 assert.equal((await row(untimed.id)).version,untimed.version);
 await held.query('ROLLBACK');held.release();held=null;

 // Race a genuine late clock press against the standalone worker. Both
 // paths reuse the same row lock and expiry implementation.
 const [result,late]=await Promise.all([sweep(),press(locked,d)]);
 assert.ok(result.expired===0||result.expired===1);
 assert.equal(late.reason,'timeout');assert.equal(late.version,locked.version+1);
 await finished(locked.id,locked.version+1,'1-0','b');
 for(const [id,count] of [[manual.id,1],[auto.id,1],[locked.id,2],[draw,0]]){
  assert.equal((await pool.query('SELECT count(*)::int n FROM game_moves WHERE game_id=$1',[id])).rows[0].n,count);
 }
 for(const table of ['cosmetic_xp_events','reward_events','rating_events','game_settlements']){
  assert.equal((await pool.query('SELECT count(*)::int n FROM '+table)).rows[0].n,0);
 }
 assert.deepEqual(await sweep(),{selected:0,expired:0,failed:0});

 // An invalid stored FEN is isolated with a savepoint. The valid flag in
 // the same batch still commits, while the worker reports nonzero status.
 const malformed=await synthetic(c,d,{fen:'invalid w - - 0 1'});
 const valid=await synthetic(c,d);
 assert.deepEqual(await sweep(true),{selected:2,expired:1,failed:1});
 await finished(valid,1,'0-1','w');
 assert.equal((await row(malformed)).state,'active');
 await pool.query('DELETE FROM games WHERE id=$1',[malformed]);

 // Bounded work with 17 due rows; use synthetic fixtures only to exceed
 // the normal five-open-room cap, without changing production admission.
 const batch=Array.from({length:17},()=>randomUUID());
 await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,clock_preset,white_ms,black_ms,turn_started_at) SELECT ids.id,$2,$3,'active',$4,$4,'3+0',1,180000,clock_timestamp()-interval '2 seconds' FROM unnest($1::uuid[]) AS ids(id)",[batch,c.id,d.id,initialFen]);
 assert.deepEqual(await sweep(),{selected:16,expired:16,failed:0});
 assert.equal((await pool.query("SELECT count(*)::int n FROM games WHERE id=ANY($1::uuid[]) AND state='active'",[batch])).rows[0].n,1);
 assert.deepEqual(await sweep(),{selected:1,expired:1,failed:0});
 assert.deepEqual(await sweep(),{selected:0,expired:0,failed:0});

 // Real continuous worker: short future deadline, no game HTTP request.
 const continuous=await synthetic(c,d,{whiteMs:800,age:0});
 daemon=spawn(process.execPath,[worker,'--serve'],{env:process.env,stdio:['ignore','ignore','inherit']});
 daemonExit=new Promise((resolve,reject)=>{
  daemon.once('error',reject);daemon.once('close',(code,signal)=>resolve({code,signal}));
 });
 const until=Date.now()+15000;
 while((await row(continuous)).state==='active'){
  assert.equal(daemon.exitCode,null,'Continuous worker exited');
  assert.ok(Date.now()<until,'Continuous worker did not persist flag');
  await delay(100);
 }
 await finished(continuous,1,'0-1','w');
 daemon.kill('SIGTERM');
 const stopped=await Promise.race([daemonExit,delay(15000,null,{ref:false})]);
 assert.deepEqual(stopped,{code:0,signal:null});
 daemon=null;
 // Real ranked queue and standalone expiry: no browser or game poll is
 // needed to create the terminal result and its exact two rating events.
 const ra=await player(),rb=await player();
 await pool.query('UPDATE users SET verified_at=clock_timestamp() WHERE id=ANY($1::uuid[])',[[ra.id,rb.id]]);
 const ticket=(await request('/matchmaking/join',ra.cookie,{requestId:randomUUID(),timeControl:'3+2',competition:'ranked'})).data;
 assert.equal(ticket.state,'waiting');
 const paired=(await request('/matchmaking/join',rb.cookie,{requestId:randomUUID(),timeControl:'3+2',competition:'ranked'})).data;
 assert.equal(paired.state,'matched');
 await forceDue(paired.gameId,'w');
 const rankedRuns=await Promise.all([sweep(),sweep()]);
 assert.equal(rankedRuns.reduce((n,v)=>n+v.expired,0),1);
 await finished(paired.gameId,1,'0-1','w');
 const rated=await pool.query('SELECT previous_rating,new_rating FROM rating_events WHERE game_id=$1 ORDER BY new_rating',[paired.gameId]);
 assert.deepEqual(rated.rows,[{previous_rating:1200,new_rating:1184},{previous_rating:1200,new_rating:1216}]);
 assert.equal((await pool.query('SELECT count(*)::int n FROM game_settlements WHERE game_id=$1',[paired.gameId])).rows[0].n,1);
 assert.equal((await pool.query('SELECT count(*)::int n FROM fair_play_signals WHERE game_id=$1',[paired.gameId])).rows[0].n,1);
 console.log('CLOCK_EXPIRY_SMOKE '+JSON.stringify({
  independentWorkers:2,manualAndAutomatic:true,bareKingDraw:true,
  nonRunningBalanceIgnored:true,lockedRowSkipped:true,latePressSerialized:true,
  eventDelivered:true,idempotent:true,invalidRowIsolated:true,batchLimit:16,
  continuousWorker:true,gracefulShutdown:true,expiredWithoutBrowser:true,rankedSettlementExactlyOnce:true
 }));
}finally{
 if(daemon){daemon.kill('SIGKILL');await daemonExit?.catch(()=>{});}
 if(held){try{await held.query('ROLLBACK');}finally{held.release();}}
 if(stream)await stream.close();
 if(app)await app.close();
 await pool.end();
}
