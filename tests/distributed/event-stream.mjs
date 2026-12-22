// Test helper for real HTTP event streams. Every read has a deadline and
// every stream is explicitly cancelled by its caller, including on failure.
import assert from 'node:assert/strict';

export async function openEvents(url,cookie,{connectTimeout=10000,headers={}}={}){
 const controller=new AbortController();
 const lifetime=setTimeout(()=>controller.abort(),60000);
 const connecting=setTimeout(()=>controller.abort(),connectTimeout);
 let response;
 try{
  response=await fetch(url,{headers:{Accept:'text/event-stream',...(cookie?{Cookie:cookie}:{}),...headers},signal:controller.signal});
  if(response.status!==200){
   const error=new Error('Event stream status '+response.status);error.status=response.status;throw error;
  }
  assert.match(response.headers.get('content-type'),/^text\/event-stream/);
  assert.match(response.headers.get('cache-control'),/no-store/);
  assert.equal(response.headers.get('content-encoding'),null);
 }catch(error){
  clearTimeout(lifetime);controller.abort();
  await response?.body?.cancel().catch(()=>{});
  throw error;
 }finally{clearTimeout(connecting);}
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
 const upstream=response.headers.get('x-arena-upstream')?.split(',').at(-1).trim()||null;
 return {next,close,upstream};
}
