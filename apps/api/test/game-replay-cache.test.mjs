import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {GameReplayCache} from '../dist/game-replay-cache.js';
const initial=new Chess().fen();
function add(chess,history,from,to,promotion){
 const move=chess.move({from,to,...(promotion?{promotion}:{})});
 history.push({from_square:from,to_square:to,promotion:promotion??null,fen_after:chess.fen()});return move;
}
test('replica-local replay cache preserves repetition across an authoritative remote suffix',()=>{
 const cache=new GameReplayCache(),other=new Chess(),history=[];
 const cycle=[['g1','f3'],['g8','f6'],['f3','g1'],['f6','g8']];
 for(const [from,to] of cycle)add(other,history,from,to);
 const first=cache.take('game',initial,other.fen(),history);assert.equal(first.isThreefoldRepetition(),false);
 cache.remember('game',initial,history,first);
 for(const [from,to] of cycle)add(other,history,from,to);
 const next=cache.take('game',initial,other.fen(),history);
 assert.equal(next.isThreefoldRepetition(),true);assert.equal(next.isDraw(),true);
 assert.equal(cache.stats.hits,1);assert.equal(cache.stats.entries,0);
});
test('divergent or rolled-back moves never contaminate the next request',()=>{
 const cache=new GameReplayCache(),a=new Chess(),history=[];
 add(a,history,'e2','e4');cache.remember('game',initial,history,a);
 const b=new Chess(),other=[];add(b,other,'d2','d4');
 const rebuilt=cache.take('game',initial,b.fen(),other);
 assert.equal(cache.stats.misses,1);assert.equal(rebuilt.fen(),b.fen());
 rebuilt.move('d5'); // failed transaction: checked-out object is discarded
 const clean=cache.take('game',initial,b.fen(),other);
 assert.equal(clean.fen(),b.fen());assert.equal(cache.stats.misses,2);
 assert.throws(()=>cache.take('game',initial,a.fen(),other),/inconsistent/);
});
test('bounded cache eviction, game isolation and promotion history',()=>{
 const cache=new GameReplayCache();
 for(let i=0;i<40;i++)cache.remember('game'+i,initial,[],new Chess());
 assert.equal(cache.stats.entries,32);
 cache.take('game0',initial,initial,[]);assert.equal(cache.stats.misses,1);
 cache.take('game39',initial,initial,[]);assert.equal(cache.stats.hits,1);
 const fen='7k/P7/8/8/8/8/8/7K w - - 0 1',chess=new Chess(fen),moves=[];
 add(chess,moves,'a7','a8','n');cache.remember('promotion',fen,moves,chess);
 const result=cache.take('promotion',fen,chess.fen(),moves);
 assert.equal(result.get('a8').type,'n');assert.equal(result.isInsufficientMaterial(),true);
});
