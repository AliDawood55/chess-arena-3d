import {setupDesktop} from './desktop.js';
import {t,isolate} from './i18n.js';
import {hybrid,serviceState,serviceAvailable,startServiceMonitor,probeService} from './hybrid-network.js';
import './style.css';
import './experience-visual.css';
import './account-experience.css';
import './shop.css';
import './friends.css';
import './monthly-competition.css';
import {setupMonthlyCompetition} from './monthly-competition.js';
import {setupTournamentStaff} from './tournament-staff.js';
import './tournament-staff.css';
import './mobile-responsive.css';
import './mobile-home.css';
import {mobilePage,setupMobileHome,requireService} from './mobile-home.js';
import {setupFriends} from './friends.js';
import {setupNavigation,setPresentation,paintHistory} from './experience-visual.js';
import {localClock} from './local-clock.js';
import {readLocalSave,saveLocalMatch,clearLocalSave,rememberOnline,readOnline,clearOnline} from './local-save.js';
import {clearResult,presentResult} from './endgame.js';
import {createFairPlayReport} from './fair-play.js';
import { createGame, legalMoves, playMove, status } from '@arena/chess-core';
import {setupPreferences} from './preferences.js';
import {unlock,adjustVolume,cue} from './audio.js';
import { createFriendMatch } from './friend.js';
import { findBotMove } from './bot.js';
import { createLobby } from './lobby.js';
import {createPublicSearch} from './public-search.js';
import {createMatchRecovery} from './match-recovery.js';
import {setupPwa} from './pwa.js';
import {createPlayerCards,paintAvatar,paintSeat,clearAvatar} from './avatars.js';
import {createFlatBoard} from './flat-board.js';
import {preferences} from './preferences.js';
import {exportMatchPgn,matchResult} from './pgn.js';
import {DEFAULT_BOARD} from './board-themes.js';
import {setupBoardCollection} from './board-collection.js';
import {setupShop} from './shop.js';
import {packBoard} from './shop-packs.js';
import {sharedSkin,paintArenaSkin} from './arena-skin.js';
import {formatClock} from './match-clock.js';
import {capturedPieces} from './captured-pieces.js';
const $=id=>document.getElementById(id);
let game=createGame(),selected=null,pending=null,botJob=null,botEngine='',board,board3d,board2d,boardLoading=null,boardUnavailable=false;
let playing=false,matchMode='local',signedIn=false,accountReady=false,pendingFriend=false,pendingOnline=null,publicEntry=false;
let currentTheme=DEFAULT_BOARD,shopPack=null,matchSkin=null;
const effectivePack=()=>isFriend()?matchSkin?.pack??null:shopPack;
const effectiveTheme=()=>effectivePack()?packBoard(effectivePack()):isFriend()?DEFAULT_BOARD:currentTheme;
function updateCosmetics(){
 for(const surface of [board3d,board2d]){surface?.setTheme(effectiveTheme());surface?.setShopPack(effectivePack());}
}
const isBot=()=>playing&&matchMode==='bot';
const isFriend=()=>playing&&matchMode==='friend';
function activateBoard(next,flat){
  if(board!==next){board?.resetMotion();next.resetMotion();board=next;}
  next.setPlayerView?.(isFriend()||isBot());
  next.setTheme(effectiveTheme());next.setShopPack(effectivePack());
  $('scene').hidden=flat;$('flat-scene').hidden=!flat;
  $('match-screen').dataset.view=flat?'2d':'3d';
  $('match-screen').dataset.rendererState=flat&&boardUnavailable?'fallback':'ready';
  describeBoard(flat);
  $('loading').hidden=flat||$('scene').dataset.assets!=='loading';
  $('square-info').textContent='';
  if(playing)render();
}
function describeBoard(flat){
  $('camera').textContent=flat?t('Reset board focus'):t('Reset view');
  $('flat-note').hidden=!boardUnavailable;
  $('flat-note').textContent=boardUnavailable?t('3D unavailable. You can continue in 2D.'):'';
  $('renderer-note').hidden=!boardUnavailable;
  $('renderer-note').textContent=boardUnavailable?t('3D unavailable in this tab. Reload to try again; online games can be resumed.'):'';
}
function showFlat(){
  board2d??=createFlatBoard($('flat-scene'),selectSquare);
  activateBoard(board2d,true);
}
function unavailable(){
  boardUnavailable=true;
  if(playing)showFlat();
}
const nativeBoardStartup=['native-bundled','native-test','native-bridge-test','native-hybrid'].includes(import.meta.env.MODE);
function waitForBoardAssets(surface){
  if(surface.dataset.assets!=='loading')return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const observer=new MutationObserver(()=>{if(surface.dataset.assets!=='loading')finish();});
    const deadline=setTimeout(()=>finish(new Error('Royal asset startup deadline')),180000);
    function finish(error){clearTimeout(deadline);observer.disconnect();error?reject(error):resolve();}
    observer.observe(surface,{attributes:true,attributeFilter:['data-assets']});
    if(surface.dataset.assets!=='loading')finish();
  });
}
async function ensureBoard(){
  if(!playing)return;
  if(preferences.view==='2d'||boardUnavailable||(isFriend()&&!friend.snapshot())){showFlat();return;}
  if(boardLoading)return boardLoading;
  if(board3d){activateBoard(board3d,false);return;}
  // Native play starts immediately on the same game state, not a second
  // game or a source transformation injected by the packaging script.
  if(nativeBoardStartup&&(!board||board!==board2d))showFlat();
  // Keep the existing flat board playable while the lazy module downloads.
  // Do not mark a renderer ready merely because the game snapshot arrived.
  $('match-screen').dataset.rendererState='loading';
  boardLoading=(async()=>{
    let prepared=null;
    try{
      const {createBoard,prepareRoyalBoard}=await import('./board.js');
      if(!playing||preferences.view==='2d'||boardUnavailable||(isFriend()&&!friend.snapshot()))return;
      if(nativeBoardStartup){
        $('scene').dataset.assets='loading';
        prepared=await prepareRoyalBoard();
        if(!playing||preferences.view==='2d'||boardUnavailable||(isFriend()&&!friend.snapshot())){
          prepared?.dispose?.();prepared=null;return;
        }
      }
      // The scene needs real dimensions during initialization. Keep the flat
      // board above it until the constructor returns successfully.
      $('scene').hidden=false;$('loading').hidden=!$('flat-scene').hidden;
      board3d=createBoard($('scene'),selectSquare,unavailable,prepared);
      prepared=null; // Ownership of staged assets passed to the renderer.
      if(nativeBoardStartup)await waitForBoardAssets($('scene'));
      if(!boardUnavailable&&playing&&preferences.view==='3d'&&(!isFriend()||friend.snapshot()))activateBoard(board3d,false);
      else $('scene').hidden=true;
    }catch(error){prepared?.dispose?.();console.warn('3D board unavailable; using 2D',error);unavailable();}
    finally{boardLoading=null;}
  })();
  return boardLoading;
}
let timer=null,timeout=null,localReady=false,localOptions=null,accountId=null;
function persistLocal(){
 if(!hybrid||!playing||isFriend()||!localReady||!localOptions)return;
 if(timeout||game.isGameOver()){clearLocalSave();return;}
 saveLocalMatch(game,{...localOptions,difficulty:isBot()?$('difficulty').value:localOptions.difficulty},timer);
}
function paintLocalResume(){
 if(!hybrid)return;const saved=readLocalSave();$('local-resume-card').hidden=!saved;
 if(saved)$('local-resume-detail').textContent=t(saved.mode==='bot'?'Computer match':'Local match')+' / '+t('{0} moves',saved.moves.length);
}
window.addEventListener('pagehide',persistLocal);
document.addEventListener('visibilitychange',()=>{if(document.hidden)persistLocal();});
window.addEventListener('arena:language',paintLocalResume);
$('local-resume').addEventListener('click',()=>{const saved=readLocalSave();if(saved&&!playing)enterGame(saved.mode,{restoreLocal:saved});});
setupMobileHome();
setupDesktop();
setupNavigation();
setupPreferences(name=>{
  if(name==='presentation'){setPresentation(preferences.presentation);return;}
  if(name==='language'){
    describeMatch(matchMode);
    describeBoard(board===board2d);
    describeFullscreen();
    network();
    return;
  }
  if((name==='hints'||name==='localCamera')&&playing)render();
  if(name==='view'){if(playing)ensureBoard();}
  else {board3d?.configure(name);board2d?.configure(name);}
  adjustVolume();
  if(name==='mute'||name==='volume'){unlock();if(name==='mute')cue('select');}
});
setPresentation(preferences.presentation);
setupPwa();
document.addEventListener('pointerdown',unlock,{passive:true});
document.addEventListener('keydown',unlock);
document.querySelector('[name=volume]').addEventListener('change',()=>cue('select'));
function network(){
  if(hybrid){
   const state=serviceState(),banner=$('network');
   banner.hidden=true;banner.dataset.connection=state;banner.replaceChildren();
   return;
  }
  $('network').hidden=navigator.onLine||playing;
  $('network').textContent=t('Offline · Online games and account updates need a connection.');
  if(playing)render();
}
window.addEventListener('offline',network);
window.addEventListener('online',network);
if(hybrid)window.addEventListener('arena:service',e=>{network();lobby.connectionChanged();shop.connectionChanged();if(e.detail.online&&!playing)void lobby.refresh();});
const requestAuth=()=>window.dispatchEvent(new CustomEvent('arena:request-auth',{detail:{mode:'login'}}));
const monthlyCompetition=setupMonthlyCompetition({onAuth:requestAuth,onJoin:id=>resumeGame(id,'tournament'),canShow:()=>!playing});
const tournamentStaff=setupTournamentStaff({canShow:()=>!playing});
const collection=setupBoardCollection({onAuth:requestAuth,onTheme:theme=>{
 currentTheme=theme;updateCosmetics();
}});
const shop=setupShop({onAuth:requestAuth,onEquip:pack=>{shopPack=pack;updateCosmetics();}});
const socialFriends=setupFriends();
$('opponent-profile-link').addEventListener('click',()=>{const game=friend.snapshot();if(!game)return;const card=playerCards.card(game.myColor==='w'?'black':'white');if(card?.id)socialFriends.openPlayer(card.id);});
$('result-opponent').addEventListener('click',()=>{const game=friend.snapshot();if(!game)return;const card=playerCards.card(game.myColor==='w'?'black':'white');if(card?.id)socialFriends.openPlayer(card.id);});
for(const side of ['white','black'])$(side+'-profile-link').addEventListener('click',()=>{const card=playerCards.card(side);if(card?.id)socialFriends.openPlayer(card.id);});
function clearSelection(){
  selected=null;pending=null;if($('promotion').open)$('promotion').close('cancel');
}
const fairPlayReport=createFairPlayReport();
const playerCards=createPlayerCards(()=>{if(isFriend())render();});
const friend=createFriendMatch({
  isFriend,
  getPhoto:(side,name)=>playerCards.photo(side,name),
  render:()=>render(),
  onRoomReady:id=>{
    // Apply the authenticated room and paint it first. A slow or unavailable
    // graphics driver must not prevent joining or resuming a saved match.
    requestAnimationFrame(()=>{
      if(isFriend()&&friend.snapshot()?.id===id)void ensureBoard();
    });
  },
  resetBoard:()=>{leaveReplay();board?.resetMotion();clearSelection();game=createGame();matchSkin=null;updateCosmetics();paintArenaSkin(null,null);},
  applySnapshot:snapshot=>{
    const rebuilt=createGame(snapshot.initialFen);
    for(const move of snapshot.moves)rebuilt.move({from:move.from,to:move.to,...(move.promotion?{promotion:move.promotion}:{})});
    if(rebuilt.fen()!==snapshot.fen)throw new Error('Game state mismatch. Please reload.');
    const prior=friend.snapshot();
    if(prior?.id!==snapshot.id||snapshot.state!=='finished')leaveReplay();
    if(prior?.id!==snapshot.id){clearResult();board?.resetMotion();}
    // Refresh after the authoritative transition, never from client-side chess results.
    if(prior?.id===snapshot.id&&prior.state==='active'&&snapshot.state==='finished'){collection.refresh();shop.refresh();}
    clearSelection();game=rebuilt;
    if(hybrid&&accountId){if(snapshot.state==='active'||snapshot.state==='waiting')rememberOnline(accountId,snapshot.id);else clearOnline(accountId);}
    const skin=sharedSkin(snapshot);
    if(matchSkin?.pack.id!==skin?.pack.id||matchSkin?.owner!==skin?.owner){matchSkin=skin;updateCosmetics();}
    paintArenaSkin(snapshot,matchSkin);
  }
});
let finished=false,clockTimer=null,replay=null,resultTitle='';
function updateClockDisplay(){
 if(expire())return;
 const clock=isFriend()?friend.clock():playing?timer?.read():null,online=isFriend()?friend.snapshot():null;
 const show=!!(clock&&online?.state!=='waiting');
 $('match-clocks').hidden=!show;
 $('seats').hidden=!playing||show||(isFriend()&&(!online||online.state==='waiting'));
 let announcement='';
 if(show){
   for(const [color,ms] of [['white',clock.whiteMs],['black',clock.blackMs]]){
     const text=formatClock(ms),output=$(color+'-clock'),box=$(color+'-clock-box');
     if(output.textContent!==text)output.textContent=text;
     box.classList.toggle('clock-running',clock.running===color[0]);
     box.classList.toggle('clock-low',clock.running===color[0]&&ms<=10000);
     const press=isFriend()?friend.canPressClock(color[0]):!!clock.waiting&&clock.running===color[0];
     if(!press&&box===document.activeElement)focusBoard();
     box.disabled=!press;
     box.classList.toggle('clock-press-ready',press);
     box.querySelector('.clock-press-label').hidden=!press;
     const seat=$(color+'-seat').textContent;
     const label=t(press?'{0} — press to end your turn':'{0} chess clock',seat);
     if(box.getAttribute('aria-label')!==label)box.setAttribute('aria-label',label);
     if(clock.running===color[0]){
       const owner=t(color==='white'?'White':'Black');
       announcement=t(press?'{0} — press your clock':'{0} clock running',owner);
       if(ms<=10000)announcement+=' · '+t('{0} has ten seconds or less',owner);
     }
   }
 }
 // Timers stay silent between handoffs and the low-time threshold.
 if($('clock-status').textContent!==announcement)$('clock-status').textContent=announcement;
 board3d?.syncClock(show&&board===board3d,$('white-clock').textContent,$('black-clock').textContent,clock?.running);
 if(show&&clock.running){if(clockTimer===null)clockTimer=setInterval(updateClockDisplay,200);}
 else if(clockTimer!==null){clearInterval(clockTimer);clockTimer=null;}
}
function expire(){
 if(!playing||isFriend()||!timer||timeout)return false;
 timeout=timer.expired();
 if(!timeout)return false;
 if(!game.board().flat().some(p=>p&&p.color!==timeout&&p.type!=='k'))timeout='draw';
 timer.stop();cancelBot();clearSelection();render();return true;
}
function render(){
 if(replay){
   board.orient(isFriend()?friend.snapshot()?.myColor:'w');
   replay.show(board);
   describeUndo();
   return;
 }
 const state=status(game),color=game.turn()==='w'?'White':'Black';
 let heading=state.over?(state.winner?(state.winner==='w'?'White':'Black')+' wins':'Draw'):color+' to move';
 let detail=state.over?state.reason==='checkmate'?'Checkmate.':'Draw.':state.check?'Check!':isBot()&&game.turn()==='b'?'Bot is thinking…':preferences.hints?'Choose a piece to see legal moves.':'Choose a piece to move.';
 if(timeout){heading=timeout==='draw'?'Draw':timeout==='w'?'Black wins':'White wins';detail='Time expired.';}
 else if(timer?.read().waiting){heading='Press your clock';detail='Press the running clock to hand over the turn.';}
 if(isFriend()){
   const online=friend.snapshot();
   if(!online){heading=publicEntry==='tournament'?'Tournament match':publicEntry==='ranked'?'Ranked online match':publicEntry?'Public online match':'Friend match';detail=publicEntry?'Connecting to your match…':'Create a room or accept an invitation.';}
   else if(online.state==='waiting'){heading='Waiting for friend';detail='Share the private invitation link with a friend.';}
   else if(online.state==='finished'){
     heading=online.result==='1-0'?'White wins':online.result==='0-1'?'Black wins':online.result==='1/2-1/2'?'Draw':'Match cancelled';
     detail=online.reason==='resign'?'A player resigned.':online.reason==='checkmate'?'Checkmate.':online.reason==='draw'?'Draw.':online.reason==='timeout'?'Time expired.':'Invitation cancelled.';
   }else if(online.awaitingClockPress){
     const owner=online.clock?.running==='w'?'White':'Black';
     heading=online.clock?.running===online.myColor?'Press your clock':'Waiting for '+owner+' clock';
     detail='The move is saved. The moving player must press their clock to complete the turn.';
   }else detail=t(friend.canMove(game.turn())?'Your turn.':'Waiting for your opponent.')+(state.check?' '+t('Check!'):'');
 }
 // Only refine a confirmed draw from the final board, never a timeout or resignation.
 if(detail==='Draw.'&&state.reason==='draw'){
   if(game.isStalemate())detail='Stalemate. No legal moves.';
   else if(game.isThreefoldRepetition())detail='The same position occurred three times.';
   else if(game.isInsufficientMaterial())detail='Insufficient material for checkmate.';
   else if(game.isDrawByFiftyMoves())detail='Fifty moves without a capture or pawn move.';
 }
 $('status').textContent=t(heading);$('detail').textContent=t(detail);
 const online=isFriend()?friend.snapshot():null;
 paintArenaSkin(online,isFriend()?matchSkin:null);
 if(online){publicEntry=['ranked','casual','tournament'].includes(online.competition)?online.competition:false;describeMatch('friend');}
 playerCards.sync(online);
 const opponent=online?playerCards.card(online.myColor==='w'?'black':'white'):null;
 $('result-opponent').hidden=!opponent?.id;
 $('opponent-profile-link').hidden=!opponent?.id;
 if(opponent?.id){$('opponent-name').textContent=opponent.username;paintAvatar($('opponent-avatar'),opponent.username,opponent.avatar);}
 fairPlayReport.sync(online?.state==='finished'&&online.black?online.id:null);
 for(const side of ['white','black']){
   const name=online?.[side];
    $(side+'-profile-link').disabled=!online||online.myColor===side[0]||!playerCards.card(side)?.id;
    if(name)paintAvatar($(side+'-profile-mark'),name,playerCards.photo(side,name));
   else clearAvatar($(side+'-profile-mark'),side==='white'?'♔':'♚');
 }
 $('white-player').textContent=isBot()?t('You'):online?.white||t('White');
 $('black-player').textContent=isBot()?t('Computer'):online?.black||t(isFriend()?'Waiting for friend':'Black');
 const localTime=timer?.read();
 const turnOwner=online?.awaitingClockPress?online.clock.running:localTime?.waiting?localTime.running:game.turn();
 for(const side of ['white','black']){
   const name=$(side+'-player').textContent;
   const label=t(side==='white'?'White':'Black');
   const rating=online?.rankedRatings?.[side];
   const text=label+' · '+(isFriend()||isBot()?isolate(name):t('P{0}',side==='white'?1:2))+(Number.isInteger(rating)?' · '+rating:'');
   const identity=online?.[side],photo=identity?playerCards.photo(side,identity):null;
   paintSeat($(side+'-seat'),text,identity,photo);
   const seat=$('seat-'+side[0]);
   paintSeat(seat,text,identity,photo);
   const current=!timeout&&!state.over&&online?.state!=='finished'&&turnOwner===side[0];
   seat.classList.toggle('on-turn',current);
   $(side+'-clock-box').classList.toggle('on-turn',current);
 }
 const active=!timeout&&!timer?.read().waiting&&!state.over&&(!isFriend()||online?.state==='active'&&!online.awaitingClockPress);
 $('white-turn').hidden=!(active&&game.turn()==='w');$('black-turn').hidden=!(active&&game.turn()==='b');
 $('bot-engine').hidden=!isBot();$('bot-engine').textContent=t(botJob?'Computer is thinking…':botEngine||'Advanced play uses the strongest available opponent.');
 const history=game.history({verbose:true}),taken=capturedPieces(history);
 const captureLabel=t('Captured pieces: Black {0}, White {1}',taken.b.length,taken.w.length);
 if($('capture-status').textContent!==captureLabel)$('capture-status').textContent=captureLabel;
 const moves=history;
 paintHistory(history);
 $('export-pgn').disabled=!(timeout||moves.length||(online?.state==='finished'&&online.result));
 $('undo').disabled=isFriend()||!moves.length||!!pending;$('new-game').disabled=isFriend();$('difficulty').disabled=!isBot();$('difficulty-controls').hidden=!isBot();$('local-actions').hidden=isFriend();
 friend.renderControls();
 const setup=isFriend()&&(!online||online.state==='waiting');
 syncPanel(setup);
 const turn=isBot()&&botJob?'Computer thinking…':heading;
 const check=active&&state.check?' · '+t('Check'):'';
 const done=isFriend()?online?.state==='finished'&&!!online.result:state.over||!!timeout;
 document.body.classList.toggle('reward-result',!!(playing&&online?.state==='finished'));
 if(playing&&done&&!finished&&state.reason!=='checkmate')cue('finish');
 finished=done;resultTitle=heading;
 const label=state.reason==='checkmate'?t(heading)+' · '+t('Checkmate'):timeout||online?.reason==='timeout'?t(heading)+' · '+t('Time'):t(turn)+check;
 updateClockDisplay();
 const connection=hybrid?friend.connection():!navigator.onLine?'Offline':friend.connection()||(online?.opponentPresent===false?'Opponent away':'');
 const note=hybrid?(online?.state==='active'&&connection?t(connection.startsWith('Reconnecting')?'Connection interrupted. Your match is saved. Reconnecting\u2026':connection):''):online?.state==='active'?[(online.myColor==='w'?'You play White':'You play Black'),connection,online.clockMode==='manual'&&online.awaitingClockPress?friend.clockMessage():null].filter(Boolean).map(key=>t(key)).join(' / '):'';
 $('match-notice').hidden=!note;
 if($('match-notice').textContent!==note)$('match-notice').textContent=note;
 const followLocal=playing&&matchMode==='local'&&board===board3d&&!!board&&preferences.localCamera;
 const perspective=followLocal?(state.over?history.at(-1)?.color||turnOwner:turnOwner):online?.myColor||'w';
 if(!followLocal)board?.orient(perspective);
 if($('turn-chip').textContent!==label)$('turn-chip').textContent=label;
 board?.update(game.board(),selected,selected&&preferences.hints&&online?.competition!=='tournament'?legalMoves(game,selected).map(m=>m.to):[],history);
 persistLocal();
 // Keep the mover's view through piece travel and a manual clock handoff.
 if(followLocal)board.orient(perspective,{animate:!done&&history.length>0});
 if(!done)clearResult();
 else if(playing)presentResult({
   title:heading,reason:detail,online:!!online,competition:online?.competition,ratingChange:online?.ratingChange,
   score:matchResult(state,{mode:matchMode,online,timeout}),
   last:history.at(-1),captures:taken.w.length+taken.b.length,animating:()=>board?.isAnimating(),
   victory:heading!=='Draw'&&(!online||online.result===(online.myColor==='w'?'1-0':'0-1'))&&!(isBot()&&heading==='Black wins')});
}
for(const side of ['white','black'])$(side+'-clock-box').onclick=()=>{
 if(replay)return;
 if(isFriend())friend.pressClock(side[0]);
 else if(!expire()&&timer?.press(side[0])){render();scheduleBot();}
};
function cancelBot(){if(botJob){botJob.abort();botJob=null;}}
async function scheduleBot(){
  cancelBot();if(timeout||timer?.read().waiting||!isBot()||game.turn()!=='b'||game.isGameOver())return;
  const controller=new AbortController(),position=game.fen();botJob=controller;botEngine='';render();
  const moves=game.history({verbose:true}).map(m=>m.from+m.to+(m.promotion||''));
  const current=()=>botJob===controller&&!controller.signal.aborted&&isBot()&&game.turn()==='b'&&game.fen()===position&&!game.isGameOver();
  try{
    const result=await findBotMove(moves,$('difficulty').value,controller.signal);
    if(!current()||expire())return;
    const m=result.move;
    if(m&&playMove(game,m.from,m.to,m.promotion))botEngine=result.engine;
    else throw new Error('No legal bot move');
  }catch{
    if(!current()||expire())return;
    // Last-resort legal move when Worker or remote engine is unavailable.
    const legal=game.moves({verbose:true}),m=legal[Math.floor(Math.random()*legal.length)];
    if(m&&playMove(game,m.from,m.to,m.promotion))botEngine='Local random fallback';
  }finally{if(botJob===controller){botJob=null;if(game.turn()==='w')timer?.move('b',game.isGameOver(),true);render();}}
}
function commit(from,to,promotion){
 if(isFriend()){selected=null;friend.move(from,to,promotion);render();return;}
 if(!timeout&&!expire()&&playMove(game,from,to,promotion)){timer?.move(game.turn()==='w'?'b':'w',game.isGameOver(),false);selected=null;render();scheduleBot();}
}
function selectSquare(square){
 if(replay)return;
 if(!playing||timeout||expire()||timer?.read().waiting||board?.isAnimating()||game.isGameOver()||pending||(isBot()&&game.turn()==='b')||(isFriend()&&!friend.canMove(game.turn())))return;
 const p=game.get(square);if(p?.color===game.turn()){cue('select');selected=selected===square?null:square;render();return;}
 if(!selected)return;const options=legalMoves(game,selected).filter(m=>m.to===square);if(!options.length)return;
 if(options.length>1){pending={from:selected,to:square};$('promotion').returnValue='cancel';$('promotion').showModal();render();return;}
 commit(selected,square,options[0].promotion);
}
$('promotion').addEventListener('close',()=>{const move=pending;pending=null;const choice=$('promotion').returnValue;if(move&&['q','r','b','n'].includes(choice))commit(move.from,move.to,choice);render();});
function reset(){
 leaveReplay();
 timeout=null;
 localOptions={mode:matchMode,clockMode:$('local-mode').value,preset:$('local-preset').value,difficulty:$('difficulty').value};
 timer=localClock(localOptions.clockMode,localOptions.preset);
 localReady=true;
 cue('start');cancelBot();board?.resetMotion();botEngine='';clearSelection();game=createGame();render();}
