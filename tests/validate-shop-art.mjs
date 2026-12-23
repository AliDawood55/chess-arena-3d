import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const catalog=JSON.parse(fs.readFileSync('assets/blender/shop_catalog.json','utf8'));
const server=fs.readFileSync('apps/api/src/shop-catalog.ts','utf8').match(/export const shopCatalog=([\s\S]+?) as const;/);
assert.ok(server);assert.deepEqual(JSON.parse(server[1]),catalog,'Server catalog must match Blender source');
const dir='apps/web/public/models/shop',manifest=JSON.parse(fs.readFileSync(join(dir,'manifest.json')));
const keys=[...'wb'].flatMap(c=>[...'prnbqk'].map(t=>c+t));
assert.equal(catalog.length,20);assert.equal(new Set(catalog.map(p=>p.id)).size,20);
assert.equal(new Set(catalog.map(p=>p.motif)).size,20);
assert.deepEqual(Object.keys(manifest.packs).sort(),catalog.map(p=>p.id).sort());
const hashes=new Set(),previews=new Set();
let total=0,meshes=0,triangles=0;
for(const p of catalog){
 const bytes=fs.readFileSync(join(dir,p.id+'.glb'));total+=bytes.length;
 assert.equal(bytes.length,manifest.packs[p.id]);assert.ok(bytes.length<3*1024*1024);
 assert.equal(bytes.readUInt32LE(0),0x46546c67);assert.equal(bytes.readUInt32LE(4),2);assert.equal(bytes.readUInt32LE(8),bytes.length);
 assert.equal(bytes.readUInt32LE(16),0x4e4f534a);
 const g=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)));
 assert.equal(g.buffers.length,1);assert.equal(g.buffers[0].uri,undefined);assert.ok(!g.images?.length&&!g.animations?.length&&!g.extensionsRequired?.length);
 const roots=g.scenes[g.scene??0].nodes.map(i=>g.nodes[i]);
 assert.deepEqual(roots.map(n=>n.name).sort(),[...keys,'board-decor'].sort());
 for(const r of roots){
  assert.ok(!r.translation&&!r.rotation&&!r.scale&&!r.matrix,'Unexpected root transform');
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  const names=[];
  const visit=n=>{
   assert.ok(!n.translation&&!n.rotation&&!n.scale&&!n.matrix,'Unexpected geometry transform');
   if(n.mesh!==undefined){
    names.push(n.name);meshes++;
    for(const primitive of g.meshes[n.mesh].primitives){
     assert.ok(primitive.mode===undefined||primitive.mode===4);
     const a=g.accessors[primitive.attributes.POSITION];assert.ok(a.min&&a.max);
     for(let k=0;k<3;k++){min[k]=Math.min(min[k],a.min[k]);max[k]=Math.max(max[k],a.max[k]);}
     triangles+=(primitive.indices!==undefined?g.accessors[primitive.indices].count:a.count)/3;
    }
   }
   for(const c of n.children||[])visit(g.nodes[c]);
  };
  visit(r);
  if(r.name==='board-decor'){
   assert.ok(names.some(n=>n.includes('Apron_'+p.motif)));assert.ok(max[0]-min[0]<=9&&max[2]-min[2]<=9&&min[1]>=-.4&&max[1]<=0);
  }else{
   assert.ok(names.some(n=>n.includes('Collar_'+p.motif)));assert.ok(names.some(n=>n.includes('Crest_'+p.motif)));assert.ok(names.some(n=>n.includes('Insignia_'+p.motif)));
   assert.ok(max[0]-min[0]<=.95&&max[2]-min[2]<=.95&&max[1]-min[1]>=.4&&max[1]-min[1]<=1.6&&Math.abs(min[1])<=.035,r.name+' '+p.id);
  }
 }
 hashes.add(createHash('sha256').update(bytes).digest('hex'));
 const image=fs.readFileSync(join(dir,p.id+'.png'));
 assert.equal(image.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(image.readUInt32BE(16),480);assert.equal(image.readUInt32BE(20),360);
 previews.add(createHash('sha256').update(image).digest('hex'));
}
assert.equal(hashes.size,20);assert.equal(previews.size,20);
console.log(JSON.stringify({packs:catalog.length,pieces:catalog.length*12,boardDecorations:catalog.length,previews:previews.size,bytes:total,meshes,triangles}));
