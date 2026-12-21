const dialog=document.getElementById('result-dialog');
let shown=false,timer;
export function clearResult(){
 clearTimeout(timer);
 shown=false;
 dialog.close();
}
export function presentResult({title,reason,online,victory,animating}){
 if(shown)return;
 shown=true;
 function reveal(){
   if(animating()||document.querySelector('dialog[open]:not(#match-panel)')){
     timer=setTimeout(reveal,120);
     return;
   }
   document.getElementById('match-panel').close();
   document.getElementById('result-title').textContent=title;
   document.getElementById('result-reason').textContent=reason;
   document.getElementById('again').textContent=online?'New private invitation':'Play again';
   dialog.classList.toggle('victory',victory);
   dialog.showModal();
 }
 timer=setTimeout(reveal,320);
}
