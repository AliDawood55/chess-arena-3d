// UCI adapter for the pinned, self-hosted single-threaded engine.
export const ENGINE_ROOT='/engine/stockfish-19.0.2/';
export const ENGINE_WORKER=ENGINE_ROOT+'stockfish-19-lite-single.js';
export const ENGINE_WASM=ENGINE_ROOT+'stockfish-19-lite-single.wasm';
export const ENGINE_NAME='Stockfish WASM · 19 Lite';
export const UCI_MOVE=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
export function parseUci(move){
 if(typeof move!=='string'||!UCI_MOVE.test(move))throw Error('Invalid engine move');
 return {from:move.slice(0,2),to:move.slice(2,4),...(move.length===5?{promotion:move[4]}:{})};
}
export function searchWasm(moves,difficulty,signal,budget=3500,workerFactory=()=>new Worker(ENGINE_WORKER),analysis){
 return new Promise((resolve,reject)=>{
  if(signal.aborted){reject(new DOMException('Aborted','AbortError'));return;}
  if(!Array.isArray(moves)||!moves.every(m=>typeof m==='string'&&UCI_MOVE.test(m))||!['medium','hard'].includes(difficulty)||!Number.isFinite(budget)||budget<=0){reject(Error('Invalid engine search'));return;}
  // Only a six-field chess position may enter the UCI command.
  if(analysis&&!/^[prnbqkPRNBQK1-8/]+ [wb] (?:[KQkq]+|-) (?:[a-h][36]|-) \d+ \d+$/.test(analysis.initial)){
    reject(Error('Invalid starting position'));return;
  }
  const started=performance.now();
  let worker;
  try{worker=workerFactory();}catch(error){reject(error);return;}
  let finished=false,phase='uci',identified=false,searchStarted=0,bytes=0;
  const timer=setTimeout(()=>finish(null,Error('WASM engine deadline exceeded')),budget);
  function abort(){finish(null,new DOMException('Aborted','AbortError'));}
  function finish(result,error){
   if(finished)return;finished=true;clearTimeout(timer);signal.removeEventListener('abort',abort);
   worker.onmessage=worker.onerror=worker.onmessageerror=null;
   worker.terminate();
   if(error)reject(error);else resolve(result);
  }
  function send(command){if(!finished)worker.postMessage(command);}
  signal.addEventListener('abort',abort,{once:true});
  worker.onerror=()=>finish(null,Error('WASM engine unavailable'));
  worker.onmessageerror=()=>finish(null,Error('WASM engine message invalid'));
  worker.onmessage=event=>{
   if(finished||typeof event.data!=='string')return;
   bytes+=event.data.length;
   if(bytes>256000){finish(null,Error('Engine output limit exceeded'));return;}
   try{
    for(const raw of event.data.split(/\r?\n/)){
     if(finished)break;
     const line=raw.trim();
     if(phase==='uci'&&/^id name Stockfish\b/i.test(line))identified=true;
     else if(phase==='uci'&&line==='uciok'){
      if(!identified)throw Error('Unexpected engine identity');
      phase='ready';send('setoption name Threads value 1');send('setoption name Hash value 16');
      send('setoption name Skill Level value '+(difficulty==='hard'?20:8));send('isready');
     }else if(phase==='ready'&&line==='readyok'){
      phase='search';searchStarted=performance.now();
      send((analysis?'position fen '+analysis.initial:'position startpos')+(moves.length?' moves '+moves.join(' '):''));
      send('go movetime '+(difficulty==='hard'?900:400));
     }else if(analysis&&phase==='search'&&line.startsWith('info depth ')){
      analysis.info(line);
     }else if(phase==='search'&&line.startsWith('bestmove ')){
      const move=parseUci(line.split(/\s+/)[1]);
      finish({move,metrics:{startupMs:Math.round(searchStarted-started),searchMs:Math.round(performance.now()-searchStarted),totalMs:Math.round(performance.now()-started)}});
     }
    }
   }catch(error){finish(null,error);}
  };
  try{if(signal.aborted)abort();else send('uci');}catch(error){finish(null,error);}
 });
}
