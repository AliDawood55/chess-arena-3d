import test from 'node:test';
import assert from 'node:assert/strict';
import {rewardChange,levelProgress} from '../../apps/web/src/reward-progress.js';

function snapshot(xp){
 const level=1+Math.floor(xp/100);
 return {xp,level,xpPerLevel:100,boards:Array.from({length:10},(_,i)=>({id:'board-'+(i+1),unlocked:i+1<=level}))};
}
test('initial account load and unchanged snapshots never announce old rewards',()=>{
 assert.equal(rewardChange(null,snapshot(600)),null);
 assert.equal(rewardChange(snapshot(600),snapshot(600)),null);
 assert.equal(rewardChange(snapshot(600),snapshot(500)),null);
});
test('progress is based on server threshold and unlocks only newly earned boards',()=>{
 assert.deepEqual(levelProgress(snapshot(580)),{current:80,max:100,remaining:20});
 assert.deepEqual(rewardChange(snapshot(580),snapshot(600)),{xp:20,unlocked:[{id:'board-7',unlocked:true}],level:7});
 assert.deepEqual(rewardChange(snapshot(600),snapshot(620)),{xp:20,unlocked:[],level:7});
 assert.equal(rewardChange(snapshot(0),snapshot(900)).unlocked.length,9);
 assert.deepEqual(levelProgress({xp:450,xpPerLevel:200}),{current:50,max:200,remaining:150});
});
