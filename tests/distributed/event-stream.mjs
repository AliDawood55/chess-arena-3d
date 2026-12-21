// Test helper for real HTTP event streams. Every read has a deadline and
// every stream is explicitly cancelled by its caller, including on failure.
import assert from 'node:assert/strict';

export async function openEvents(url,cookie){
 const controller=new AbortController();
 const lifetime=setTimeout(()=>controller.abort(),60000);
 const response=await fetch(url,{headers:{Accept:'text/event-stream',Cookie:cookie},signal:controller.signal}).catch(error=>{
  clearTimeout(lifetime);throw error;
 });
 if(response.status!==200){
  clearTimeout(lifetime);await response.body?.cancel();throw Error('Event stream status '+response.status);
 }
 assert.match(response.headers.get('content-type'),/^text\/event-stream/);
 assert.match(response.headers.get('cache-control'),/no-store/);
 assert.equal(response.headers.get('content-encoding'),null);
 const reader=response.body.getReader(),decoder=new TextDecoder();
 let buffer='',closed=false;
 async function next(timeout=15000){
  const timer=setTimeout(()=>controller.abort(),timeout);
  try{
   for(;;){
    const split=buffer.indexOf('\n\n');
    if(split>=0){
     const frame=buffer.slice(0,split);buffer=buffer.slice(split+2);
     const event=frame.split('\n').find(line=>line.startsWith('event: '))?.slice(7);
     if(!event)continue;
     const data=frame.split('\n').find(line=>line.startsWith('data: '))?.slice(6);
     return {event,data:JSON.parse(data??'{}')};
    }
    const {done,value}=await reader.read();
    if(done)return null;
    buffer+=decoder.decode(value,{stream:true});
    assert.ok(buffer.length<16384,'Unbounded event frame');
   }
  }finally{clearTimeout(timer);}
 }
 async function close(){
  if(closed)return;closed=true;clearTimeout(lifetime);controller.abort();
  try{await reader.cancel();}catch(error){
   // Intentional cancellation can reject the reader after abort or TCP close.
   if(error?.name!=='AbortError'&&error?.name!=='TypeError')throw error;
  }finally{reader.releaseLock();}
 }
 return {next,close};
}
