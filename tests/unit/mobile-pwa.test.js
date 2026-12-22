import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
import {runInNewContext} from 'node:vm';
import {graphicsProfile} from '../../apps/web/src/mobile-quality.js';
import {createTapTracker} from '../../apps/web/src/tap-tracker.js';

const publicDir=new URL('../../apps/web/public/',import.meta.url);
const read=path=>readFileSync(new URL(path,publicDir));
test('manifest is installable and every declared icon is a real PNG of the expected dimensions',()=>{
 const manifest=JSON.parse(read('manifest.webmanifest'));
 assert.equal(manifest.id,'/');assert.equal(manifest.start_url,'/');assert.equal(manifest.scope,'/');assert.equal(manifest.display,'standalone');assert.equal(manifest.prefer_related_applications,false);
 assert.ok(manifest.icons.some(i=>i.sizes==='192x192'&&i.purpose==='any'));
 assert.ok(manifest.icons.some(i=>i.sizes==='512x512'&&i.purpose==='any'));
 assert.ok(manifest.icons.some(i=>i.sizes==='512x512'&&i.purpose==='maskable'));
 for(const icon of [...manifest.icons,{src:'/icons/apple-touch-icon.png',sizes:'180x180'}]){
  const data=read(icon.src.slice(1)),size=Number(icon.sizes.split('x')[0]);
  assert.deepEqual([...data.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  assert.equal(data.readUInt32BE(16),size);assert.equal(data.readUInt32BE(20),size);
  assert.equal(data[24],2);assert.equal(data[25],3);
  const compressed=[];
  for(let p=8;p<data.length;){const n=data.readUInt32BE(p),type=data.toString('ascii',p+4,p+8);if(type==='IDAT')compressed.push(data.subarray(p+8,p+8+n));p+=n+12;}
  assert.equal(inflateSync(Buffer.concat(compressed)).length,size*(Math.ceil(size/4)+1));
 }
});
test('service worker handles only root navigations and never intercepts API, events or writes',async()=>{
 const handlers={},seen=[];let disconnected=false,claimed=false;
 const origin='https://arena.example';
 const network=new Response('fresh HTML');
 runInNewContext(read('sw.js').toString(),{
  self:{location:{origin},clients:{claim:async()=>{claimed=true;}},addEventListener:(type,fn)=>handlers[type]=fn},
  URL,Response,fetch:async(req,opts)=>{seen.push({req,opts});if(disconnected)throw Error('offline');return network;}
 });
 let activate;handlers.activate({waitUntil:p=>activate=p});await activate;assert.ok(claimed);
 const dispatch=(path,{method='GET',mode='navigate'}={})=>{
  let answer;handlers.fetch({request:{url:new URL(path,origin).href,method,mode},respondWith:p=>answer=p});return answer;
 };
 for(const path of ['/api/v1/me','/api/v1/games/open','/api/v1/games/test/events','/assets/main.js','/models/royal/board.glb','/engine/test.wasm','https://other.example/'])assert.equal(dispatch(path),undefined,path);
 assert.equal(dispatch('/',{method:'POST'}),undefined);
 assert.equal(dispatch('/',{mode:'cors'}),undefined);
 assert.equal(seen.length,0);
 assert.equal(await dispatch('/'),network);assert.equal(seen[0].opts.cache,'no-store');
 disconnected=true;
 const offline=await dispatch('/index.html');
 assert.equal(offline.status,503);assert.equal(offline.headers.get('cache-control'),'no-store');
 assert.match(await offline.text(),/Royal Arena is offline/);
});
test('automatic mobile graphics are bounded, explicit quality is preserved, desktop defaults remain',()=>{
 assert.deepEqual(graphicsProfile({quality:'auto',dpr:3}),{low:false,automaticLow:false,ratio:1.5,shadows:true});
 const weak=graphicsProfile({coarse:true,memory:2,cores:8,dpr:3,width:1000,height:1600});
 assert.equal(weak.automaticLow,true);assert.equal(weak.shadows,false);
 assert.ok(weak.ratio**2*1000*1600<=800001);
 const unknown=graphicsProfile({coarse:true,dpr:3,width:1000,height:1600});
 assert.equal(unknown.low,false);assert.ok(unknown.ratio<=1.25);
 assert.ok(unknown.ratio**2*1000*1600<=1600001);
 assert.equal(graphicsProfile({coarse:true,cores:4}).automaticLow,true);
 const high=graphicsProfile({quality:'high',coarse:true,memory:1,cores:2,dpr:3,width:1000,height:1600});
 assert.deepEqual(high,{low:false,automaticLow:false,ratio:2,shadows:true});
 assert.equal(graphicsProfile({quality:'low',dpr:3}).shadows,false);
});
test('tap recognizer rejects returning drags, pinches, wrong pointers and cancellations',()=>{
 const t=createTapTracker(),e=(id,x,y,extra={})=>({pointerId:id,clientX:x,clientY:y,isPrimary:id===1,button:0,pointerType:'touch',...extra});
 t.start(e(1,20,20));t.move(e(1,24,24));assert.ok(t.end(e(1,25,24)));
 t.start(e(1,20,20));t.move(e(1,40,20));t.move(e(1,20,20));assert.equal(t.end(e(1,20,20)),null);
 t.start(e(1,20,20));t.start(e(2,40,40));assert.equal(t.end(e(2,40,40)),null);assert.equal(t.end(e(1,20,20)),null);
 t.start(e(1,20,20));t.cancel(e(1,20,20));assert.equal(t.end(e(1,20,20)),null);
 t.start(e(1,20,20),true);assert.equal(t.end(e(1,20,20)).wasMoving,true);
 t.start(e(1,20,20,{pointerType:'mouse'}));t.move(e(1,27,20,{pointerType:'mouse'}));assert.equal(t.end(e(1,20,20)),null);
 t.start(e(1,20,20));t.reset();assert.equal(t.end(e(1,20,20)),null);
});
