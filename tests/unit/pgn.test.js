import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame} from '@arena/chess-core';
import {exportMatchPgn} from '../../apps/web/src/pgn.js';
test('export round trips the current moves without changing the live game',()=>{
 const game=createGame();for(const m of ['e4','e5','Nf3','Nc6'])game.move(m);
 const before=game.fen(),pgn=exportMatchPgn(game,{mode:'bot'});
 assert.match(pgn,/\[Black "Computer"\]/);assert.match(pgn,/\[Result "\*"\]/);
 const imported=createGame();imported.loadPgn(pgn);assert.equal(imported.fen(),before);assert.equal(game.fen(),before);
 assert.deepEqual(game.history(),['e4','e5','Nf3','Nc6']);
});
test('online resignation uses server result and exports no private metadata',()=>{
 const game=createGame();game.move('e4');
 const pgn=exportMatchPgn(game,{mode:'friend',online:{state:'finished',result:'1-0',white:'PrivateName',id:'private-id',token:'private-token'}});
 assert.match(pgn,/\[Result "1-0"\]/);assert.match(pgn,/1-0\s*$/);assert.doesNotMatch(pgn,/PrivateName|private-id|private-token/);
});
test('checkmate and nonstandard initial position remain valid PGN',()=>{
 const game=createGame();for(const m of ['f3','e5','g4','Qh4#'])game.move(m);
 assert.match(exportMatchPgn(game),/\[Result "0-1"\]/);
 const setup=createGame('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');setup.move('a8=Q+');
 const out=exportMatchPgn(setup);assert.match(out,/\[SetUp "1"\]/);
 const imported=createGame();imported.loadPgn(out);assert.equal(imported.fen(),setup.fen());
});
