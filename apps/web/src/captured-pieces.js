import {BOARD_Y,squarePosition} from './motion.js';

// Inventory comes from validated verbose chess history, not from missing
// squares (which would miscount promotions and custom starting positions).
export function capturedPieces(history){
 const result={w:[],b:[]};
 for(const move of history){
  if((move.color==='w'||move.color==='b')&&['p','n','b','r','q'].includes(move.captured))
   result[move.color==='w'?'b':'w'].push(move.captured);
 }
 return result;
}
export const TRAY_SCALE=.54;
export const TRAY_CENTER=5.14;
export const TRAY_WIDTH=1.42;
export const TRAY_LENGTH=5.6;
export function captureSlot(color,index,blackView=false){
 // Two columns of eight slots. White captured pieces on viewer's right,
 // black captured pieces on viewer's left at the default viewing angle.
 const sign=color==='w'?1:-1,view=blackView?-1:1;
 return {x:view*sign*(TRAY_CENTER+(index%2?.30:-.30)),y:BOARD_Y,z:view*(-2.38+Math.floor(index/2)*.68)};
}
const clamp=t=>Math.max(0,Math.min(1,t));
const smooth=t=>{t=clamp(t);return t*t*(3-2*t);};
export function sampleCapture(square,color,index,progress,blackView=false){
 const [x,z]=squarePosition(square),end=captureSlot(color,index,blackView);
 const t=clamp(progress),lift=smooth((t-.18)/.30),travel=smooth((t-.48)/.34),drop=smooth((t-.82)/.18);
 return {x:x+(end.x-x)*travel,z:z+(end.z-z)*travel,
  y:BOARD_Y+1.8*lift*(1-drop),scale:1+(TRAY_SCALE-1)*lift};
}
export function markCaptured(host,inventory){
 host.dataset.capturedWhite=String(inventory.w.length);
 host.dataset.capturedBlack=String(inventory.b.length);
}
