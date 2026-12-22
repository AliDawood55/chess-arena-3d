// Only the explicit bridge-test entry imports this module. OS checks are authoritative.
const allowed=new Set(["auth.login","auth.register","auth.logout","auth.logoutAll","auth.changePassword","auth.resetRequest","auth.resetConfirm","auth.verifyRequest","auth.verifyConfirm","auth.deleteAccount","account.me","account.avatar","account.progression","account.boards","account.selectBoard","account.leaderboard","games.list","games.open","games.create","games.previewInvite","games.redeemInvite","games.snapshot","games.players","games.move","games.pressClock","games.resign","games.report","queue.join","queue.cancel","queue.status"]);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const unavailable=()=>new Error('Native exchange unavailable');

export async function getNativeExchange({signal}){
  const win=window, root=win.document;
  const android=win.location.origin==='https://localhost';
  const trusted=()=>!signal.aborted && win.top===win && win.document===root &&
    win.location.href===(android?'https://localhost/':'capacitor://localhost/');
  if(!trusted())return null;
  const port=android?win.royalArenaV1:win.webkit?.messageHandlers?.royalArenaV1;
  if(typeof port?.postMessage!=='function')return null;
  const generation=crypto.randomUUID(),calls=new Map(),streams=new Map();
  let alive=true;
  function receive(reply){
    if(!alive||!trusted()||reply?.generation!==generation)return;
    const {id,event,response}=reply;
    if(event){streams.get(id)?.(event);return;}
    const pending=calls.get(id);
    if(!pending)return;
    calls.delete(id);
    if(response)pending.resolve(response);
    else pending.reject(unavailable());
  }
  function send(kind,id,input){
    if(!alive||!trusted()||!uuid.test(id))throw unavailable();
    const sent=port.postMessage(JSON.stringify({kind,id,generation,input}));
    if(!android)Promise.resolve(sent).then(receive,()=>receive({id,generation}));
  }
  function call(kind,id,input){
    return new Promise((resolve,reject)=>{
      if(calls.size>=16||calls.has(id)||!uuid.test(id))throw unavailable();
      calls.set(id,{resolve,reject});
      try{send(kind,id,input);}catch{calls.delete(id);reject(unavailable());}
    });
  }
  function stop(){
    alive=false;
    for(const {reject} of calls.values())reject(unavailable());
    calls.clear();
    for(const notify of streams.values())notify({type:'error'});
    streams.clear();
  }
  if(android)port.onmessage=e=>{try{receive(JSON.parse(e.data));}catch{stop();}};
  else win.addEventListener('royal-native-event',e=>receive(e.detail));
  win.addEventListener('pagehide',stop,{once:true});
  signal.addEventListener('abort',stop,{once:true});
  const handshake=await call('hello',generation,null);
  if(handshake.contractVersion!==1||!trusted()||!alive)return null;
  return Object.freeze({
    contractVersion:1,
    request({requestId,operation,params,body,deadlineMs}){
      if(!allowed.has(operation)||!Number.isInteger(deadlineMs)||deadlineMs<1||deadlineMs>60000)
        return Promise.reject(unavailable());
      return call('request',requestId,{operation,params,body,deadlineMs});
    },
    cancel(id){
      const pending=calls.get(id);
      if(!pending)return;
      calls.delete(id);pending.reject(unavailable());
      send('cancel',id,null);
    },
    openEvents({streamId,gameId},notify){
      if(streams.size||!uuid.test(gameId)||!uuid.test(streamId)||typeof notify!=='function')throw unavailable();
      streams.set(streamId,notify);
      try{send('openEvents',streamId,{gameId});}
      catch{streams.delete(streamId);throw unavailable();}
    },
    closeEvents(id){if(streams.delete(id)&&alive)send('closeEvents',id,null);}
  });
}
