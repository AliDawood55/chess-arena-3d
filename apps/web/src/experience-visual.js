// The presentation never changes the chess position, queue or account state.
const byId=id=>document.getElementById(id);
export function setupNavigation(){
  for(const button of document.querySelectorAll('.arena-links [data-jump],.quick-play [data-jump]')){
    button.addEventListener('click',()=>{
      const destination=byId(button.dataset.jump);
      destination.focus({preventScroll:true});
      destination.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    });
  }
}

export function setPresentation(layout){
  byId('match-screen').dataset.presentation=layout;
}

let previous=[];
export function paintHistory(history){
  // Selection, camera and connection updates mustn't reset a reader's scroll.
  if(history.length===previous.length&&history.every((move,i)=>move.san===previous[i]))return;
  const notation=history.map(move=>move.san);
  for(const id of ['moves','sheet-moves']){
    const list=byId(id);
    const rows=Math.ceil(notation.length/2);
    while(list.children.length>rows)list.lastChild.remove();
    for(let i=0;i<notation.length;i+=2){
      if(previous[i]===notation[i]&&previous[i+1]===notation[i+1])continue;
      const row=list.children[i/2]||list.appendChild(document.createElement('li'));
      row.textContent=notation[i]+'   '+(notation[i+1]||'');
    }
    list.scrollTop=list.scrollHeight;
    list.scrollLeft=rows?list.scrollWidth:0;
  }
  byId('count').textContent=byId('sheet-count').textContent=String(notation.length);
  previous=notation;
}
