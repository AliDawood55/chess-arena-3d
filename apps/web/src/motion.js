// Presentation-only planning. Chess.js and the server remain authoritative.
const FILES='abcdefgh';
export const BOARD_Y=.102;
export const MAX_CATCH_UP=4;
export const squarePosition=s=>[FILES.indexOf(s[0])-3.5,4.5-Number(s[1])];
const mapBoard=board=>new Map(board.flat().filter(Boolean).map(p=>[p.square,{square:p.square,color:p.color,type:p.type}]));
const mapKey=map=>[...map.values()].map(p=>p.square+p.color+p.type).sort().join('|');
export const boardKey=board=>mapKey(mapBoard(board));
const moveKey=m=>m.from+m.to+(m.promotion||'');
const samePrefix=(oldMoves,newMoves)=>oldMoves.length<=newMoves.length&&oldMoves.every((m,i)=>moveKey(m)===moveKey(newMoves[i]));
export function moveDuration(from,to){
  const [x,z]=squarePosition(from),[tx,tz]=squarePosition(to);
  // Short moves take about 0.85s; long moves approach 1.3 seconds.
  return Math.min(1300,Math.round(780+Math.hypot(tx-x,tz-z)*70));
}
export const CASTLE_DURATION=1650;
// GLB validation permits pieces up to 1.6 units high and bases within 0.035
// of their origin. Leave extra clearance when the rook crosses the king.
export const CASTLE_CLEARANCE=1.8;
const clamp01=t=>Math.max(0,Math.min(1,t));
const smooth=t=>{t=clamp01(t);return t*t*(3-2*t);};
export function sampleMotion(track,progress){
  const t=clamp01(progress);
  const [x,z]=squarePosition(track.from),[tx,tz]=squarePosition(track.to);
  if(track.castleRook){
    // King lands first. Rook rises vertically, crosses above the king,
    // then descends onto its own square. Each phase starts and ends at rest.
    const travel=smooth((t-.55)/.30);
    const height=t<.55?smooth((t-.40)/.15):1-smooth((t-.85)/.15);
    return {x:x+(tx-x)*travel,y:BOARD_Y+CASTLE_CLEARANCE*height,z:z+(tz-z)*travel};
  }
  const phase=track.castle?clamp01(t/.40):t;
  // Keep the validated castle path. Other moves settle with zero endpoint acceleration.
  const u=track.castle?smooth(phase):phase**3*(10+phase*(-15+6*phase));
  const lift=track.type==='n'?1.17:track.castle?.28:.12;
  return {x:x+(tx-x)*u,y:BOARD_Y+Math.sin(Math.PI*phase)**(track.castle||track.type==='n'?2:3)*lift,z:z+(tz-z)*u};
}
// Only mark the king after a validated checking move, including replay plies.
export function checkedKing(board,move){
  if(!/[+#]$/.test(move?.san))return null;
  return board.flat().find(p=>p?.type==='k'&&p.color!==move.color)?.square??null;
}
function planStep(map,move){
  const moving=map.get(move.from);
  if(!moving||moving.color!==move.color||moving.type!==move.piece)return null;
  const next=new Map(map);
  const flags=move.flags||'';
  const capturedSquare=flags.includes('e')?move.to[0]+move.from[1]:move.to;
  const captured=next.get(capturedSquare);
  if(captured&&captured.color===moving.color)return null;
  if(!!move.captured!==!!captured||(captured&&captured.type!==move.captured))return null;
  if(captured)next.delete(capturedSquare);
  next.delete(move.from);
  const castle=flags.includes('k')||flags.includes('q');
  const tracks=[{from:move.from,to:move.to,type:moving.type,castle}];
  if(castle){
    const rank=move.from[1],rookFrom=(flags.includes('k')?'h':'a')+rank,rookTo=(flags.includes('k')?'f':'d')+rank;
    const rook=next.get(rookFrom);
    if(!rook||rook.type!=='r'||rook.color!==moving.color||next.has(rookTo))return null;
    next.delete(rookFrom);next.set(rookTo,{...rook,square:rookTo});
    tracks.push({from:rookFrom,to:rookTo,type:'r',castle:false,castleRook:true});
  }
  if(next.has(move.to))return null;
  next.set(move.to,{...moving,square:move.to,type:move.promotion||moving.type});
  const sound=move.san?.endsWith('#')?'mate':move.san?.endsWith('+')?'check':move.promotion?'promote':castle?'castle':captured?'capture':'land';
  return {sound,move:{from:move.from,to:move.to,promotion:move.promotion},tracks,captured:captured?capturedSquare:null,capturePiece:captured?{color:captured.color,type:captured.type}:null,
    duration:castle?CASTLE_DURATION:Math.max(...tracks.map(t=>moveDuration(t.from,t.to))),next,after:[...next.values()]};
}
// Return [] for a repeated render, null for a discontinuity, or a validated
// sequence of animation steps. Never infer a move solely from matching pieces.
export function planTransitions(previousBoard,nextBoard,previousMoves,nextMoves){
  if(!samePrefix(previousMoves,nextMoves))return null;
  const added=nextMoves.slice(previousMoves.length);
  if(added.length>MAX_CATCH_UP)return null;
  let map=mapBoard(previousBoard);
  const steps=[];
  for(const move of added){
    const step=planStep(map,move);
    if(!step)return null;
    map=step.next;steps.push(step);
  }
  if(mapKey(map)!==boardKey(nextBoard))return null;
  return steps;
}
