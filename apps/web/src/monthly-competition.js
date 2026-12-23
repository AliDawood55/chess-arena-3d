import {apiFetch} from './api-client.js';
import {t,language} from './i18n.js';
const $=id=>document.getElementById(id);
const enabled=!['native-bundled','native-test','native-bridge-test'].includes(import.meta.env.MODE);
const monthPattern=/^\d{4}-(0[1-9]|1[0-2])$/;
const gamePattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const phaseTitles={upcoming:'Registration opens soon',registration:'Registration open','check-in':'Check-in open','awaiting-schedule':'Preparing the draw',scheduled:'Group stage',cancelled:'Tournament cancelled'};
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
 let user=null,month=null,view=null,standings=null,epoch=0,loading=false,busy=false,agreed=false,error='',group=null;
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
  if(!view){$('monthly-registration-date').textContent='';$('monthly-first-date').textContent='';return;}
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
    const next=view.fixtures.find(f=>!f.reviewedResult);
    if(next){
     $('monthly-fixture').hidden=false;
     $('monthly-round').textContent=t('Round {0}',next.round);
     $('monthly-opponent').textContent=next.opponent;
     $('monthly-time').textContent=time(next.scheduledAt)+' · '+next.timeControl+' · '+t(next.color==='white'?'White':'Black');
     let note='Waiting for scheduled round';
     if(next.gameState==='active'&&gamePattern.test(next.gameId||'')){
      note='Match in progress';button('Join tournament match',()=>{if(!canShow())return;dialog.close();onJoin(next.gameId);});
     }else if(next.gameState==='finished')note='Result pending review';
     else if(next.readyAllowed){
      if(!next.myReady){note='Confirm readiness before the match';button('Ready to play',()=>void change('ready',next.id));}
      else note=next.opponentReady?'Both players ready. Waiting for server start.':'Waiting for opponent readiness';
     }else if(Date.now()>Date.parse(next.scheduledAt)+300000)note='Awaiting organizer review';
     $('monthly-fixture-status').textContent=t(note);
    }else $('monthly-status').textContent=t(error||'Group matches reviewed. Await qualification.');
   }else if(entry?.registered)$('monthly-status').textContent=t(error||'You are on the waitlist.');
   if(standings){
    $('monthly-standings').hidden=false;
    $('monthly-reviewed').textContent=t('{0} of {1} matches reviewed',standings.settled,standings.total);
    const select=$('monthly-group');
    if(!select.options.length)for(const g of standings.groups){const option=node('option',t('Group {0}',g.id));option.value=String(g.id);select.append(option);}
    for(const opt of select.options)opt.textContent=t('Group {0}',opt.value);
    const selected=group??entry?.group??standings.groups[0]?.id;select.value=String(selected);
    const body=$('monthly-table-body');body.replaceChildren();
    for(const p of standings.groups.find(g=>g.id===Number(select.value))?.players||[]){
     const row=document.createElement('tr');
     for(const [i,v] of [p.rank,p.name,p.played,p.points,p.sonnebornBerger].entries()){const cell=node(i===1?'th':'td',String(v));if(i===1){cell.scope='row';cell.dir='auto';}row.append(cell);}
     body.append(row);
    }
    if(standings.qualification?.status==='qualified'){
     $('monthly-qualifiers').hidden=false;
     $('monthly-qualified-list').replaceChildren(...standings.qualification.players.map(p=>node('li',p.name)));
    }else if(['review','playoff'].includes(standings.qualification?.status))$('monthly-status').textContent=t(error||'Qualification needs organizer review.');
   }
  }
  secondary.disabled=busy||loading||!!error;
 }
 async function discover(){
  const captured=epoch;
  try{const data=await request('/competitions/monthly');if(captured!==epoch)return;month=monthPattern.test(data.month||'')?data.month:null;trigger.hidden=false;}
  catch{if(captured===epoch){trigger.hidden=true;month=null;}}
 }
 async function refresh(){
  if(loading||busy||!dialog.open)return;
  const captured=epoch;loading=true;paint();
  try{
   if(!month){const data=await request('/competitions/monthly');if(captured!==epoch)return;month=monthPattern.test(data.month||'')?data.month:null;}
   if(!month){view=null;standings=null;error='';return;}
   const next=await request(user?own():path());
   if(captured!==epoch||!dialog.open)return;
   view=next;error='';
   if(next.phase==='scheduled'){
    const table=await request(path()+'/standings');
    if(captured===epoch&&dialog.open)standings=table;
   }else standings=null;
  }catch{if(captured===epoch)error='Tournament unavailable. Try again.';}
  finally{if(captured===epoch){loading=false;paint();}}
 }
 async function change(action,id){
  if(!user||!month||busy||loading||!dialog.open)return;
  const captured=epoch;busy=true;error='';paint();
  try{
   const next=await (action==='ready'?request(own()+'/ready',{fixtureId:id}):request(own(),{action,rulesVersion:view.rulesVersion}));
   if(captured!==epoch||!dialog.open)return;
   view=next;agreed=false;
  }catch(e){if(captured===epoch)error=e.status===409?'Tournament state changed. Refreshing...':'Tournament unavailable. Try again.';}
  finally{if(captured===epoch){busy=false;paint();void refresh();}}
 }
 function open(){if(!canShow()||trigger.hidden||dialog.open)return;dialog.showModal();paint();void refresh();}
 trigger.onclick=open;
 secondary.onclick=()=>{if(confirm(t('Withdraw your registration?')))void change('withdraw');};
 $('monthly-consent').onchange=e=>{agreed=e.target.checked;paint();};
 $('monthly-group').onchange=e=>{group=Number(e.target.value);paint();};
 dialog.addEventListener('close',()=>{epoch++;loading=false;busy=false;view=null;standings=null;error='';group=null;agreed=false;});
 window.addEventListener('arena:language',paint);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});
 setInterval(()=>{if(dialog.open&&!document.hidden)void refresh();},5000);
 void discover();
 return {open,setAccount(account){const next=account?.signedIn?account.id:null;if(next===user)return;epoch++;user=next;view=null;standings=null;loading=false;busy=false;error='';agreed=false;group=null;if(dialog.open)dialog.close();void discover();}};
}
