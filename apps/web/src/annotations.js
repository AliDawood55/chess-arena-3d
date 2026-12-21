import {Vector3,Group,CanvasTexture,Mesh,MeshBasicMaterial,PlaneGeometry,SRGBColorSpace} from 'three';
import {squarePosition} from './motion.js';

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
    draw(camera){
      if(!dirty)return;
      dirty=false;
      const w=host.clientWidth,h=host.clientHeight;
      function place(node,x,z){
        point.set(x,.12,z).project(camera);
        node.style.left=(point.x+1)*w/2+'px';
        node.style.top=(1-point.y)*h/2+'px';
        node.hidden=point.z>1;
      }
      if(focus)place(cursor,...squarePosition(focus));
      else cursor.hidden=true;
      legal.forEach((square,i)=>place(dots[i],...squarePosition(square)));
    }
  };
}

// Two narrow decal strips on the upper brass lip rotate with the player's seat.
export function inscriptions(){
 const group=new Group();
 let reversed;
 const strips=[false,true].map(vertical=>{
   const canvas=document.createElement('canvas');
   canvas.width=vertical?64:2048;
   canvas.height=vertical?2048:64;
   const map=new CanvasTexture(canvas);
   map.colorSpace=SRGBColorSpace;
   map.anisotropy=4;
   const strip=new Mesh(new PlaneGeometry(canvas.width/256,canvas.height/256),
     new MeshBasicMaterial({map,transparent:true,depthWrite:false,toneMapped:false}));
   strip.rotation.x=-Math.PI/2;
   strip.position.set(vertical?-4.177:0,.019,vertical?0:4.177);
   group.add(strip);
   return {map,vertical};
 });
 return {group,update(visible,black){
   group.visible=visible;
   if(reversed===black)return;
   reversed=black;
   group.rotation.y=black?Math.PI:0;
   for(const {map,vertical} of strips){
     const ctx=map.image.getContext('2d');
     ctx.clearRect(0,0,map.image.width,map.image.height);
     ctx.font='bold 62px Georgia';
     ctx.textAlign='center';ctx.textBaseline='middle';
     const chars=vertical?'87654321':'abcdefgh';
     for(let i=0;i<8;i++){
       const x=vertical?32:128+256*i,y=vertical?128+256*i:32;
       const letter=chars[black?7-i:i];
       ctx.strokeStyle='#f5d599';ctx.lineWidth=5;
       ctx.strokeText(letter,x,y+1);
       ctx.fillStyle='#342110';ctx.fillText(letter,x,y);
     }
     map.needsUpdate=true;
   }
 }};
}
