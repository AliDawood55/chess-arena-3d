import test from 'node:test';
import assert from 'node:assert/strict';
import {PerspectiveCamera,Vector3} from 'three';
import {createGame} from '@arena/chess-core';
import {frameBoard,playerOrbitLimits} from '../../apps/web/src/framing.js';
import {checkedKing} from '../../apps/web/src/motion.js';
import {sampleCapture} from '../../apps/web/src/captured-pieces.js';

test('checked king follows check, escape and mate in validated history',()=>{
  const game=createGame();
  for(const [san,square] of [['e4',null],['d5',null],['Bb5+','e8'],['c6',null]]){
    const move=game.move(san);
    assert.equal(checkedKing(game.board(),move),square);
  }
  game.reset();
  for(const san of ['f3','e5','g4','Qh4#'])game.move(san);
  assert.equal(checkedKing(game.board(),game.history({verbose:true}).at(-1)),'e1');
});

test('cross-board captures clear the army and limit peak tray speed',()=>{
  let last=sampleCapture('h8','b',15,0);
  for(let i=1;i<=1000;i++){
    const p=sampleCapture('h8','b',15,i/1000);
    const speed=Math.hypot(p.x-last.x,p.z-last.z)*1000;
    if(speed>0)assert.ok(p.y>1.8);
    assert.ok(speed<36);
    last=p;
  }
});

test('timed camera fits both seats, trays, frame and clock casing with compact bottom clearance',()=>{
  for(const [w,h] of [[320,568],[390,844],[568,320],[844,390],[768,1024],[700,720],[910,780],[1280,800]]){
    for(const black of [false,true]){
      const camera=new PerspectiveCamera(),compact=w/h<1.18,sign=black?-1:1;
      frameBoard(camera,w,h,black,true);
      function inside(point,margin=0){
        const v=point.project(camera);
        assert.ok(Math.abs(v.x)<1&&Math.abs(v.y)<1&&h*(1+v.y)/2>=margin,w+'x'+h+' '+v.toArray());
      }
      for(const x of [-1,1])for(const z of [-1,1]){
        inside(new Vector3(x*4.45,.1,z*4.45));
        inside(new Vector3(x*5.85,.1,z*2.8));
        for(const y of [0,1.8]){
          const corner=new Vector3(x*1.77,y,z<0?-.8:1.15)
            .applyAxisAngle(new Vector3(0,1,0),(black?Math.PI:0)-(compact?.12:.27))
            .add(new Vector3(sign*(compact?3.7:8.42),-.78,sign*(compact?5.95:1.22)));
          inside(corner,compact?54:0);
        }
      }
    }
  }
});

test('mirrored seat cameras have matching framing, narrow lenses and bounded orbit',()=>{
 for(const [w,h] of [[320,740],[390,844],[768,1024],[1280,800],[844,390],[1440,960]])for(const timed of [false,true]){
  const white=new PerspectiveCamera(),black=new PerspectiveCamera();
  const a=frameBoard(white,w,h,false,timed),b=frameBoard(black,w,h,true,timed);
  assert.deepEqual(a,b);assert.ok(white.fov<=64.01);
  assert.ok(Math.abs(white.position.z+black.position.z)<1e-9);
  assert.equal(white.position.y,black.position.y);
  for(const [x,y,z] of [[-4.45,.1,4.45],[4.45,.1,-4.45],[5.85,1,2.8]]){
   const p=new Vector3(x,y,z).project(white),q=new Vector3(-x,y,-z).project(black);
   assert.ok(p.distanceTo(q)<1e-9);
  }
  for(const [side,frame] of [[false,a],[true,b]]){
   const limits=playerOrbitLimits(side,true,frame.distance,frame.pitch),center=side?Math.PI:0;
   assert.ok(limits.minAzimuthAngle<center&&limits.maxAzimuthAngle>center);
   assert.ok(limits.maxAzimuthAngle-limits.minAzimuthAngle<Math.PI/2);
   assert.equal(limits.minDistance,frame.distance);
   assert.ok(limits.maxDistance>=frame.distance);
   assert.ok(limits.minPolarAngle<Math.PI/2-frame.pitch&&limits.maxPolarAngle>Math.PI/2-frame.pitch);
   assert.equal(playerOrbitLimits(side,false,frame.distance,frame.pitch).minAzimuthAngle,-Infinity);
  }
 }
});
