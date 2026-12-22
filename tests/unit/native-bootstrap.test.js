import test from 'node:test';
import assert from 'node:assert/strict';
import {createNativeBootstrap} from '../../apps/web/src/native-bootstrap.js';

const exchange={contractVersion:1,request(){},cancel(){},openEvents(){},closeEvents(){}};
function fixture(provide,options={}){
 const order=[],installed=[];
 const start=createNativeBootstrap({provide,install(value){order.push('install');installed.push(value);},
  async loadMain(){order.push('main');},async loadAuth(){order.push('auth');},
  report(state){order.push(state);},...options});
 return {start,order,installed};
}
test('composition installs once before either application entry and starts main before auth',async()=>{
 const f=fixture(async()=>exchange);
 const first=f.start();assert.equal(first,f.start());
 assert.equal(await first,'ready');
 assert.equal(f.start(),first);
 assert.deepEqual(f.order,['install','ready','main','auth']);
 assert.deepEqual(f.installed,[exchange]);
});
test('missing, invalid and rejected provider never install but retain local play',async()=>{
 for(const provide of [()=>null,()=>({...exchange,contractVersion:2}),()=>({contractVersion:1,request(){},cancel(){},openEvents(){}}),()=>{throw Error('sensitive native diagnostic');}]){
  const f=fixture(provide);assert.equal(await f.start(),'unavailable');
  assert.deepEqual(f.installed,[]);assert.deepEqual(f.order,['unavailable','main','auth']);
 }
});
test('subframe never calls the privileged provider',async()=>{
 let called=0;
 const f=fixture(()=>{called++;return exchange;},{mainFrame:false});
 assert.equal(await f.start(),'unavailable');assert.equal(called,0);assert.deepEqual(f.installed,[]);
});
test('provider deadline aborts setup and a late provider cannot install an exchange',async()=>{
 let release,signal;
 const f=fixture(options=>{signal=options.signal;return new Promise(resolve=>{release=resolve;});},{deadlineMs:5});
 assert.equal(await f.start(),'unavailable');assert.equal(signal.aborted,true);
 release(exchange);await new Promise(resolve=>setTimeout(resolve,0));
 assert.deepEqual(f.order,['unavailable','main','auth']);assert.deepEqual(f.installed,[]);
});
test('an installation failure is not a successful bridge',async()=>{
 const f=fixture(()=>exchange,{install(){throw Error('installation failed');}});
 assert.equal(await f.start(),'unavailable');assert.deepEqual(f.order,['unavailable','main','auth']);
});
