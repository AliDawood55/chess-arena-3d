import {t} from './i18n.js';
import {paintAvatar} from './avatars.js';
const $=id=>document.getElementById(id);
const storageKey='arena.public-search.v1';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const presets=['3+2','5+3','10+5','15+10'];
async function request(action,record){
 const response=await fetch('/api/v1/matchmaking/'+action,{method:'POST',credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({requestId:record.id,timeControl:record.preset,competition:record.competition}),signal:AbortSignal.timeout(8000)});
 if(!response.ok){const data=await response.json().catch(()=>null);const error=Error('Search unavailable');error.status=response.status;error.key=data?.message;throw error;}
 if(!response.headers.get('content-type')?.includes('application/json'))throw Error('Search unavailable');
 const data=await response.json();
 if(data.requestId!==record.id||data.timeControl!==record.preset||data.competition!==record.competition||!['waiting','matched','cancelled','expired'].includes(data.state)||data.state==='matched'&&!uuid.test(data.gameId||''))throw Error('Invalid matchmaking response');
 return data;
}
export function createPublicSearch({onMatch}){
 const dialog=$('online-search-dialog');
 let account=null,active=null,timer=null,lastPreset='5+3',lastCompetition='casual',message='',terminal=false;
 function persist(){
  try{
   if(active)sessionStorage.setItem(storageKey,JSON.stringify({owner:active.owner,id:active.id,preset:active.preset,competition:active.competition,cancelling:active.cancelling}));
   else sessionStorage.removeItem(storageKey);
  }catch{/* Recovery on reload is optional; server leases remain bounded. */}
 }
 function paint(){
  paintAvatar($('search-self-avatar'),account?.username,account?.avatar);
  $('search-self-name').textContent=account?.username||t('You');
  $('search-time-control').textContent=lastPreset;
  $('search-competition').textContent=t(lastCompetition==='ranked'?'Ranked · Elo':'Casual');
  $('online-search-status').textContent=t(message);
  dialog.dataset.searching=String(!!active&&!active.cancelling);
  $('search-retry').hidden=!terminal;
  $('search-cancel').disabled=!!active?.cancelling;
  $('search-cancel').textContent=t(active?'Cancel search':'Close search');
 }
 function setMessage(key){message=key;paint();}
 function stop(){clearTimeout(timer);timer=null;active=null;persist();}
 function finish(key,retry=true){stop();terminal=retry;setMessage(key);}
 function schedule(record,delay){
  clearTimeout(timer);
  if(active===record)timer=setTimeout(()=>void tick(record),delay);
 }
 async function tick(record){
  if(active!==record||record.busy)return;
  const cancelling=record.cancelling;record.busy=true;
  try{
   const result=await request(cancelling?'cancel':'join',record);
   if(active!==record)return;
   record.failures=0;
   if(result.state==='matched'){
    stop();terminal=false;dialog.close();onMatch(result.gameId,record.competition);return;
   }
   if(result.state==='cancelled'||result.state==='expired'){
    finish(result.state==='cancelled'?'Search cancelled.':'No opponent found. You can search again.');return;
   }
   setMessage(record.cancelling?'Cancelling search…':'Searching for a real opponent…');
  }catch(error){
   if(active!==record)return;
   if(error.status===401){finish('Sign in again to search.',false);return;}
   if(error.status===403){finish(['Verify your email to play ranked.','Ranked access is temporarily restricted.'].includes(error.key)?error.key:'Ranked matchmaking is not open yet.',false);return;}
   if(error.status===400||error.status===404||error.status===409){
    finish('Search unavailable. Check your connection or recent games.',true);return;
   }
   record.failures=Math.min(3,record.failures+1);
   if(record.cancelling&&record.failures>=3){finish('Search unavailable. Check your connection or recent games.',false);return;}
   setMessage('Connection interrupted. Retrying search…');
  }finally{
   record.busy=false;
   if(active===record)schedule(record,record.cancelling&&!cancelling?0:Math.min(8000,3000+record.failures*1500));
  }
 }
 function start(preset,competition='casual',restore=null){
  if(!account?.signedIn||!account.id||active||!presets.includes(preset)||!['casual','ranked'].includes(competition))return false;
  lastPreset=preset;lastCompetition=competition;terminal=false;
  active={owner:account.id,id:restore?.id||crypto.randomUUID(),preset,competition,cancelling:!!restore?.cancelling,busy:false,failures:0};
  persist();setMessage(active.cancelling?'Cancelling search…':'Searching for a real opponent…');
  if(!dialog.open)dialog.showModal();
  void tick(active);return true;
 }
 function cancel(){
  if(!active){dialog.close();return;}
  active.cancelling=true;persist();setMessage('Cancelling search…');
  if(!active.busy){clearTimeout(timer);void tick(active);}
 }
 $('search-cancel').addEventListener('click',cancel);
 $('search-retry').addEventListener('click',()=>start(lastPreset,lastCompetition));
 dialog.addEventListener('cancel',event=>{event.preventDefault();cancel();});
 window.addEventListener('arena:language',paint);
 window.addEventListener('online',()=>{if(active&&!active.busy)schedule(active,0);});
 return {start,isActive:()=>!!active,setAccount(next,allowRestore){
  const previous=account;account=next;
  if(previous?.id&&previous.id!==next.id){stop();terminal=false;if(dialog.open)dialog.close();}
  paint();
  if(!allowRestore||active||!next.signedIn)return false;
  let saved;
  try{saved=JSON.parse(sessionStorage.getItem(storageKey));}catch{}
  if(saved?.owner===next.id&&uuid.test(saved.id||'')&&presets.includes(saved.preset))return start(saved.preset,saved.competition==='ranked'?'ranked':'casual',saved);
  if(saved)persist();
  return false;
 }};
}
