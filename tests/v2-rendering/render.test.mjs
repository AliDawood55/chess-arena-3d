import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {BufferAttribute,BufferGeometry,Mesh,DynamicDrawUsage} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {shareTileGeometry} from '../../apps/web/src/asset-geometry.js';
import {startupFence} from '../../apps/web/src/render-startup.js';
import {disposeRoyalRoots} from '../../apps/web/src/royal-assets.js';

function gpu(){
  const sync={};
  return {
    SYNC_GPU_COMMANDS_COMPLETE:1,TIMEOUT_EXPIRED:2,CONDITION_SATISFIED:3,WAIT_FAILED:4,
    result:2,deleted:0,polls:0,
    fenceSync(type,flags){assert.equal(type,1);assert.equal(flags,0);return sync;},
    clientWaitSync(handle,flags,timeout){
      assert.equal(handle,sync);
      assert.equal(flags,0);
      assert.equal(timeout,0);
      this.polls++;
      return this.result;
    },
    deleteSync(handle){assert.equal(handle,sync);this.deleted++;}
  };
}

test('a busy GPU never blocks or indefinitely postpones the procedural board',()=>{
  let time=100;
  const gl=gpu(),work=startupFence(gl,()=>time);
  assert.equal(work.defer(),true);
  time+=150;
  assert.equal(work.defer(),false);
  assert.equal(work.defer(),false);
  work.release();
  assert.equal(gl.polls,1);
  assert.equal(gl.deleted,1);
});

test('ready, failed, missing and explicitly released fences allow immediate rendering',()=>{
  for(const action of ['ready','failed','missing','release']){
    const gl=gpu();
    if(action==='missing')gl.fenceSync=()=>null;
    const work=startupFence(gl,()=>0);
    if(action==='release')work.release();
    if(action==='failed')gl.result=gl.WAIT_FAILED;
    if(action==='ready')gl.result=gl.CONDITION_SATISFIED;
    assert.equal(work.defer(),false);
    work.release();
    assert.equal(gl.deleted,action==='missing'?0:1);
  }
});

function tile(){
  const g=new BufferGeometry();
  for(const name of ['position','normal','uv']){
    const size=name==='uv'?2:3;
    const data=new Float32Array(3*size+1);
    data[0]=123;
    g.setAttribute(name,new BufferAttribute(data.subarray(1),size));
  }
  g.setIndex(new BufferAttribute(new Uint16Array([0,1,2]),1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return new Mesh(g);
}

test('equal tiles share only geometry, with one disposal per board and no global cache',()=>{
  const a=tile(),b=tile(),other=tile();
  b.position.x=3;
  new Float32Array(b.geometry.attributes.uv.array.buffer)[0]=456;
  shareTileGeometry([a,b]);
  shareTileGeometry([other]);
  assert.equal(a.geometry,b.geometry);
  assert.notEqual(a.geometry,other.geometry);
  assert.notEqual(a.material,b.material);
  assert.equal(b.position.x,3);
  let count=0;
  a.geometry.addEventListener('dispose',()=>count++);
  disposeRoyalRoots([a,b]);
  assert.equal(count,1);
});

test('distinct bytes, layouts, bounds or mutable geometry stay separate',()=>{
  for(const change of [
    g=>g.attributes.position.array[2]=-0,
    g=>g.attributes.uv.array[5]=1,
    g=>g.attributes.normal.array[0]=1,
    g=>g.index.array[2]=0,
    g=>g.attributes.uv.normalized=true,
    g=>g.setDrawRange(1,2),
    g=>g.addGroup(0,3,0),
    g=>g.attributes.normal.setUsage(DynamicDrawUsage),
    g=>g.boundingSphere.radius++,
    g=>g.morphAttributes.position=[g.attributes.position],
    g=>g.setAttribute('custom',g.attributes.uv)
  ]){
    const a=tile(),b=tile();
    change(b.geometry);
    shareTileGeometry([a,b]);
    assert.notEqual(a.geometry,b.geometry,String(change));
  }
});

test('Royal GLB preserves every square, transform, material and attribute byte',async()=>{
  const bytes=await readFile(new URL('../../apps/web/public/models/royal/board.glb',import.meta.url));
  // No image decoder is needed to inspect the real mesh buffers in Node.
  const loader=new GLTFLoader();
  loader.register(()=>({name:'geometry-only',loadTexture:()=>Promise.resolve(null)}));
  const {scene}=await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
  const tiles=[];
  scene.traverse(o=>{if(o.isMesh&&/^square_[a-h][1-8]$/.test(o.name))tiles.push(o);});
  const before=tiles.map(o=>({name:o.name,geometry:o.geometry,matrix:o.matrix.clone(),material:o.material}));
  assert.equal(new Set(before.map(o=>o.name)).size,64);
  shareTileGeometry(tiles);
  assert.ok(new Set(tiles.map(o=>o.geometry)).size<64);
  for(const [i,o] of tiles.entries()){
    const prior=before[i];
    assert.equal(o.name,prior.name);
    assert.equal(o.material,prior.material);
    assert.ok(o.matrix.equals(prior.matrix));
    assert.deepEqual(o.geometry.index.array,prior.geometry.index.array);
    for(const [key,a] of Object.entries(prior.geometry.attributes)){
      assert.deepEqual(o.geometry.attributes[key].array,a.array);
    }
  }
  disposeRoyalRoots([scene]);
});
