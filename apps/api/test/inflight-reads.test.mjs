import test from 'node:test';
import assert from 'node:assert/strict';
import {InflightReads} from '../dist/inflight-reads.js';
function gate(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};}
test('overlapping public reads share only pending work for the same key',async()=>{
 const reads=new InflightReads(2),one=gate(),two=gate();let executions=0;
 const start=()=>{executions++;return one.promise;};
 const cohort=Array.from({length:100},()=>reads.run('2030-01',start));
 assert.equal(new Set(cohort).size,1);
 const other=reads.run('2030-02',()=>{executions++;return two.promise;});
 await Promise.resolve();assert.equal(executions,2);assert.equal(reads.size,2);
 one.resolve({settled:10});two.resolve({settled:20});
 assert.ok((await Promise.all(cohort)).every(r=>r.settled===10));
 assert.equal((await other).settled,20);assert.equal(reads.size,0);
 assert.equal(await reads.run('2030-01',async()=>{executions++;return 11}),11);
 assert.equal(executions,3);
});
test('failed reads are never retained and capacity is bounded',async()=>{
 const reads=new InflightReads(1),g=gate();
 const first=reads.run('a',()=>g.promise);
 const second=reads.run('a',async()=>{throw Error('must not run');});
 const overflow=await reads.run('b',async()=>5);
 assert.equal(overflow,5);assert.equal(reads.size,1);assert.equal(first,second);
 g.reject(Error('database unavailable'));
 await assert.rejects(first,/database unavailable/);await assert.rejects(second,/database unavailable/);
 assert.equal(reads.size,0);assert.equal(await reads.run('a',async()=>6),6);
 await assert.rejects(reads.run('a',()=>{throw Error('sync failure')}),/sync failure/);assert.equal(reads.size,0);
});
