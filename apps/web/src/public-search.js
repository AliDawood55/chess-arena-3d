import {t} from './i18n.js';
import {paintAvatar} from './avatars.js';
import {timeControls,searchRemainingMs,formatSearchRemaining,searchHints,classifySearchError,searchAction,searchLeaseMs} from './experience-journey.js';
const $=id=>document.getElementById(id);
const storageKey='arena.public-search.v1';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const presets=Object.keys(timeControls);
async function request(action,record){
 const status=action==='status';
 const response=await fetch('/api/v1/matchmaking/'+(status?encodeURIComponent(record.id):action),{method:status?'GET':'POST',credentials:'same-origin',headers:{Accept:'application/json',...(status?{}:{'Content-Type':'application/json'})},...(status?{}:{body:JSON.stringify({requestId:record.id,timeControl:record.preset,competition:record.competition})}),signal:AbortSignal.timeout(8000)});
 if(!response.ok){const data=await response.json().catch(()=>null);const error=Error('Search unavailable');error.status=response.status;error.key=data?.message;throw error;}
 if(!response.headers.get('content-type')?.includes('application/json'))throw Error('Search unavailable');
 const data=await response.json();
 if(data.requestId!==record.id||data.timeControl!==record.preset||data.competition!==record.competition||!['waiting','matched','cancelled','expired'].includes(data.state)||data.state==='matched'&&!uuid.test(data.gameId||''))throw Error('Invalid matchmaking response');
 return {data,remainingMs:searchRemainingMs(data.expiresAt,response.headers.get('date'))};
}
export function createPublicSearch({onMatch,onBlocked}){
 const dialog=$('online-search-dialog');
 let account=null,active=null,timer=null,displayTimer=null,lastPreset='5+3',lastCompetition='casual',message='',phase='connecting',terminal=false;
 // Generated nodes keep the visual branch free to redesign the existing markup.
 const details=document.createElement('div');details.id='search-details';
 function paragraph(id){
  const node=document.createElement('p');node.id=id;node.className='muted';return node;
 }
 const description=paragraph('search-time-description'),compatibility=paragraph('search-compatibility'),countdown=paragraph('search-countdown'),hint=paragraph('search-action-hint');
 countdown.setAttribute('aria-live','off');countdown.hidden=true;
 details.append(description,compatibility,countdown);
 $('search-time-control').after(details);$('online-search-status').after(hint);
 function updateText(node,value){if(node.textContent!==value)node.textContent=value;}
 function paintCountdown(){
  const time=active&&formatSearchRemaining(active.deadline,performance.now());
  countdown.hidden=!time||!!active?.cancelling;
  updateText(countdown,!time?'':time.seconds?t('Search time remaining: {0}',time.label):t('Search limit reached. Checking the final result…'));
 }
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
  updateText($('online-search-status'),t(message));
  const time=timeControls[lastPreset];
  updateText(description,t('Each player gets {0} minutes, plus {1} seconds after each move.',time.minutes,time.increment));
  updateText(compatibility,t('Opponents must select the same match type and time control.'));
  updateText(hint,t(searchHints[phase]||searchHints.unavailable));
  dialog.dataset.searchPhase=phase;
  paintCountdown();
  dialog.dataset.searching=String(!!active&&!active.cancelling);
  $('search-retry').hidden=!terminal;
  $('search-cancel').disabled=!!active?.cancelling;
  $('search-cancel').textContent=t(active?'Cancel search':'Close search');
 }
 function setMessage(key,nextPhase=phase){message=key;phase=nextPhase;paint();}
 function stop(){clearTimeout(timer);clearInterval(displayTimer);timer=null;displayTimer=null;active=null;persist();}
 function finish(key,retry=true,nextPhase='unavailable'){stop();terminal=retry;setMessage(key,nextPhase);}
 function schedule(record,delay){
  clearTimeout(timer);
  if(active===record)timer=setTimeout(()=>void tick(record),delay);
 }
 async function tick(record){
  if(active!==record||record.busy)return;
  const cancelling=record.cancelling,now=performance.now();
  const action=searchAction(record,now);
  if(action==='status'&&!record.restoring&&record.finalCheckUntil===null)record.finalCheckUntil=now+30000;
  if(record.finalCheckUntil!==null&&now>=record.finalCheckUntil&&!cancelling){finish('Search unavailable. Check your connection or recent games.',true,'unknown');return;}
  record.busy=true;
  let immediate=false;
  try{
   const {data:result,remainingMs}=await request(action,record);
   if(active!==record)return;
   record.failures=0;
   const wasRestoring=record.restoring;record.restoring=false;
   if(remainingMs!==null){
    const confirmed=performance.now()+remainingMs;
    // A retry never extends a confirmed server lease. Use monotonic time
    // for the display even if the local wall clock changes.
    record.deadline=Number.isFinite(record.deadline)?Math.min(record.deadline,confirmed):confirmed;
   }
   if(result.state==='matched'){
    stop();terminal=false;dialog.close();onMatch(result.gameId,record.competition);return;
   }
   if(result.state==='cancelled'||result.state==='expired'){
    finish(result.state==='cancelled'?'Search cancelled.':'No opponent found. You can search again.',true,result.state);return;
   }
   if(action==='status'&&wasRestoring&&!record.cancelling&&searchAction(record,performance.now())==='join')immediate=true;
   setMessage(record.cancelling?'Cancelling search…':'Searching for a real opponent…',record.cancelling?'cancelling':action==='status'&&!wasRestoring?'checking':'waiting');
  }catch(error){
   if(active!==record)return;
   if(action==='status'&&error.status===404){finish('Search unavailable. Check your connection or recent games.',true,'missing');return;}
   const outcome=classifySearchError(error.status,error.key);
   if(error.status===401){finish('Sign in again to search.',false,outcome.phase);return;}
   if(error.status===403){finish(['Verify your email to play ranked.','Ranked access is temporarily restricted.'].includes(error.key)?error.key:'Ranked matchmaking is not open yet.',false,outcome.phase);return;}
   if(outcome.terminal){
    if(outcome.phase==='activeMatch'&&onBlocked){
     // The server still owns admission. Give the player actionable choices
     // rather than an error dialog with only a close button.
     stop();terminal=false;dialog.close();onBlocked();return;
    }
    finish('Search unavailable. Check your connection or recent games.',outcome.retry,outcome.phase);return;
   }
   record.failures=Math.min(3,record.failures+1);
   if(record.cancelling&&record.failures>=3){finish('Search unavailable. Check your connection or recent games.',false,'cancelUnknown');return;}
   if(record.restoring&&performance.now()>=record.admissionUntil){finish('Search unavailable. Check your connection or recent games.',true,'unknown');return;}
   setMessage('Connection interrupted. Retrying search…',outcome.phase);
  }finally{
   record.busy=false;
   if(active===record)schedule(record,immediate||record.cancelling&&!cancelling?0:Math.min(8000,3000+record.failures*1500));
  }
 }
 function start(preset,competition='casual',restore=null){
  if(!account?.signedIn||!account.id||active||!presets.includes(preset)||!['casual','ranked'].includes(competition))return false;
  lastPreset=preset;lastCompetition=competition;terminal=false;
  active={owner:account.id,id:restore?.id||crypto.randomUUID(),preset,competition,cancelling:!!restore?.cancelling,busy:false,failures:0,deadline:null,restoring:!!restore,admissionUntil:performance.now()+searchLeaseMs,finalCheckUntil:null};
  persist();setMessage(active.cancelling?'Cancelling search…':'Searching for a real opponent…',active.cancelling?'cancelling':active.restoring?'restoring':'connecting');
  displayTimer=setInterval(paintCountdown,1000);
  if(!dialog.open)dialog.showModal();
  void tick(active);return true;
 }
 function cancel(){
  if(!active){dialog.close();return;}
  active.cancelling=true;persist();setMessage('Cancelling search…','cancelling');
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
