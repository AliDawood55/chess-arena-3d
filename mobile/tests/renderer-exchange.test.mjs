import {test} from 'node:test';
import assert from 'node:assert/strict';
import {getNativeExchange} from '../bridge/renderer-exchange.js';

function setup(origin='https://localhost'){
 const win=globalThis.window=new EventTarget();
 win.top=win;
 win.document={};
 win.location={origin,href:origin+'/'};
 const packets=[];
 function reply(packet,data){
  if(win.royalArenaV1)win.royalArenaV1.onmessage({data:JSON.stringify({...packet,...data})});
  else win.dispatchEvent(new CustomEvent('royal-native-event',{detail:{...packet,...data}}));
 }
 const port={postMessage(raw){
  const packet=JSON.parse(raw);packets.push(packet);
  if(packet.kind==='hello'){
   const response={contractVersion:1};
   if(win.royalArenaV1)reply(packet,{response});
   else return Promise.resolve({...packet,response});
  }
 }};
 if(origin==='https://localhost')win.royalArenaV1=port;
 else win.webkit={messageHandlers:{royalArenaV1:port}};
 return {win,packets,reply};
}
const input=()=>({requestId:crypto.randomUUID(),operation:'account.me',params:{},body:null,deadlineMs:1000});
test('no registration for remote, subframe, aborted or missing listener',async()=>{
 const controller=new AbortController();
 const {win}=setup('https://example.org');
 assert.equal(await getNativeExchange(controller),null);
 win.location.href='capacitor://localhost/';win.top={};
 assert.equal(await getNativeExchange(controller),null);
 win.top=win;delete win.webkit;
 assert.equal(await getNativeExchange(controller),null);
 setup();controller.abort();assert.equal(await getNativeExchange(controller),null);
});
for(const origin of ['https://localhost','capacitor://localhost']){
 test(origin+' rejects unknown operations, stale responses and cancelled calls',async()=>{
  const {win,packets,reply}=setup(origin);
  const x=await getNativeExchange(new AbortController());
  assert.equal(x.contractVersion,1);
  await assert.rejects(x.request({...input(),operation:'auth.refresh'}));
  const first=input(),pending=x.request(first);
  x.cancel(first.requestId);await assert.rejects(pending);
  const events=[],streamId=crypto.randomUUID();
  x.openEvents({streamId,gameId:crypto.randomUUID()},e=>events.push(e.type));
  const stream=packets.at(-1);
  reply(stream,{generation:crypto.randomUUID(),event:{type:'changed'}});
  reply(stream,{event:{type:'ready'}});
  x.closeEvents(streamId);reply(stream,{event:{type:'changed'}});
  assert.deepEqual(events,['ready']);
  const last=x.request(input());win.dispatchEvent(new Event('pagehide'));
  await assert.rejects(last);
  await assert.rejects(x.request(input()));
 });
}
