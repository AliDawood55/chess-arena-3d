import {createGame} from '@arena/chess-core';
import {parseUci,searchWasm} from './wasm-engine.js';

// Copy only validated plies. Keep the original start even for a custom FEN.
export function timeline(game){
  const history=game.history({verbose:true});
  const initial=history[0]?.before||game.fen();
  const position=createGame(initial);
  const frames=[initial],moves=[];
  for(const {from,to,promotion} of history){
    const move=position.move({from,to,...(promotion?{promotion}:{})});
    moves.push(move);
    frames.push(position.fen());
  }
  if(position.fen()!==game.fen())throw Error('Replay mismatch');
  return {moves,initial,at(ply){
    if(!Number.isInteger(ply)||!frames[ply])throw RangeError('Invalid ply');
    return {game:createGame(frames[ply]),history:moves.slice(0,ply)};
  }};
}

export function readEvaluation(line,turn){
  if(/\b(?:upperbound|lowerbound)\b/.test(line))return;
  const match=/^info depth (\d+) .*?score (cp|mate) (-?\d+) .*?pv (.+)$/.exec(line);
  if(!match)return;
  const [,depth,kind,score,pv]=match;
  if(!Number.isSafeInteger(+depth)||!Number.isSafeInteger(+score))return;
  return {depth:+depth,kind,value:(turn==='w'?1:-1)*Number(score)||0,pv:pv.split(/\s+/).slice(0,10)};
}

export async function analyse(record,ply,signal,workerFactory){
  const {game,history}=record.at(ply);
  if(game.isGameOver())throw Error('Terminal position');
  const moves=history.map(m=>m.from+m.to+(m.promotion||''));
  let evaluation,partial;
  const {move}=await searchWasm(moves,'hard',signal,5000,workerFactory,{
    initial:record.initial,
    info(line){
      const next=readEvaluation(line,game.turn());
      if(next&&(!evaluation||next.depth>=evaluation.depth))evaluation=next;
      // A timed search can change its principal move in the final, unfinished
      // iteration. A score bound is not a usable position evaluation.
      const bound=/^info depth (\d+) .*?score (?:cp|mate) -?\d+ (?:upperbound|lowerbound) .*?pv (\S+)(?: |$)/.exec(line);
      if(bound&&Number.isSafeInteger(+bound[1]))partial={depth:+bound[1],move:bound[2]};
    }
  });
  const best=game.move(move);
  if(evaluation?.pv[0]!==best.lan){
    if(partial?.move!==best.lan||partial.depth<(evaluation?.depth??0))throw Error('Inconsistent engine result');
    return {kind:'suggestion',depth:partial.depth,best,variation:[best.san]};
  }
  const variation=[best.san];
  for(const token of evaluation.pv.slice(1))variation.push(game.move(parseUci(token)).san);
  return {...evaluation,best,variation};
}
