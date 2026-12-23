import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {analyzeMonthlyGame,openMonthlyEngine} from '../scripts/monthly-engine.mjs';
function transcript(n=20){
 const chess=new Chess(),initial_fen=chess.fen(),moves=[];
 for(const san of ['e4','e5','Nf3','Nc6','Bb5','a6','Ba4','Nf6','O-O','Be7','Re1','b5','Bb3','d6','c3','O-O','h3','Nb8','d4','Nbd7'].slice(0,n)){
  const m=chess.move(san);moves.push({ply:moves.length+1,user_id:m.color==='w'?'white':'black',from_square:m.from,to_square:m.to,promotion:m.promotion||null,san:m.san,created_at:new Date(moves.length*1000)});
 }
 return {game:{white_id:'white',black_id:'black',state:'finished',competition:'tournament',initial_fen,current_fen:chess.fen(),reason:'resign'},moves};
}
test('analysis reconstructs authoritative history, ignores opening book and never issues a verdict',async()=>{
 const {game,moves}=transcript();let searches=0,closed=0;
 const evidence=await analyzeMonthlyGame(game,moves,{engineFactory:async()=>({search:async(fen,move)=>{searches++;const legal=new Chess(fen).moves({verbose:true})[0];return {best:move||legal.from+legal.to+(legal.promotion||''),score:{type:'cp',value:move?10:30}};},close:async()=>{closed++;}})});
 assert.equal(evidence.sampleStatus,'sampled');assert.equal(evidence.players.w.samples+evidence.players.b.samples,12);assert.ok(searches<=24);assert.equal(closed,1);assert.match(evidence.warning,/not proof/);assert.ok(evidence.players.w.positions.every(p=>p.ply>=9));assert.equal(evidence.verdict,undefined);
 const invalid=[...moves];invalid[0]={...invalid[0],user_id:'wrong'};
 await assert.rejects(analyzeMonthlyGame(game,invalid),/transcript mismatch/);
 const short=transcript(4);const limited=await analyzeMonthlyGame(short.game,short.moves,{engineFactory:async()=>{throw Error('Short match should not start engine');}});
 assert.equal(limited.sampleStatus,'limited');assert.equal(limited.shortResignation,true);assert.equal(limited.players.w.samples,0);
});
test('real pinned Stockfish WASM returns a legal result and bounded evidence',{skip:process.env.ARENA_TEST_STOCKFISH!=='1',timeout:120000},async()=>{
 const {game,moves}=transcript(12);
 const evidence=await analyzeMonthlyGame(game,moves,{engineFactory:openMonthlyEngine});
 assert.equal(evidence.players.w.samples+evidence.players.b.samples,4);
 for(const color of ['w','b'])for(const p of evidence.players[color].positions){assert.match(p.best,/^[a-h][1-8][a-h][1-8][qrbn]?$/);assert.ok(p.bestScore);assert.ok(p.playedScore);}
 console.log('MONTHLY_REAL_ENGINE '+JSON.stringify({engine:evidence.engine,positions:4,nodesPerSearch:evidence.nodesPerSearch,legal:true}));
});
