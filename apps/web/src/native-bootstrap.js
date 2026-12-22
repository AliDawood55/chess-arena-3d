// Shared composition root. A provider supplies operations, never credentials.
// Its deadline is for local setup only: login/refresh belongs to the native
// coordinator, after the renderer has started. Failure preserves local play.
export function createNativeBootstrap({provide,install,loadMain,loadAuth,report=()=>{},offerLink=()=>false,mainFrame=true,deadlineMs=2000}){
 if(![provide,install,loadMain,loadAuth,report,offerLink].every(fn=>typeof fn==='function')||!Number.isInteger(deadlineMs)||deadlineMs<1||deadlineMs>10000)throw new TypeError('Invalid native bootstrap');
 let started;
 return function start(){
  if(started)return started;
  started=Promise.resolve().then(async()=>{
   let state='unavailable',installed=null;
   if(mainFrame){
    const controller=new AbortController();
    let timer;
    try{
     const timeout=new Promise((_,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(Error('Native provider deadline'));},deadlineMs);
     });
     const exchange=await Promise.race([Promise.resolve().then(()=>provide({signal:controller.signal})),timeout]);
     if(exchange!==null&&exchange!==undefined){
      if(exchange.contractVersion!==1||typeof exchange.request!=='function'||typeof exchange.cancel!=='function'||
         (typeof exchange.openEvents==='function')!==(typeof exchange.closeEvents==='function'))throw Error('Invalid native provider');
      install(exchange);installed=exchange;
      state='ready';
     }
    }catch{
     // Never log native exceptions; they may contain sensitive diagnostics.
     controller.abort();
    }finally{clearTimeout(timer);}
   }
   report(state);
   // main installs arena:account listeners; auth publishes its initial
   // profile immediately. Both must observe the installed transport.
   await loadMain();
   await loadAuth();
   // Optional backward-compatible handoff. Bind only after the trusted
   // exchange and both consumers exist; a null/late/subframe provider
   // never receives the callback. Link delivery cannot delay local play.
   if(installed&&typeof installed.bindVerifiedLinks==='function'){
    void Promise.resolve().then(()=>installed.bindVerifiedLinks(link=>Promise.resolve().then(()=>offerLink(link)).catch(()=>false))).catch(()=>{});
   }
   return state;
  });
  return started;
 };
}
