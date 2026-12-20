import test from 'node:test';
import assert from 'node:assert/strict';
import { BOARD_Y, boardKey, moveDuration, planTransitions, sampleMotion } from '../../apps/web/src/motion.js';
import { Chess } from '@arena/chess-core';

function plan(fen,moves){
 const chess=fen?new Chess(fen):new Chess(),before=chess.board();
 for(const move of moves)chess.move(move);
 return {chess,steps:planTransitions(before,chess.board(),[],chess.history({verbose:true}))};
}
test('a move eases along the board, with an arc and exact endpoints',()=>{
 const track={from:'e2',to:'e4',type:'p'};
 const a=sampleMotion(track,0),mid=sampleMotion(track,.5),b=sampleMotion(track,1);
 assert.deepEqual(a,{x:.5,y:BOARD_Y,z:2.5});
 assert.deepEqual(b,{x:.5,y:BOARD_Y,z:.5});
 assert.equal(mid.z,1.5);assert.ok(mid.y>BOARD_Y);
 assert.ok(sampleMotion(track,.1).z>2.4);
 assert.ok(moveDuration('e2','e4')>=650);
 assert.ok(moveDuration('a1','h8')<=980);
 assert.ok(sampleMotion({from:'g1',to:'f3',type:'n'},.5).y>mid.y);
});
test('two fast moves remain ordered and the last planned position is authoritative',()=>{
 const {chess,steps}=plan(null,['e4','e5']);
 assert.equal(steps.length,2);
 assert.equal(steps[0].tracks[0].from,'e2');
 assert.equal(steps[1].tracks[0].from,'e7');
 assert.equal(boardKey(steps[1].after),boardKey(chess.board()));
 const history=chess.history({verbose:true});
 assert.deepEqual(planTransitions(chess.board(),chess.board(),history,history),[]);
});
test('ordinary capture and en passant identify the correct captured square',()=>{
 const capture=plan(null,['e4','d5','exd5']).steps[2];
 assert.equal(capture.captured,'d5');
 assert.equal(capture.after.find(p=>p.square==='d5').color,'w');
 const ep=plan('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1',['exd6']).steps[0];
 assert.equal(ep.captured,'d5');
 assert.equal(ep.after.some(p=>p.square==='d5'),false);
 assert.equal(ep.after.find(p=>p.square==='d6').color,'w');
});
test('castling moves both king and rook and promotion lands a pawn before replacing it',()=>{
 for(const [san,kingTo,rookFrom,rookTo] of [['O-O','g1','h1','f1'],['O-O-O','c1','a1','d1']]){
  const step=plan('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',[san]).steps[0];
  assert.deepEqual(step.tracks.map(t=>[t.from,t.to]),[['e1',kingTo],[rookFrom,rookTo]]);
 }
 const promoted=plan('4k3/P7/8/8/8/8/8/4K3 w - - 0 1',['a8=Q+']).steps[0];
 assert.equal(promoted.tracks[0].type,'p');
 assert.equal(promoted.after.find(p=>p.square==='a8').type,'q');
});
test('undo, invalid state and long catch-up request a safe snap instead of fake moves',()=>{
 const chess=new Chess(),initial=chess.board();chess.move('e4');const history=chess.history({verbose:true});
 assert.equal(planTransitions(chess.board(),initial,history,[]),null);
 assert.equal(planTransitions(initial,initial,[],history),null);
 assert.equal(plan(null,['e4','e5','Nf3','Nc6','Bb5']).steps,null);
});
