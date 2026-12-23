import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,Mesh,BoxGeometry,MeshStandardMaterial,Texture} from 'three';
import {ROYAL_KEYS,PIECE_TYPES,validateRoyalManifest,loadRoyalAssets,buildFallbackTemplates,disposeRoyalRoots} from '../../apps/web/src/royal-assets.js';

const manifest=()=>({theme:'royal',pieces:12,files:Object.fromEntries(ROYAL_KEYS.map(k=>[k+'.glb',24]))});
function glb(key){
 const data=new ArrayBuffer(24),header=new DataView(data);
 header.setUint32(0,0x46546c67,true);header.setUint32(4,2,true);header.setUint32(8,24,true);header.setUint32(20,ROYAL_KEYS.indexOf(key),true);
 return data;
}
const turn=()=>new Promise(resolve=>setTimeout(resolve,0));
function fixture({bad,failParse}={}){
 const fetched=[],parsed=[],disposed=[];
 let active=0,max=0;
 const fetcher=async(url,{signal})=>{
  const name=url.split('/').at(-1);fetched.push(name);
  if(name==='manifest.json')return new Response(JSON.stringify(manifest()));
  active++;max=Math.max(max,active);
  try{
   await turn();if(signal.aborted)throw Error('aborted');
   const key=name.slice(0,-4);
   return new Response(key===bad?new ArrayBuffer(20):glb(key));
  }finally{active--;}
 };
 const parse=async buffer=>{
  active++;max=Math.max(max,active);
  try{
   const key=ROYAL_KEYS[new DataView(buffer).getUint32(20,true)];
   await turn();
   if(key===failParse)throw Error('invalid scene');
   parsed.push(key);return {key};
  }finally{active--;}
 };
 return {fetched,parsed,disposed,max:()=>max,opts:{base:'/models/royal/',fetcher,parse,dispose:roots=>disposed.push(...[...roots].map(x=>x.key)),yieldTask:turn}};
}
test('manifest accepts exactly the 14 embedded Royal assets and bounded integer byte counts',()=>{
 assert.equal(validateRoyalManifest(manifest()).total,14*24);
 for(const change of [v=>delete v.files['wp.glb'],v=>v.files['other.glb']=24,v=>v.files['wp.glb']=-1,v=>v.files['wp.glb']=24.5,v=>v.files['wp.glb']='24',v=>v.files['hall.glb']=65*1024*1024,v=>v.pieces=13,v=>v.theme='other']){
  const value=manifest();change(value);assert.throws(()=>validateRoyalManifest(value));
 }
 const tooLarge=manifest();for(const key of Object.keys(tooLarge.files))tooLarge.files[key]=32*1024*1024;
 assert.throws(()=>validateRoyalManifest(tooLarge),/size limit/);
});
test('three-worker loading preserves exact asset order and caps simultaneous transfer/parse work',async()=>{
 const f=fixture(),result=await loadRoyalAssets({...f.opts,concurrency:3});
 assert.deepEqual(result.assets.map(([name,root])=>[name,root.key]),ROYAL_KEYS.map(name=>[name,name]));
 assert.equal(f.fetched.length,15);assert.equal(new Set(f.fetched).size,15);
 assert.equal(result.stats.files,14);assert.equal(result.stats.bytes,336);
 assert.equal(result.stats.peakActive,3);assert.ok(f.max()<=3);
 assert.deepEqual(f.disposed,[]);
});
test('truncated files abort remaining downloads and dispose every successfully staged root',async()=>{
 const f=fixture({bad:'board'});
 await assert.rejects(loadRoyalAssets({...f.opts,concurrency:3}),/size mismatch/);
 assert.ok(f.parsed.length>0&&f.parsed.length<14);
 assert.deepEqual([...f.disposed].sort(),[...f.parsed].sort());
});
test('a failed parse waits for other parses and disposes even roots completed afterwards',async()=>{
 const f=fixture({failParse:'bq'});
 await assert.rejects(loadRoyalAssets({...f.opts,concurrency:3}),/invalid scene/);
 assert.deepEqual([...f.disposed].sort(),[...f.parsed].sort());
});
test('pre-cancelled and aborted jobs do not install partial art',async()=>{
 const a=fixture(),cancel=new AbortController();cancel.abort();
 await assert.rejects(loadRoyalAssets({...a.opts,signal:cancel.signal}),{name:'AbortError'});
 assert.equal(a.fetched.length,0);
 const b=fixture(),controller=new AbortController();
 const promise=loadRoyalAssets({...b.opts,signal:controller.signal});
 await turn();controller.abort();
 await assert.rejects(promise);
 assert.deepEqual([...b.disposed].sort(),[...b.parsed].sort());
});
test('fallback builds six procedural shapes, shares geometry and keeps separate colors',()=>{
 const white=new MeshStandardMaterial({color:'white'}),black=new MeshStandardMaterial({color:'black'});
 let made=0;
 const models=buildFallbackTemplates((type,material)=>{made++;const group=new Group();group.add(new Mesh(new BoxGeometry(1,1,1),material));return group;},{w:white,b:black});
 assert.equal(made,6);assert.equal(Object.keys(models).length,12);
 for(const type of PIECE_TYPES){
  const light=models['w'+type].children[0],dark=models['b'+type].children[0];
  assert.notEqual(light,dark);assert.equal(light.geometry,dark.geometry);
  assert.equal(light.material,white);assert.equal(dark.material,black);
 }
 disposeRoyalRoots(Object.values(models));
});
test('disposal deduplicates shared geometry, material and texture resources',()=>{
 const texture=new Texture(),material=new MeshStandardMaterial({map:texture}),geometry=new BoxGeometry();
 const root=new Group();root.add(new Mesh(geometry,material),new Mesh(geometry,material));
 const seen=[0,0,0];[geometry,material,texture].forEach((resource,i)=>resource.addEventListener('dispose',()=>seen[i]++));
 disposeRoyalRoots([root,root.clone()]);
 assert.deepEqual(seen,[1,1,1]);
});

test('transient asset transport failure retries the same validated file once',async()=>{
 const f=fixture();let tries=0;
 const fetcher=async(url,opts)=>{
  if(url.endsWith('/manifest.json')&&++tries===1)return new Response('',{status:503});
  if(url.endsWith('/manifest.json'))assert.equal(opts.cache,'reload');
  return f.opts.fetcher(url,opts);
 };
 const result=await loadRoyalAssets({...f.opts,fetcher});
 assert.equal(tries,2);assert.equal(result.assets.length,14);assert.equal(result.stats.bytes,336);
});
test('missing and malformed assets do not trigger retry',async()=>{
 const f=fixture();let tries=0;
 await assert.rejects(loadRoyalAssets({...f.opts,fetcher:async()=>{tries++;return new Response('',{status:404});}}),/unavailable/);
 assert.equal(tries,1);
 const bad=fixture({bad:'board'});await assert.rejects(loadRoyalAssets(bad.opts),/size mismatch/);
 assert.equal(bad.fetched.filter(x=>x==='board.glb').length,1);
});
