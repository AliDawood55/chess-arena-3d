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
// Local browser bot; the worker runs this bounded search away from the UI thread.
export function chooseBotMove(game, difficulty = 'medium') {
  if (game.isGameOver()) return null;
  const moves = game.moves({ verbose: true });
  if (!moves.length) return null;
  if (difficulty === 'easy') return moves[Math.floor(Math.random() * moves.length)];
  const color=game.turn(),depthLimit=difficulty==='hard'?3:2;
  const deadline=Date.now()+(difficulty==='hard'?1200:650),nodeLimit=difficulty==='hard'?9000:4000;
  const stop=Symbol('search budget');let nodes=0,chosen=moves[0];
  const order=ms=>ms.sort((a,b)=>(value[b.captured]||0)+(b.promotion?800:0)-(value[a.captured]||0)-(a.promotion?800:0));
  function search(depth,alpha,beta,ply){
    if(++nodes>nodeLimit||Date.now()>=deadline)throw stop;
    if(game.isCheckmate())return game.turn()===color?-100000+ply:100000-ply;
    if(game.isDraw())return 0;
    if(depth===0)return evaluate(game,color);
    const maximizing=game.turn()===color;let best=maximizing?-Infinity:Infinity;
    for(const move of order(game.moves({verbose:true}))){
      game.move(move);let score;
      try{score=search(depth-1,alpha,beta,ply+1);}finally{game.undo();}
      if(maximizing){best=Math.max(best,score);alpha=Math.max(alpha,best);}
      else{best=Math.min(best,score);beta=Math.min(beta,best);}
      if(alpha>=beta)break;
    }
    return best;
  }
  for(let depth=1;depth<=depthLimit;depth++){
    let best=-Infinity,candidate=chosen;
    try{
      const ordered=order([...moves]);const index=ordered.findIndex(m=>m.from===chosen.from&&m.to===chosen.to&&m.promotion===chosen.promotion);
      if(index>0)ordered.unshift(...ordered.splice(index,1));
      for(const move of ordered){
        game.move(move);let score;
        try{score=search(depth-1,best,Infinity,1);}finally{game.undo();}
        if(score>best){best=score;candidate=move;}
      }
      chosen=candidate;if(best>=99999)break;
    }catch(error){if(error!==stop)throw error;break;}
  }
  return chosen;
}
