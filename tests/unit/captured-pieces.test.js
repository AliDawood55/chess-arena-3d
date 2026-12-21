import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from '@arena/chess-core';
import {PerspectiveCamera,Vector3} from 'three';
import {capturedPieces,captureSlot,sampleCapture,TRAY_SCALE,TRAY_CENTER,TRAY_WIDTH,TRAY_LENGTH} from '../../apps/web/src/captured-pieces.js';
import {frameBoard} from '../../apps/web/src/framing.js';
import {BOARD_Y} from '../../apps/web/src/motion.js';
test('captured inventory tracks actual piece colors, en passant, promotion and undo',()=>{
 const game=new Chess();
 for(const san of ['e4','d5','exd5','Qxd5'])game.move(san);
 assert.deepEqual(capturedPieces(game.history({verbose:true})),{w:['p'],b:['p']});
 game.undo();assert.deepEqual(capturedPieces(game.history({verbose:true})),{w:[],b:['p']});
 const ep=new Chess('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');ep.move('exd6');
 assert.deepEqual(capturedPieces(ep.history({verbose:true})),{w:[],b:['p']});
 const promo=new Chess('1r2k3/P7/8/8/8/8/8/4K3 w - - 0 1');promo.move('axb8=Q+');
 assert.deepEqual(capturedPieces(promo.history({verbose:true})),{w:[],b:['r']});
 assert.deepEqual(capturedPieces([]),{w:[],b:[]});
});
test('side racks have space for all fifteen captured pieces and mirror with orientation',()=>{
 for(const side of ['w','b'])for(const black of [false,true]){
  const slots=Array.from({length:15},(_,i)=>captureSlot(side,i,black));
  for(const a of slots){
   assert.ok(Math.abs(Math.abs(a.x)-TRAY_CENTER)+.475*TRAY_SCALE<TRAY_WIDTH/2);
   assert.ok(Math.abs(a.z)+.475*TRAY_SCALE<TRAY_LENGTH/2);
   assert.equal(Math.sign(a.x),(side==='w'?1:-1)*(black?-1:1));
  }
  for(let i=0;i<slots.length;i++)for(let j=i+1;j<slots.length;j++)
   assert.ok(Math.hypot(slots[i].x-slots[j].x,slots[i].z-slots[j].z)>.95*TRAY_SCALE);
  const start=sampleCapture('d5',side,3,0,black);
  assert.deepEqual(start,{x:-.5,z:-.5,y:BOARD_Y,scale:1});
  const end=sampleCapture('d5',side,3,1,black);
  const dest=captureSlot(side,3,black);
  for(const k of ['x','y','z'])assert.ok(Math.abs(end[k]-dest[k])<1e-9);
  assert.equal(end.scale,TRAY_SCALE);
 }
});
test('default camera fits the full tray extents at common desktop and mobile sizes',()=>{
 for(const [w,h] of [[1440,900],[1366,768],[390,844],[320,568],[844,390]])for(const black of [false,true]){
  const camera=new PerspectiveCamera();frameBoard(camera,w,h,black);
  for(const x of [-5.85,5.85])for(const z of [-2.8,2.8]){
   const p=new Vector3(x,BOARD_Y,z).project(camera);assert.ok(Math.abs(p.x)<1&&Math.abs(p.y)<1,w+'x'+h);
  }
 }
});
