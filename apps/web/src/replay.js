import './replay.css';
import {timeline,analyse} from './analysis.js';
import {ENGINE_AVAILABLE} from './wasm-engine.js';
import {t,isolate} from './i18n.js';

function node(parent,tag,id,text){
  const el=document.createElement(tag);
  if(id)el.id=id;
  if(text)el.textContent=text;
  parent.append(el);
  return el;
}

// Project the same legal suggestion through the active renderer, even on orbit.
function suggestionArrow(host){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.id='suggestion-arrow';
  svg.setAttribute('aria-hidden','true');
  svg.append(path);host.append(svg);
  return {
    draw(board,move){
      if(!move){path.removeAttribute('d');return;}
      const a=board.point(move.from),b=board.point(move.to);
      const angle=Math.atan2(b.y-a.y,b.x-a.x);
      const length=Math.hypot(b.x-a.x,b.y-a.y);
      const w=Math.min(length*.18,14);
      path.setAttribute('transform','translate('+a.x+' '+a.y+') rotate('+angle*180/Math.PI+')');
      const base=length-2*w;
      path.setAttribute('d',`M0 ${-w/3} H${base} V${-w} L${length} 0 ${base} ${w} V${w/3} H0 Z`);
    },
    remove:()=>svg.remove()
  };
}

