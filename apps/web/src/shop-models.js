import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {packUrl} from './shop-packs.js';
import {disposeRoyalRoots} from './royal-assets.js';
import {requestDeadline} from './api-client.js';
const keys=[...'wb'].flatMap(c=>[...'prnbqk'].map(t=>c+t));
const MAX_BYTES=3*1024*1024;
async function fetchGlb(url,signal){
 const response=await fetch(url,{signal:requestDeadline(20000,signal),credentials:'same-origin',mode:'same-origin',redirect:'error'});
 if(!response.ok||!response.body)throw Error('Pack unavailable');
 const reader=response.body.getReader(),out=new Uint8Array(MAX_BYTES);let size=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;if(size+value.byteLength>out.byteLength)throw Error('Pack too large');out.set(value,size);size+=value.byteLength;}
 }catch(error){void reader.cancel().catch(()=>{});throw error;}finally{reader.releaseLock();}
 const buffer=out.slice(0,size).buffer,view=new DataView(buffer);
 if(size<20||view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2||view.getUint32(8,true)!==size||view.getUint32(16,true)!==0x4e4f534a)throw Error('Invalid shop asset');
 const length=view.getUint32(12,true);
 if(length>size-20||length>512*1024)throw Error('Invalid glTF JSON');
 const gltf=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,length)));
 if(gltf.buffers?.length!==1||gltf.buffers[0].uri!==undefined||gltf.images?.length||gltf.extensionsRequired?.length||gltf.animations?.length)throw Error('Shop GLB must be self-contained static geometry');
 return buffer;
}
export async function loadShopModels(loader,pack,signal){
 const bytes=await fetchGlb(packUrl(pack,'glb'),signal);
 if(signal.aborted)throw signal.reason;
 const {scene}=await (loader||new GLTFLoader()).parseAsync(bytes,'');
 try{
  if(signal.aborted)throw signal.reason;
  if(scene.children.length!==13)throw Error('Invalid piece inventory');
  const models={};let decor=null;
  for(const root of scene.children){
   if(root.name==='board-decor'){
    if(decor)throw Error('Duplicate board decoration');
    const bounds=new THREE.Box3().setFromObject(root),size=bounds.getSize(new THREE.Vector3());
    if(bounds.isEmpty()||size.x>9||size.z>9||bounds.min.y<-.4||bounds.max.y>.0)throw Error('Invalid board decoration');
    root.traverse(obj=>{if(obj.isMesh){obj.castShadow=true;obj.receiveShadow=true;}});decor=root;continue;
   }
   if(!keys.includes(root.name)||models[root.name])throw Error('Invalid piece root');
   const bounds=new THREE.Box3().setFromObject(root),size=bounds.getSize(new THREE.Vector3());
   if(bounds.isEmpty()||size.x>.95||size.z>.95||size.y<.4||size.y>1.6||Math.abs(bounds.min.y)>.035)throw Error('Invalid cosmetic piece geometry');
   root.traverse(obj=>{if(obj.isMesh){obj.castShadow=true;obj.receiveShadow=true;}});
   models[root.name]=root;
  }
  if(!decor||Object.keys(models).length!==12)throw Error('Incomplete pack');
  return {models,decor};
 }catch(error){disposeRoyalRoots([scene]);throw error;}
}
