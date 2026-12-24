import {Chess} from 'chess.js';
export type ReplayMove={from_square:string;to_square:string;promotion:string|null;fen_after:string};
type Entry={initialFen:string;keys:string[];chess:Chess};
const MAX_GAMES=32,MAX_PLIES=512;
function key(move:ReplayMove){
 return JSON.stringify([move.from_square,move.to_square,move.promotion,move.fen_after]);
}
function replay(chess:Chess,history:readonly ReplayMove[],start=0){
 for(let i=start;i<history.length;i++){
  const m=history[i];
  chess.move({from:m.from_square,to:m.to_square,...(m.promotion?{promotion:m.promotion}:{})});
 }
}
// Each process owns its own small LRU. A cached Chess instance is checked out
// (removed) before use; failed transactions never put a mutation back.
// PostgreSQL's locked, authoritative history is always the input. Matching
// every prefix move keeps repetition history, castling and en passant intact.
export class GameReplayCache{
 private readonly entries=new Map<string,Entry>();
 private hits=0;
 private misses=0;
 get stats(){return {entries:this.entries.size,hits:this.hits,misses:this.misses};}
 take(id:string,initialFen:string,currentFen:string,history:readonly ReplayMove[]){
  const entry=this.entries.get(id);this.entries.delete(id);
  if(entry&&entry.initialFen===initialFen&&entry.keys.length<=history.length&&history.length<=MAX_PLIES&&entry.keys.every((k,i)=>k===key(history[i]))){
   replay(entry.chess,history,entry.keys.length);
   if(entry.chess.fen()===currentFen){this.hits++;return entry.chess;}
   // Do not trust an unexpected cached state. Rebuild from the ledger.
  }
  this.misses++;
  const chess=new Chess(initialFen);replay(chess,history);
  if(chess.fen()!==currentFen)throw Error('Stored game state is inconsistent');
  return chess;
 }
 // Only after commit. Cache is a performance hint, never a state store.
 remember(id:string,initialFen:string,history:readonly ReplayMove[],chess:Chess){
  if(history.length>MAX_PLIES){this.entries.delete(id);return;}
  this.entries.delete(id);
  this.entries.set(id,{initialFen,keys:history.map(key),chess});
  while(this.entries.size>MAX_GAMES)this.entries.delete(this.entries.keys().next().value!);
 }
 forget(id:string){this.entries.delete(id);}
}
