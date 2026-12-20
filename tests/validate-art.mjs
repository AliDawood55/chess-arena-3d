import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Box3,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {Chess} from 'chess.js';
import {planTransitions,sampleMotion} from '../apps/web/src/motion.js';

const folder=new URL('../apps/web/public/models/royal/',import.meta.url);
const manifest=JSON.parse(await readFile(new URL('manifest.json',folder)));
const bounds=new Map();
assert.equal(Object.keys(manifest.files).length,14);
for(const [file,bytes] of Object.entries(manifest.files)){
  assert.match(file,/^(board|hall|[wb][prnbqk])\.glb$/);
  const data=await readFile(new URL(file,folder));
  assert.equal(data.length,bytes);
  assert.equal(data.readUInt32LE(0),0x46546c67);
  assert.equal(data.readUInt32LE(8),bytes);
  const json=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
  assert.ok(json.meshes.length);
  assert.ok([...(json.images||[]),...json.buffers].every(asset=>!asset.uri));
  if(file==='board.glb'||file==='hall.glb')continue;
  const {scene}=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+bytes),'');
  if(file.startsWith('b'))scene.rotation.y=Math.PI;
  const box=new Box3().setFromObject(scene,true);
  const size=box.getSize(new Vector3());
  assert.ok(Math.abs(box.min.y)<.001&&size.y<1.6&&size.y>.65,file);
  assert.ok(Math.max(...[box.min.x,box.max.x,box.min.z,box.max.z].map(Math.abs))<.475,file);
  bounds.set(file.slice(0,2),box);
}
for(const color of 'wb'){
  let height=0;
  for(const piece of 'prnbqk'){
    const box=bounds.get(color+piece);
    assert.ok(box.max.y>height);
    height=box.max.y;
    assert.ok(Math.abs(bounds.get('w'+piece).max.y-height)<.001);
  }
  for(const san of ['O-O','O-O-O']){
    const chess=new Chess('r3k2r/8/8/8/8/8/8/R3K2R '+color+' KQkq - 0 1');
    const prior=chess.board(),move=chess.move(san);
    const [plan]=planTransitions(prior,chess.board(),[],[move]);
    for(let i=0;i<=2000;i++){
      const [king,rook]=plan.tracks.map(track=>{
        const {x,y,z}=sampleMotion(track,i/2000);
        return bounds.get(color+track.type).clone().translate(new Vector3(x,y,z));
      });
      assert.ok(!king.intersectsBox(rook),color+san+' frame '+i);
    }
  }
}
console.log('Verified 14 embedded assets, piece dimensions and four castling paths');
