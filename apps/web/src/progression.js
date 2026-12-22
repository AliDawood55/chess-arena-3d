import {t} from './i18n.js';
const $=id=>document.getElementById(id);
let profileGeneration=0,boardGeneration=0,offset=0,hasMore=false;
const pageSize=20;
async function get(path){
  const response=await fetch('/api/v1'+path,{credentials:'same-origin',headers:{Accept:'application/json'},signal:AbortSignal.timeout(10000)});
  if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))throw new Error('Could not load data');
  return response.json();
}
export function clearProgression(){
  profileGeneration++;
  $('progression-panel').setAttribute('aria-busy','false');
  $('progression-data').hidden=true;
  $('progression-message').textContent=t('Open your profile to load progress.');
  $('progression-message').hidden=false;
  $('progress-badges').replaceChildren();
}
export async function loadProgression(){
  const generation=++profileGeneration;
  $('progression-panel').setAttribute('aria-busy','true');
  $('progression-message').hidden=false;$('progression-message').textContent=t('Loading progress…');$('progression-data').hidden=true;
  try{
    const data=await get('/me/progression');
    if(generation!==profileGeneration)return;
    for(const key of ['played','wins','losses','draws'])$('progress-'+key).textContent=String(data.casual[key]);
    $('progress-rating').textContent=String(data.ranked.rating);
    $('progress-ranked').textContent=String(data.ranked.gamesPlayed);
    $('progress-ranked-note').textContent=data.ranked.enabled?(!data.ranked.eligible?t(data.ranked.restricted?'Ranked access is temporarily restricted.':'Verify your email to play ranked.'):data.ranked.provisional?t('Provisional rating'):t('Established rating')):t('Ranked matchmaking is not open yet.');
    $('progress-level').textContent=String(data.rewards.level);$('progress-coins').textContent=String(data.rewards.coins);
    $('progress-xp').max=data.rewards.xpPerLevel;$('progress-xp').value=data.rewards.xpIntoLevel;
    $('progress-xp-label').textContent=t('{0} / {1} XP to next level · {2} total XP',data.rewards.xpIntoLevel,data.rewards.xpPerLevel,data.rewards.xp);
    const list=$('progress-badges');list.replaceChildren();
    for(const badge of data.achievements){
      const li=document.createElement('li'),title=document.createElement('strong'),description=document.createElement('span'),reward=document.createElement('span');
      li.dataset.code=badge.code;li.dataset.unlocked=String(badge.unlocked);
      if(badge.unlocked)li.classList.add('unlocked');
      title.textContent=t(badge.unlocked?'Unlocked · ':'Locked · ')+t(badge.title);
      description.textContent=t(badge.description);reward.textContent=t(badge.cosmetic);li.append(title,description,reward);list.append(li);
    }
    $('progression-data').hidden=false;$('progression-message').hidden=true;
  }catch{if(generation===profileGeneration)$('progression-message').textContent=t('Progress is temporarily unavailable. Close and reopen your profile to retry.');}
  finally{if(generation===profileGeneration)$('progression-panel').setAttribute('aria-busy','false');}
}
async function loadLeaderboard(nextOffset){
  const generation=++boardGeneration;
  $('leaderboard-prev').disabled=true;$('leaderboard-next').disabled=true;
  $('leaderboard-status').textContent=t('Loading rankings…');$('leaderboard-rows').replaceChildren();
  try{
    const page=await get('/leaderboard?limit='+pageSize+'&offset='+nextOffset);
    if(generation!==boardGeneration)return;
    offset=page.offset;hasMore=page.hasMore;
    for(const player of page.players){
      const row=document.createElement('tr');
      for(const key of ['rank','username','rating','gamesPlayed']){const cell=document.createElement('td');cell.dir='auto';cell.textContent=String(player[key]);row.append(cell);}
      $('leaderboard-rows').append(row);
    }
    $('leaderboard-status').textContent=!page.players.length?(page.rankedEnabled?t('No ranked players yet.'):t('Ranked matchmaking is not open yet. No ranked players to display.')):(page.rankedEnabled?t('Showing ranked players.'):t('Ranked matchmaking is not open yet; eligible recorded results are shown.'));
    $('leaderboard-prev').disabled=offset===0;$('leaderboard-next').disabled=!hasMore;
  }catch{if(generation===boardGeneration){$('leaderboard-status').textContent=t('Leaderboard unavailable. Reopen to retry.');$('leaderboard-prev').disabled=offset===0;}}
}
$('leaderboard-open').addEventListener('click',()=>{$('leaderboard-dialog').showModal();offset=0;hasMore=false;loadLeaderboard(0);});
$('leaderboard-dialog').addEventListener('close',()=>{boardGeneration++;});
$('leaderboard-prev').addEventListener('click',()=>loadLeaderboard(Math.max(0,offset-pageSize)));
$('leaderboard-next').addEventListener('click',()=>{if(hasMore)loadLeaderboard(offset+pageSize);});
