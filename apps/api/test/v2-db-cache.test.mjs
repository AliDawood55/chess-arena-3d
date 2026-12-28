import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {GameReplayCache} from '../dist/game-replay-cache.js';

const initial=new Chess().fen();
function play(sequence){
 const chess=new Chess();
 const history=sequence.map(san=>{
  const move=chess.move(san);
  return {from_square:move.from,to_square:move.to,promotion:move.promotion??null,fen_after:chess.fen()};
 });
 return {chess,history};
}

test('equal final positions cannot hide a different prefix, even if input rows are reused',()=>{
 const cache=new GameReplayCache();
 const a=play(['Nf3','Nf6','Nc3','Nc6']),b=play(['Nc3','Nc6','Nf3','Nf6']);
 assert.equal(a.chess.fen(),b.chess.fen());
 cache.remember('a',initial,a.history,a.chess,5);
 a.history.forEach((row,i)=>Object.assign(row,b.history[i]));
 const rebuilt=cache.take('a',initial,b.chess.fen(),b.history,5);
 assert.deepEqual(rebuilt.history(),b.chess.history());
 assert.equal(cache.stats.misses,1);
});

test('reject version rollback and impossible suffix growth, allow manual clock increments',()=>{
 const cache=new GameReplayCache();
 const prefix=play(['e4']),full=play(['e4','c5']);
 for(const [version,ledger] of [[2,prefix],[3,full],[5,full]]){
  cache.remember('a',initial,prefix.history,prefix.chess,3);
  assert.deepEqual(cache.take('a',initial,ledger.chess.fen(),ledger.history,version).history(),ledger.chess.history());
 }
 assert.deepEqual(cache.stats,{entries:0,hits:1,misses:2});
});
