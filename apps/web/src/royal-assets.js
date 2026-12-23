// Royal Blender assets are embedded GLB files. Keep the exact visual
// assets, but bound transfer/decode concurrency and stage before installing.
export const PIECE_TYPES=Object.freeze(['p','r','n','b','q','k']);
export const ROYAL_KEYS=Object.freeze([...['w','b'].flatMap(color=>PIECE_TYPES.map(type=>color+type)),'board','hall']);
const MANIFEST_MAX=16*1024,FILE_MAX=64*1024*1024,TOTAL_MAX=256*1024*1024;
const yieldToBrowser=()=>new Promise(resolve=>setTimeout(resolve,0));
const cancelled=()=>new DOMException('Royal asset load cancelled','AbortError');

export function validateRoyalManifest(value){
 if(value?.theme!=='royal'||value.pieces!==12||!value.files||typeof value.files!=='object'||Array.isArray(value.files))throw Error('Invalid Royal manifest');
 const files=value.files;
 if(Object.keys(files).length!==ROYAL_KEYS.length)throw Error('Unexpected Royal files');
 let total=0;
 for(const key of ROYAL_KEYS){
  const name=key+'.glb',size=files[name];
  if(!Object.hasOwn(files,name)||!Number.isSafeInteger(size)||size<20||size>FILE_MAX)throw Error('Invalid Royal file size');
  total+=size;
 }
 if(total>TOTAL_MAX)throw Error('Royal asset set exceeds size limit');
 return {files:Object.fromEntries(ROYAL_KEYS.map(key=>[key,files[key+'.glb']])),total};
}

// Reuse immutable procedural geometry across the two colors. The
// fallback artist geometry is identical, only its material differs.
export function buildFallbackTemplates(make,materials){
 const templates={};
 for(const type of PIECE_TYPES){
  const light=make(type,materials.w),dark=light.clone();
  dark.traverse(object=>{if(object.isMesh)object.material=materials.b;});
  templates['w'+type]=light;templates['b'+type]=dark;
 }
 return templates;
}

export function disposeRoyalRoots(roots){
 const geometries=new Set(),materials=new Set(),textures=new Set();
 for(const root of roots)root.traverse(object=>{
  if(!object.isMesh)return;
  if(object.geometry)geometries.add(object.geometry);
  for(const material of Array.isArray(object.material)?object.material:[object.material]){
   if(!material||materials.has(material))continue;
   materials.add(material);
   for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
  }
 });
 for(const resource of [...geometries,...materials,...textures])resource.dispose();
}

// Stream into a single exact-size buffer for known GLBs. No collection
// of every downloaded ArrayBuffer before decoding; older WebViews that
// lack readable streams still verify the decoded size.
async function readBytes(response,max,expected,signal){
 if(!response.ok){const error=Error('Royal asset unavailable');error.retryable=[408,429,500,502,503,504].includes(response.status);throw error;}
 if(!response.body?.getReader){
  const buffer=await response.arrayBuffer();
  if(buffer.byteLength>max||(expected!==undefined&&buffer.byteLength!==expected))throw Error('Royal asset size mismatch');
  return buffer;
 }
 const reader=response.body.getReader(),output=new Uint8Array(expected??max);
 let used=0;
 try{
  for(;;){
   if(signal.aborted)throw cancelled();
   const {done,value}=await reader.read();
   if(done)break;
   if(!(value instanceof Uint8Array)||used+value.byteLength>output.length)throw Error('Royal asset size mismatch');
   output.set(value,used);used+=value.byteLength;
  }
  if(expected!==undefined&&used!==expected)throw Error('Royal asset size mismatch');
  return used===output.length?output.buffer:output.slice(0,used).buffer;
 }catch(error){
  // Do not let a broken response keep draining bytes after rejection.
  try{void reader.cancel().catch(()=>{});}catch{}
  throw error;
 }finally{reader.releaseLock();}
}

