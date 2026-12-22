import test from 'node:test';
import assert from 'node:assert/strict';
import {parseArenaFragment,createVerifiedLinkInbox} from '../../apps/web/src/verified-links.js';

const token='a'.repeat(64),other='b'.repeat(64),id='00000000-0000-4000-8000-00000000000A';
test('canonical fragments reject ambiguity, encoding, malformed tokens, and arbitrary URLs',()=>{
 for(const kind of ['invite','verify-email','reset-password'])assert.deepEqual(parseArenaFragment('#'+kind+'='+token),{kind,token});
 assert.deepEqual(parseArenaFragment('#game='+id),{kind:'game',gameId:id.toLowerCase()});
 for(const hash of ['https://example.test/#invite='+token,'#invite='+token+'&game='+id,'#invite='+token+'&invite='+token,'#invite=%61'+token.slice(1),'#invite='+token.toUpperCase(),'#invite='+token+'#','#invite='+token+'%0a','#reset-password='+token+'&other=x','#game='+token,'#unknown='+token,'#invite='+token+' ','#invite='+token.slice(1),'#invite='+token+'\n','#game='+id+'\n',null]){
  assert.equal(parseArenaFragment(hash),null,String(hash).slice(0,40));
 }
});
test('verified renderer inbox is typed, one-slot, memory-only and deduplicated after take',async()=>{
 const box=createVerifiedLinkInbox(),observed=[];
 const stop=box.subscribe(kind=>observed.push(kind));
 try{
  assert.equal(await box.offer({kind:'invite',token,url:'https://evil.test'}),false);
  assert.equal(await box.offer({kind:'game',token}),false);
  assert.equal(await box.offer({kind:'invite',token:token+'\n'}),false);
  assert.equal(await box.offer({kind:'invite',token}),true);
  assert.equal(await box.offer({kind:'reset-password',token:other}),false);
  assert.equal(box.kind(),'invite');assert.equal(box.take('verify-email'),null);
  assert.deepEqual(box.take('invite'),{kind:'invite',token});
  assert.equal(await box.offer({kind:'invite',token}),false);
  assert.equal(await box.offer({kind:'reset-password',token:other}),true);
  box.clear();assert.equal(box.kind(),null);
  assert.equal(await box.offer({kind:'reset-password',token:other}),false);
  assert.deepEqual(observed,[null,'invite',null,'reset-password',null]);
 }finally{stop();box.clear();}
});
test('overlapping and cleared deliveries fail closed without late insertion',async()=>{
 let release;
 const box=createVerifiedLinkInbox({digest:()=>new Promise(resolve=>{release=resolve;})});
 const first=box.offer({kind:'invite',token});
 assert.equal(await box.offer({kind:'verify-email',token:other}),false);
 box.clear();release(token);assert.equal(await first,false);assert.equal(box.kind(),null);
});
test('expired inbox clears the pending proof without replaying it',async()=>{
 const box=createVerifiedLinkInbox({ttlMs:5});
 try{
  assert.equal(await box.offer({kind:'verify-email',token}),true);
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(box.kind(),null);assert.equal(box.take('verify-email'),null);
  assert.equal(await box.offer({kind:'verify-email',token}),false);
 }finally{box.clear();}
});

test('wall-clock expiry rejects links even when a backgrounded WebView has not run timers',async()=>{
 let time=1000;
 const box=createVerifiedLinkInbox({ttlMs:1000,now:()=>time});
 try{
  assert.equal(await box.offer({kind:'invite',token}),true);
  time=2000;
  assert.equal(box.take('invite'),null);
  assert.equal(box.kind(),null);
  assert.equal(await box.offer({kind:'invite',token}),false);
  assert.equal(await box.offer({kind:'verify-email',token:other}),true);
  time=3001;
  assert.equal(box.kind(),null);
 }finally{box.clear();}
});
test('a late digest cannot extend the delivery lifetime',async()=>{
 let time=0,release;
 const box=createVerifiedLinkInbox({ttlMs:1000,now:()=>time,digest:()=>new Promise(resolve=>{release=resolve;})});
 const offered=box.offer({kind:'reset-password',token});
 time=1001;release(token);
 assert.equal(await offered,false);
 assert.equal(box.kind(),null);
});
