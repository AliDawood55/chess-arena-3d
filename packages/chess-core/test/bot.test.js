import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, chooseBotMove } from '../index.js';
test('all bot difficulties return a legal move and preserve history',()=>{
  for(const difficulty of ['easy','medium','hard']){
    const game=createGame();game.move('e4');game.move('e5');game.move('Nf3');
    const before=game.fen(),history=game.history();
    const move=chooseBotMove(game,difficulty);
    assert.ok(move);assert.equal(game.fen(),before);assert.deepEqual(game.history(),history);
    assert.ok(game.move({from:move.from,to:move.to,...(move.promotion?{promotion:move.promotion}:{})}));
  }
});
test('local bot finds a forced immediate checkmate and returns null for finished games',()=>{
  const game=createGame();for(const move of ['f3','e5','g4'])game.move(move);
  const choice=chooseBotMove(game,'medium');assert.equal(choice.from,'d8');assert.equal(choice.to,'h4');
  game.move(choice);assert.equal(game.isCheckmate(),true);assert.equal(chooseBotMove(game,'hard'),null);
});