async function fetchBytes(fetcher,url,max,expected,parent,timeoutMs){
 // Retry one transient read failure only; never accept malformed bytes,
 // redirect, cancellation or a missing file as a successful asset.
 for(let attempt=0;attempt<2;attempt++){
  const controller=new AbortController();
  const cancel=()=>controller.abort(parent.reason);
  parent.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(()=>controller.abort(),attempt===0?timeoutMs:Math.min(timeoutMs,8000));
  try{
   if(parent.aborted)cancel();
   if(controller.signal.aborted)throw cancelled();
   const response=await fetcher(url,{signal:controller.signal,redirect:'error',...(attempt?{cache:'reload'}:{})});
   return await readBytes(response,max,expected,controller.signal);
  }catch(error){
   if(parent.aborted||attempt!==0||!(controller.signal.aborted||error?.retryable===true||error instanceof TypeError))throw error;
  }finally{
   clearTimeout(timer);parent.removeEventListener('abort',cancel);
  }
 }
 throw Error('Royal asset unavailable');
}
function verifyGlb(buffer){
 if(buffer.byteLength<20)throw Error('Invalid Royal GLB');
 const header=new DataView(buffer);
 if(header.getUint32(0,true)!==0x46546c67||header.getUint32(4,true)!==2||header.getUint32(8,true)!==buffer.byteLength)throw Error('Invalid Royal GLB header');
 // The actual embedded-resource and geometry contract is also validated
 // against Blender exports in tests/validate-art.mjs.
}
export async function loadRoyalAssets({base,parse,fetcher=globalThis.fetch,dispose=disposeRoyalRoots,
 concurrency=3,signal,yieldTask=yieldToBrowser,now=()=>performance.now()}){
 if(typeof base!=='string'||typeof parse!=='function'||!Number.isInteger(concurrency)||concurrency<1||concurrency>4)throw new TypeError('Invalid Royal loader options');
 const start=now(),controller=new AbortController(),roots=new Map();
 const cancel=()=>controller.abort(signal?.reason);
 signal?.addEventListener('abort',cancel,{once:true});
 const stats={manifestMs:0,downloadMs:0,parseMs:0,totalMs:0,bytes:0,peakActive:0,files:0};
 let failure,active=0,next=0;
 try{
  if(signal?.aborted)cancel();
  const manifestStart=now();
  const raw=await fetchBytes(fetcher,base+'manifest.json',MANIFEST_MAX,undefined,controller.signal,8000);
  const manifest=validateRoyalManifest(JSON.parse(new TextDecoder().decode(raw)));
  stats.manifestMs=now()-manifestStart;
  async function worker(){
   while(!controller.signal.aborted){
    const index=next++;
    if(index>=ROYAL_KEYS.length)return;
    const key=ROYAL_KEYS[index],size=manifest.files[key];
    active++;stats.peakActive=Math.max(stats.peakActive,active);
    try{
     const downloadStart=now();
     const buffer=await fetchBytes(fetcher,base+key+'.glb',size,size,controller.signal,30000);
     stats.downloadMs+=now()-downloadStart;stats.bytes+=buffer.byteLength;
     verifyGlb(buffer);
     // Let pending touch/UI tasks run before another potentially costly
     // GLTF parse. This does not claim parsing is off the main thread.
     await yieldTask();
     if(controller.signal.aborted)return;
     const parseStart=now(),root=await parse(buffer,base);
     stats.parseMs+=now()-parseStart;
     if(!root)throw Error('Royal scene missing');
     roots.set(key,root);stats.files++;
     await yieldTask();
    }catch(error){
     if(!failure)failure=error;
     controller.abort();
     return;
    }finally{active--;}
   }
  }
  // All workers settle before cleanup. A GLTF parse already in progress
  // cannot be cancelled; if it completes after another failure, its root
  // is staged here and disposed with the rest instead of leaking.
  await Promise.all(Array.from({length:concurrency},worker));
  if(failure)throw failure;
  if(controller.signal.aborted)throw cancelled();
  if(roots.size!==ROYAL_KEYS.length)throw Error('Incomplete Royal asset set');
  stats.totalMs=now()-start;
  return {assets:ROYAL_KEYS.map(key=>[key,roots.get(key)]),stats};
 }catch(error){
  controller.abort();dispose(roots.values());throw error;
 }finally{signal?.removeEventListener('abort',cancel);}
}
