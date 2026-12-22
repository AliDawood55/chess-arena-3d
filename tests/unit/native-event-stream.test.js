import test from 'node:test';
import assert from 'node:assert/strict';
import {createGameEventDecoder,openNativeGameEvents} from '../../apps/web/src/native-event-stream.js';
const bytes=s=>new TextEncoder().encode(s);
const ready='event: ready\r\ndata: {}\r\n\r\n';
const changed='event: changed\ndata: {"version":7}\n\n';
test('native game SSE handles fragmented UTF-8, CRLF, heartbeats and versions',()=>{
 const seen=[],decoder=createGameEventDecoder(e=>seen.push(e));
 const payload=bytes(': مرحبًا\r\n\r\n'+ready+': heartbeat\n\n'+changed);
 for(const byte of payload)decoder.push(Uint8Array.of(byte));
 decoder.finish();
 assert.deepEqual(seen,[{type:'ready',data:'{}'},{type:'changed',data:'{"version":7}'}]);
});
test('decoder rejects malformed, unbounded, incomplete and out-of-order event data',()=>{
 for(const body of [
  changed,ready+ready,ready+'event: changed\ndata: {"version":-1}\n\n',
  ready+'event: changed\ndata: {"version":2147483648}\n\n',
  ready+'event: changed\ndata: {"version":7,"move":"e2e4"}\n\n',
  ready+'event: changed\ndata: invalid\n\n',ready+'event: other\ndata: {}\n\n',
  'data: '+ 'x'.repeat(2049)+'\n\n',
  ready+'event: changed\n'+('data: '+'x'.repeat(1500)+'\n').repeat(3)+'\n'
 ]){
  const decoder=createGameEventDecoder(()=>{});assert.throws(()=>decoder.push(bytes(body)),/Invalid game event/);
 }
 const tooBig=createGameEventDecoder(()=>{});assert.throws(()=>tooBig.push(new Uint8Array(65537)),/Invalid game event/);
 const invalidUtf=createGameEventDecoder(()=>{});assert.throws(()=>invalidUtf.push(Uint8Array.of(0xff)),/Invalid game event/);
 const truncated=createGameEventDecoder(()=>{});truncated.push(bytes(ready+'event: changed\ndata: {"version":7}'));assert.throws(()=>truncated.finish(),/Invalid game event/);
});
const config={apiOrigin:'https://arena.example',gameId:'00000000-0000-4000-8000-000000000001',accessToken:'ma_'+'0'.repeat(64)};
test('native stream uses bearer header, no cookies, no redirects; close aborts the reader',async()=>{
 let call,cancelled=false;
 const fetchImpl=async(url,init)=>{
  call={url,init};
  return new Response(new ReadableStream({start(c){c.enqueue(bytes(ready+changed));},cancel(){cancelled=true;}}),{headers:{'Content-Type':'text/event-stream; charset=utf-8'}});
 };
 const source=openNativeGameEvents({...config,fetchImpl});
 const seen=[];
 await new Promise((resolve,reject)=>{
  source.addEventListener('ready',e=>seen.push(JSON.parse(e.data)));
  source.addEventListener('changed',e=>{seen.push(JSON.parse(e.data));source.close();resolve();});
  source.onerror=()=>reject(Error('Unexpected stream failure'));
 });
 assert.deepEqual(seen,[{},{version:7}]);
 assert.equal(call.url,config.apiOrigin+'/api/v1/mobile/games/'+config.gameId+'/events');
 assert.equal(call.init.headers.Authorization,'Bearer '+config.accessToken);
 assert.equal(call.init.credentials,'omit');assert.equal(call.init.redirect,'error');assert.equal(call.init.cache,'no-store');
 assert.equal(call.init.signal.aborted,true);assert.equal(cancelled,true);
});
test('native stream refuses invalid origins, tokens, and non-event responses; no retry',async()=>{
 for(const apiOrigin of ['http://arena.example','https://arena.example/','https://user@arena.example','https://arena.example/path']){
  assert.throws(()=>openNativeGameEvents({...config,apiOrigin}),TypeError);
 }
 assert.throws(()=>openNativeGameEvents({...config,accessToken:'mr_'+'0'.repeat(64)}),TypeError);
 assert.throws(()=>openNativeGameEvents({...config,gameId:'../games'}),TypeError);
 let calls=0;
 const source=openNativeGameEvents({...config,fetchImpl:async()=>{calls++;return new Response('denied',{status:401});}});
 const error=await new Promise(resolve=>{source.onerror=resolve;});
 assert.equal(error.status,401);assert.equal(calls,1);source.close();
 const bad=openNativeGameEvents({...config,fetchImpl:async()=>new Response('not SSE',{headers:{'Content-Type':'application/json'}})});
 assert.equal((await new Promise(resolve=>{bad.onerror=resolve;})).status,0);
});