$('new-game').addEventListener('click',()=>{if(!isFriend()&&canDiscard('Start a new game?'))reset();});
$('difficulty').addEventListener('change',()=>{if(replay)return;botEngine='';if(isBot()&&!timer?.read().waiting&&!timeout&&game.turn()==='b'&&!game.isGameOver())scheduleBot();else render();});
$('camera').addEventListener('click',()=>{board?.resetCamera();panel.close('board');});
$('export-pgn').addEventListener('click',()=>{
  if(!playing||$('export-pgn').disabled)return;
  try{
    const text=exportMatchPgn(game,{mode:matchMode,timeout,clock:timer?.read(),online:isFriend()?friend.snapshot():null});
    const url=URL.createObjectURL(new Blob([text],{type:'application/x-chess-pgn;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download='chess-arena-match.pgn';document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    $('export-note').textContent=t('PGN export prepared.');
  }catch{$('export-note').textContent=t('Unable to export this position.');}
});
$('undo').addEventListener('click',event=>{
  if(pending||isFriend())return;
  leaveReplay();cancelBot();board?.resetMotion();botEngine='';timeout=null;
  game.undo();timer?.undo();
  if(isBot()&&game.turn()==='b'){game.undo();timer?.undo();}
  selected=null;render();
  if(event.detail===0)focusBoard();
});
function resumeGame(id,publicMatch=false){
  if(!signedIn)return;
  if(hybrid&&!serviceAvailable()){void requireService().then(ok=>{if(ok&&!playing)resumeGame(id,publicMatch);});return;}
  // The shared native controller keeps the verified WebView document URL
  // unchanged. This fallback preserves the standalone web branch contract.
  if(typeof friend.prepareResume==='function'){
    if(!friend.prepareResume(id))return;
  }else{
    const url=new URL(location.href);url.hash='game='+encodeURIComponent(id);history.replaceState(null,'',url);
  }
  enterGame('friend',{publicMatch});
}
const recovery=createMatchRecovery({onResume:resumeGame,canShow:()=>!playing,onChanged:()=>lobby.refresh({skipRecovery:true})});
const publicSearch=createPublicSearch({
 onMatch:(id,competition)=>resumeGame(id,competition),
 onBlocked:()=>{mobilePage('play');void recovery.reveal().then(()=>{if(!playing)lobby.refresh({skipRecovery:true});});}
});
function startOnline(preset,competition='casual'){
  if(playing)return;
  if(hybrid&&!serviceAvailable()){void requireService().then(ok=>{if(ok&&!playing)startOnline(preset,competition);});return;}
  if(!accountReady)return;
  if(!signedIn){pendingFriend=false;pendingOnline={preset,competition};requestAuth();return;}
  pendingOnline=null;publicSearch.start(preset,competition);
}
const lobby=createLobby({
  onPlay:mode=>enterGame(mode),
  onResume:id=>resumeGame(id),
  onInvite:()=>enterGame('friend'),
  onAuth:requestAuth,
  onOnline:startOnline,
  onRefreshOpen:()=>recovery.refresh()
});
function canDiscard(question){
  return !!timeout||isFriend()||!game.history().length||game.isGameOver()||
    confirm(t(question)+' '+t('This will discard the current match.'));
}
const panel=$('match-panel'),menu=$('match-menu');
function syncPanel(setup){
  $('flat-scene').inert=setup;
  if(setup===panel.classList.contains('setup'))return;
  if(panel.open)panel.close();
  panel.classList.toggle('setup',setup);
  $('close-panel').hidden=menu.hidden=setup;
  $('scene').inert=setup;
  if(setup)panel.show();
  else if(playing)$('turn-chip').focus();
}
menu.addEventListener('click',()=>{
  panel.returnValue='';panel.showModal();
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
  if(playing&&!panel.open&&!menu.hidden){
    // Dialog close events are queued. The native dialog may have restored
    // focus already, and a keyboard user may have moved to the board in
    // the meantime. Never steal that new focus when the event arrives.
    const active=document.activeElement;
    if(active!==document.body&&active!==menu&&!panel.contains(active))return;
    if(panel.returnValue==='board')focusBoard();else menu.focus();
  }
});
function showLobby({keepLink=false}={}){
  persistLocal();localReady=false;
  if(hybrid&&isFriend()&&!keepLink)clearOnline(accountId);
  leaveReplay();
  clearResult();timer=null;timeout=null;
  cancelBot();board?.resetMotion();botEngine='';clearSelection();
  if(!keepLink)friend.leave();
  playing=false;matchSkin=null;paintArenaSkin(null,null);pendingFriend=false;pendingOnline=null;publicEntry=false;playerCards.sync(null);fairPlayReport.sync(null);updateClockDisplay();network();panel.close();syncPanel(false);
  $('match-screen').hidden=true;$('dashboard').hidden=false;document.body.classList.remove('playing');
  document.body.classList.remove('reward-result');
  if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
  mobilePage('play');paintLocalResume();lobby.setInvite(friend.hasLink());lobby.refresh();collection.refresh();shop.refresh();window.scrollTo(0,0);$('lobby-title').focus({preventScroll:true});
}
function describeMatch(mode){
  $('match-title').textContent=mode==='bot'?t('Computer match'):mode==='friend'?t(publicEntry==='tournament'?'Tournament match':publicEntry==='ranked'?'Ranked online match':publicEntry?'Public online match':'Private friend match'):t('Local match');
  $('match-mode-label').textContent=mode==='bot'?t('TRAINING / ROYAL ARENA'):mode==='friend'?t('ONLINE / ROYAL ARENA'):t('LOCAL / ROYAL ARENA');
}
function enterGame(mode,{publicMatch=false,restoreLocal=null}={}){
  if(!['local','bot','friend'].includes(mode))return;
  if(mode==='friend'&&hybrid&&!serviceAvailable()){void requireService().then(ok=>{if(ok&&!playing)enterGame(mode,{publicMatch});});return;}
  leaveReplay();
  if(mode==='friend'&&!signedIn){
    if(!accountReady)return;
    pendingOnline=null;pendingFriend=true;requestAuth();return;
  }
  if(hybrid&&mode!=='friend'&&!restoreLocal&&!playing&&readLocalSave()&&!confirm(t('Start a new game?')+' '+t('This will discard the current match.')))return;
  localReady=false;
  clearResult();timer=null;timeout=null;pendingFriend=false;pendingOnline=null;publicEntry=publicMatch;cancelBot();botEngine='';$('export-note').textContent='';
  if(mode!=='friend')friend.leave();
  playing=true;recovery.suspend();matchMode=mode;$('network').hidden=true;
  $('dashboard').hidden=true;$('match-screen').hidden=false;document.body.classList.add('playing');
  describeMatch(mode);
  if(mode==='bot')$('difficulty').value=$('lobby-difficulty').value;
  panel.close();syncPanel(false);
  if(isFriend()){
    friend.enter();showFlat();board3d?.resetCamera();cue('start');
  }else{
    if(restoreLocal){
      game=restoreLocal.game;timer=restoreLocal.timer;
      localOptions={mode,clockMode:restoreLocal.clockMode,preset:restoreLocal.preset,difficulty:restoreLocal.difficulty};
      $('local-mode').value=localOptions.clockMode;$('local-preset').value=localOptions.preset;$('difficulty').value=localOptions.difficulty;$('lobby-difficulty').value=localOptions.difficulty;
      clearSelection();localReady=true;ensureBoard();board?.resetCamera();render();scheduleBot();
    }else{ensureBoard();board?.resetCamera();reset();}
  }
  window.scrollTo(0,0);$('turn-chip').focus({preventScroll:true});
}
$('back-lobby').addEventListener('click',()=>{
  if(!hybrid&&!canDiscard('Return to dashboard?'))return;
  showLobby();
});

function focusBoard(){
  const target=$('flat-scene').hidden?$('scene'):$('flat-grid').querySelector('[tabindex="0"]');
  target?.focus({preventScroll:true});
}
function describeUndo(){
  const label=t(replay?'Exit and undo':'Undo');
  $('undo').querySelector('span').textContent=label;
  $('undo').setAttribute('aria-label',label);
  $('undo').title=label;
}
function leaveReplay(){
  if(!replay)return;
  replay.dispose();replay=null;
  describeUndo();
  board.update(game.board(),null,[],game.history({verbose:true}),true);
}
$('review').onclick=async()=>{
  if(!finished||!playing||replay)return;
  const completed=game;
  try{
    const {startReplay}=await import('./replay.js');
    if(game!==completed||!finished||!playing||replay||!$('result-dialog').open)return;
    replay=startReplay({
      game,host:$('match-screen'),result:resultTitle,
      exit(){leaveReplay();clearResult();render();},
      download:()=>$('export-pgn').click()
    });
    $('result-dialog').close();
    board3d?.syncClock(false);
    render();focusBoard();
  }catch{
    leaveReplay();
    $('result-reason').textContent=t('Review unavailable');
  }
};
$('result-home').onclick=()=>showLobby();
$('choose-new').onclick=()=>{showLobby();$('mode-heading').focus();};
$('result-pgn').onclick=()=>$('export-pgn').click();
$('again').onclick=()=>{
 clearResult();
 if(!isFriend()){reset();return;}
 const previous=friend.snapshot();
 if(previous?.competition==='tournament'){showLobby();monthlyCompetition.open();return;}
 if(['casual','ranked'].includes(previous?.competition)){
   const preset=previous.timeControl,competition=previous.competition;showLobby();$('public-time-control').value=preset;$('public-competition').value=competition;
   $('public-time-control').dispatchEvent(new Event('change'));
   startOnline(preset,competition);return;
 }
 $('friend-time-control').value=previous.timeControl||'untimed';
 $('friend-clock-mode').value=previous.clockMode||'manual';
 friend.leave();friend.enter();
};
$('fullscreen').disabled=!document.fullscreenEnabled;
$('fullscreen').addEventListener('click',async()=>{
  try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}
  catch{$('fullscreen').textContent=t('Full screen unavailable');}
});
document.addEventListener('fullscreenchange',describeFullscreen);
function describeFullscreen(){
  $('fullscreen').setAttribute('aria-pressed',String(!!document.fullscreenElement));
  $('fullscreen').textContent=document.fullscreenElement?t('Exit full screen'):t('Full screen');
}
$('account-dialog').addEventListener('close',()=>{if(!signedIn){pendingOnline=null;if(!friend.hasLink())pendingFriend=false;}});
window.addEventListener('arena:account',e=>{
  const wasSignedIn=signedIn,priorAccount=accountId;accountReady=true;signedIn=e.detail.signedIn;accountId=signedIn?e.detail.id:null;
  if(hybrid&&priorAccount&&priorAccount!==accountId)clearOnline(priorAccount);
  recovery.setAccount(e.detail);lobby.setAccount(e.detail);collection.setAccount(signedIn);shop.setAccount(e.detail);socialFriends.setAccount(e.detail);monthlyCompetition.setAccount(e.detail);tournamentStaff.setAccount(e.detail);
  const restored=publicSearch.setAccount(e.detail,!playing&&!friend.hasLink()&&!pendingFriend&&!pendingOnline);
  if(!signedIn&&wasSignedIn&&isFriend()){showLobby();return;}
  if(signedIn&&!playing&&!restored){
    if(pendingOnline){const {preset,competition}=pendingOnline;pendingOnline=null;queueMicrotask(()=>startOnline(preset,competition));}
    else if(pendingFriend||friend.hasLink())enterGame('friend');
    else if(hybrid&&serviceAvailable()){const saved=readOnline(accountId);if(saved)resumeGame(saved);}
  }
});
window.addEventListener('hashchange',()=>{
  if(publicSearch.isActive()){history.replaceState(null,'',location.pathname+location.search);return;}
  if(!friend.hasLink()){lobby.setInvite(false);return;}
  if(playing&&!canDiscard('Open private match?')){
    history.replaceState(null,'',location.pathname+location.search);
    return;
  }
  if(signedIn)enterGame('friend');
  else{showLobby({keepLink:true});lobby.setInvite(true);}
});
lobby.setInvite(friend.hasLink());
network();render();paintLocalResume();startServiceMonitor();
