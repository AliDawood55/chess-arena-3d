// Reachability of the configured API, not just the device's Wi-Fi indicator.
export const hybrid=import.meta.env?.MODE==='native-hybrid';
let state=hybrid?'checking':'online',pending=null,timer,started=false;
export const serviceState=()=>state;
export const serviceAvailable=()=>!hybrid||state==='online';
function publish(next){
 if(state===next)return;
 state=next;
 window.dispatchEvent(new CustomEvent('arena:service',{detail:{state,online:state==='online'}}));
}
export async function probeService(){
 if(!hybrid)return true;
 if(pending)return pending;
 pending=(async()=>{
  const controller=new AbortController(),deadline=setTimeout(()=>controller.abort(),3500);
  try{
   const r=await fetch('/api/v1/ready',{method:'GET',signal:controller.signal,redirect:'error',cache:'no-store',credentials:'same-origin',headers:{Accept:'application/json'}});
   const ok=r.ok&&r.headers.get('content-type')?.includes('application/json')&&(await r.json()).ok===true;
   publish(ok?'online':'offline');return !!ok;
  }catch{publish('offline');return false;}
  finally{clearTimeout(deadline);}
 })();
 try{return await pending;}finally{pending=null;}
}
export function startServiceMonitor(){
 if(!hybrid||started)return;
 started=true;
 async function tick(){
  clearTimeout(timer);
  if(!document.hidden)await probeService();
  clearTimeout(timer);timer=setTimeout(tick,state==='online'?15000:8000);
 }
 window.addEventListener('online',()=>void tick());
 window.addEventListener('offline',()=>void tick());
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void tick();});
 void tick();
}
