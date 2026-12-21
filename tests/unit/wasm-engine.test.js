import {test} from 'node:test';
import assert from 'node:assert/strict';
import {searchWasm,parseUci} from '../../apps/web/src/wasm-engine.js';

function fixture({identity='Stockfish 19 Lite',bestmove='e7e5',hold=false,silent=false}={}){
 const commands=[];let terminated=0,entered,late;
 const searching=new Promise(resolve=>{entered=resolve;});
 const worker={
  postMessage(command){
   commands.push(command);
   if(silent)return;
   const handler=this.onmessage;
   const emit=data=>queueMicrotask(()=>handler?.({data}));
   if(command==='uci')emit('id name '+identity+'\nuciok');
   if(command==='isready')emit('readyok');
   if(command.startsWith('go ')){
    late=()=>handler?.({data:'bestmove '+bestmove});
    entered();if(!hold)queueMicrotask(late);
   }
  },
  terminate(){terminated++;}
 };
 return {worker,commands,searching,late:()=>late?.(),terminated:()=>terminated};
}
test('WASM UCI handshake, bounded options, typed move and exactly-once termination',async()=>{
 const f=fixture(),controller=new AbortController();
 const r=await searchWasm(['e2e4'],'hard',controller.signal,1000,()=>f.worker);
 assert.deepEqual(r.move,{from:'e7',to:'e5'});
 assert.deepEqual(f.commands,['uci','setoption name Threads value 1','setoption name Hash value 16','setoption name Skill Level value 20','isready','position startpos moves e2e4','go movetime 900']);
 assert.equal(f.terminated(),1);assert.ok(r.metrics.totalMs>=0);
 controller.abort();f.late();assert.equal(f.terminated(),1);
 assert.deepEqual(parseUci('a7a8q'),{from:'a7',to:'a8',promotion:'q'});
});
test('cancellation stops the worker and ignores an already queued late reply',async()=>{
 const f=fixture({hold:true}),controller=new AbortController();
 const result=searchWasm(['e2e4'],'medium',controller.signal,1000,()=>f.worker);
 const rejected=assert.rejects(result,{name:'AbortError'});
 await f.searching;controller.abort();await rejected;f.late();
 assert.equal(f.terminated(),1);
});
test('invalid input cannot become a UCI command; unexpected output and deadline fail closed',async()=>{
 const signal=new AbortController().signal;
 await assert.rejects(searchWasm(['e2e4\nquit'],'hard',signal,100,()=>{throw Error('must not construct worker');}),/Invalid engine search/);
 for(const f of [fixture({identity:'Unexpected'}),fixture({bestmove:'(none)'})]){
  await assert.rejects(searchWasm(['e2e4'],'medium',signal,1000,()=>f.worker));assert.equal(f.terminated(),1);
 }
 const silent=fixture({silent:true});
 await assert.rejects(searchWasm([],'medium',signal,20,()=>silent.worker),/deadline/);
 assert.equal(silent.terminated(),1);
});
