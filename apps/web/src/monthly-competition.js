import {apiFetch,nativeTransportSelected} from './api-client.js';
import {t,language} from './i18n.js';
import {createMonthlyExperience,nextFixture} from './monthly-experience.js';
import {monthlyPollDelay} from './monthly-polling.js';
const $=id=>document.getElementById(id);
const enabled=import.meta.env.MODE!=='native-bundled';
const monthPattern=/^\d{4}-(0[1-9]|1[0-2])$/;
const gamePattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const phaseTitles={upcoming:'Registration opens soon',registration:'Registration open','check-in':'Check-in open','awaiting-schedule':'Preparing the draw',scheduled:'Group stage',cancelled:'Tournament cancelled'};
const stageNames=['Round of 16','Quarterfinal','Semifinal','Final'];
const ranks={provisional:'Provisional',bronze:'Bronze',silver:'Silver',gold:'Gold',diamond:'Diamond'};
const time=value=>new Intl.DateTimeFormat(language==='ar'?'ar':'en',{dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
const monthTitle=value=>new Intl.DateTimeFormat(language==='ar'?'ar':'en',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(value+'-01T00:00:00Z'));
async function request(path,body){
 const r=await apiFetch(path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(!r.ok){const error=Error('Tournament request failed');error.status=r.status;throw error;}
 return r.json();
}
function node(tag,value,className){const el=document.createElement(tag);if(className)el.className=className;el.textContent=value;return el;}
export function setupMonthlyCompetition({onAuth,onJoin,canShow}){
 if(!enabled)return {setAccount(){},open(){}};
 const dialog=$('monthly-dialog'),trigger=$('monthly-open'),primary=$('monthly-primary'),secondary=$('monthly-withdraw');
 let user=null,month=null,view=null,standings=null,epoch=0,loading=false,busy=false,agreed=false,error='',group=null,appealId=null;
 let bracketKey='',tableKey='',refreshTimer=null,failures=0,nativePaused=false,nativeOffline=false;
 const available=()=>!document.hidden&&!nativePaused&&!nativeOffline&&navigator.onLine!==false;
 function stopRefresh(){clearTimeout(refreshTimer);refreshTimer=null;}
 function scheduleRefresh(){stopRefresh();if(dialog.open&&available()&&!loading&&!busy)refreshTimer=setTimeout(()=>void refresh(),monthlyPollDelay(failures));}
 function resume(){if(dialog.open&&available()){stopRefresh();void refresh();}}
 const experience=createMonthlyExperience({t,language:()=>language,time});
 const path=()=>'/competitions/monthly/'+month;
 const own=()=>'/me'+path();
 function paint(){
  $('monthly-title').textContent=t('Monthly championship');
  $('monthly-month').textContent=month?monthTitle(month):t('No tournament scheduled');
  $('monthly-phase').textContent=view?t(phaseTitles[view.phase]||'Tournament'):t(loading?'Loading tournament...':'No tournament scheduled');
  $('monthly-status').textContent=t(error);
  $('monthly-body').hidden=!view;
  primary.hidden=true;secondary.hidden=true;$('monthly-consent-wrap').hidden=true;
  $('monthly-fixture').hidden=true;$('monthly-standings').hidden=true;$('monthly-qualifiers').hidden=true;
  for(const id of ['monthly-champion','monthly-bracket','monthly-appeal','monthly-season','monthly-history','monthly-playoffs'])$(id).hidden=true;
  if(!view){
   // Hidden DOM is not an account cache. Drop the previous player's data
   // when a dialog closes or an account changes.
   for(const id of ['monthly-registration-date','monthly-first-date','monthly-opponent','monthly-round','monthly-time','monthly-fixture-status','monthly-appeal-fixture','monthly-champion-name','monthly-champion-month','monthly-reviewed','monthly-bracket-status','monthly-season-id','monthly-registered','monthly-checked','monthly-rank'])$(id).textContent='';
   for(const id of ['monthly-table-body','monthly-group','monthly-bracket-rounds','monthly-qualified-list','monthly-playoffs-list','monthly-history-list','monthly-season-list','monthly-appeal-select'])$(id).replaceChildren();
   $('monthly-appeal').open=false;$('monthly-appeal-reason').value='';appealId=null;
   bracketKey=tableKey='';experience.clear();return;
  }
  if(view.champion){$('monthly-champion').hidden=false;$('monthly-champion-name').textContent=view.champion.name;$('monthly-champion-month').textContent=monthTitle(view.champion.month);}
  if(view.history?.length){$('monthly-history').hidden=false;$('monthly-history-list').replaceChildren(...view.history.map(p=>node('li',monthTitle(p.month)+' · '+p.name)));}
  if(view.leaderboard?.length){$('monthly-season').hidden=false;$('monthly-season-id').textContent=view.season;$('monthly-season-list').replaceChildren(...view.leaderboard.slice(0,25).map(p=>node('li',p.rank+'. '+p.name+' — '+p.points)));}
  const candidates=view.fixtures?.filter(f=>f.appealAllowed)||[],candidate=candidates.find(f=>f.id===appealId)??candidates[0];
  const appealSelect=$('monthly-appeal-select');
  appealSelect.hidden=$('monthly-appeal-select-label').hidden=candidates.length<2;
  if(candidate){
   $('monthly-appeal').hidden=false;$('monthly-appeal-fixture').textContent=candidate.id+' · '+candidate.reviewedResult;
   if(appealId!==candidate.id){appealId=candidate.id;$('monthly-appeal-reason').value='';}
   const options=candidates.map(f=>[f.id,f.id+' · '+f.opponent+' · '+f.reviewedResult]);
   if(JSON.stringify([...appealSelect.options].map(o=>[o.value,o.textContent]))!==JSON.stringify(options)){
    appealSelect.replaceChildren(...options.map(([id,label])=>{const option=node('option',label);option.value=id;option.dir='auto';return option;}));
   }
   appealSelect.value=appealId;appealSelect.disabled=busy;
   $('monthly-appeal-submit').disabled=busy||loading||!!error;
  }else{appealId=null;appealSelect.replaceChildren();$('monthly-appeal-reason').value='';$('monthly-appeal').open=false;}
  if(standings?.qualification?.playoffs?.length){$('monthly-playoffs').hidden=false;$('monthly-playoffs-list').replaceChildren(...standings.qualification.playoffs.map(p=>node('li',p.players.join(' · ')+' — '+t(p.resolved?'Playoff decided':'Playoff in progress')+' ('+p.settled+'/'+p.games+')')));}
  if(standings?.bracket?.rounds?.length){
   const bracket=standings.bracket;$('monthly-bracket').hidden=false;$('monthly-phase').textContent=t(bracket.status==='published'?'Championship complete':'Knockout stage');
   $('monthly-bracket-status').textContent=t(bracket.status==='published'?'Champion: {0}':bracket.status==='final-review'?'Final result under review':'Knockout bracket',bracket.champion||'');
   const key=JSON.stringify([language,bracket.rounds]);
   if(key!==bracketKey){
   bracketKey=key;
   const columns=[];for(let round=1;round<=4;round++){
    const matches=bracket.rounds.filter(p=>p.round===round).sort((a,b)=>a.slot-b.slot);
    const column=node('section','','monthly-bracket-column');column.append(node('h4',t(stageNames[round-1])),node('p',t('{0} of {1} series decided',matches.filter(p=>p.winnerSeat).length,2**(4-round)),'monthly-series-count'));
    if(!matches.length)column.append(node('div',t('Awaiting qualifiers'),'monthly-bracket-placeholder'));
    for(const p of matches){
     const card=node('div','','monthly-pair');
     const header=node('div',t('Series {0}',p.slot),'monthly-pair-label');card.append(header);
     for(const [seat,name,score] of [['first',p.first,p.firstScore],['second',p.second,p.secondScore]]){
      const line=node('div','','monthly-pair-seat'),label=node('span',name);label.dir='auto';
      line.append(label,node('strong',String(score)));
      if(p.winnerSeat===seat){line.classList.add('monthly-winner');const mark=node('span','✓','monthly-winner-mark');mark.setAttribute('aria-label',t('Series winner'));line.append(mark);}
      card.append(line);
     }
     card.append(node('div',t(p.winnerSeat?'Series decided':p.status==='review'?'Result pending review':'Series in progress'),'monthly-pair-status'));column.append(card);
    }columns.push(column);
   }
   $('monthly-bracket-rounds').replaceChildren(...columns);
   }
  }else{bracketKey='';$('monthly-bracket-rounds').replaceChildren();}
  $('monthly-registered').textContent=String(view.registered);
  $('monthly-checked').textContent=String(view.checkedIn);
  $('monthly-capacity').textContent=String(view.capacity);
  $('monthly-rank').textContent=view.rank?t(ranks[view.rank]||'Provisional'):'—';
  $('monthly-registration-date').textContent=t('Registration closes {0}',time(view.registrationClosesAt));
  $('monthly-first-date').textContent=t('Round one: {0}',time(view.firstRoundAt));
  const entry=view.entry;
  function button(label,fn){primary.hidden=false;primary.textContent=t(label);primary.disabled=busy||loading||!!error;primary.onclick=fn;}
  if(!user){if(['registration','check-in'].includes(view.phase))button('Sign in',()=>{dialog.close();onAuth();});}
  else if(view.phase==='registration'){
   if(entry?.registered){
    $('monthly-status').textContent=t(error||'Registration received. Confirm attendance during check-in.');
    secondary.hidden=false;
   }else if(view.eligible){
    $('monthly-consent-wrap').hidden=false;$('monthly-consent').checked=agreed;
    button('Register for championship',()=>void change('register'));primary.disabled||=!agreed;
   }else $('monthly-status').textContent=t(error||'A verified, unrestricted account is required.');
  }else if(view.phase==='check-in'&&entry?.registered){
   if(entry.checkedIn)$('monthly-status').textContent=t(error||'Attendance confirmed. Wait for the draw.');
   else button('Confirm attendance',()=>void change('check-in'));
   secondary.hidden=false;
  }else if(view.phase==='scheduled'){
   if(entry?.selected){
    $('monthly-status').textContent=t(error||'Your group: {0}',entry.group);
    const next=nextFixture(view);
    if(next){
     $('monthly-fixture').hidden=false;
     $('monthly-round').textContent=next.tieKey?t('Qualification playoff')+' · '+t('Round {0}',next.tieWave):next.round>9?t(stageNames[next.round-10])+' · '+t('Game {0}',next.seriesIndex+1):t('Round {0}',next.round);
     $('monthly-opponent').textContent=next.opponent;
     $('monthly-time').textContent=time(next.scheduledAt)+' · '+next.timeControl+' · '+t(next.color==='white'?'White':'Black');
     let note='Waiting for scheduled round';
     if(next.gameState==='active'&&gamePattern.test(next.gameId||'')){
      note='Match in progress';button('Join tournament match',()=>{if(!canShow())return;dialog.close();onJoin(next.gameId);});
     }else if(next.gameState==='finished')note='Result pending review';
     else if(next.readyAllowed){
      if(!next.myReady){note='Confirm readiness before the match';button('Ready to play',()=>void change('ready',next.id));}
      else note=next.opponentReady?'Both players ready. Waiting for server start.':'Waiting for opponent readiness';
     }else if(experience.now()!==null&&experience.now()>Date.parse(next.scheduledAt)+300000)note='Awaiting organizer review';
     $('monthly-fixture-status').textContent=t(note);
    }else if(entry.withdrawn)$('monthly-status').textContent=t(error||'Withdrawn from the championship');
    else $('monthly-status').textContent=t(error||(standings?.bracket?.status==='published'?'Championship complete':standings?.bracket?.status==='final-review'?'Final result under review':'Group matches reviewed. Await qualification.'));
   }else if(entry?.registered)$('monthly-status').textContent=t(error||'You are on the waitlist.');
   if(standings){
    $('monthly-standings').hidden=false;
    $('monthly-reviewed').textContent=t('{0} of {1} matches reviewed',standings.settled,standings.total);
    const select=$('monthly-group');
    const groups=standings.groups.map(g=>String(g.id));
    if(JSON.stringify([...select.options].map(o=>o.value))!==JSON.stringify(groups)){
     select.replaceChildren(...groups.map(id=>{const option=node('option',t('Group {0}',id));option.value=id;return option;}));
    }
    for(const opt of select.options){const label=t('Group {0}',opt.value);if(opt.textContent!==label)opt.textContent=label;}
    const preferred=String(group??entry?.group??groups[0]);select.value=groups.includes(preferred)?preferred:groups[0]??'';
    const players=standings.groups.find(g=>g.id===Number(select.value))?.players||[];
    const key=JSON.stringify([select.value,players]);
    if(key!==tableKey){
     tableKey=key;const body=$('monthly-table-body');
     body.replaceChildren(...players.map(p=>{
      const row=document.createElement('tr');
      for(const [i,v] of [p.rank,p.name,p.played,p.points,p.sonnebornBerger].entries()){const cell=node(i===1?'th':'td',String(v));if(i===1){cell.scope='row';cell.dir='auto';}row.append(cell);}
      return row;
     }));
    }
    if(standings.qualification?.status==='qualified'&&!standings.bracket?.rounds?.length){
     $('monthly-qualifiers').hidden=false;
     $('monthly-qualified-list').replaceChildren(...standings.qualification.players.map(p=>node('li',p.name)));
    }else if(['review','playoff'].includes(standings.qualification?.status))$('monthly-status').textContent=t(error||(standings.qualification.status==='playoff'&&standings.qualification.playoffs?.length?'Qualification playoffs in progress':'Qualification needs organizer review.'));
   }
  }
  if(view.fixtures?.some(f=>f.appealStatus==='pending')&&!error)$('monthly-status').textContent=t('Appeal pending review');
  secondary.disabled=busy||loading||!!error;
  experience.render(view,standings);
 }
 async function discover(){
  if(nativeTransportSelected&&!user){trigger.hidden=true;month=null;return;}
  const captured=epoch;
  try{const data=await request('/competitions/monthly');if(captured!==epoch)return;month=monthPattern.test(data.month||'')?data.month:null;trigger.hidden=false;}
  catch{if(captured===epoch){trigger.hidden=true;month=null;}}
 }
 async function refresh(){
  if(loading||busy||!dialog.open||!available()||(nativeTransportSelected&&!user))return;
  stopRefresh();
  const captured=epoch;loading=true;
  if(view){primary.disabled=true;secondary.disabled=true;$('monthly-appeal-submit').disabled=true;}else paint();
  try{
   if(!month){const data=await request('/competitions/monthly');if(captured!==epoch)return;month=monthPattern.test(data.month||'')?data.month:null;}
   if(!month){view=null;standings=null;error='';return;}
   const next=await request(user?own():path()),receivedAt=performance.now();
   if(captured!==epoch||!dialog.open)return;
   // Publish a coherent pair of view/standings; if a read fails retain
   // the previous snapshot with an explicit error and disabled mutations.
   const table=next.phase==='scheduled'?await request(path()+'/standings'):null;
   if(captured!==epoch||!dialog.open)return;
   view=next;standings=table;experience.sync(next,receivedAt);error='';failures=0;
  }catch{if(captured===epoch){failures=Math.min(3,failures+1);error='Tournament unavailable. Try again.';}}
  finally{if(captured===epoch){loading=false;paint();scheduleRefresh();}}
 }
 async function change(action,id,reason){
  if(!user||!month||!view||busy||loading||error||!dialog.open||!available())return;
  stopRefresh();
  const captured=epoch;busy=true;error='';paint();
  try{
   const next=await (action==='ready'?request(own()+'/ready',{fixtureId:id}):action==='appeal'?request(own()+'/appeal',{fixtureId:id,reason}):request(own(),{action,rulesVersion:view.rulesVersion}));
   if(captured!==epoch||!dialog.open)return;
   view=next;experience.sync(next);agreed=false;
  }catch(e){if(captured===epoch)error=e.status===409?'Tournament state changed. Refreshing...':'Tournament unavailable. Try again.';}
  finally{if(captured===epoch){busy=false;paint();void refresh();}}
 }
 function open(){if(!canShow()||trigger.hidden||dialog.open||(nativeTransportSelected&&!user))return;dialog.showModal();paint();void refresh();}
 trigger.onclick=open;
 secondary.onclick=()=>{if(confirm(t('Withdraw your registration?')))void change('withdraw');};
 $('monthly-appeal-submit').onclick=()=>{const reason=$('monthly-appeal-reason');if(!appealId)return;if(reason.value.trim().length<12||reason.value.length>500){reason.reportValidity();reason.focus();return;}void change('appeal',appealId,reason.value.trim());};
 $('monthly-appeal-select').onchange=e=>{if(!busy){appealId=e.target.value;$('monthly-appeal-reason').value='';paint();}};
 $('monthly-consent').onchange=e=>{agreed=e.target.checked;paint();};
 $('monthly-group').onchange=e=>{group=Number(e.target.value);paint();};
 dialog.addEventListener('close',()=>{stopRefresh();failures=0;epoch++;loading=false;busy=false;view=null;standings=null;error='';group=null;agreed=false;appealId=null;$('monthly-appeal-reason').value='';paint();if(trigger.hidden)void discover();});
 window.addEventListener('arena:language',()=>{if(dialog.open)paint();});
 function suspend(){stopRefresh();if(dialog.open){error='Tournament unavailable. Try again.';paint();}}
 document.addEventListener('visibilitychange',()=>{if(!available())suspend();else if(dialog.open)resume();else if(trigger.hidden&&user)void discover();});
 window.addEventListener('offline',suspend);
 window.addEventListener('online',resume);
 if(nativeTransportSelected){
  window.addEventListener('arena:visibility',e=>{if(typeof e.detail?.active!=='boolean')return;nativePaused=!e.detail.active;if(available())resume();else suspend();});
  window.addEventListener('arena:network',e=>{if(typeof e.detail?.online!=='boolean')return;nativeOffline=!e.detail.online;if(available())resume();else suspend();});
 }
 setInterval(()=>{if(dialog.open&&available())experience.tick();},1000);
 void discover();
 return {open,setAccount(account){const next=account?.signedIn?account.id:null;if(next===user)return;stopRefresh();failures=0;epoch++;user=next;month=null;view=null;standings=null;loading=false;busy=false;error='';agreed=false;group=null;appealId=null;trigger.hidden=true;$('monthly-appeal-reason').value='';paint();if(dialog.open)dialog.close();else void discover();}};
}
