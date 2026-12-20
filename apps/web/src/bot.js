function localMove(moves,difficulty,signal){
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new DOMException('Aborted','AbortError'));return;}
    let worker;
    try{worker=new Worker(new URL('./bot-worker.js',import.meta.url),{type:'module'});}
    catch(error){reject(error);return;}
    let done=false;
    const timer=setTimeout(()=>finish(null,new Error('Local bot timed out')),3500);
    function abort(){finish(null,new DOMException('Aborted','AbortError'));}
    function finish(result,error){
      if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);worker.terminate();
      if(error)reject(error);else resolve(result);
    }
    signal.addEventListener('abort',abort,{once:true});
    worker.onmessage=e=>e.data?.error?finish(null,new Error('Local bot failed')):finish(e.data?.move||null);
    worker.onerror=()=>finish(null,new Error('Local bot unavailable'));
    worker.postMessage({moves,difficulty});
  });
}
export async function findBotMove(moves,difficulty,signal){
  if(difficulty==='hard'){
    try{
      const requestSignal=AbortSignal.any([signal,AbortSignal.timeout(5000)]);
      const response=await fetch('/api/v1/ai/move',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},signal:requestSignal,body:JSON.stringify({moves,difficulty})});
      if(response.ok&&response.headers.get('content-type')?.includes('application/json')){
        const data=await response.json();
        if(data.engine==='stockfish'&&data.move)return {move:data.move,engine:'Stockfish'};
      }
    }catch(error){if(signal.aborted)throw error;}
  }
  const move=await localMove(moves,difficulty,signal);
  return {move,engine:difficulty==='easy'?'Local random':'Local search'};
}
