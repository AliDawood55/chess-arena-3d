import {BadRequestException} from '@nestjs/common';
import {Chess} from 'chess.js';

// Presets are server-owned and immutable once the invitation is created.
// No client timestamp, time balance or increment is accepted.
const presets={
 untimed:null,
 '3+2':{initialMs:180000,incrementMs:2000},
 '5+3':{initialMs:300000,incrementMs:3000},
 '10+5':{initialMs:600000,incrementMs:5000},
 '15+10':{initialMs:900000,incrementMs:10000}
} as const;
export type ClockPreset=keyof typeof presets;
export type ClockRow={clock_preset:ClockPreset;white_ms:number|null;black_ms:number|null;turn_started_at:Date|null;state:'waiting'|'active'|'finished';current_fen:string};
export type ClockView={whiteMs:number;blackMs:number;running:'w'|'b'|null;initialMs:number;incrementMs:number};
export function parsePreset(value:unknown):ClockPreset {
 if(value===undefined)return 'untimed';
 if(typeof value!=='string'||!Object.hasOwn(presets,value))throw new BadRequestException('Unknown time control');
 return value as ClockPreset;
}
export const presetSettings=(preset:ClockPreset)=>presets[preset];
export function readClock(g:ClockRow,now:Date):ClockView|null {
 const p=presets[g.clock_preset];
 if(!p)return null;
 if(g.white_ms===null||g.black_ms===null)throw Error('Missing clock balances');
 const running=g.state==='active'?(g.current_fen.split(' ')[1]==='w'?'w':'b'):null;
 if(running&&!g.turn_started_at)throw Error('Missing running clock start');
 const elapsed=running?Math.max(0,now.getTime()-g.turn_started_at!.getTime()):0;
 return {whiteMs:Math.max(0,g.white_ms-(running==='w'?elapsed:0)),blackMs:Math.max(0,g.black_ms-(running==='b'?elapsed:0)),running,...p};
}
export function flagResult(fen:string,flagged:'w'|'b'){
 // Casual clock rule: a bare king cannot win on time. Also treat the
 // standard insufficient-material positions as draws. This is not a
 // complete solver for all theoretical FIDE dead positions.
 const chess=new Chess(fen),opponent=flagged==='w'?'b':'w';
 return chess.isInsufficientMaterial()||!chess.board().flat().some(p=>p?.color===opponent&&p.type!=='k')?'1/2-1/2':opponent==='w'?'1-0':'0-1';
}
