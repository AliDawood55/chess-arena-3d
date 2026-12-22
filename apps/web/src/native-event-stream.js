// Bounded decoder for Royal Arena's server-owned SSE subset. The
// server emits ready, changed(version), and heartbeat comments only.
// A hint never applies a move or replaces an authoritative snapshot.
const MAX_CHUNK=65536,MAX_LINE=2048,MAX_EVENT=4096;
const versionOk=v=>Number.isInteger(v)&&v>=0&&v<=2147483647;
const bad=()=>new Error('Invalid game event stream');
export function createGameEventDecoder(onEvent){
 if(typeof onEvent!=='function')throw new TypeError('Event callback required');
 const text=new TextDecoder('utf-8',{fatal:true});
 let line='',event='',data=[],size=0,skipLF=false,ready=false,closed=false;
 function dispatch(){
  if(!data.length){event='';size=0;return;}
  const payload=JSON.parse(data.join('\n'));data=[];size=0;
  const type=event;event='';
  if(!payload||typeof payload!=='object'||Array.isArray(payload))throw bad();
  if(type==='ready'){
   if(ready||Object.keys(payload).length)throw bad();
   ready=true;onEvent({type:'ready',data:'{}'});
  }else if(type==='changed'){
   if(!ready||Object.keys(payload).length!==1||!versionOk(payload.version))throw bad();
   onEvent({type:'changed',data:JSON.stringify({version:payload.version})});
  }else throw bad();
 }
 function finishLine(){
  const value=line;line='';
  if(!value){dispatch();return;}
  if(value[0]===':')return;
  size+=value.length+1;if(size>MAX_EVENT)throw bad();
  const colon=value.indexOf(':'),key=colon<0?value:value.slice(0,colon);
  let field=colon<0?'':value.slice(colon+1);if(field[0]===' ')field=field.slice(1);
  if(key==='event')event=field;
  else if(key==='data')data.push(field);
  // id/retry/other fields do not authorize replay or modify reconnect policy.
 }
 function feed(value){
  for(const ch of value){
   if(skipLF){skipLF=false;if(ch==='\n')continue;}
   if(ch==='\r'||ch==='\n'){finishLine();skipLF=ch==='\r';}
   else{line+=ch;if(line.length>MAX_LINE)throw bad();}
  }
 }
 return {
  push(bytes){
   if(closed||!(bytes instanceof Uint8Array)||bytes.byteLength>MAX_CHUNK)throw bad();
   try{feed(text.decode(bytes,{stream:true}));}
   catch{closed=true;throw bad();}
  },
  finish(){
   if(closed)throw bad();
   try{
    feed(text.decode());
    // An incomplete last event must not produce a hint.
    if(line||data.length||event||!ready)throw bad();
   }catch{throw bad();}finally{closed=true;}
  }
 };
}

// Internal adapter; not selected by the current web application. The API
// origin must eventually come from reviewed, bundled build config only.
// No global fetch replacement, redirects, cookies, URL credentials or
// automatic retries. A caller must own token rotation and reconnection.
export function openNativeGameEvents({apiOrigin,gameId,accessToken,fetchImpl=globalThis.fetch}){
 const origin=new URL(apiOrigin);
 if(origin.protocol!=='https:'||origin.origin!==apiOrigin||origin.username||origin.password)throw new TypeError('Trusted HTTPS API origin required');
 if(typeof gameId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(gameId))throw new TypeError('Invalid game id');
 if(typeof accessToken!=='string'||!/^ma_[a-f0-9]{64}$/.test(accessToken))throw new TypeError('Invalid access credential');
 if(typeof fetchImpl!=='function')throw new TypeError('Fetch unavailable');
 const target=new EventTarget(),controller=new AbortController();
 let closed=false,reader=null,handshake=null,idle=null,lifetime=null;
 function cleanup(){
  if(closed)return false;
  closed=true;clearTimeout(handshake);clearTimeout(idle);clearTimeout(lifetime);
  controller.abort();
  if(reader)void reader.cancel().catch(()=>{});
  return true;
 }
 function fail(status){
  if(!cleanup())return;
  const error=new Event('error');
  // No raw response, token or exception text is exposed.
  Object.defineProperty(error,'status',{value:status});
  target.dispatchEvent(error);
  if(typeof target.onerror==='function')target.onerror(error);
 }
 function heartbeat(){clearTimeout(idle);idle=setTimeout(()=>fail(0),25000);}
 target.close=()=>{cleanup();};
 target.onerror=null;
 queueMicrotask(async()=>{
  if(closed)return;
  handshake=setTimeout(()=>fail(0),8000);
  lifetime=setTimeout(()=>fail(0),300000);
  try{
   const response=await fetchImpl(origin.origin+'/api/v1/mobile/games/'+gameId+'/events',{
    method:'GET',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',
    headers:{Accept:'text/event-stream',Authorization:'Bearer '+accessToken},signal:controller.signal
   });
   if(closed)return;
   if(!response.ok){fail(response.status);return;}
   if(!/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get('content-type')||'')||!response.body){fail(0);return;}
   const decoder=createGameEventDecoder(message=>{
    if(closed)return;
    if(message.type==='ready'){clearTimeout(handshake);handshake=null;}
    target.dispatchEvent(new MessageEvent(message.type,{data:message.data}));
   });
   reader=response.body.getReader();
   heartbeat();
   while(!closed){
    const {done,value}=await reader.read();
    if(closed)return;
    if(done){decoder.finish();fail(0);return;}
    if(value.byteLength){decoder.push(value);if(!closed)heartbeat();}
   }
  }catch{fail(0);}
  finally{try{reader?.releaseLock();}catch{}reader=null;}
 });
 return target;
}
