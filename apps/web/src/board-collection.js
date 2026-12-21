import {DEFAULT_BOARD,validBoard,boardStyle} from './board-themes.js';
const $=id=>document.getElementById(id);
async function request(method='GET',boardId){
 const response=await fetch('/api/v1/me/boards',{method,credentials:'same-origin',signal:AbortSignal.timeout(10000),
   headers:{Accept:'application/json',...(method==='POST'?{'Content-Type':'application/json'}:{})},
   ...(method==='POST'?{body:JSON.stringify({boardId})}:{})});
 if(!response.ok)throw Error(response.status===403?'This board is still locked.':response.status===401?'Sign in again to manage your collection.':'Collection is unavailable. Try again.');
 if(!response.headers.get('content-type')?.includes('application/json'))throw Error('Collection is unavailable. Try again.');
 return response.json();
}
function validate(data){
 if(!data||!Array.isArray(data.boards)||!data.boards.every(validBoard)||!Number.isInteger(data.level)||data.level<1||
    !Number.isFinite(data.xp)||data.xp<0||!data.boards.some(b=>b.id===data.selectedId&&b.unlocked&&b.level<=data.level))throw Error('Collection is unavailable. Try again.');
 return data;
}
export function setupBoardCollection({onTheme,onAuth}){
 const dialog=$('board-collection'),grid=$('board-collection-grid'),status=$('board-collection-status');
 let signedIn=false,generation=0,busy=false,data=null,active=DEFAULT_BOARD;
 function apply(board){
  active=board;boardStyle($('board-equipped-preview'),active);
  $('board-equipped-name').textContent=active.name;onTheme(active);
 }
 function paint(){
  const boards=data?.boards||[DEFAULT_BOARD];
  $('board-collection-summary').textContent=signedIn
    ?data?boards.filter(b=>b.unlocked).length+' / '+boards.length+' boards unlocked · Level '+data.level:'Collection loading…'
    :'Sign in to unlock new boards as you level up.';
  $('board-collection-next').textContent=data
    ?data.nextUnlock?'Next: '+data.nextUnlock.name+' · '+data.nextUnlock.xpNeeded+' XP to unlock.':'All current collection boards unlocked.'
    :'The Royal Ivory board is available to everyone.';
  $('board-collection-earning').textContent=data?'Complete an eligible private game to earn '+data.earning.xpPerMatch+
    ' cosmetic XP. At least '+data.earning.minPlies+' half-moves; one reward per opponent per UTC day, up to '+data.earning.dailyLimit+' daily. No Elo or coins.':
    'New board designs are earned by playing, not purchased.';
  $('board-collection-sign-in').hidden=signedIn;
  const focused=document.activeElement?.closest?.('[data-board-id]')?.dataset.boardId;
  grid.replaceChildren();
  for(const b of boards){
   const selected=b.id===active.id,allowed=signedIn&&!!data&&b.unlocked&&b.level<=data.level;
   const button=document.createElement('button'),preview=document.createElement('span'),level=document.createElement('span'),name=document.createElement('strong'),desc=document.createElement('span'),tag=document.createElement('span');
   button.type='button';button.className='collection-card subtle';button.dataset.boardId=b.id;
   button.setAttribute('aria-pressed',String(selected));button.disabled=busy||!allowed||selected;
   button.setAttribute('aria-label',b.name+', level '+b.level+', '+(selected?'equipped':allowed?'unlocked':'locked'));
   preview.className='board-preview';preview.setAttribute('aria-hidden','true');boardStyle(preview,b);
   level.className='collection-level';level.textContent='LEVEL '+b.level;
   name.textContent=b.name;desc.className='collection-description';desc.textContent=b.description;
   tag.className='collection-tag';tag.textContent=selected?'Equipped':allowed?'Equip board':'Unlock at level '+b.level;
   button.classList.toggle('collection-locked',!allowed&&!selected);
   button.append(preview,level,name,desc,tag);grid.append(button);
   button.addEventListener('click',()=>equip(b.id));
  }
  if(focused&&dialog.open){const next=[...grid.children].find(x=>x.dataset.boardId===focused&&!x.disabled);(next||$('board-collection-close')).focus({preventScroll:true});}
 }
 function reset(){data=null;busy=false;apply(DEFAULT_BOARD);paint();}
 async function refresh(){
  if(!signedIn){reset();return;}
  if(busy)return;
  const epoch=++generation;busy=true;status.textContent='Loading board collection…';paint();
  try{
   const result=validate(await request());
   if(epoch!==generation)return;
   data=result;apply(data.boards.find(b=>b.id===data.selectedId));status.textContent='';
  }catch(e){if(epoch===generation)status.textContent=e.message;}
  finally{if(epoch===generation){busy=false;paint();}}
 }
 async function equip(id){
  if(!signedIn||busy||!data?.boards.some(b=>b.id===id&&b.unlocked&&b.level<=data.level))return;
  const epoch=++generation;busy=true;status.textContent='Equipping board…';paint();
  try{
   const result=validate(await request('POST',id));
   if(epoch!==generation)return;
   data=result;apply(data.boards.find(b=>b.id===data.selectedId));status.textContent=active.name+' equipped.';
  }catch(e){if(epoch===generation)status.textContent=e.message;}
  finally{if(epoch===generation){busy=false;paint();}}
 }
 $('board-collection-open').addEventListener('click',()=>{dialog.showModal();refresh();});
 $('board-collection-sign-in').addEventListener('click',()=>{dialog.close();onAuth();});
 reset();
 return {refresh,setAccount(value){generation++;signedIn=!!value;status.textContent='';reset();if(signedIn)refresh();}};
}
