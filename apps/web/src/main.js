import './style.css';
import { createGame, legalMoves, playMove, status } from '@arena/chess-core';
import {setupPreferences} from './preferences.js';
import {unlock,adjustVolume,cue} from './audio.js';
import { createFriendMatch } from './friend.js';
import { findBotMove } from './bot.js';
import { createLobby } from './lobby.js';
const $=id=>document.getElementById(id);
let game=createGame(),selected=null,pending=null,botJob=null,botEngine='',board,boardAttempted=false;
let playing=false,matchMode='local',signedIn=false,accountReady=false,pendingFriend=false;
const isBot=()=>playing&&matchMode==='bot';
const isFriend=()=>playing&&matchMode==='friend';
async function ensureBoard(){
  if(boardAttempted)return;boardAttempted=true;
  try{
    const {createBoard}=await import('./board.js');
    board=createBoard($('scene'),selectSquare);
    if(playing)render();
  }
  catch(error){$('loading').hidden=true;$('scene').textContent='WebGL is unavailable on this device. Enable hardware acceleration or use another browser.';$('scene').classList.add('error');$('asset-status').textContent='3D RENDERER UNAVAILABLE';console.error(error);}
}
setupPreferences(name=>{
  board?.configure(name);
  adjustVolume();
  if(name==='mute'||name==='volume'){unlock();if(name==='mute')cue('select');}
});
document.addEventListener('pointerdown',unlock,{passive:true});
document.addEventListener('keydown',unlock);
document.querySelector('[name=volume]').addEventListener('change',()=>cue('select'));
function network(){
  $('network').hidden=navigator.onLine||playing;
  $('network').textContent='Offline · Online games and account updates need a connection.';
  if(playing)render();
}
window.addEventListener('offline',network);
window.addEventListener('online',network);
const requestAuth=()=>window.dispatchEvent(new CustomEvent('arena:request-auth',{detail:{mode:'login'}}));
function clearSelection(){
  selected=null;pending=null;if($('promotion').open)$('promotion').close('cancel');
}
const friend=createFriendMatch({
  isFriend,
  render:()=>render(),
  resetBoard:()=>{board?.resetMotion();clearSelection();game=createGame();},
  applySnapshot:snapshot=>{
    const rebuilt=createGame(snapshot.initialFen);
    for(const move of snapshot.moves)rebuilt.move({from:move.from,to:move.to,...(move.promotion?{promotion:move.promotion}:{})});
    if(rebuilt.fen()!==snapshot.fen)throw new Error('Game state mismatch. Please reload.');
    if(friend.snapshot()?.id!==snapshot.id)board?.resetMotion();
    clearSelection();game=rebuilt;
  }
});
let finished=false;
function render(){
 const state=status(game),color=game.turn()==='w'?'White':'Black';
 let heading=state.over?(state.winner?(state.winner==='w'?'White':'Black')+' wins':'Draw'):color+' to move';
 let detail=state.over?state.reason==='checkmate'?'Checkmate.':'Draw.':state.check?'Check!':isBot()&&game.turn()==='b'?'Bot is thinking…':'Choose a piece to see legal moves.';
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
 const online=isFriend()?friend.snapshot():null;
 $('white-player').textContent=isBot()?'You':online?.white||'White';
 $('black-player').textContent=isBot()?'Computer':online?.black||(isFriend()?'Waiting for friend':'Black');
 const active=!state.over&&(!isFriend()||online?.state==='active');
 $('white-turn').hidden=!(active&&game.turn()==='w');$('black-turn').hidden=!(active&&game.turn()==='b');
 $('bot-engine').hidden=!isBot();$('bot-engine').textContent=botJob?'Computer is thinking…':botEngine||'Advanced play uses the strongest available opponent.';
 const moves=game.history();$('moves').replaceChildren();for(let i=0;i<moves.length;i+=2){const li=document.createElement('li');li.textContent=moves[i]+'   '+(moves[i+1]||'');$('moves').append(li);}$('moves').scrollTop=$('moves').scrollHeight;$('count').textContent=String(moves.length);
 $('undo').disabled=isFriend()||!moves.length||!!pending;$('new-game').disabled=isFriend();$('difficulty').disabled=!isBot();$('difficulty-controls').hidden=!isBot();$('local-actions').hidden=isFriend();
 friend.renderControls();
 const setup=isFriend()&&(!online||online.state==='waiting');
 syncPanel(setup);
 const turn=isBot()&&botJob?'Computer thinking…':heading;
 const check=active&&state.check?' · Check':'';
 const done=state.over||online?.state==='finished';
 if(playing&&done&&!finished&&state.reason!=='checkmate')cue('finish');
 finished=done;
 const label=state.reason==='checkmate'?heading+' · Checkmate':turn+check;
 const connection=!navigator.onLine?'Offline':friend.connection()||(online?.opponentPresent===false?'Opponent away':'');
 const note=online?.state==='active'?[(online.myColor==='w'?'You play White':'You play Black'),connection].filter(Boolean).join(' · '):'';
 $('match-notice').hidden=!note;
 $('match-notice').textContent=note;
 board?.orient(online?.myColor||'w');
 if($('turn-chip').textContent!==label)$('turn-chip').textContent=label;
 board?.update(game.board(),selected,selected?legalMoves(game,selected).map(m=>m.to):[],game.history({verbose:true}));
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
 if(!playing||board?.isAnimating()||game.isGameOver()||pending||(isBot()&&game.turn()==='b')||(isFriend()&&!friend.canMove(game.turn())))return;
 const p=game.get(square);if(p?.color===game.turn()){cue('select');selected=selected===square?null:square;render();return;}
 if(!selected)return;const options=legalMoves(game,selected).filter(m=>m.to===square);if(!options.length)return;
 if(options.length>1){pending={from:selected,to:square};$('promotion').returnValue='cancel';$('promotion').showModal();render();return;}
 commit(selected,square,options[0].promotion);
}
$('promotion').addEventListener('close',()=>{const move=pending;pending=null;const choice=$('promotion').returnValue;if(move&&['q','r','b','n'].includes(choice))commit(move.from,move.to,choice);render();});
function reset(){cue('start');cancelBot();board?.resetMotion();botEngine='';clearSelection();game=createGame();render();}
$('new-game').addEventListener('click',()=>{if(!isFriend()&&canDiscard('Start a new game?'))reset();});
$('difficulty').addEventListener('change',()=>{botEngine='';if(isBot()&&game.turn()==='b'&&!game.isGameOver())scheduleBot();else render();});
$('camera').addEventListener('click',()=>{board?.resetCamera();panel.close();});
$('undo').addEventListener('click',()=>{if(pending||isFriend())return;cancelBot();board?.resetMotion();botEngine='';game.undo();if(isBot()&&game.turn()==='b')game.undo();selected=null;render();});
const lobby=createLobby({
  onPlay:mode=>enterGame(mode),
  onResume:id=>{if(signedIn){const url=new URL(location.href);url.hash='game='+encodeURIComponent(id);history.replaceState(null,'',url);enterGame('friend');}},
  onInvite:()=>enterGame('friend'),
  onAuth:requestAuth
});
function canDiscard(question){
  return isFriend()||!game.history().length||game.isGameOver()||
    confirm(question+' This will discard the current match.');
}
const panel=$('match-panel'),menu=$('match-menu');
function syncPanel(setup){
  if(setup===panel.classList.contains('setup'))return;
  if(panel.open)panel.close();
  panel.classList.toggle('setup',setup);
  $('close-panel').hidden=menu.hidden=setup;
  $('scene').inert=setup;
  if(setup)panel.show();
  else if(playing)$('turn-chip').focus();
}
menu.addEventListener('click',()=>{
  panel.showModal();
  menu.setAttribute('aria-expanded','true');
});
$('close-panel').addEventListener('click',()=>panel.close());
panel.addEventListener('click',event=>{
  if(event.target!==panel||panel.classList.contains('setup'))return;
  const box=panel.getBoundingClientRect();
  if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)panel.close();
});
panel.addEventListener('close',()=>{
  menu.setAttribute('aria-expanded','false');
  if(playing&&!panel.open&&!menu.hidden)menu.focus();
});
function showLobby({keepLink=false}={}){
  cancelBot();board?.resetMotion();botEngine='';clearSelection();
  if(!keepLink)friend.leave();
  playing=false;pendingFriend=false;network();panel.close();syncPanel(false);
  $('match-screen').hidden=true;$('dashboard').hidden=false;document.body.classList.remove('playing');
  if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
  lobby.setInvite(friend.hasLink());lobby.refresh();window.scrollTo(0,0);$('lobby-title').focus({preventScroll:true});
}
function enterGame(mode){
  if(!['local','bot','friend'].includes(mode))return;
  if(mode==='friend'&&!signedIn){
    if(!accountReady)return;
    pendingFriend=true;requestAuth();return;
  }
  pendingFriend=false;cancelBot();botEngine='';
  if(mode!=='friend')friend.leave();
  playing=true;matchMode=mode;$('network').hidden=true;
  $('dashboard').hidden=true;$('match-screen').hidden=false;document.body.classList.add('playing');
  $('match-title').textContent=mode==='bot'?'Computer match':mode==='friend'?'Private friend match':'Local match';
  $('match-mode-label').textContent=mode==='bot'?'TRAINING / ROYAL ARENA':mode==='friend'?'ONLINE / ROYAL ARENA':'LOCAL / ROYAL ARENA';
  if(mode==='bot')$('difficulty').value=$('lobby-difficulty').value;
  ensureBoard();board?.resetCamera();panel.close();syncPanel(false);
  if(isFriend()){friend.enter();cue('start');}else reset();
  window.scrollTo(0,0);$('turn-chip').focus({preventScroll:true});
}
$('back-lobby').addEventListener('click',()=>{
  if(!canDiscard('Return to dashboard?'))return;
  showLobby();
});

