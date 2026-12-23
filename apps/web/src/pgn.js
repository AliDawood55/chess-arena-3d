import {createGame,status} from '@arena/chess-core';

// Both the result screen and PGN must honor the server outcome in online games.
export function matchResult(state,{mode,online,timeout}){
 return mode==='friend'
  ?(online?.state==='finished'&&['1-0','0-1','1/2-1/2'].includes(online.result)?online.result:'*')
  :timeout?(timeout==='draw'?'1/2-1/2':timeout==='w'?'0-1':'1-0'):state.over?(state.winner==='w'?'1-0':state.winner==='b'?'0-1':'1/2-1/2'):'*';
}

// Export only the validated chess position and its move history. Do not include
// usernames, account identifiers, URLs, invitation tokens or session data.
export function exportMatchPgn(game,{mode='local',online=null,timeout=null,clock=null}={}){
 const history=game.history({verbose:true});
 const replay=createGame(history[0]?.before||game.fen());
 for(const m of history)replay.move({from:m.from,to:m.to,...(m.promotion?{promotion:m.promotion}:{})});
 if(replay.fen()!==game.fen())throw Error('Game history does not match position');
 const state=status(game);
 const result=matchResult(state,{mode,online,timeout});
 replay.setHeader('Event',mode==='friend'?(online?.competition==='ranked'?'Chess Arena ranked match':online?.competition==='casual'?'Chess Arena public match':online?.competition==='tournament'?'Royal Arena monthly championship':'Chess Arena private match'):mode==='bot'?'Chess Arena training':'Chess Arena local match');
 replay.setHeader('Site','Chess Arena 3D');
 replay.setHeader('White','White');
 replay.setHeader('Black',mode==='bot'?'Computer':'Black');
 replay.setHeader('Result',result);
 if(mode!=='friend'&&clock)replay.setHeader('TimeControl',clock.initialMs/1000+'+'+clock.incrementMs/1000);
 if(mode==='friend'&&online?.clock&&Number.isInteger(online.clock.initialMs)&&Number.isInteger(online.clock.incrementMs)){
  replay.setHeader('TimeControl',String(online.clock.initialMs/1000)+'+'+String(online.clock.incrementMs/1000));
 }
 return replay.pgn({maxWidth:80})+'\n';
}
