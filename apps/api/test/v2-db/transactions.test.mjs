import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {Games} from '../../dist/games.js';
import {Progression} from '../../dist/progression.js';
import {isolated,seedGames,id,white,black,line} from '../../../../tests/database/v2/fixture.mjs';

const status=expected=>error=>error.getStatus?.()===expected;
const command=(version,from,to,key=version)=>({expectedVersion:version,from,to,clientMoveId:id(key)});

test('isolated migrated game transactions', {timeout:45000},async t=>isolated(async(db,tokens)=>{
 const service=()=>new Games(db,new Progression(db));
 const games=service(),other=service();
 const move=(game,user,input,api=games)=>api.move(user,game,input,undefined,tokens.get(user));
 const read=(game,user=white)=>other.get(user,game,undefined,undefined,tokens.get(user));

 await t.test('seat and version races, old retries and same command UUID in opposite seats',async()=>{
  const game=id(101);
  await seedGames(db.pool,[game]);
  const a=command(1,'e2','e4',9),b=command(1,'d2','d4',10);
  await assert.rejects(games.move(id(7),game,a),status(404));
  await assert.rejects(move(game,black,a),status(403));
  const race=await Promise.allSettled([move(game,white,a),move(game,white,b,other)]);
  const winner=race.findIndex(r=>r.status==='fulfilled');
  assert.notEqual(winner,-1);
  assert.equal(race[1-winner].reason.getStatus(),409);
  const prior=[a,b][winner];
  const reply={...command(2,'e7','e5'),clientMoveId:prior.clientMoveId};
  const both=await Promise.all([move(game,black,reply),move(game,black,reply,other)]);
  assert.deepEqual(both.map(r=>r.version),[3,3]);
  const retry=await move(game,white,prior);
  assert.deepEqual(retry.moves,(await read(game)).moves);
  assert.equal(retry.moves.length,2);
  await assert.rejects(move(game,white,{...prior,to:'a1'}),status(409));
 });

 await t.test('failed final web proof discards a checked-out warm board and rolls back the ledger',async()=>{
  const game=id(102),api=service();
  await seedGames(db.pool,[game]);
  const first=await move(game,white,command(1,'e2','e4'),api);
  await assert.rejects(api.move(black,game,command(2,'e7','e5'),undefined,'0'.repeat(64)),status(401));
  assert.deepEqual(api.replays.stats,{entries:0,hits:1,misses:1});
  const after=await read(game);
  assert.equal(after.version,first.version);
  assert.equal(after.fen,first.fen);
  assert.deepEqual(after.moves,first.moves);
  const accepted=await move(game,black,command(2,'c7','c5'),api);
  assert.equal(accepted.moves[1].san,'c5');
  assert.equal(api.replays.stats.misses,2);
 });

 for(const [name,n,sans,reason,fen] of [
  ['castling',103,['e4','e5','Nf3','Nc6','Bc4','Nf6','O-O'],null],
  ['en passant',104,['e4','a6','e5','d5','exd6'],null],
  ['promotion',105,['a8=N'],'draw','7k/P7/8/8/8/8/8/7K w - - 0 1'],
  ['threefold',106,['Nf3','Nf6','Ng1','Ng8','Nf3','Nf6','Ng1','Ng8'],'draw'],
  ['checkmate',107,['f3','e5','g4','Qh4#'],'checkmate']
 ]){
  await t.test(name+' across service instances with snapshot parity',async()=>{
   const game=id(n),board=new Chess(fen);
   await seedGames(db.pool,[game],[],board.fen());
   let result;
   for(const [i,san] of sans.entries()){
    const m=board.move(san);
    const input={...command(i+1,m.from,m.to),promotion:m.promotion};
    result=await move(game,i%2?black:white,input,i%2?other:games);
    assert.equal(result.fen,board.fen());
    assert.deepEqual(result.moves,(await read(game)).moves);
    assert.deepEqual(result.moves.map(m=>m.san),board.history());
   }
   assert.equal(result.reason,reason);
  });
 }

 await t.test('early retry in a long history and stale command conflict',async()=>{
  const game=id(108),ledger=line(160);
  await seedGames(db.pool,[game],ledger);
  const first=ledger[0];
  const retry=await move(game,white,command(1,first.from_square,first.to_square));
  assert.equal(retry.version,161);
  assert.equal(retry.moves.length,160);
  assert.deepEqual(retry.moves,(await read(game)).moves);
  await assert.rejects(move(game,white,command(1,'e2','e4',200)),status(409));
 });

 await t.test('terminal rollback and simultaneous retries award private match XP once per player',async()=>{
  const game=id(110);
  await seedGames(db.pool,[game]);
  const cycle=['Nf3','Nf6','Ng1','Ng8'];
  const board=new Chess(),sequence=['a3','a6','b3','b6','c3','c6','d3','d6',...cycle,...cycle];
  for(const [i,san] of sequence.entries()){
   const m=board.move(san),input=command(i+1,m.from,m.to);
   if(i<sequence.length-1){
    await move(game,i%2?black:white,input);
    continue;
   }
   const awards=async()=>db.pool.query('SELECT user_id FROM cosmetic_xp_events WHERE game_id=$1',[game]);
   await assert.rejects(games.move(black,game,input,undefined,'0'.repeat(64)),status(401));
   assert.equal((await awards()).rowCount,0);
   assert.equal((await read(game)).state,'active');
   const results=await Promise.all([move(game,black,input),move(game,black,input,other)]);
   assert.deepEqual(results.map(r=>[r.reason,r.version]),[['draw',17],['draw',17]]);
   assert.deepEqual((await awards()).rows.map(r=>r.user_id).sort(),[white,black]);
  }
 });

 await t.test('expired server clock wins a move and resignation race and settles ranked once',async()=>{
  const game=id(109);
  await seedGames(db.pool,[game]);
  await db.pool.query('UPDATE users SET verified_at=now() WHERE id=ANY($1::uuid[])',[[white,black]]);
  await db.pool.query(`UPDATE games SET rated=true,competition='ranked',ranked_white_start=1200,
   ranked_black_start=1200,clock_preset='3+2',white_ms=1,black_ms=180000,
   turn_started_at=clock_timestamp()-interval '1 minute' WHERE id=$1`,[game]);
  const resign=()=>other.resign(black,game,{expectedVersion:1},undefined,tokens.get(black));
  const [attempt,forfeit]=await Promise.allSettled([move(game,white,command(1,'e2','e4')),resign()]);
  if(attempt.status==='rejected')assert.equal(attempt.reason.getStatus(),409);
  else assert.equal(attempt.value.reason,'timeout');
  assert.equal(forfeit.status,'fulfilled');
  const final=await resign();
  assert.equal(final.reason,'timeout');
  assert.equal(final.version,2);
  assert.equal(final.result,'0-1');
  assert.equal(final.moves.length,0);
  assert.equal(final.clock.whiteMs,0);
  const {rows}=await db.pool.query(`SELECT
   (SELECT count(*)::int FROM game_settlements WHERE game_id=$1) AS claims,
   (SELECT count(*)::int FROM rating_events WHERE game_id=$1) AS events,
   (SELECT count(*)::int FROM ratings WHERE games_played=1) AS players`,[game]);
  assert.deepEqual(rows,[{claims:1,events:2,players:2}]);
 });
}));
