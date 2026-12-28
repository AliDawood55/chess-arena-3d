import {Chess} from 'chess.js';
export type ReplayMove={from_square:string;to_square:string;promotion:string|null;fen_after:string};
type Entry={initialFen:string;version?:number;prefix:ReplayMove[];chess:Chess};
const MAX_GAMES=32,MAX_PLIES=512;
// Copy only the replay fields. Never retain mutable query rows or serialize
// every position twice on the hot path.
function copy({from_square,to_square,promotion,fen_after}:ReplayMove){
 return {from_square,to_square,promotion,fen_after};
}
function same(a:ReplayMove,b:ReplayMove){
 return a.from_square===b.from_square&&a.to_square===b.to_square&&a.promotion===b.promotion&&a.fen_after===b.fen_after;
}
function matches(entry:Entry,history:readonly ReplayMove[],version?:number){
 const extra=history.length-entry.prefix.length;
 if(extra<0||history.length>MAX_PLIES)return false;
 // Manual clock presses can advance the version without adding a ply.
 if(entry.version===undefined?version!==undefined:version===undefined||version-entry.version<extra)return false;
 return entry.prefix.every((move,i)=>same(move,history[i]));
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
 take(id:string,initialFen:string,currentFen:string,history:readonly ReplayMove[],version?:number){
  const entry=this.entries.get(id);this.entries.delete(id);
  if(entry&&entry.initialFen===initialFen&&matches(entry,history,version)){
   replay(entry.chess,history,entry.prefix.length);
   if(entry.chess.fen()===currentFen){this.hits++;return entry.chess;}
   // Do not trust an unexpected cached state. Rebuild from the ledger.
  }
  this.misses++;
  const chess=new Chess(initialFen);replay(chess,history);
  if(chess.fen()!==currentFen)throw Error('Stored game state is inconsistent');
  return chess;
 }
 // Only after commit. Cache is a performance hint, never a state store.
 remember(id:string,initialFen:string,history:readonly ReplayMove[],chess:Chess,version?:number){
  if(history.length>MAX_PLIES){this.entries.delete(id);return;}
  this.entries.delete(id);
  this.entries.set(id,{initialFen,version,prefix:history.map(copy),chess});
  while(this.entries.size>MAX_GAMES)this.entries.delete(this.entries.keys().next().value!);
 }
 forget(id:string){this.entries.delete(id);}
}
