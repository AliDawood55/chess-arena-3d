import './style.css';
import { createGame, legalMoves, playMove, status } from '@arena/chess-core';
import { createBoard } from './board.js';
import { createFriendMatch } from './friend.js';
import { findBotMove } from './bot.js';
const $=id=>document.getElementById(id);
let game=createGame(),selected=null,pending=null,botJob=null,botEngine='',board;
try {board=createBoard($('scene'),selectSquare);} catch(error){$('scene').textContent='WebGL is unavailable on this device. Enable hardware acceleration or use another browser.';$('scene').classList.add('error');console.error(error);}
const isBot=()=>$('mode').value==='bot';
const isFriend=()=>$('mode').value==='friend';
function clearSelection(){
  selected=null;pending=null;if($('promotion').open)$('promotion').close('cancel');
}
const friend=createFriendMatch({
  isFriend,
  render:()=>render(),
  resetBoard:()=>{clearSelection();game=createGame();},
  applySnapshot:snapshot=>{
    const rebuilt=createGame(snapshot.initialFen);
    for(const move of snapshot.moves)rebuilt.move({from:move.from,to:move.to,...(move.promotion?{promotion:move.promotion}:{})});
    if(rebuilt.fen()!==snapshot.fen)throw new Error('Game state mismatch. Please reload.');
    clearSelection();game=rebuilt;
  }
});
function render(){
 const state=status(game),color=game.turn()==='w'?'White':'Black';
 let heading=state.over?(state.winner?(state.winner==='w'?'White':'Black')+' wins':'Draw'):color+' to move';
 let detail=state.over?state.reason==='checkmate'?'Checkmate.':'Draw under prototype chess.js rules.':state.check?'Check!':isBot()&&game.turn()==='b'?'Bot is thinking…':'Choose a piece to see legal moves.';
 if(isFriend()){
   const online=friend.snapshot();
   if(!online){heading='Friend match';detail='Create a room or accept an invitation.';}
   else if(online.state==='waiting'){heading='Waiting for friend';detail='Share the private invitation link with a friend.';}
   else if(online.state==='finished'){
     heading=online.result==='1-0'?'White wins':online.result==='0-1'?'Black wins':online.result==='1/2-1/2'?'Draw':'Match cancelled';
     detail=online.reason==='resign'?'A player resigned.':online.reason==='checkmate'?'Checkmate.':online.reason==='draw'?'Draw.':'Invitation cancelled.';
   }else detail=(friend.canMove(game.turn())?'Your turn.':'Waiting for your opponent.')+(state.check?' Check!':'');
 }
 $('status').textContent=heading;$('detail').textContent=detail;
 $('bot-engine').hidden=!isBot();$('bot-engine').textContent=botJob?'Computer is thinking…':botEngine?('Engine: '+botEngine):'Easy and Medium: local bot. Hard: Stockfish when configured and signed in; local search otherwise.';
 const moves=game.history();$('moves').replaceChildren();for(let i=0;i<moves.length;i+=2){const li=document.createElement('li');li.textContent=moves[i]+'   '+(moves[i+1]||'');$('moves').append(li);}$('moves').scrollTop=$('moves').scrollHeight;$('count').textContent=String(moves.length);
 $('undo').disabled=isFriend()||!moves.length||!!pending;$('new-game').disabled=isFriend();$('difficulty').disabled=!isBot();
 friend.renderControls();
 board?.update(game.board(),selected,selected?legalMoves(game,selected).map(m=>m.to):[]);
}
function cancelBot(){if(botJob){botJob.abort();botJob=null;}}
async function scheduleBot(){
  cancelBot();if(!isBot()||game.turn()!=='b'||game.isGameOver())return;
  const controller=new AbortController(),position=game.fen();botJob=controller;botEngine='';render();
  const moves=game.history({verbose:true}).map(m=>m.from+m.to+(m.promotion||''));
  const current=()=>botJob===controller&&!controller.signal.aborted&&isBot()&&game.turn()==='b'&&game.fen()===position&&!game.isGameOver();
  try{
    const result=await findBotMove(moves,$('difficulty').value,controller.signal);
    if(!current())return;
    const m=result.move;
    if(m&&playMove(game,m.from,m.to,m.promotion))botEngine=result.engine;
    else throw new Error('No legal bot move');
  }catch{
    if(!current())return;
    // Last-resort legal move when Worker or remote engine is unavailable.
    const legal=game.moves({verbose:true}),m=legal[Math.floor(Math.random()*legal.length)];
    if(m&&playMove(game,m.from,m.to,m.promotion))botEngine='Local random fallback';
  }finally{if(botJob===controller){botJob=null;render();}}
}
function commit(from,to,promotion){
 if(isFriend()){selected=null;friend.move(from,to,promotion);render();return;}
 if(playMove(game,from,to,promotion)){selected=null;render();scheduleBot();}
}
function selectSquare(square){
 if(game.isGameOver()||pending||(isBot()&&game.turn()==='b')||(isFriend()&&!friend.canMove(game.turn())))return;
 const p=game.get(square);if(p?.color===game.turn()){selected=selected===square?null:square;render();return;}
 if(!selected)return;const options=legalMoves(game,selected).filter(m=>m.to===square);if(!options.length)return;
 if(options.length>1){pending={from:selected,to:square};$('promotion').returnValue='cancel';$('promotion').showModal();render();return;}
 commit(selected,square,options[0].promotion);
}
$('promotion').addEventListener('close',()=>{const move=pending;pending=null;const choice=$('promotion').returnValue;if(move&&['q','r','b','n'].includes(choice))commit(move.from,move.to,choice);render();});
function reset(){cancelBot();botEngine='';clearSelection();game=createGame();render();}
$('new-game').addEventListener('click',()=>{if(!isFriend())reset();});
$('mode').addEventListener('change',()=>{cancelBot();botEngine='';if(isFriend())friend.enter();else{friend.leave();reset();}});
$('difficulty').addEventListener('change',()=>{botEngine='';if(isBot()&&game.turn()==='b'&&!game.isGameOver())scheduleBot();else render();});
$('camera').addEventListener('click',()=>board?.resetCamera());
$('undo').addEventListener('click',()=>{if(pending||isFriend())return;cancelBot();botEngine='';game.undo();if(isBot()&&game.turn()==='b')game.undo();selected=null;render();});
if(friend.hasLink()){$('mode').value='friend';friend.enter();}else render();
window.addEventListener('hashchange',()=>{if(friend.hasLink()){$('mode').value='friend';cancelBot();botEngine='';friend.enter();}});
