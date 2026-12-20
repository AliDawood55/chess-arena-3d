import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, playMove, legalMoves, chooseBotMove, status } from '../index.js';
test('initial position has 20 legal moves and e2 pawn has two moves', () => {
  const game = createGame();
  assert.equal(game.moves().length, 20);
  assert.deepEqual(legalMoves(game,'e2').map(m=>m.to).sort(), ['e3','e4']);
});
test('illegal move is rejected and state stays intact', () => {
  const game = createGame(); const before = game.fen();
  assert.equal(playMove(game,'e2','e5'), null);
  assert.equal(game.fen(), before);
});
test('checkmate ends the game and declares black winner', () => {
  const game = createGame();
  for (const move of ['f3','e5','g4','Qh4#']) game.move(move);
  assert.deepEqual(status(game), {over:true,winner:'b',reason:'checkmate'});
});
test('castling, en passant and promotion are legal when permitted', () => {
  const castle = createGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.ok(playMove(castle,'e1','g1')); assert.equal(castle.get('f1').type,'r');
  const ep = createGame(); for (const m of ['e4','a6','e5','d5']) ep.move(m);
  assert.ok(playMove(ep,'e5','d6')); assert.equal(ep.get('d5'),undefined);
  const promotion = createGame('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
  assert.ok(playMove(promotion,'a7','a8','n')); assert.equal(promotion.get('a8').type,'n');
});
test('bot proposes a legal move without changing the game', () => {
  const game = createGame(); game.move('e4'); const before = game.fen();
  const legal = game.moves({verbose:true}).map(m=>m.lan);
  const move = chooseBotMove(game,'medium'); assert.ok(legal.includes(move.lan));
  assert.equal(game.fen(),before); assert.equal(game.history().length,1);
});
