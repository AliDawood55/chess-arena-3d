import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

// Source parity only. Native compilation and transport tests are separate gates.
test('the two dispatch tables agree on all paths and renderer operations',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const java=read('android/app/src/debug/java/com/royalarena/chess/MobileApi.java');
 const swift=read('ios/App/App/MobileAPI.swift');
 const provider=read('bridge/renderer-exchange.js');
 const exposed=JSON.parse(provider.match(/const allowed=new Set\((\[.*?\])\);/)[1]);
 const routes=[...java.matchAll(/\b[A-Z]+\("([^"]+)","([^"]*)"\)/g)];
 const paths=new Map([...swift.matchAll(/case \.(\w+): return "([^"]+\/[^"]+|games|me|leaderboard)"/g)].map(([,k,v])=>[k,v]));
 assert.equal(routes.length,32);
 assert.equal(new Set(exposed).size,30);
 assert.deepEqual(exposed.toSorted(),routes.map(r=>r[2]).filter(Boolean).toSorted());
 for(const [,path,name] of routes){
  if(!name){assert.ok(['auth/refresh','games/#/events'].includes(path));continue;}
  const row=[...swift.matchAll(/case \.(\w+): return "([^"]+)"/g)].find(r=>r[2]===name);
  assert.ok(row,name);
  assert.equal(paths.get(row[1]),path,name);
 }
});
