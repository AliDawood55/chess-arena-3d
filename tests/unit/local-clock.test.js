import test from 'node:test';
import assert from 'node:assert/strict';
import {localClock} from '../../apps/web/src/local-clock.js';

test('manual handoff awards increment once, computer presses and undo restores time',()=>{
 let now=0;
 const t=localClock('manual','15+10',()=>now);
 t.move('w',false,false);
 now=4000;
 assert.equal(t.press('b'),false);
 assert.equal(t.press('w'),true);
 assert.equal(t.press('w'),false);
 assert.equal(t.read().whiteMs,906000);
 now+=2000;
 t.move('b',false,true);
 assert.equal(t.read().blackMs,908000);
 assert.equal(t.read().running,'w');
 t.undo();
 assert.equal(t.read().running,'b');
 assert.equal(t.read().blackMs,898000);
});
test('untimed mode and expiry across suspended ticks',()=>{
 assert.equal(localClock('off','5+0'),null);
 let now=0;
 const t=localClock('automatic','3+0',()=>now);
 t.move('w',false,false);
 now+=180001;
 assert.equal(t.expired(),'b');
 t.stop();
 assert.equal(t.read().running,null);
});
