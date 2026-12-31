import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import pg from 'pg';
import {GameTimings,admitted,gameTimings,enableTimings,disableTimings} from '../dist/game-timings.js';
import {Games} from '../dist/games.js';
import {Metrics} from '../dist/metrics.js';

function value(text,name){
 const line=text.split('\n').find(l=>l.startsWith(name+' '));
 assert.ok(line,name);
 return Number(line.split(' ')[1]);
}
const count=(text,name)=>value(text,'arena_game_stage_seconds_count{stage="'+name+'"}');

test('fixed histograms preserve units and never emit history, identities or errors',()=>{
 const marker=randomUUID();
 let now=100;
 const meter=new GameTimings(()=>now);
 const done=meter.start('pool');
 now+=5;done();
 const invalid=meter.start('rules');
 now--;invalid();
 meter.history([{san:marker}]);
 meter.history([{toJSON(){throw Error(marker);}}]);
 const snapshot=meter.snapshot();
 assert.equal(count(snapshot,'pool'),1);
 assert.equal(value(snapshot,'arena_game_stage_seconds_sum{stage="pool"}'),.005);
 assert.equal(value(snapshot,'arena_game_stage_seconds_bucket{stage="pool",le="0.001"}'),0);
 assert.equal(value(snapshot,'arena_game_stage_seconds_bucket{stage="pool",le="0.005"}'),1);
 assert.equal(value(snapshot,'arena_game_stage_seconds_bucket{stage="pool",le="+Inf"}'),1);
 assert.equal(count(snapshot,'rules'),0);
 assert.equal(value(snapshot,'arena_game_history_rows_total'),1);
 assert.equal(value(snapshot,'arena_game_measurement_errors_total'),2);
 assert.equal(snapshot.includes(marker),false);
 assert.ok(Buffer.byteLength(snapshot)<64000);
});

test('private timing scrape is opt-in, isolated, redacted and reset on restart',async t=>{
 const db={pool:{}},other={pool:{}};
 const previous={...process.env};
 t.after(()=>{
  for(const key of ['ARENA_METRICS_PORT','ARENA_GAME_TIMINGS']){
   if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];
  }
 });
 process.env.ARENA_METRICS_PORT='0';
 for(const enabled of ['0','1','1']){
  process.env.ARENA_GAME_TIMINGS=enabled;
  const metrics=new Metrics(db,{metrics:{}},{metrics:{}});
  await metrics.start();
  try{
   const url='http://127.0.0.1:'+metrics.port+'/metrics';
   const get=(suffix='',headers={})=>fetch(url+suffix,{headers,signal:AbortSignal.timeout(3000)});
   const response=await get('/game');
   assert.equal(gameTimings(other),undefined);
   if(enabled==='0'){
    assert.equal(response.status,404);
    assert.equal(gameTimings(db),undefined);
    continue;
   }
   assert.equal(response.status,200);
   assert.equal(count(await response.text(),'admission'),0);
   assert.equal((await get('/game',{Origin:'https://example.invalid'})).status,403);
   assert.equal((await get('/game?debug=1')).status,404);
   const marker=randomUUID();
   const req={method:'POST',path:'/api/v1/games/'+marker+'/moves'};
   const res=new EventEmitter();
   metrics.observe(req,res);
   admitted(req);admitted(req);
   res.emit('close');res.emit('finish');
   const privateText=await (await get('/game')).text();
   const main=await (await get()).text();
   assert.equal(count(privateText,'admission'),1);
   assert.equal(value(main,'arena_http_requests_total{route="game_move",status="aborted"}'),1);
   assert.equal((main+privateText).includes(marker),false);
   assert.equal(main.includes('arena_game_stage_seconds'),false);
   assert.ok(Buffer.byteLength(main)<64000);
  }finally{await metrics.onModuleDestroy();}
  assert.equal(gameTimings(db),undefined);
 }
});

test('pool failure is still a failed move and a completed pool attempt',async()=>{
 const failure=Error('test pool deadline');
 const db={pool:{connect:async()=>{throw failure;}}};
 const meter=enableTimings(db);
 try{
  await assert.rejects(new Games(db).move(randomUUID(),randomUUID(),{
   expectedVersion:0,clientMoveId:randomUUID(),from:'e2',to:'e4'
  }),e=>e===failure);
  assert.equal(count(meter.snapshot(),'pool'),1);
  assert.equal(count(meter.snapshot(),'commit'),0);
 }finally{disableTimings(db);}
});

test('real lock timeout, rejection, retry and measurement failure preserve the move ledger',{timeout:20000},async()=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:3,lock_timeout:200,connectionTimeoutMillis:3000});
 const db={pool},games=new Games(db),meter=enableTimings(db);
 const white=randomUUID(),black=randomUUID();
 let blocker;
 try{
  for(const id of [white,black]){
   const name='Pair_'+id.slice(0,8);
   await pool.query('INSERT INTO users(id,username,username_normalized,email,password_hash) VALUES($1,$2,$3,$4,$5)',
    [id,name,name.toLowerCase(),name+'@example.test','synthetic-only']);
  }
  const {game,invitation}=await games.create(white,{timeControl:'untimed'});
  const {version}=await games.redeem(black,{token:invitation.token});
  const input={from:'e2',to:'e4',clientMoveId:randomUUID(),expectedVersion:version};
  blocker=await pool.connect();
  await blocker.query('BEGIN');
  await blocker.query('SELECT id FROM games WHERE id=$1 FOR UPDATE',[game.id]);
  await assert.rejects(games.move(white,game.id,input),e=>e.code==='55P03');
  await blocker.query('ROLLBACK');blocker.release();blocker=null;
  assert.equal(count(meter.snapshot(),'lock_query'),1);
  assert.equal(count(meter.snapshot(),'commit'),0);
  await assert.rejects(games.move(white,game.id,{...input,to:'e5'}),e=>e.getStatus()===400);
  const first=await games.move(white,game.id,input);
  assert.equal(first.version,version+1);
  const second=await games.move(black,game.id,{from:'e7',to:'e5',clientMoveId:randomUUID(),expectedVersion:first.version});
  assert.equal(second.moves.length,2);
  const text=meter.snapshot();
  assert.equal(count(text,'rules'),3);
  assert.equal(value(text,'arena_game_replay_hits_total'),1);
  assert.equal(value(text,'arena_game_replay_misses_total'),2);
  assert.equal(value(text,'arena_game_history_rows_total'),1);
  assert.ok(value(text,'arena_game_history_json_bytes_total')>2);
  for(const id of [game.id,white,black,input.clientMoveId])assert.equal(text.includes(id),false);
  meter.clock=()=>{throw Error('synthetic clock fault');};
  const third={from:'g1',to:'f3',clientMoveId:randomUUID(),expectedVersion:second.version};
  const accepted=await games.move(white,game.id,third);
  const retried=await games.move(white,game.id,third);
  assert.equal(retried.version,accepted.version);
  assert.equal(retried.moves.length,3);
  await assert.rejects(games.move(white,game.id,{...third,to:'h3'}),e=>e.getStatus()===409);
  assert.ok(value(meter.snapshot(),'arena_game_measurement_errors_total')>0);
 }finally{
  disableTimings(db);
  if(blocker){await blocker.query('ROLLBACK').catch(()=>{});blocker.release();}
  try{
   await pool.query('DELETE FROM games WHERE white_id=$1',[white]);
   await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[[white,black]]);
  }finally{await pool.end();}
 }
});
