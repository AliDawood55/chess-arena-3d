import {t} from './i18n.js';
const dialog=document.getElementById('result-dialog');
let shown=false,timer;
export function clearResult(){
 clearTimeout(timer);
 shown=false;
 dialog.close();
}
export function presentResult({title,reason,online,competition,ratingChange,victory,animating}){
 if(shown)return;
 shown=true;
 function reveal(){
   if(animating()||document.querySelector('dialog[open]:not(#match-panel)')){
     timer=setTimeout(reveal,120);
     return;
   }
   document.getElementById('match-panel').close();
   document.getElementById('result-title').textContent=t(title);
   document.getElementById('result-reason').textContent=t(reason);
   document.getElementById('again').textContent=online&&competition!=='casual'&&competition!=='ranked'?t('New private invitation'):t('Play again');
   const rating=document.getElementById('result-rating');
   rating.hidden=competition!=='ranked';
   if(competition==='ranked'){
     if(ratingChange&&Number.isInteger(ratingChange.previous)&&Number.isInteger(ratingChange.current)){
       const delta=ratingChange.current-ratingChange.previous;
       rating.textContent=t('Elo {0} → {1} ({2})',ratingChange.previous,ratingChange.current,(delta>0?'+':'')+delta);
     }else rating.textContent=t('No rating change recorded.');
   }else rating.textContent='';
   dialog.classList.toggle('victory',victory);
   dialog.showModal();
 }
 timer=setTimeout(reveal,320);
}
