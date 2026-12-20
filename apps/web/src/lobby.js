const $=id=>document.getElementById(id);
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function get(path){
 const res=await fetch('/api/v1'+path,{credentials:'same-origin',headers:{Accept:'application/json'},signal:AbortSignal.timeout(10000)});
 if(!res.ok||!res.headers.get('content-type')?.includes('application/json'))throw Error('Unavailable');
 return res.json();
}
export function createLobby({onPlay,onResume,onInvite,onAuth}){
 let signedIn=false,generation=0;
 const stats=['level','wins','elo','coins'];
 function clear(){
   for(const key of stats)$('lobby-'+key).textContent='—';
   $('lobby-recent').replaceChildren();
 }
 async function refresh(){
   const current=++generation;clear();
   if(!signedIn){
     $('lobby-stats-message').textContent='Sign in to see your progress.';
     $('lobby-recent-message').textContent='Sign in to resume your saved friend matches.';return;
   }
   $('lobby-stats-message').textContent='Loading your progress…';$('lobby-recent-message').textContent='Loading recent games…';
   const [progress,matches]=await Promise.allSettled([get('/me/progression'),get('/games')]);
   if(current!==generation||!signedIn)return;
   if(progress.status==='fulfilled'){
     const p=progress.value;
     $('lobby-level').textContent=String(p.rewards.level);$('lobby-wins').textContent=String(p.casual.wins);
     $('lobby-elo').textContent=String(p.ranked.rating);$('lobby-coins').textContent=String(p.rewards.coins);
     $('lobby-stats-message').textContent=p.ranked.enabled?'Ranked play is open.':'Provisional rating · Ranked play is not open yet.';
   }else $('lobby-stats-message').textContent='Progress unavailable. Open your profile to retry.';
   if(matches.status==='fulfilled'&&Array.isArray(matches.value)){
     const recent=matches.value.filter(g=>typeof g.id==='string'&&idPattern.test(g.id)).slice(0,4);
     $('lobby-recent-message').textContent=recent.length?'Select a match to open its saved board.':'No online games yet. Invite a friend to get started.';
     for(const game of recent){
       const button=document.createElement('button'),name=document.createElement('strong'),meta=document.createElement('span');
       button.type='button';button.className='subtle recent-match';name.textContent=game.white+' vs '+(game.black||'Waiting for friend');
       meta.textContent=(game.state==='finished'?'View result':game.state==='waiting'?'Waiting':'Resume')+(game.result?' · '+game.result:'');
       button.append(name,meta);button.addEventListener('click',()=>onResume(game.id));$('lobby-recent').append(button);
     }
   }else $('lobby-recent-message').textContent='Match history unavailable. Try again from the friend match screen.';
 }
 $('hero-play').addEventListener('click',()=>{$('mode-heading').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});$('mode-heading').focus({preventScroll:true});});
 $('hero-sign-in').addEventListener('click',onAuth);
 $('play-ai').addEventListener('click',()=>onPlay('bot'));
 $('play-friend').addEventListener('click',()=>onPlay('friend'));
 $('play-local').addEventListener('click',()=>onPlay('local'));
 $('invite-enter').addEventListener('click',onInvite);
 $('lobby-profile').addEventListener('click',()=>signedIn?$('profile').click():onAuth());
 return {
  setAccount(account){
   signedIn=!!account.signedIn;
   $('account-avatar').textContent=(account.username||'G').slice(0,1).toUpperCase();
   $('hero-sign-in').hidden=signedIn;
   $('lobby-profile').textContent=signedIn?'View profile':'Sign in';
   $('lobby-greeting').textContent=signedIn?'Welcome back, '+account.username+'. Choose your next challenge and track your progress.':'Welcome to Chess Arena. Sign in for online matches and saved progress, or play locally as a guest.';
   $('friend-access').textContent=signedIn?'Private rooms · WhatsApp invitations':'Sign in or create an account to play online.';
   $('play-friend').disabled=false;
   refresh();
  },
  setInvite(present){$('invite-notice').hidden=!present;},
  refresh
 };
}
