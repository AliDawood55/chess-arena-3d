import {apiFetch,requestDeadline} from './api-client.js';
import {createGame} from '@arena/chess-core';
import {searchWasm,ENGINE_NAME,ENGINE_AVAILABLE,UCI_MOVE} from './wasm-engine.js';
function localMove(moves,difficulty,signal,budget){
 return new Promise((resolve,reject)=>{
  if(signal.aborted){reject(new DOMException('Aborted','AbortError'));return;}
  let worker;
  try{worker=new Worker(new URL('./bot-worker.js',import.meta.url),{type:'module'});}
  catch(error){reject(error);return;}
  let done=false;
  const timer=setTimeout(()=>finish(null,new Error('Local bot timed out')),budget);
  function abort(){finish(null,new DOMException('Aborted','AbortError'));}
  function finish(result,error){
   if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);worker.terminate();
   if(error)reject(error);else resolve(result);
  }
  signal.addEventListener('abort',abort,{once:true});
  worker.onmessage=e=>e.data?.error?finish(null,new Error('Local bot failed')):finish(e.data?.move||null);
  worker.onerror=()=>finish(null,new Error('Local bot unavailable'));
  worker.onmessageerror=()=>finish(null,new Error('Local bot response invalid'));
  try{if(signal.aborted)abort();else worker.postMessage({moves,difficulty});}catch(error){finish(null,error);}
 });
}
function checkedMove(legal,move){
 if(!move||typeof move!=='object')throw Error('No engine move');
 const found=legal.find(m=>m.from===move.from&&m.to===move.to&&(m.promotion||undefined)===(move.promotion||undefined));
 if(!found)throw Error('Illegal engine move');
 return {from:found.from,to:found.to,...(found.promotion?{promotion:found.promotion}:{})};
}
export async function findBotMove(moves,difficulty,signal){
 const started=performance.now(),overall=difficulty==='hard'?7500:difficulty==='medium'?5500:2000;
 const remaining=cap=>Math.max(0,Math.min(cap,Math.floor(overall-(performance.now()-started))));
 const checkAbort=()=>{if(signal.aborted)throw new DOMException('Aborted','AbortError');};
 checkAbort();
 if(!['easy','medium','hard'].includes(difficulty)||!Array.isArray(moves))throw Error('Invalid search');
 const game=createGame();
 for(const move of moves){
  if(typeof move!=='string'||!UCI_MOVE.test(move)||game.isGameOver())throw Error('Invalid position history');
  game.move({from:move.slice(0,2),to:move.slice(2,4),...(move.length===5?{promotion:move[4]}:{})});
 }
 if(game.isGameOver())throw Error('Game ended');
 const legal=game.moves({verbose:true});
 const result=(move,engine,metrics)=>({move:checkedMove(legal,move),engine,...(metrics?{metrics}:{})});
 // Low-memory devices may opt out automatically. No engine loads for easy
 // games, the lobby, or private human-vs-human matches.
 if(ENGINE_AVAILABLE&&difficulty!=='easy'&&typeof WebAssembly!=='undefined'&&!(navigator.deviceMemory>0&&navigator.deviceMemory<=1)){
  try{
   const r=await searchWasm(moves,difficulty,signal,remaining(difficulty==='hard'?4000:3300));
   checkAbort();return result(r.move,ENGINE_NAME,r.metrics);
  }catch(error){checkAbort();}
 }
 if(ENGINE_AVAILABLE&&difficulty==='hard'&&remaining(1800)>0&&navigator.onLine!==false){
  try{
   const requestSignal=requestDeadline(remaining(1800),signal);
   const response=await apiFetch('/ai/move',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},signal:requestSignal,body:JSON.stringify({moves,difficulty})});
   if(response.ok&&response.headers.get('content-type')?.includes('application/json')){
    const data=await response.json();checkAbort();
    if(data.engine==='stockfish'&&data.move)return result(data.move,'Stockfish · Server');
   }
  }catch(error){checkAbort();}
 }
 checkAbort();
 const budget=remaining(3500);
 if(budget<=0)throw Error('Engine deadline exceeded');
 const move=await localMove(moves,difficulty,signal,budget);
 checkAbort();return result(move,difficulty==='easy'?'Local random':'Local search');
}
