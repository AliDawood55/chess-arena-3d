import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,playMove} from '@arena/chess-core';
import {localClock} from '../../apps/web/src/local-clock.js';
import {decodeLocalSave} from '../../apps/web/src/local-save.js';
test('local save reconstructs legal history and timed game, rejects tampering',()=>{
 const game=createGame();let now=100;
 const clock=localClock('automatic','5+0',()=>now);
 const moves=[{from:'e2',to:'e4'},{from:'e7',to:'e5'}];
 for(const m of moves){const side=game.turn();assert.ok(playMove(game,m.from,m.to));now+=200;clock.move(side,false,false);}
 now+=1000;
 const record={version:1,mode:'local',difficulty:'medium',clockMode:'automatic',preset:'5+0',moves,fen:game.fen(),clock:clock.serialize()};
 const save=decodeLocalSave(JSON.stringify(record));assert.ok(save);assert.equal(save.game.fen(),game.fen());assert.equal(save.game.history().length,2);assert.equal(save.timer.read().running,'w');
 assert.equal(decodeLocalSave(JSON.stringify({...record,fen:'invalid'})),null);
 assert.equal(decodeLocalSave(JSON.stringify({...record,moves:[{from:'e2',to:'e8'}]})),null);
 assert.equal(decodeLocalSave(JSON.stringify({...record,clock:{...record.clock,history:[]}})),null);
 const resumed=localClock('automatic','5+0',()=>now,record.clock);
 assert.equal(resumed.read().whiteMs,record.clock.clock.whiteMs);
 resumed.undo();assert.equal(resumed.read().running,'b');
});
test('manual clock handoff is saved and resumes without charging closed app time',()=>{
 let now=100;
 const clock=localClock('manual','5+0',()=>now);
 clock.move('w',false,false);now+=300;
 const save=clock.serialize();now+=60000;
 const resumed=localClock('manual','5+0',()=>now,save);
 assert.equal(resumed.read().whiteMs,save.clock.whiteMs);
 assert.equal(resumed.read().waiting,true);assert.ok(resumed.press('w'));assert.equal(resumed.read().running,'b');
});
