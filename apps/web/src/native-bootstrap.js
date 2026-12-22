// Shared composition root. A provider supplies operations, never credentials.
// Its deadline is for local setup only: login/refresh belongs to the native
// coordinator, after the renderer has started. Failure preserves local play.
export function createNativeBootstrap({provide,install,loadMain,loadAuth,report=()=>{},mainFrame=true,deadlineMs=2000}){
 if(![provide,install,loadMain,loadAuth,report].every(fn=>typeof fn==='function')||!Number.isInteger(deadlineMs)||deadlineMs<1||deadlineMs>10000)throw new TypeError('Invalid native bootstrap');
 let started;
 return function start(){
  if(started)return started;
  started=Promise.resolve().then(async()=>{
   let state='unavailable';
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
      install(exchange);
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
   return state;
  });
  return started;
 };
}
