// Presentation only. These helpers never authorize a move, start a match,
// publish a result, or replace the server's readyAllowed decision.
export const STAGES=['Registration','Attendance','Group stage','Qualification','Knockout stage','Champion'];
export function stageIndex(view,standings){
 if(!view||view.phase==='cancelled')return -1;
 if(view.phase==='upcoming'||view.phase==='registration')return 0;
 if(view.phase==='check-in'||view.phase==='awaiting-schedule')return 1;
 if(view.phase!=='scheduled')return -1;
 if(standings?.bracket?.status==='published'&&standings.bracket.champion)return 5;
 if(standings?.bracket?.rounds?.length)return 4;
 if(standings?.complete)return 3;
 return 2;
}
export function nextFixture(view){
 if(!view?.entry?.selected||view.entry.withdrawn||!Array.isArray(view.fixtures))return null;
 const pending=view.fixtures.filter(f=>!f.reviewedResult);
 return pending.find(f=>f.gameState==='active')??pending[0]??null;
}
export function fixtureStatus(f){
 if(f.appealStatus==='pending')return 'Appeal pending review';
 if(f.appealStatus==='upheld')return 'Appeal upheld';
 if(f.appealStatus==='denied')return 'Appeal denied';
 if(f.reviewedResult)return 'Reviewed result';
 if(f.gameState==='active')return 'Match in progress';
 if(f.gameState==='finished')return 'Result pending review';
 if(f.myReady)return f.opponentReady?'Both players ready':'Waiting for opponent readiness';
 if(f.readyAllowed)return 'Confirm readiness before the match';
 return 'Waiting for scheduled round';
}
export function fixtureTitle(f){
 return f.tieKey?['Qualification playoff','Round {0}',f.tieWave]:
 f.round>9?[['Round of 16','Quarterfinal','Semifinal','Final'][f.round-10]??'Knockout stage','Game {0}',(f.seriesIndex??0)+1]:
 ['Round {0}',null,f.round];
}
export function deadline(view,fixture,now){
 if(!view||!Number.isFinite(now))return null;
 const keys={upcoming:['Registration opens in','registrationOpensAt'],registration:['Registration closes in','registrationClosesAt'],'check-in':['Check-in closes in','checkinClosesAt'],'awaiting-schedule':['Scheduled start in','firstRoundAt']};
 const phase=keys[view.phase];
 if(phase){
  const target=Date.parse(view[phase[1]]);
  return Number.isFinite(target)?{label:phase[0],target}:null;
 }
 if(view.phase!=='scheduled'||!fixture||['active','finished'].includes(fixture.gameState)||fixture.reviewedResult)return null;
 const scheduled=Date.parse(fixture.scheduledAt);
 if(!Number.isFinite(scheduled))return null;
 if(now>=scheduled&&fixture.readyAllowed&&!fixture.myReady)return {label:'Readiness window closes in',target:scheduled+300000};
 return {label:'Scheduled start in',target:scheduled};
}
export function countdownText(ms){
 const seconds=Math.max(0,Math.ceil(ms/1000)),days=Math.floor(seconds/86400),hours=Math.floor(seconds/3600)%24,minutes=Math.floor(seconds/60)%60;
 const pad=n=>String(n).padStart(2,'0');
 return {days,time:pad(hours)+':'+pad(minutes)+':'+pad(seconds%60)};
}
export function serverClock(value,receivedAt){
 const anchor=typeof value==='string'?Date.parse(value):NaN;
 if(!Number.isFinite(anchor)||!Number.isFinite(receivedAt))return null;
 return monotonic=>{
  const elapsed=monotonic-receivedAt;
  // No fabricated countdown from the device wall clock. Stop when the last
  // successful server sample is stale, including after a long suspension.
  return Number.isFinite(elapsed)&&elapsed>=0&&elapsed<=20000?anchor+elapsed:null;
 };
}
const $=id=>document.getElementById(id);
function node(tag,value='',className=''){
 const el=document.createElement(tag);el.textContent=value;if(className)el.className=className;return el;
}
export function createMonthlyExperience({t,language,time}){
 const stages=$('monthly-stages'),schedule=$('monthly-schedule'),list=$('monthly-schedule-list'),nav=$('monthly-navigation'),countdown=$('monthly-countdown');
 const links=[['monthly-overview','Overview'],['monthly-schedule','My matches'],['monthly-standings','Group standings'],['monthly-bracket','Knockout bracket'],['monthly-history','Hall of Champions']];
 let current=null,clock=null,lastSchedule='',lastStage='',lastNav='',lastChampion='';
 function label(f){
  const [first,second,n]=fixtureTitle(f);return second?t(first)+' · '+t(second,n):t(first,n);
 }
 function clear(){
  current=null;clock=null;lastSchedule=lastStage=lastNav=lastChampion='';
  stages.replaceChildren();list.replaceChildren();nav.replaceChildren();
  for(const id of ['monthly-journey','monthly-schedule','monthly-countdown','monthly-navigation','monthly-progress-wrap','monthly-publication'])$(id).hidden=true;
  $('monthly-publication-name').textContent='';$('monthly-publication').classList.remove('monthly-celebrate');
  $('monthly-countdown-value').textContent='';$('monthly-countdown-label').textContent='';
  $('monthly-schedule-summary').textContent='';$('monthly-progress-label').textContent='';
 }
 function sync(view,receivedAt=performance.now()){clock=serverClock(view?.serverNow,receivedAt);}
 function now(){return clock?.(performance.now())??null;}
 function tick(){
  const currentTime=now();
  const d=current&&currentTime!=null?deadline(current.view,current.next,currentTime):null;
  countdown.hidden=!d;if(!d)return;
  const remaining=countdownText(d.target-currentTime);
  $('monthly-countdown-label').textContent=t(d.label);
  $('monthly-countdown-value').textContent=d.target<=currentTime?t('Awaiting server confirmation'):(remaining.days?t('{0} days',remaining.days)+' · ':'')+remaining.time;
 }
 function render(view,standings){
  if(!view){clear();return;}
  current={view,next:nextFixture(view)};
  const index=stageIndex(view,standings),locale=language();
  $('monthly-journey').hidden=index<0;
  const stageKey=locale+':'+index;
  if(stageKey!==lastStage){
   lastStage=stageKey;
   stages.replaceChildren(...STAGES.map((stage,i)=>{
    const li=node('li','',i===index?'is-current':i<index?'is-complete':'');
    if(i===index)li.setAttribute('aria-current','step');
    const number=node('span',i<index?'✓':String(i+1),'monthly-stage-number');number.setAttribute('aria-hidden','true');
    li.append(number,node('span',t(stage)));return li;
   }));
  }
  const fixtures=view.entry?.selected&&Array.isArray(view.fixtures)?view.fixtures:[];
  schedule.hidden=fixtures.length===0;
  const completed=fixtures.filter(f=>f.reviewedResult).length;
  $('monthly-schedule-summary').textContent=t('{0} of {1} matches reviewed',completed,fixtures.length);
  const key=JSON.stringify([locale,fixtures,current.next?.id]);
  if(key!==lastSchedule){
   lastSchedule=key;
   list.replaceChildren(...fixtures.map(f=>{
    const item=node('li','','monthly-schedule-item');if(f.id===current.next?.id)item.classList.add('monthly-next');
    const info=node('div','','monthly-schedule-info'),opponent=node('strong',f.opponent??'');opponent.dir='auto';
    info.append(node('span',label(f),'monthly-schedule-round'),opponent,node('span',time(f.scheduledAt)+' · '+f.timeControl+' · '+t(f.color==='white'?'White':'Black'),'monthly-schedule-time'));
    const outcome=node('div','','monthly-schedule-outcome');
    const status=node('span',t(fixtureStatus(f)),'monthly-match-state');
    if(f.gameState==='active')status.classList.add('is-live');
    if(f.reviewedResult&&f.appealStatus!=='pending')status.classList.add('is-reviewed');
    outcome.append(status);
    const score=f.reviewedResult||f.gameResult;
    if(score){const result=node('strong',score,'monthly-result-score');result.dir='ltr';outcome.append(result);}
    item.append(info,outcome);return item;
   }));
  }
  const validTotal=Number.isFinite(standings?.total)&&standings.total>0,progress=$('monthly-progress');
  $('monthly-progress-wrap').hidden=!validTotal;
  if(validTotal){progress.max=standings.total;progress.value=Math.min(standings.total,Math.max(0,standings.settled||0));$('monthly-progress-label').textContent=t('{0} of {1} matches reviewed',progress.value,progress.max);}
  const published=standings?.bracket?.status==='published'&&typeof standings.bracket.champion==='string'&&!!standings.bracket.champion;
  const banner=$('monthly-publication');banner.hidden=!published;
  $('monthly-publication-name').textContent=published?standings.bracket.champion:'';
  const championKey=published?view.month+':'+standings.bracket.champion:'';
  if(championKey!==lastChampion){lastChampion=championKey;banner.classList.toggle('monthly-celebrate',!!championKey);}
  const visible=links.filter(([id])=>!$(id).hidden);
  const navKey=JSON.stringify([locale,visible]);nav.hidden=visible.length<2;
  if(navKey!==lastNav){
   lastNav=navKey;
   nav.replaceChildren(...visible.map(([id,title])=>{
    const button=node('button',t(title),'monthly-nav-button');button.type='button';
    button.addEventListener('click',()=>{
     const target=$(id);if(target.hidden)return;
     if(target.tagName==='DETAILS')target.open=true;
     target.scrollIntoView({block:'start',behavior:'auto'});
     target.focus({preventScroll:true});
    });return button;
   }));
  }
  tick();
 }
 return {render,sync,tick,clear,now};
}
