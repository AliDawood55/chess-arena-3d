import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeHistory,summarizeEngine} from '../dist/fair-play-context.js';
const row=(opponent_id,extra={})=>({opponent_id,result:'1-0',white:true,plies:30,termination:'checkmate',delta:12,...extra});
test('scheduled tournament rematches are context, not ranked flags',()=>{
 const games=Array.from({length:12},()=>row('same',{plies:2,termination:'resign'}));
 const result=summarizeHistory(games,'same','tournament');
 assert.equal(result.against.games,12);assert.equal(result.total.shortWins,12);assert.equal(result.total.ratingDelta,null);assert.deepEqual(result.signals,[]);
});
test('ranked concentration, repeated one-sided short resignations and color reversal',()=>{
 const games=[...Array.from({length:5},(_,i)=>row('same',{white:i%2===0,result:i%2===0?'1-0':'0-1',plies:2,termination:'resign'})),...Array.from({length:3},(_,i)=>row('different'+i))];
 const result=summarizeHistory(games,'same','ranked');
 assert.equal(result.against.shortWins,5);assert.equal(result.distinctOpponents,4);
 assert.deepEqual(result.signals,['ranked_pair_concentration','ranked_one_sided_short_resignations']);
});
test('small or truncated history does not emit ranked flags, timeout is not short resignation',()=>{
 const games=Array.from({length:101},()=>row('same',{plies:1,termination:'timeout'}));
 assert.deepEqual(summarizeHistory(games.slice(0,5),'same','ranked').signals,[]);
 const capped=summarizeHistory(games,'same','ranked');assert.equal(capped.total.games,100);assert.equal(capped.truncated,true);assert.equal(capped.total.shortWins,0);assert.deepEqual(capped.signals,[]);
});
test('rating reversal uses complete rating events and earlier short losses against multiple opponents',()=>{
 const losses=Array.from({length:4},(_,i)=>row('different'+i,{result:'0-1',termination:'resign',plies:2,delta:-20}));
 const wins=Array.from({length:4},(_,i)=>row('winner'+i,{delta:20}));
 const result=summarizeHistory([...wins,...losses],'none','ranked');
 assert.equal(result.priorRatingDelta,-80);assert.equal(result.laterRatingDelta,80);
 assert.deepEqual(result.signals,['ranked_repeated_short_resignations','ranked_rating_reversal']);
 const incomplete=summarizeHistory([{...wins[0],delta:null},...wins.slice(1),...losses],'none','ranked');
 assert.equal(incomplete.completeRatings,false);assert.ok(!incomplete.signals.includes('ranked_rating_reversal'));
});
test('engine signals require sufficient nonforced positions and centipawn coverage',()=>{
 const positions=Array.from({length:12},(_,i)=>({ply:i+9,played:'e2e4',best:'e2e4',legalCount:20,cpLoss:0}));
 const evidence=p=>({players:{w:{positions:p,medianServerMoveIntervalMs:1000}}});
 assert.deepEqual(summarizeEngine(evidence(positions),'w').signals,['engine_high_agreement']);
 assert.deepEqual(summarizeEngine(evidence(positions.slice(0,4)),'w').signals,[]);
 assert.deepEqual(summarizeEngine(evidence(positions.map(p=>({...p,cpLoss:null}))),'w').signals,[]);
 assert.deepEqual(summarizeEngine(evidence(positions.map(p=>({...p,legalCount:1}))),'w').signals,[]);
 assert.deepEqual(summarizeEngine(undefined,'b').signals,[]);
});
