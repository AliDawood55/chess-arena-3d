import {apiFetch} from './api-client.js';
import {hybrid,serviceAvailable} from './hybrid-network.js';
import {t,isolate} from './i18n.js';
const $=id=>document.getElementById(id);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validGame=game=>game&&uuid.test(game.id||'')&&['active','waiting'].includes(game.state)&&['private','casual','ranked','tournament'].includes(game.competition)&&['w','b'].includes(game.myColor)&&Number.isInteger(game.version)&&game.version>=0&&typeof game.white==='string'&&(game.black===null||typeof game.black==='string');
async function request(path,body){
 const response=await apiFetch(path,{method:body?'POST':'GET',headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),timeoutMs:12000});
 if(!response.ok||!response.headers.get('content-type')?.includes('application/json')){
  const error=Error('Match request failed');error.status=response.ok?undefined:response.status;throw error;
 }
 return response.json();
}
// Account-bound lobby recovery. All destructive decisions are explicit;
// a timeout/409 never repeats a resignation on a newer game version.
export function createMatchRecovery({onResume,canShow,onChanged}){
 const panel=$('unfinished-matches'),heading=$('unfinished-heading'),list=$('unfinished-match-list');
 let owner=null,rows=[],notice='',generation=0,ending=false,loading=false,loaded=false,lastCheck=-Infinity;
 function paint(){
  const focused=document.activeElement;
  const inside=list.contains(focused),focusAction=focused?.dataset.recoveryAction,focusGame=focused?.dataset.gameId;
  panel.hidden=!owner||!canShow()||(!rows.length&&!notice);
  panel.setAttribute('aria-busy',String(loading||ending));
  $('unfinished-kicker').textContent=t('MATCH RECOVERY');
  heading.textContent=t('Unfinished matches');
  $('unfinished-explanation').textContent=t('Resume a saved match or end it before starting another. Online clocks keep running when you leave.');
  $('unfinished-explanation').hidden=!rows.length;
  $('unfinished-status').textContent=t(notice);
  $('unfinished-status').hidden=!notice;
  $('unfinished-refresh').textContent=t('Refresh matches');
  $('unfinished-refresh').disabled=loading||ending;
  $('unfinished-find').textContent=t('Choose a new online match');
  $('unfinished-find').hidden=!loaded||!!rows.length||loading||ending;
  list.replaceChildren();
  for(const game of rows){
   const card=document.createElement('article'),copy=document.createElement('div'),name=document.createElement('strong'),detail=document.createElement('p'),actions=document.createElement('div');
   card.className='unfinished-match';card.dataset.gameId=game.id;
   copy.className='unfinished-match-copy';actions.className='unfinished-match-actions';
   const opponent=game.myColor==='w'?game.black:game.white;
   name.textContent=opponent?t('Match against {0}',isolate(opponent)):t('Waiting for friend');
   const mode=game.competition==='ranked'?t('Ranked · Elo'):game.competition==='casual'?t('Casual'):game.competition==='tournament'?t('Tournament match'):t('Private game');
   const time=/^\d{1,2}\+\d{1,2}$/.test(game.timeControl||'')?isolate(game.timeControl):t('Untimed match');
   detail.textContent=[t(game.state==='waiting'?'Pending invitation':'Match in progress'),mode,time].join(' · ');
   copy.append(name,detail);
   const makeButton=(key,action,fn,style='')=>{
    const b=document.createElement('button');b.type='button';b.className=style;b.textContent=t(key);
    b.dataset.gameId=game.id;b.dataset.recoveryAction=action;b.disabled=ending||loading;
    b.addEventListener('click',fn);actions.append(b);return b;
   };
   makeButton(game.state==='waiting'?'Open pending invitation':'Resume match','resume',()=>{
    if(owner&&!ending&&!loading&&canShow())onResume(game.id,game.competition==='private'?false:game.competition);
   });
   makeButton(game.state==='waiting'?'Cancel invitation':'End match (resign)','end',()=>void end(game),'subtle unfinished-end');
   card.append(copy,actions);list.append(card);
  }
  if(inside&&!panel.hidden&&!loading&&!ending){
   const replacement=[...list.querySelectorAll('button')].find(b=>b.dataset.gameId===focusGame&&b.dataset.recoveryAction===focusAction);
   (replacement||heading).focus({preventScroll:true});
  }
 }
 async function refresh({reveal=false,message=''}={}){
  if(!owner||!canShow()||ending||hybrid&&!serviceAvailable()&&!reveal)return;
  const current=++generation,user=owner;
  loading=true;lastCheck=performance.now();
  if(reveal)notice='Checking unfinished matches…';
  else if(message)notice=message;
  paint();
  if(reveal){
   heading.focus({preventScroll:true});
   panel.scrollIntoView({block:'start',behavior:'instant'});
  }
  try{
   const data=await request('/games/open');
   if(current!==generation||owner!==user||!canShow())return;
   if(!Array.isArray(data)||data.length>20||!data.every(validGame))throw Error('Invalid unfinished match list');
   rows=data;loaded=true;
   notice=message||(reveal?(rows.length?'Choose a match to resume or end.':'No unfinished match remains. You can search again.'): '');
  }catch(error){
   if(current!==generation||owner!==user||!canShow())return;
   // Never claim the account has no unfinished match after a failed read.
   if(hybrid&&!reveal&&error.status!==401){notice='';return;}
   rows=[];loaded=false;
   notice=error.status===401?'Sign in again to check your matches.':'Could not check unfinished matches. Refresh to try again.';
  }finally{
   if(current===generation&&owner===user){loading=false;paint();}
  }
 }
 async function end(game){
  if(!owner||!canShow()||ending||loading||!rows.some(row=>row.id===game.id&&row.version===game.version))return;
  const question=game.state==='waiting'?'Cancel this pending invitation?':game.competition==='ranked'?'Resign this ranked match? This normally counts as a loss and changes your Elo.':'Resign this match? This normally counts as a loss.';
  if(!confirm(t(question)))return;
  const user=owner,current=++generation;ending=true;notice='Ending the selected match…';paint();
  // Keep focus out of a button that was just removed by repaint.
  heading.focus({preventScroll:true});
  let outcome;
  try{
   const result=await request('/games/'+encodeURIComponent(game.id)+'/resign',{expectedVersion:game.version});
   if(!result||result.id!==game.id||result.state!=='finished')throw Error('Unexpected end response');
   outcome=result.reason==='timeout'?'The match already ended on time.':result.reason==='cancelled'?'Invitation cancelled.':'The match has ended. Its result is saved.';
  }catch(error){
   outcome=error.status===409?'The match changed. Review its current state before confirming again.':error.status===401?'Sign in again to check your matches.':'Could not confirm the result. Check the refreshed list and match history before trying again.';
  }finally{
   if(current!==generation||owner!==user)return;
   ending=false;
   // Read the authoritative state even if the response was lost.
   await refresh({message:outcome});
   if(owner===user&&canShow())onChanged();
  }
 }
 $('unfinished-refresh').addEventListener('click',()=>void refresh({reveal:true}).then(()=>{if(owner&&canShow())onChanged();}));
 $('unfinished-find').addEventListener('click',()=>{
  $('mode-heading').scrollIntoView({block:'start',behavior:'instant'});$('play-online').focus({preventScroll:true});
 });
 window.addEventListener('arena:language',paint);
 function checkOnReturn(){
  if(owner&&canShow()&&!ending&&!loading&&performance.now()-lastCheck>=5000)void refresh();
 }
 window.addEventListener('focus',checkOnReturn);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkOnReturn();});
 return {
  setAccount(account){
   const next=account.signedIn?account.id:null;
   if(next===owner)return;
   owner=next;generation++;rows=[];notice='';loaded=false;loading=false;ending=false;lastCheck=-Infinity;paint();
  },
  suspend(){generation++;loading=false;ending=false;rows=[];notice='';loaded=false;paint();},
  refresh,
  reveal(){return refresh({reveal:true});}
 };
}