$('fullscreen').disabled=!document.fullscreenEnabled;
$('fullscreen').addEventListener('click',async()=>{
  try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}
  catch{$('fullscreen').textContent='Full screen unavailable';}
});
document.addEventListener('fullscreenchange',()=>{
  $('fullscreen').setAttribute('aria-pressed',String(!!document.fullscreenElement));
  $('fullscreen').textContent=document.fullscreenElement?'Exit full screen':'Full screen';
});
$('account-dialog').addEventListener('close',()=>{if(!signedIn&&!friend.hasLink())pendingFriend=false;});
window.addEventListener('arena:account',e=>{
  const wasSignedIn=signedIn;accountReady=true;signedIn=e.detail.signedIn;
  lobby.setAccount(e.detail);
  if(!signedIn&&wasSignedIn&&isFriend()){showLobby();return;}
  if(signedIn&&!playing&&(pendingFriend||friend.hasLink()))enterGame('friend');
});
window.addEventListener('hashchange',()=>{
  if(!friend.hasLink()){lobby.setInvite(false);return;}
  if(playing&&!canDiscard('Open private match?')){
    history.replaceState(null,'',location.pathname+location.search);
    return;
  }
  if(signedIn)enterGame('friend');
  else{showLobby({keepLink:true});lobby.setInvite(true);}
});
lobby.setInvite(friend.hasLink());
network();render();
