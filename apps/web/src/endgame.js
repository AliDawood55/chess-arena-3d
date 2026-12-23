import {t} from './i18n.js';
const dialog=document.getElementById('result-dialog');
let shown=false,timer,currentResult=null;
export function clearResult(){
 clearTimeout(timer);
 shown=false;currentResult=null;
 dialog.close();
}
function paintResult({title,reason,online,competition,ratingChange,victory,score,last,captures}){
 document.getElementById('result-score').textContent=score==='1/2-1/2'?'½–½':score.replace('-','–');
 document.getElementById('result-captures').textContent=String(captures);
 document.getElementById('result-last').textContent=last
   ?last.before.split(' ')[5]+(last.color==='w'?'. ':'... ')+last.san:'—';
 document.getElementById('result-title').textContent=t(title);
 document.getElementById('result-reason').textContent=t(reason)+(competition==='tournament'?' '+t('Tournament result pending review.'):'');
 document.getElementById('again').textContent=competition==='tournament'?t('Back to tournament'):online&&competition!=='casual'&&competition!=='ranked'?t('New private invitation'):t('Play again');
 const rating=document.getElementById('result-rating');
 rating.hidden=competition!=='ranked';
 if(competition==='ranked'){
   if(ratingChange&&Number.isInteger(ratingChange.previous)&&Number.isInteger(ratingChange.current)){
     const delta=ratingChange.current-ratingChange.previous;
     rating.textContent=t('Elo {0} → {1} ({2})',ratingChange.previous,ratingChange.current,(delta>0?'+':'')+delta);
   }else rating.textContent=t('No rating change recorded.');
 }else rating.textContent='';
 dialog.classList.toggle('victory',victory);
}
window.addEventListener('arena:language',()=>{if(currentResult&&dialog.open)paintResult(currentResult);});
export function presentResult(result){
 if(shown)return;
 shown=true;currentResult=result;
 function reveal(){
   if(currentResult!==result)return;
   if(result.animating()||document.querySelector('dialog[open]:not(#match-panel)')){
     timer=setTimeout(reveal,120);
     return;
   }
   document.getElementById('match-panel').close();
   paintResult(result);
   dialog.showModal();
 }
 timer=setTimeout(reveal,320);
}
