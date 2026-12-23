import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {tournamentForfeitResult,tournamentRuleEvidence} from '../dist/monthly-rules.js';
test('bare king cannot win on time or resignation; standard dead material is drawn',()=>{
 const bare='8/8/8/8/8/2k5/8/K6Q w - - 0 1';
 assert.equal(tournamentForfeitResult(bare,'w'),'1/2-1/2');
 assert.equal(tournamentRuleEvidence(bare,'1/2-1/2','timeout').basis,'bare-king');
 const bishop='8/8/8/8/8/2k5/8/KB6 w - - 0 1';
 assert.equal(tournamentForfeitResult(bishop,'b'),'1/2-1/2');
 assert.equal(tournamentRuleEvidence(bishop,'1/2-1/2','resign').requiresExplicitReview,false);
});
test('checkmate and stalemate take precedence; normal opening resignation remains provisional',()=>{
 const c=new Chess();for(const m of ['f3','e5','g4','Qh4#'])c.move(m);
 assert.equal(tournamentForfeitResult(c.fen(),'b'),'0-1');
 assert.equal(tournamentRuleEvidence(c.fen(),'1-0','timeout').requiresExplicitReview,true);
 const stale='7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
 assert.equal(tournamentForfeitResult(stale,'b'),'1/2-1/2');
 assert.equal(tournamentForfeitResult(new Chess().fen(),'w'),'0-1');
 assert.equal(tournamentRuleEvidence(new Chess().fen(),'0-1','resign').requiresExplicitReview,false);
});
test('minor versus opposing material and pawn-only endings require explicit review',()=>{
 const minor='8/8/8/8/8/2k5/p7/K6N b - - 0 1';
 assert.equal(tournamentForfeitResult(minor,'b'),'1-0');
 assert.equal(tournamentRuleEvidence(minor,'1-0','timeout').requiresExplicitReview,true);
 const pawns='8/8/8/8/8/2k5/P7/K7 b - - 0 1';
 assert.equal(tournamentRuleEvidence(pawns,'1-0','resign').requiresExplicitReview,true);
});
