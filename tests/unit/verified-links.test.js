import test from 'node:test';
import assert from 'node:assert/strict';
import {parseArenaFragment,createVerifiedLinkInbox,createMatchNavigation} from '../../apps/web/src/verified-links.js';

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
test('expired inbox clears the pending proof without replaying it',async t=>{
 // Freeze the clock during the real asynchronous digest. A busy CI worker
 // must not expire a five-millisecond fixture before it is offered.
 t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
 const box=createVerifiedLinkInbox({ttlMs:5}),observed=[];
 const stop=box.subscribe(kind=>observed.push(kind));
 try{
  assert.equal(await box.offer({kind:'verify-email',token}),true);
  t.mock.timers.tick(5);
  assert.deepEqual(observed,[null,'verify-email',null]);
  assert.equal(box.kind(),null);assert.equal(box.take('verify-email'),null);
  assert.equal(await box.offer({kind:'verify-email',token}),false);
 }finally{stop();box.clear();t.mock.timers.reset();}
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


test('native match creation and recovery keep the bridge document URL immutable',()=>{
 const location={href:'https://localhost/',hash:''};
 let writes=0;
 const nav=createMatchNavigation({native:true,location,history:{replaceState(){writes++;}}});
 assert.deepEqual(nav.read(),{invite:null,game:null});
 assert.equal(nav.resume(id),true);
 assert.equal(nav.read().game,id.toLowerCase());
 assert.equal(nav.resume('bad-id'),false);
 assert.equal(nav.read().game,id.toLowerCase());
 nav.clear();
 assert.deepEqual(nav.read(),{invite:null,game:null});
 assert.equal(writes,0);assert.equal(location.href,'https://localhost/');
 // Native links must come from the typed inbox, never a URL fragment.
 location.hash='#invite='+token;
 assert.deepEqual(nav.read(),{invite:null,game:null});
});
test('web match navigation retains existing invitation and resume fragments',()=>{
 const location={href:'https://example.test/#invite='+token,hash:'#invite='+token};
 const nav=createMatchNavigation({location,history:{replaceState(_state,_unused,url){location.href=url.href;location.hash=url.hash;}}});
 assert.equal(nav.read().invite,token);
 assert.equal(nav.resume(id),true);
 assert.equal(location.hash,'#game='+id.toLowerCase());
 assert.equal(nav.read().game,id.toLowerCase());
 nav.clear();
 assert.equal(location.hash,'');
 location.hash='#verify-email='+token;
 nav.clear();
 assert.equal(location.hash,'#verify-email='+token);
});
