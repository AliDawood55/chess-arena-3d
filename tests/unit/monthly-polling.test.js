import test from 'node:test';
import assert from 'node:assert/strict';
import {monthlyPollDelay} from '../../apps/web/src/monthly-polling.js';
test('read refresh uses bounded exponential backoff and jitter',()=>{
 assert.deepEqual([0,1,2,3,4,100].map(n=>monthlyPollDelay(n,0)),[5000,10000,20000,30000,30000,30000]);
 assert.equal(monthlyPollDelay(0,1),5500);
 assert.equal(monthlyPollDelay(3,1),30500);
 assert.equal(monthlyPollDelay(-1,0),5000);
 assert.equal(monthlyPollDelay(NaN,0),5000);
});
