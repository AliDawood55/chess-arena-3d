import test from 'node:test';
import assert from 'node:assert/strict';
import { BOARD_Y, CASTLE_DURATION, CASTLE_CLEARANCE, boardKey, moveDuration, planTransitions, sampleMotion, squarePosition } from '../../apps/web/src/motion.js';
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
 assert.equal(moveDuration('a1','h8'),1300);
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

test('castling paths keep king and rook separated on all four castles',()=>{
 const cases=[
  ['w','O-O','g1','f1'],['w','O-O-O','c1','d1'],
  ['b','O-O','g8','f8'],['b','O-O-O','c8','d8']
 ];
 for(const [color,san,kingTo,rookTo] of cases){
  const fen='r3k2r/8/8/8/8/8/8/R3K2R '+color+' KQkq - 0 1';
  const {steps}=plan(fen,[san]),step=steps[0];
  assert.equal(step.duration,CASTLE_DURATION);
  const [king,rook]=step.tracks;
  assert.equal(rook.castleRook,true);
  const at=(track,t)=>sampleMotion(track,t);
  const point=s=>{const [x,z]=squarePosition(s);return {x,y:BOARD_Y,z};};
  const close=(actual,expected)=>{for(const axis of ['x','y','z'])assert.ok(Math.abs(actual[axis]-expected[axis])<1e-9);};
  close(at(king,0),point(king.from));close(at(rook,0),point(rook.from));
  close(at(king,.40),point(kingTo));close(at(rook,.40),point(rook.from));
  close(at(king,1),point(kingTo));close(at(rook,1),point(rookTo));
  assert.ok(CASTLE_CLEARANCE>=1.67);
  // Conservative bounds for all validated GLBs: .95 units wide and up to
  // 1.6 units tall with origin tolerance of .035 on either piece.
  // Sampling both tracks throughout the shared timeline catches crossings.
  for(let i=0;i<=2000;i++){
   const t=i/2000,k=at(king,t),r=at(rook,t);
   const separated=Math.abs(k.x-r.x)>=.95-1e-9||
      Math.abs(k.z-r.z)>=.95-1e-9||Math.abs(k.y-r.y)>=1.67;
   assert.ok(separated,color+' '+san+' overlap at progress '+t);
  }
 }
});

test('quintic motion settles gently and catches up after dropped frames',()=>{
 const track={from:'a2',to:'a4',type:'p'};
 assert.equal(moveDuration('a2','a3'),850);
 assert.equal(moveDuration('a2','a4'),920);
 assert.ok(Math.abs(sampleMotion(track,.01).z-2.5)<.00003);
 assert.ok(Math.abs(sampleMotion(track,.99).z-.5)<.00003);
 const frames=[0,.07,.51,.92,1.8].map(t=>sampleMotion(track,t));
 for(let i=1;i<frames.length;i++)assert.ok(frames[i].z<frames[i-1].z);
 assert.deepEqual(frames.at(-1),{x:-3.5,y:BOARD_Y,z:.5});
});
