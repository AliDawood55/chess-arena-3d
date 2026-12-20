import './style.css';
import { createGame, legalMoves, playMove, chooseBotMove, status } from '@arena/chess-core';
import { createBoard } from './board.js';
const $=id=>document.getElementById(id);
const game=createGame();let selected=null,pending=null,timer=null;
let board;
try {board=createBoard($('scene'),selectSquare);} catch(error){$('scene').textContent='WebGL is unavailable on this device. Enable hardware acceleration or use another browser.';$('scene').classList.add('error');console.error(error);}
const isBot=()=>$('mode').value==='bot';
function render(){
 const state=status(game), color=game.turn()==='w'?'White':'Black';
 $('status').textContent=state.over?(state.winner?(state.winner==='w'?'White':'Black')+' wins':'Draw'):color+' to move';
 $('detail').textContent=state.over?state.reason==='checkmate'?'Checkmate.':'Draw under prototype chess.js rules.':state.check?'Check!':isBot()&&game.turn()==='b'?'Bot is thinking…':'Choose a piece to see legal moves.';
 const moves=game.history();$('moves').replaceChildren();for(let i=0;i<moves.length;i+=2){const li=document.createElement('li');li.textContent=moves[i]+'   '+(moves[i+1]||'');$('moves').append(li);}$('moves').scrollTop=$('moves').scrollHeight;$('count').textContent=String(moves.length);
 $('undo').disabled=!moves.length||!!pending;$('difficulty').disabled=!isBot();board?.update(game.board(),selected,selected?legalMoves(game,selected).map(m=>m.to):[]);
}
function scheduleBot(){clearTimeout(timer);timer=null;if(!isBot()||game.turn()!=='b'||game.isGameOver())return;timer=setTimeout(()=>{timer=null;if(!isBot()||game.turn()!=='b'||game.isGameOver())return;const m=chooseBotMove(game,$('difficulty').value);if(m)playMove(game,m.from,m.to,m.promotion);render();},180);}
function commit(from,to,promotion){if(playMove(game,from,to,promotion)){selected=null;render();scheduleBot();}}
function selectSquare(square){
 if(game.isGameOver()||pending||(isBot()&&game.turn()==='b'))return;
 const p=game.get(square);if(p?.color===game.turn()){selected=selected===square?null:square;render();return;}
 if(!selected)return;const options=legalMoves(game,selected).filter(m=>m.to===square);if(!options.length)return;
 if(options.length>1){pending={from:selected,to:square};$('promotion').returnValue='cancel';$('promotion').showModal();render();return;}
 commit(selected,square,options[0].promotion);
}
$('promotion').addEventListener('close',()=>{const move=pending;pending=null;const choice=$('promotion').returnValue;if(move&&['q','r','b','n'].includes(choice))commit(move.from,move.to,choice);render();});
function reset(){clearTimeout(timer);timer=null;pending=null;if($('promotion').open)$('promotion').close('cancel');selected=null;game.reset();render();}
$('new-game').addEventListener('click',reset);$('mode').addEventListener('change',reset);$('camera').addEventListener('click',()=>board?.resetCamera());
$('undo').addEventListener('click',()=>{if(pending)return;clearTimeout(timer);timer=null;game.undo();if(isBot()&&game.turn()==='b')game.undo();selected=null;render();});
render();
