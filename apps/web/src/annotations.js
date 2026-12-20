import {Vector3} from 'three';
import {squarePosition} from './motion.js';

// Screen-space letters retain a legible size on small screens. No extra WebGL draws.
export function annotations(host){
  const layer=document.createElement('div');
  layer.className='annotations';
  layer.setAttribute('aria-hidden','true');
  host.append(layer);
  function mark(text){
    const node=document.createElement('span');
    node.textContent=text;
    layer.append(node);
    return node;
  }
  const labels=Array.from('abcdefgh12345678',mark);
  const dots=Array.from({length:28},()=>mark(''));
  const point=new Vector3();
  const cursor=mark('');
  cursor.className='cursor';
  cursor.hidden=true;
  let legal=[],dirty=true,focus=null;
  return {
    focus(square){focus=square;dirty=true;},
    invalidate(){dirty=true;},
    highlight(squares,occupied){
      legal=squares;
      dots.forEach((dot,i)=>{
        dot.hidden=!legal[i];
        dot.className=occupied.has(legal[i])?'capture-target':'target';
      });
      dirty=true;
    },
    draw(camera,visible,black){
      if(!dirty)return;
      dirty=false;
      const w=host.clientWidth,h=host.clientHeight;
      function place(node,x,z){
        point.set(x,.12,z).project(camera);
        node.style.left=(point.x+1)*w/2+'px';
        node.style.top=(1-point.y)*h/2+'px';
        node.hidden=point.z>1;
      }
      const sign=black?-1:1;
      labels.forEach((node,i)=>{
        if(!visible){node.hidden=true;return;}
        if(i<8)place(node,i-3.5,4.31*sign);
        else place(node,-4.18*sign,11.5-i);
      });
      if(focus)place(cursor,...squarePosition(focus));
      else cursor.hidden=true;
      legal.forEach((square,i)=>place(dots[i],...squarePosition(square)));
    }
  };
}
