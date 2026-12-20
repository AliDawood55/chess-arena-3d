import { createGame, chooseBotMove } from '@arena/chess-core';
self.addEventListener('message',event=>{
  try{
    const {moves,difficulty}=event.data;
    const game=createGame();
    for(const m of moves)game.move({from:m.slice(0,2),to:m.slice(2,4),...(m.length===5?{promotion:m.slice(4)}:{})});
    const move=chooseBotMove(game,difficulty);
    self.postMessage({move:move?{from:move.from,to:move.to,...(move.promotion?{promotion:move.promotion}:{})}:null});
  }catch{self.postMessage({error:'Local bot failed'});}
});
