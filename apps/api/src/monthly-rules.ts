import {Chess} from 'chess.js';
import {flagResult} from './clock.js';

// Preserve ordinary clock behavior; these are provisional tournament outcomes.
export function tournamentForfeitResult(fen:string,loser:'w'|'b'){
 const chess=new Chess(fen);
 if(chess.isCheckmate())return chess.turn()==='w'?'0-1':'1-0';
 if(chess.isStalemate())return '1/2-1/2';
 return flagResult(fen,loser);
}
export function tournamentRuleEvidence(fen:string,result:string|null,reason:string|null){
 const chess=new Chess(fen);
 if(reason!=='timeout'&&reason!=='resign'){
  const basis=chess.isCheckmate()?'checkmate':chess.isStalemate()?'stalemate':chess.isInsufficientMaterial()?'insufficient-material':chess.isDrawByFiftyMoves()?'fifty-move':'other';
  return {basis,requiresExplicitReview:false};
 }
 if(chess.isCheckmate())return {basis:'checkmate',requiresExplicitReview:result!==(chess.turn()==='w'?'0-1':'1-0')};
 if(chess.isStalemate()||chess.isInsufficientMaterial())return {basis:chess.isStalemate()?'stalemate':'insufficient-material',requiresExplicitReview:result!=='1/2-1/2'};
 if(result==='1/2-1/2'){
  const pieces=chess.board().flat();
  if((['w','b'] as const).some(c=>!pieces.some(p=>p?.color===c&&p.type!=='k')))return {basis:'bare-king',requiresExplicitReview:false};
  return {basis:'unresolved-mate-possibility',requiresExplicitReview:true};
 }
 if(result!=='1-0'&&result!=='0-1')return {basis:'unresolved-mate-possibility',requiresExplicitReview:true};
 const winner=result==='1-0'?'w':'b';
 const pieces=chess.board().flat().filter(p=>p?.color===winner&&p.type!=='k');
 if(!pieces.length)return {basis:'bare-king',requiresExplicitReview:true};
 // Sparse minor/pawn endings may be dead despite nonempty material.
 if(!pieces.some(p=>p?.type==='q'||p?.type==='r'))return {basis:'unresolved-mate-possibility',requiresExplicitReview:true};
 return {basis:'provisional-material-rule',requiresExplicitReview:false};
}
