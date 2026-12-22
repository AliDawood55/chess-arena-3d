import {t,isolate} from './i18n.js';
import {paintAvatar} from './avatars.js';
import {timeControls,prioritizeRecentGames} from './experience-journey.js';
const $=id=>document.getElementById(id);
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function get(path){
 const res=await fetch('/api/v1'+path,{credentials:'same-origin',headers:{Accept:'application/json'},signal:AbortSignal.timeout(10000)});
 if(!res.ok||!res.headers.get('content-type')?.includes('application/json'))throw Error('Unavailable');
 return res.json();
}
export function createLobby({onPlay,onResume,onInvite,onAuth,onOnline,onRefreshOpen}){
 let signedIn=false,generation=0,player,records;
 const timeSelect=$('public-time-control'),competitionSelect=$('public-competition');
 const timeHint=document.createElement('p');timeHint.id='public-time-hint';timeHint.className='mode-meta';
 timeSelect.after(timeHint);
 for(const control of [timeSelect,competitionSelect]){
  const described=(control.getAttribute('aria-describedby')||'').split(/\s+/).filter(Boolean);
  control.setAttribute('aria-describedby',[...new Set([...described,timeHint.id])].join(' '));
 }
 function describeTime(){
  const time=timeControls[timeSelect.value];
  timeHint.textContent=(time?t('Each player gets {0} minutes, plus {1} seconds after each move.',time.minutes,time.increment)+' ':'')+t('Opponents must select the same match type and time control.');
 }
 timeSelect.addEventListener('change',describeTime);competitionSelect.addEventListener('change',describeTime);
 describeTime();
 function describePlayer(){
   const account=player;
   paintAvatar($('account-avatar'),account.username,account.avatar,t('G'));
   $('hero-sign-in').hidden=signedIn;
   $('lobby-profile').textContent=signedIn?t('View profile'):t('Sign in');
   $('lobby-greeting').textContent=signedIn?t('Welcome back, {0}. Ready for another match?',isolate(account.username)):t('Play a quick game on this device or sign in to invite a friend and save your online matches.');
   $('friend-access').textContent=signedIn?t('Private rooms · WhatsApp invitations'):t('Sign in or create an account to play online.');
   $('play-friend').disabled=false;$('play-online').disabled=false;
   if(!signedIn)$('ranked-access').textContent=t('Ranked requires a verified email and enabled service.');
 }
 window.addEventListener('arena:language',()=>{
   describeTime();
   if(!player)return;
   describePlayer();
   if(records)paint(...records);
   else describeLoading();
 });
 const stats=['level','wins','elo','coins'];
 function clear(){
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
       const mode=game.competition==='ranked'?t('Ranked · Elo'):game.competition==='casual'?t('Casual'):t('Private game');
       const time=typeof game.timeControl==='string'&&/^\d{1,2}\+\d{1,2}$/.test(game.timeControl)?isolate(game.timeControl):t('Untimed match');
       meta.textContent=[t(game.state==='finished'?'View result':game.state==='waiting'?'Open pending invitation':'Resume active match'),mode,time,...(game.result?[isolate(game.result)]:[])].join(' · ');
       button.dataset.matchState=game.state;
       button.append(name,meta);button.addEventListener('click',()=>onResume(game.id));$('lobby-recent').append(button);
     }
   }else $('lobby-recent-message').textContent=t('Match history unavailable. Try again from the friend match screen.');
 }
 $('hero-play').addEventListener('click',()=>{$('mode-heading').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});$('mode-heading').focus({preventScroll:true});});
 $('hero-sign-in').addEventListener('click',onAuth);
 $('play-ai').addEventListener('click',()=>onPlay('bot'));
 $('play-friend').addEventListener('click',()=>onPlay('friend'));
 $('play-online').addEventListener('click',()=>onOnline($('public-time-control').value,$('public-competition').value));
 $('play-local').addEventListener('click',()=>onPlay('local'));
 $('invite-enter').addEventListener('click',onInvite);
 $('lobby-profile').addEventListener('click',()=>signedIn?$('profile').click():onAuth());
 return {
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
