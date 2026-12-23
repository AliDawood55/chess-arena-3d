import {apiFetch} from './api-client.js';
import {t} from './i18n.js';
const $=id=>document.getElementById(id);
export function createFairPlayReport(){
 const section=$('fair-play-report'),button=$('fair-play-send'),reason=$('fair-play-reason');
 let game=null,epoch=0,busy=false,accepted=false,message='';
 function paint(){
  section.hidden=!game;button.disabled=busy||accepted;reason.disabled=busy||accepted;
  $('fair-play-status').textContent=t(message);
 }
 function sync(id){
  if(game===id)return;
  game=id;epoch++;busy=false;accepted=false;message='';reason.selectedIndex=0;paint();
 }
 button.addEventListener('click',async()=>{
  if(!game||busy||accepted)return;
  const current=epoch,id=game;busy=true;message='Sending report…';paint();
  try{
   const response=await apiFetch('/games/'+encodeURIComponent(id)+'/report',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({reason:reason.value}),timeoutMs:10000});
   const data=await response.json().catch(()=>null);
   if(epoch!==current)return;
   if(response.status===202&&data?.accepted===true){accepted=true;message='Report received for private review.';}
   else message=response.status===429?'Daily report limit reached.':response.status===409?(data?.message==='Result reviewed; use the tournament appeal window'?'Result reviewed; use the tournament appeal window':'Report a completed match within 30 days.'):'Could not submit report. Try again.';
  }catch{if(epoch===current)message='Could not submit report. Try again.';}
  finally{if(epoch===current){busy=false;paint();}}
 });
 window.addEventListener('arena:language',paint);
 return {sync};
}
