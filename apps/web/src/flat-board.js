import {language,t,pieceLabel,isolate} from './i18n.js';
import {preferences} from './preferences.js';
import {planTransitions,boardKey,checkedKing} from './motion.js';
import {cue} from './audio.js';
import {boardStyle,DEFAULT_BOARD} from './board-themes.js';
import {paintPack2d} from './shop-packs.js';
import {capturedPieces,markCaptured} from './captured-pieces.js';

const files='abcdefgh',names={p:'pawn',n:'knight',b:'bishop',r:'rook',q:'queen',k:'king'};
const symbols={p:'♟',n:'♞',b:'♝',r:'♜',q:'♛',k:'♚'};
const clamp=n=>Math.max(0,Math.min(7,n));
// This intentionally uses native buttons and immediate updates, without WebGL.
export function createFlatBoard(host,onSquare){
 const grid=host.querySelector('#flat-grid'),cells=new Map();
 let black=false,cursor='e2',last=null,captureKey='';
 function paintCaptured(){
  const inventory=capturedPieces(last?.history||[]),key=language+inventory.w.join('')+'|'+inventory.b.join('');
  if(key===captureKey)return;captureKey=key;markCaptured(host,inventory);
  for(const color of ['b','w']){
   const tray=host.querySelector('[data-captured-color='+color+']');
   tray.replaceChildren();
   const label=document.createElement('span');label.className='flat-capture-label';label.textContent=t(color==='w'?'White':'Black')+' · '+inventory[color].length;tray.append(label);
   const rack=document.createElement('div');rack.className='flat-capture-pieces';
   for(const type of inventory[color]){const glyph=document.createElement('span');glyph.className='flat-capture-glyph';glyph.textContent=symbols[type];glyph.setAttribute('aria-label',pieceLabel(color,names[type]));rack.append(glyph);}
   tray.append(rack);
  }
 }
 function markCursor(focus=false){
  for(const [square,{button}] of cells)button.tabIndex=square===cursor?0:-1;
  if(focus)cells.get(cursor)?.button.focus({preventScroll:true});
 }
 function paint(){
  const map=new Map(last?.board.flat().filter(Boolean).map(p=>[p.square,p])||[]);
  const recent=last?.history.at(-1);
  const checked=checkedKing(last?.board,recent);
  for(const [square,{button,glyph,coordinate}] of cells){
   const p=map.get(square),selected=last?.selected===square,legal=!!last?.legal.includes(square);
   glyph.textContent=p?symbols[p.type]:'';
   glyph.dataset.color=p?.color||'';
   button.classList.toggle('flat-legal',legal);
   button.classList.toggle('flat-capture',legal&&!!p);
   button.classList.toggle('flat-selected',selected);
   button.classList.toggle('flat-check',square===checked);
   button.classList.toggle('flat-last',!!recent&&(square===recent.from||square===recent.to));
   button.setAttribute('aria-pressed',String(selected));
   button.setAttribute('aria-label',[isolate(square),pieceLabel(p?.color,names[p?.type]),square===checked&&t(recent.san.endsWith('#')?'Checkmate':'Check'),selected&&t('selected'),legal&&t('legal destination')].filter(Boolean).join(language==='ar'?'، ':', '));
   coordinate.hidden=!preferences.coordinates;
  }
  markCursor();paintCaptured();
 }
 function build(){
  const focused=grid.contains(document.activeElement);grid.replaceChildren();cells.clear();
  const order=black?[1,2,3,4,5,6,7,8]:[8,7,6,5,4,3,2,1];
  const columns=black?[...files].reverse():[...files];
  for(const rank of order){
   const row=document.createElement('div');row.className='flat-row';row.setAttribute('role','row');
   for(const file of columns){
    const square=file+rank,cell=document.createElement('div'),button=document.createElement('button');
    const glyph=document.createElement('span'),coordinate=document.createElement('span');
    cell.className='flat-cell';cell.setAttribute('role','gridcell');
    button.type='button';button.dataset.square=square;
    button.className='flat-square '+((files.indexOf(file)+rank)%2===0?'flat-light':'flat-dark');
    glyph.className='flat-glyph';glyph.setAttribute('aria-hidden','true');
    coordinate.className='flat-coordinate';coordinate.setAttribute('aria-hidden','true');
    if(file===columns[0])coordinate.textContent=rank;
    if(rank===order[7]){
     const letter=document.createElement('span');
     letter.className='flat-file';letter.textContent=file;coordinate.append(letter);
    }
    button.append(glyph,coordinate);cell.append(button);row.append(cell);cells.set(square,{button,glyph,coordinate});
    button.addEventListener('focus',()=>{cursor=square;markCursor();});
    button.addEventListener('click',()=>{cursor=square;markCursor();onSquare(square);});
   }
   grid.append(row);
  }
  paint();if(focused)markCursor(true);
 }
 grid.addEventListener('keydown',event=>{
  const step=black?-1:1;
  const delta={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,step],ArrowDown:[0,-step]}[event.key];
  if(delta){
   event.preventDefault();
   cursor=files[clamp(files.indexOf(cursor[0])+delta[0])]+(clamp(Number(cursor[1])-1+delta[1])+1);
   markCursor(true);
  }else if(event.key==='Escape'&&last?.selected){event.preventDefault();onSquare(last.selected);}
 });
 build();host.dataset.orientation='w';host.dataset.motion='idle';boardStyle(host,DEFAULT_BOARD);
 return {
  point(square){
   const r=cells.get(square).button.getBoundingClientRect();
   return {x:r.left+r.width/2,y:r.top+r.height/2};
  },
  update(position,selected,legal,history=[],review=false){
   const prior=last;last={board:position,selected,legal,history};
   if(!review&&prior&&boardKey(prior.board)!==boardKey(position)){
    const steps=planTransitions(prior.board,position,prior.history,history);
    if(steps?.length===1)cue(steps[0].sound);
   }
   paint();
  },
  orient(side){const next=side==='b';if(next===black)return;black=next;cursor=black?'e7':'e2';host.dataset.orientation=side;build();},
  configure(name){if(name==='coordinates')paint();},
  setTheme(board){boardStyle(host,board?.unlocked?board:DEFAULT_BOARD);},
  setShopPack(pack){paintPack2d(host,pack);},
  resetCamera(){cursor=black?'e7':'e2';markCursor();},
  resetMotion(){last=null;paintCaptured();},
  isAnimating:()=>false
 };
}