export function startReplay({game,host,result,exit,download}){
  const record=timeline(game),total=record.moves.length;
  let ply=total,position=record.at(ply),board,interval,search,answer,failed=false;
  const arrow=suggestionArrow(host);
  const panel=node(host,'aside','replay');
  const heading=node(panel,'header');
  const title=node(heading,'strong','replay-title');
  panel.setAttribute('aria-labelledby',title.id);
  function button(parent,id,label,action){
    const control=node(parent,'button',id,label);
    control.type='button';control.onclick=action;
    return control;
  }
  const save=button(heading,'replay-save','PGN',download);
  const close=button(heading,'replay-close','×',exit);
  const status=node(panel,'div','replay-ply');
  status.setAttribute('role','status');
  const controls=node(panel,'div','replay-nav');
  controls.dir='ltr';
  const first=button(controls,'replay-first','|‹',()=>seek(0));
  const prev=button(controls,'replay-prev','‹',()=>seek(ply-1));
  const play=button(controls,'replay-play','▶',toggle);
  const next=button(controls,'replay-next','›',()=>seek(ply+1));
  const last=button(controls,'replay-last','›|',()=>seek(total));
  const list=node(panel,'div','replay-moves');
  list.dir='ltr';
  const entries=record.moves.map((move,index)=>{
    const number=move.before.split(' ')[5];
    return button(list,null,number+(move.color==='w'?'. ':'… ')+move.san,()=>seek(index+1));
  });
  const engine=node(panel,'section','replay-engine');
  engine.setAttribute('aria-label',ENGINE_AVAILABLE?'Stockfish 19 Lite':t('Advanced analysis'));
  const run=button(engine,'analyse',null,request);
  const meter=node(engine,'div','evaluation-bar');
  meter.setAttribute('aria-hidden','true');meter.dir='ltr';
  const fill=node(meter,'div');
  const report=node(engine,'div','engine-report');
  report.setAttribute('role','status');
  const line=node(engine,'div','engine-line');
  line.dir='ltr';
  const redraw=()=>arrow.draw(board,answer?.best);
  const observer=new ResizeObserver(redraw);
  observer.observe(host);
  function paint(){
    title.textContent=t('Game review');
    for(const [el,key] of [[save,'Download PGN'],[close,'Exit review'],[first,'First position'],[prev,'Previous move'],[play,interval?'Pause':'Autoplay'],[next,'Next move'],[last,'Last position']]){
      el.title=t(key);el.setAttribute('aria-label',el.title);
    }
    play.textContent=interval?'Ⅱ':'▶';
    prev.disabled=first.disabled=ply===0;
    next.disabled=last.disabled=ply===total;
    play.disabled=!total;
    status.textContent=t('Ply {0} of {1}',ply,total)+' · '+(ply===total?t(result):t(position.game.turn()==='w'?'White to move':'Black to move'));
    list.setAttribute('aria-label',t('Game moves'));
    controls.setAttribute('aria-label',t('Game review'));
    controls.setAttribute('role','group');
    run.textContent=search?t('Searching…'):t('Analyse position');
    run.disabled=!ENGINE_AVAILABLE||position.game.isGameOver();
    run.hidden=!ENGINE_AVAILABLE;
    engine.setAttribute('aria-label',ENGINE_AVAILABLE?'Stockfish 19 Lite':t('Advanced analysis'));
    meter.hidden=!answer||answer.kind==='suggestion';
    line.textContent='';line.removeAttribute('aria-label');
    report.textContent=!ENGINE_AVAILABLE?t('Advanced analysis is unavailable in this build.'):failed?t('Engine unavailable. Try again.'):run.disabled?t('Game over. Select an earlier move.'):'Stockfish 19 Lite';
    if(answer?.kind==='suggestion'){
      report.textContent=t('Suggested move')+' '+isolate(answer.best.san)+' · '+t('Depth')+' '+answer.depth;
      line.textContent=t('The search ended before the score settled.');
      line.dir='auto';
    }else if(answer){
      line.dir='ltr';
      const {kind,value,depth,best,variation}=answer;
      const score=kind==='mate'?t('Mate in {0}',Math.abs(value))+' · '+t(value>0?'White':'Black'):
        isolate((value>0?'+':'')+(value/100).toFixed(2));
      fill.style.width=(kind==='mate'?(value>0?100:0):50+50*Math.tanh(value/450))+'%';
      const evaluation=kind==='mate'?score:t('White evaluation')+' '+score;
      report.textContent=evaluation+' · '+t('Depth')+' '+depth+' · '+t('Best')+' '+isolate(best.san);
      line.textContent='PV · '+variation.join(' ');
      line.setAttribute('aria-label',t('Engine variation')+' '+isolate(line.textContent));
    }
    redraw();
  }
  function stop(){
    clearInterval(interval);interval=null;
    search?.abort();search=null;answer=null;failed=false;
  }
  function seek(index,automatic=false){
    if(index<0||index>total)return;
    if(!automatic||index===total)stop();
    entries[ply-1]?.removeAttribute('aria-current');
    ply=index;position=record.at(ply);
    const current=entries[ply-1];
    current?.setAttribute('aria-current','step');
    if(current)current.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    else list.scrollLeft=list.scrollTop=0;
    board.update(position.game.board(),null,[],position.history,true);
    paint();
  }
  function toggle(){
    if(interval){stop();paint();return;}
    stop();
    if(ply===total)seek(0);
    interval=setInterval(()=>{
      if(document.querySelector('dialog[open]')){stop();paint();return;}
      seek(ply+1,true);
    },1400);
    paint();
  }
  async function request(){
    if(!ENGINE_AVAILABLE)return;
    stop();
    const controller=search=new AbortController();
    paint();
    try{
      const value=await analyse(record,ply,controller.signal);
      if(search===controller)answer=value;
    }catch{
      if(search===controller)failed=true;
    }finally{
      if(search===controller){search=null;paint();}
    }
  }
  function keyboard(event){
    if(event.altKey||event.ctrlKey||event.metaKey||document.querySelector('dialog[open]'))return;
    const actions={ArrowLeft:prev,ArrowRight:next,Home:first,End:last,Escape:close};
    const target=actions[event.key];
    if(target instanceof HTMLButtonElement){
      event.preventDefault();event.stopPropagation();target.click();
    }
  }
  document.addEventListener('keydown',keyboard,true);
  host.classList.add('reviewing');
  entries.at(-1)?.setAttribute('aria-current','step');
  list.scrollTop=list.scrollHeight;list.scrollLeft=list.scrollWidth;
  return {
    show(renderer){
      if(renderer!==board){
        board?.onProjection?.(null);
        board=renderer;
        board.onProjection?.(redraw);
      }
      board.update(position.game.board(),null,[],position.history,true);
      paint();
    },
    dispose(){
      stop();observer.disconnect();board?.onProjection?.(null);
      document.removeEventListener('keydown',keyboard,true);
      host.classList.remove('reviewing');panel.remove();arrow.remove();
    }
  };
}
