import {createGame,playMove} from '@arena/chess-core';
import {localClock} from './local-clock.js';
const key='arena.local-match.v1';
const presets=['3+0','5+0','10+0','15+10'];
export function decodeLocalSave(raw){
 if(typeof raw!=='string'||raw.length>500000)return null;
 try{
  const v=JSON.parse(raw);
  if(v?.version!==1||!['local','bot'].includes(v.mode)||!['easy','medium','hard'].includes(v.difficulty)||
    !['off','manual','automatic'].includes(v.clockMode)||!presets.includes(v.preset)||
    !Array.isArray(v.moves)||v.moves.length<1||v.moves.length>2048)return null;
  const game=createGame();
  for(const m of v.moves){
   if(!m||!/^([a-h][1-8])$/.test(m.from)||!/^([a-h][1-8])$/.test(m.to)||(m.promotion&&!['q','r','b','n'].includes(m.promotion))||
      !playMove(game,m.from,m.to,m.promotion))return null;
  }
  if(game.isGameOver()||game.fen()!==v.fen)return null;
  if(v.clockMode!=='off'&&(!v.clock||v.clock.history?.length!==v.moves.length))return null;
  const timer=localClock(v.clockMode,v.preset,undefined,v.clock);
  if(timer?.expired())return null;
  return {game,timer,mode:v.mode,difficulty:v.difficulty,clockMode:v.clockMode,preset:v.preset,moves:v.moves};
 }catch{return null;}
}
export function readLocalSave(){try{return decodeLocalSave(localStorage.getItem(key));}catch{return null;}}
export function clearLocalSave(){try{localStorage.removeItem(key);}catch{}}
export function saveLocalMatch(game,options,timer){
 try{
  if(!game.history().length||game.isGameOver()||game.history().length>2048){clearLocalSave();return;}
  const moves=game.history({verbose:true}).map(m=>({from:m.from,to:m.to,...(m.promotion?{promotion:m.promotion}:{})}));
  localStorage.setItem(key,JSON.stringify({version:1,...options,moves,fen:game.fen(),clock:timer?.serialize()||null}));
 }catch{/* Local storage failure never stops a live game. */}
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const onlineKey=id=>'arena.active-online.v1:'+id;
export function rememberOnline(id,game){
 if(!uuid.test(id||'')||!uuid.test(game||''))return;
 try{localStorage.setItem(onlineKey(id),game);}catch{}
}
export function readOnline(id){
 if(!uuid.test(id||''))return null;
 try{const game=localStorage.getItem(onlineKey(id));return uuid.test(game||'')?game:null;}catch{return null;}
}
export function clearOnline(id){if(uuid.test(id||''))try{localStorage.removeItem(onlineKey(id));}catch{}}
