import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateClock,formatClock} from '../../apps/web/src/match-clock.js';
test('display estimates only the running clock and never reports negative time',()=>{
 const source={whiteMs:180000,blackMs:180000,running:'w',initialMs:180000,incrementMs:2000};
 assert.equal(estimateClock(source,1250).whiteMs,178750);
 assert.equal(estimateClock(source,1250).blackMs,180000);
 assert.equal(estimateClock(source,999999).whiteMs,0);
 assert.equal(source.whiteMs,180000);
 assert.equal(estimateClock({...source,running:null},999999).whiteMs,180000);
 assert.equal(estimateClock(source,-10).whiteMs,180000);
 assert.equal(estimateClock(null,0),null);
 assert.equal(formatClock(180000),'3:00');assert.equal(formatClock(1001),'0:02');assert.equal(formatClock(0),'0:00');
});
