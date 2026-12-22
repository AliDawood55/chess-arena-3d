// Link capabilities are never accepted through arbitrary browser events,
// URLs supplied by the native bridge, storage or a runtime host override.
const proof=/^[a-f0-9]{64}$/;
const gameId=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const kinds=new Set(['invite','verify-email','reset-password']);
export function parseArenaFragment(hash){
 if(typeof hash!=='string'||hash.length>100)return null;
 const match=/^#(invite|verify-email|reset-password|game)=([^#&=]+)$/.exec(hash);
 if(!match)return null;
 const [,kind,value]=match;
 if(kind==='game')return gameId.test(value)?{kind,gameId:value.toLowerCase()}:null;
 return proof.test(value)?{kind,token:value}:null;
}
function validated(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='kind,token'||
    !kinds.has(value.kind)||typeof value.token!=='string'||!proof.test(value.token))return null;
 return {kind:value.kind,token:value.token};
}
async function fingerprint(link){
 const bytes=new TextEncoder().encode(link.kind+':'+link.token);
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
// A second, bounded renderer inbox in addition to the native verified
// inbox. No URL is stored; only the pending proof, then a digest for dedup.
export function createVerifiedLinkInbox({digest=fingerprint,ttlMs=300000}={}){
 if(!Number.isInteger(ttlMs)||ttlMs<1||ttlMs>300000)throw new TypeError('Invalid link lifetime');
 let pending=null,timer=null,offering=false,epoch=0;
 const seen=new Set(),listeners=new Set();
 function notify(){
  for(const listener of [...listeners]){try{listener(pending?.kind??null);}catch{/* No sensitive logs. */}}
 }
 function clear(){
  epoch++;clearTimeout(timer);timer=null;
  const changed=!!pending;pending=null;
  if(changed)notify();
 }
 return Object.freeze({
  async offer(value){
   const link=validated(value);
   if(!link||pending||offering)return false;
   offering=true;const current=epoch;
   try{
    const id=await digest(link);
    if(current!==epoch||pending||typeof id!=='string'||!proof.test(id)||seen.has(id))return false;
    seen.add(id);if(seen.size>32)seen.delete(seen.values().next().value);
    pending=link;timer=setTimeout(clear,ttlMs);notify();
    return true;
   }catch{return false;}finally{offering=false;}
  },
  kind:()=>pending?.kind??null,
  take(kind){
   if(pending?.kind!==kind)return null;
   const value=pending;clear();return value;
  },
  clear,
  subscribe(listener){
   if(typeof listener!=='function')throw new TypeError('Link listener required');
   listeners.add(listener);listener(pending?.kind??null);
   return ()=>listeners.delete(listener);
  }
 });
}
export const nativeLinkInbox=createVerifiedLinkInbox();
