import {BufferAttribute,BufferGeometry,StaticDrawUsage} from 'three';

// Only plain, indexed Blender tiles. Leave other layouts and custom
// geometry alone, even when they happen to have the same vertex count.
const attributes=['position','normal','uv'];
function eligible(g){
 return g?.constructor===BufferGeometry&&!g.groups.length&&g.drawRange.start===0&&
  g.drawRange.count===Infinity&&!Object.keys(g.morphAttributes).length&&
  !Object.keys(g.userData).length&&Object.keys(g.attributes).length===attributes.length&&
  [g.index,...attributes.map(key=>g.attributes[key])].every(a=>
   a?.constructor===BufferAttribute&&a.usage===StaticDrawUsage);
}
function equalAttribute(a,b){
 if(a===b)return true;
 const x=a.array,y=b.array;
 if(a.itemSize!==b.itemSize||a.normalized!==b.normalized||a.gpuType!==b.gpuType||
    x.constructor!==y.constructor||x.byteLength!==y.byteLength)return false;
 const View=(x.byteOffset|y.byteOffset|x.byteLength)&3?Uint8Array:Uint32Array;
 const length=x.byteLength/View.BYTES_PER_ELEMENT;
 const left=new View(x.buffer,x.byteOffset,length);
 const right=new View(y.buffer,y.byteOffset,length);
 for(let i=0;i<left.length;i++)if(left[i]!==right[i])return false;
 return true;
}
function identical(a,b){
 return a.boundingBox.equals(b.boundingBox)&&a.boundingSphere.equals(b.boundingSphere)&&
  attributes.every(key=>equalAttribute(a.attributes[key],b.attributes[key]))&&equalAttribute(a.index,b.index);
}

// One validated board, at most 64 tiles, before its first GPU upload.
// Mesh identity, ray targets, transforms and per-square materials stay independent.
export function shareTileGeometry(tiles){
 const unique=[];
 for(const tile of tiles){
  const g=tile.geometry;
  if(!eligible(g)||!g.boundingBox||!g.boundingSphere)continue;
  const match=unique.find(other=>other===g||identical(other,g));
  if(match)tile.geometry=match;
  else unique.push(g);
 }
}
