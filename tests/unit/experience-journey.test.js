import test from 'node:test';
import assert from 'node:assert/strict';
import {timeControls,searchRemainingMs,formatSearchRemaining,classifySearchError,searchHints,prioritizeRecentGames,searchAction} from '../../apps/web/src/experience-journey.js';
import {journeyArabic} from '../../apps/web/src/experience-journey-arabic.js';
test('journey time controls match the supported queue presets',()=>{
 assert.deepEqual(Object.keys(timeControls),['3+2','5+3','10+5','15+10']);
 assert.deepEqual(timeControls['5+3'],{minutes:5,increment:3});
});
test('search lease uses the server date, clamps to the supported lease, and does not invent a missing expiry',()=>{
 const date='Tue, 22 Dec 2026 10:00:00 GMT';
 const expiry='2026-12-22T10:01:10.000Z';
 assert.equal(searchRemainingMs(expiry,date,0),70000);
 assert.equal(searchRemainingMs('2026-12-22T10:10:00.000Z',date),120000);
 assert.equal(searchRemainingMs('2026-12-22T09:59:00.000Z',date),0);
 assert.equal(searchRemainingMs('bad',date),null);
 assert.equal(searchRemainingMs(null,date),null);
 assert.equal(searchRemainingMs(expiry,null,Date.parse(date)),70000);
 assert.deepEqual(formatSearchRemaining(70000,0),{seconds:70,label:'1:10'});
 assert.deepEqual(formatSearchRemaining(70000,69999),{seconds:1,label:'0:01'});
 assert.deepEqual(formatSearchRemaining(70000,71000),{seconds:0,label:'0:00'});
 assert.equal(formatSearchRemaining(null,0),null);
});
test('journey errors distinguish actionable conflicts and retry the same request for ambiguous expiry',()=>{
 assert.deepEqual(classifySearchError(409,'Finish or cancel a match before searching'),{phase:'activeMatch',terminal:true,retry:false});
 assert.equal(classifySearchError(409,'Cancel the existing search first').phase,'otherSearch');
 assert.equal(classifySearchError(409,'Search expired; retry to recover its status').terminal,false);
 assert.equal(classifySearchError(403,'Verify your email to play ranked.').phase,'verify');
 assert.equal(classifySearchError(429,'untrusted server message').phase,'busy');
 assert.equal(classifySearchError(409,'untrusted server message').phase,'unavailable');
 for(const phrase of Object.values(searchHints))assert.equal(typeof journeyArabic[phrase],'string',phrase);
});

test('active and pending matches precede completed history without disturbing recency within a state',()=>{
 const games=[{id:1,state:'finished'},{id:2,state:'waiting'},{id:3,state:'active'},{id:4,state:'finished'},{id:5,state:'active'},null,{id:6,state:'unknown'}];
 assert.deepEqual(prioritizeRecentGames(games).map(g=>g.id),[3,5,2,1]);
 assert.equal(games[0].id,1);
});

test('restored tickets and elapsed searches are read-only until a server result',()=>{
 const record={admissionUntil:120000,deadline:null,finalCheckUntil:null};
 assert.equal(searchAction(record,0),'join');
 assert.equal(searchAction({...record,restoring:true},0),'status');
 assert.equal(searchAction({...record,deadline:40000},39999),'join');
 assert.equal(searchAction({...record,deadline:40000},40000),'status');
 assert.equal(searchAction(record,120000),'status');
 assert.equal(searchAction({...record,finalCheckUntil:150000},5000),'status');
 assert.equal(searchAction({...record,cancelling:true,restoring:true},120000),'cancel');
});
