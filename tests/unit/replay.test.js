import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame} from '@arena/chess-core';
import {timeline,analyse,readEvaluation} from '../../apps/web/src/analysis.js';

test('replay restores both castles, en passant, captures and underpromotion without editing the source',()=>{
  for(const [fen,san] of [
    ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 13',['O-O','O-O-O']],
    ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 13',['O-O-O','O-O']],
    [undefined,['e4','a6','e5','d5','exd6','cxd6']],
    ['7k/P7/8/8/8/8/8/4K3 w - - 0 1',['a8=N']]
  ]){
    const game=createGame(fen),positions=[game.fen()];
    for(const move of san){game.move(move);positions.push(game.fen());}
    const before=game.pgn(),record=timeline(game);
    for(let ply=san.length;ply>=0;ply--){
      const frame=record.at(ply);
      assert.equal(frame.game.fen(),positions[ply]);
      assert.deepEqual(frame.history.map(m=>m.san),san.slice(0,ply));
      frame.game.clear();
    }
    assert.equal(game.pgn(),before);
    assert.equal(game.fen(),positions.at(-1));
  }
});

test('White perspective, mate sign and bound filtering',()=>{
  const line='info depth 12 seldepth 15 score cp 130 nodes 1234 pv e7e5';
  assert.equal(readEvaluation(line,'b').value,-130);
  assert.equal(readEvaluation(line,'w').value,130);
  assert.equal(readEvaluation(line.replace('130','130 upperbound'),'b'),undefined);
  const mate=readEvaluation(line.replace('cp 130','mate -3'),'b');
  assert.equal(mate.kind,'mate');assert.equal(mate.value,3);
});

test('a cancelled worker terminates and a queued bestmove cannot settle a new search',async()=>{
  const record=timeline(createGame());
  function launch(){
    const abort=new AbortController(),commands=[];
    const worker={postMessage:s=>commands.push(s),terminate(){this.dead=true;}};
    const result=analyse(record,0,abort.signal,()=>worker);
    const deliver=worker.onmessage;
    deliver({data:'id name Stockfish 19\nuciok\nreadyok'});
    assert.ok(commands.includes('setoption name Hash value 16'));
    assert.ok(commands.includes('setoption name Threads value 1'));
    return {abort,worker,result,deliver};
  }
  const old=launch();
  old.abort.abort();
  await assert.rejects(old.result,{name:'AbortError'});
  assert.ok(old.worker.dead);
  const current=launch();
  old.deliver({data:'bestmove a2a3'});
  current.deliver({data:'info depth 8 seldepth 9 score cp 14 nodes 42 pv e2e4 c7c5\nbestmove e2e4'});
  assert.deepEqual((await current.result).variation,['e4','c5']);
  assert.ok(current.worker.dead);
  const invalid=launch();
  invalid.deliver({data:'info depth 8 seldepth 9 score cp 14 nodes 42 pv e2e4 c7c3\nbestmove e2e4'});
  await assert.rejects(invalid.result);
});

test('an unfinished final iteration can suggest a legal move without inheriting a different score',async()=>{
  const record=timeline(createGame());
  const exact='info depth 19 seldepth 31 score cp -64 nodes 475205 pv e2e4 d7d5';
  const bound='info depth 20 seldepth 39 score cp -70 lowerbound nodes 732850 pv e2e3 d7d5';
  function run(lines,best){
    const worker={postMessage(){},terminate(){}};
    const result=analyse(record,0,new AbortController().signal,()=>worker);
    worker.onmessage({data:['id name Stockfish 19','uciok','readyok',...lines,'bestmove '+best].join('\n')});
    return result;
  }
  const tip=await run([exact,bound],'e2e3');
  assert.equal(tip.kind,'suggestion');
  assert.equal(tip.best.san,'e3');
  assert.equal(tip.depth,20);
  assert.equal(tip.value,undefined);
  assert.equal((await run([bound.replace('lowerbound','upperbound')],'e2e3')).kind,'suggestion');
  assert.equal((await run([exact,bound],'e2e4')).value,-64);
  await assert.rejects(run([exact,bound],'g1f3'),/Inconsistent/);
  await assert.rejects(run([exact,bound.replace('depth 20','depth 18')],'e2e3'),/Inconsistent/);
  await assert.rejects(run([bound.replace('e2e3','e2e6')],'e2e6'));
});
