import { Chess } from 'chess.js';
export { Chess };
export const createGame = (fen) => fen ? new Chess(fen) : new Chess();
export const legalMoves = (game, from) => game.moves({ square: from, verbose: true });
export function playMove(game, from, to, promotion) {
  if (game.isGameOver()) return null;
  try { return game.move({ from, to, ...(promotion ? { promotion } : {}) }); }
  catch { return null; }
}
export function status(game) {
  if (game.isCheckmate()) return { over: true, winner: game.turn() === 'w' ? 'b' : 'w', reason: 'checkmate' };
  if (game.isDraw()) return { over: true, winner: null, reason: 'draw' };
  return { over: false, turn: game.turn(), check: game.isCheck() };
}
const value = { p:100, n:320, b:330, r:500, q:900, k:0 };
function evaluate(game, color) {
  if (game.isCheckmate()) return game.turn() === color ? -100000 : 100000;
  if (game.isDraw()) return 0;
  return game.board().flat().reduce((sum,p) => {
    if (!p) return sum;
    const rank = Number(p.square[1]);
    const file = p.square.charCodeAt(0) - 97;
    const central = 7 - (Math.abs(file - 3.5) + Math.abs(rank - 4.5));
    return sum + (p.color === color ? 1 : -1) * (value[p.type] + (p.type === 'k' ? 0 : 3 * central));
  }, 0);
}
// Prototype bot only: material/centrality minimax; not Stockfish or a rated engine.
export function chooseBotMove(game, difficulty = 'medium') {
  if (game.isGameOver()) return null;
  const moves = game.moves({ verbose: true });
  if (!moves.length) return null;
  if (difficulty === 'easy') return moves[Math.floor(Math.random() * moves.length)];
  const color = game.turn();
  let best = -Infinity, chosen = moves[0];
  for (const move of moves) {
    game.move(move);
    let score;
    if (game.isGameOver()) score = evaluate(game, color);
    else {
      score = Infinity;
      for (const reply of game.moves({ verbose: true })) {
        game.move(reply);
        score = Math.min(score, evaluate(game, color));
        game.undo();
        if (score <= best) break;
      }
    }
    game.undo();
    if (score > best) { best = score; chosen = move; }
  }
  return chosen;
}
