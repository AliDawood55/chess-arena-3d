import {apiFetch} from './api-client.js';
import {hybrid,serviceAvailable} from './hybrid-network.js';
import {t,isolate,timeControlDescription} from './i18n.js';
import {paintAvatar} from './avatars.js';
import {timeControls,prioritizeRecentGames} from './experience-journey.js';
const $=id=>document.getElementById(id);
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function get(path){
 const res=await apiFetch(path,{headers:{Accept:'application/json'},timeoutMs:10000});
 if(!res.ok||!res.headers.get('content-type')?.includes('application/json'))throw Error('Unavailable');
 return res.json();
}
export function createLobby({onPlay,onResume,onInvite,onAuth,onOnline,onRefreshOpen}){
 let signedIn=false,generation=0,player,records;
 const timeSelect=$('public-time-control'),competitionSelect=$('public-competition');
 const timeHint=$('public-time-hint');
 function describeLocal(){
   const clock=$('local-mode').value;
   const difficulty={easy:'Easy',medium:'Medium',hard:'Hard'}[$('lobby-difficulty').value];
   const preset=$('local-preset').value;
   const time=clock==='off'?t('No clock'):isolate(preset);
   $('ai-summary').textContent=t(difficulty)+' · '+time;
   $('local-summary').textContent=t('Two players')+' · '+time;
   $('local-preset-wrap').hidden=clock==='off';
   if(clock==='off'){
     $('clock-help').textContent=t('Take your time. The clock is off for both players.');
     return;
   }
   const [minutes,increment]=preset.split('+');
   const summary=increment==='0'?t('{0} min each, no increment.',minutes):t('{0} min each, plus {1} sec per move.',minutes,increment);
   $('clock-help').textContent=summary+' '+t(clock==='manual'?'Press your clock after moving. The computer presses automatically.':'The clock switches after each move.');
 }
 for(const id of ['local-mode','local-preset','lobby-difficulty'])$(id).addEventListener('change',describeLocal);
 describeLocal();
 function describeTime(){
  const ranked=competitionSelect.value==='ranked';
  $('ranked-access').hidden=!ranked;
  competitionSelect.setAttribute('aria-describedby',ranked?'public-time-hint ranked-access':'public-time-hint');
  const time=timeControls[timeSelect.value];
  timeHint.textContent=(time?timeControlDescription(time)+' ':'')+t('Opponents must select the same match type and time control.');
 }
 timeSelect.addEventListener('change',describeTime);competitionSelect.addEventListener('change',describeTime);
 describeTime();
 function describePlayer(){
   const account=player||{};
   paintAvatar($('account-avatar'),account.username,account.avatar,t('G'));
   $('online-action').textContent=signedIn?t('Find opponent'):t('Sign in to play online');
   $('lobby-profile').textContent=signedIn?t('View profile'):t('Sign in');
   $('lobby-greeting').textContent=signedIn?t('Welcome back, {0}. Ready for another match?',isolate(account.username)):t('Play here without an account or sign in for online matches.');
   $('friend-access').textContent=signedIn?t('Private invitation'):t('Sign in to invite');
   $('play-friend').disabled=false;$('play-online').disabled=false;$('hero-play').disabled=false;
   $('online-summary').textContent=t(hybrid?'Find opponent':'Choose type and time');
   if(!records||records[0].status!=='fulfilled')$('ranked-access').textContent=t('Ranked requires a verified email and enabled service.');
 }
 window.addEventListener('arena:language',()=>{
   describeLocal();describeTime();
   if(!player)return;
   describePlayer();
   if(records)paint(...records);
   else describeLoading();
 });
 const stats=['level','wins','elo','coins'];
 function clear(){
   $('lobby-stats').hidden=true;
   $('ranked-access').textContent=t('Ranked requires a verified email and enabled service.');
   for(const key of stats)$('lobby-'+key).textContent='—';
   $('lobby-recent').replaceChildren();
 }
 function describeLoading(){
   if(!signedIn){
     $('lobby-stats-message').textContent=t('Sign in to see your progress.');
     $('lobby-recent-message').textContent=t('Sign in to resume your saved online matches.');return;
   }
   $('lobby-stats-message').textContent=t('Loading your progress…');$('lobby-recent-message').textContent=t('Loading recent games…');
 }
 async function refresh({skipRecovery=false}={}){
   if(hybrid&&!serviceAvailable())return;
   const current=++generation;clear();records=null;
   describeTime();describeLoading();
   if(!signedIn)return;
   // Reconcile elapsed saved clocks before loading history and progression.
   if(!skipRecovery)await onRefreshOpen();
   if(current!==generation||!signedIn)return;
   const [progress,matches]=await Promise.allSettled([get('/me/progression'),get('/games')]);
   if(current!==generation||!signedIn)return;
   records=[progress,matches];
   paint(...records);
 }
 function paint(progress,matches){
   $('lobby-recent').replaceChildren();
   if(progress.status==='fulfilled'){
     $('lobby-stats').hidden=false;
     const p=progress.value;
     $('lobby-level').textContent=String(p.rewards.level);$('lobby-wins').textContent=String(p.casual.wins);
     $('lobby-elo').textContent=String(p.ranked.rating);$('lobby-coins').textContent=String(p.rewards.coins);
     $('lobby-stats-message').textContent=p.ranked.enabled?t(p.ranked.eligible?'Ranked play is open.':p.ranked.restricted?'Ranked access is temporarily restricted.':'Verify your email to play ranked.'):t('Provisional rating · Ranked play is not open yet.');
     $('ranked-access').textContent=t(p.ranked.enabled?(p.ranked.eligible?'Ranked is available · real Elo results.':p.ranked.restricted?'Ranked access is temporarily restricted.':'Verify your email to play ranked.'):'Ranked matchmaking is not open yet.');
   }else $('lobby-stats-message').textContent=t('Progress unavailable. Open your profile to retry.');
   if(matches.status==='fulfilled'&&Array.isArray(matches.value)){
     const recent=prioritizeRecentGames(matches.value.filter(g=>g&&typeof g.id==='string'&&idPattern.test(g.id)));
     $('lobby-recent-message').textContent=recent.length?t('Select a match to open its saved board.'):t('No online games yet. Find an opponent or invite a friend.');
     for(const game of recent){
       const button=document.createElement('button'),name=document.createElement('strong'),meta=document.createElement('span');
       button.type='button';button.className='subtle recent-match';name.textContent=t('{0} vs {1}',isolate(game.white),game.black?isolate(game.black):t('Waiting for friend'));
       const mode=game.competition==='ranked'?t('Ranked · Elo'):game.competition==='casual'?t('Casual'):game.competition==='tournament'?t('Tournament match'):t('Private game');
       const time=typeof game.timeControl==='string'&&/^\d{1,2}\+\d{1,2}$/.test(game.timeControl)?isolate(game.timeControl):t('Untimed match');
       meta.textContent=[t(game.state==='finished'?'View result':game.state==='waiting'?'Open pending invitation':'Resume active match'),mode,time,...(game.result?[isolate(game.result)]:[])].join(' · ');
       button.dataset.matchState=game.state;
       button.append(name,meta);button.addEventListener('click',()=>onResume(game.id));$('lobby-recent').append(button);
     }
   }else $('lobby-recent-message').textContent=t('Match history unavailable. Try again from the friend match screen.');
 }
 for(const id of ['play-ai','start-training'])$(id).addEventListener('click',()=>onPlay('bot'));
 for(const id of ['play-local','start-together'])$(id).addEventListener('click',()=>onPlay('local'));
 $('play-friend').addEventListener('click',()=>onPlay('friend'));
 $('play-online').addEventListener('click',()=>onOnline($('public-time-control').value,$('public-competition').value));
 $('invite-enter').addEventListener('click',onInvite);
 $('lobby-profile').addEventListener('click',()=>signedIn?$('profile').click():onAuth());
 return {
  connectionChanged(){describePlayer();},
   setAccount(account){
   signedIn=!!account.signedIn;
   player=account;
   describePlayer();
   refresh();
  },
  setInvite(present){$('invite-notice').hidden=!present;},
  refresh
 };
}
