import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeHeaderPolicy,nativeEnvelopePolicy} from '../dist/mobile-request-envelope.js';

test('native admission accepts a direct ordinary profile request and rejects foreign context',()=>{
 const input={address:'127.0.0.1',names:['Host','Authorization','Accept'],target:'/api/v1/mobile/me',path:'/api/v1/mobile/me',method:'GET'};
 assert.equal(nativeEnvelopePolicy(input),null);
 assert.equal(nativeEnvelopePolicy({...input,address:'192.0.2.1'}),403);
 for(const name of ['Origin','Cookie','Sec-Fetch-Site','Forwarded','X-Forwarded-For','X-Forwarded-Proto','X-Real-IP','Proxy-Authorization','X-Original-URL']){
  assert.equal(nativeHeaderPolicy([...input.names,name]),403);
 }
 // Names only, no credential values or raw network traffic.
 assert.equal(nativeHeaderPolicy(['Host','Authorization','authorization']),400);
 assert.equal(nativeHeaderPolicy(['Content-Type','content-type']),400);
 assert.equal(nativeHeaderPolicy(['Accept','Accept']),null);
});
test('native admission bounds targets, body declarations and snapshot version metadata',()=>{
 const input={address:'127.0.0.1',names:['Host'],target:'/api/v1/mobile/me',path:'/api/v1/mobile/me',method:'GET'};
 assert.equal(nativeEnvelopePolicy({...input,target:'x'.repeat(513)}),414);
 assert.equal(nativeEnvelopePolicy({...input,path:'/api/v1/mobile/%6de'}),404);
 assert.equal(nativeEnvelopePolicy({...input,length:'1'}),400);
 assert.equal(nativeEnvelopePolicy({...input,method:'POST',length:'16385'}),413);
 assert.equal(nativeEnvelopePolicy({...input,method:'POST',length:'2',encoding:'gzip'}),415);
 assert.equal(nativeEnvelopePolicy({...input,method:'POST',length:'2'}),null);
 assert.equal(nativeEnvelopePolicy({...input,version:'1'}),400);
 const path='/api/v1/mobile/games/00000000-0000-4000-8000-000000000001';
 assert.equal(nativeEnvelopePolicy({...input,path,target:path,version:'1'}),null);
 assert.equal(nativeEnvelopePolicy({...input,path,target:path,version:'2147483648'}),400);
 assert.equal(nativeEnvelopePolicy({...input,path,target:path,version:'-1'}),400);
});
