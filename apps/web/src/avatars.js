import {apiFetch} from './api-client.js';
const validPhoto=/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
export function paintAvatar(element,name,photo,fallback='?'){
 if(!element)return;
 const safe=typeof photo==='string'&&photo.length<=11000&&validPhoto.test(photo)?photo:null;
 const initial=String(name||fallback).slice(0,1).toUpperCase();
 if(element.dataset.initial===initial&&element.dataset.photo===(safe||'')&&element.classList.contains('arena-avatar'))return;
 element.classList.add('arena-avatar');
 element.dataset.initial=initial;element.dataset.photo=safe||'';
 element.replaceChildren();
 if(safe){
  const image=document.createElement('img');image.alt='';image.decoding='async';
  image.addEventListener('error',()=>{if(image.parentNode===element)image.remove();},{once:true});
  image.src=safe;element.append(image);
 }
}
export function clearAvatar(element,fallback){
 if(!element)return;
 element.classList.remove('arena-avatar');delete element.dataset.initial;delete element.dataset.photo;
 if(element.textContent!==fallback||element.children.length)element.textContent=fallback;
}
export function paintSeat(element,text,name,photo){
 if(!name){if(element.textContent!==text||element.children.length)element.textContent=text;return;}
 let wrap=element.querySelector('.seat-identity');
 if(!wrap){
  wrap=document.createElement('span');wrap.className='seat-identity';
  const avatar=document.createElement('span');avatar.className='seat-avatar';avatar.setAttribute('aria-hidden','true');
  const label=document.createElement('span');label.className='seat-name';
  wrap.append(avatar,label);element.replaceChildren(wrap);
 }
 paintAvatar(wrap.firstElementChild,name,photo);
 if(wrap.lastElementChild.textContent!==text)wrap.lastElementChild.textContent=text;
}
export async function prepareAvatar(file){
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||!file.size||file.size>8*1024*1024)throw Error('Invalid image');
 const bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
 try{
  if(!bitmap.width||!bitmap.height||bitmap.width>8192||bitmap.height>8192||bitmap.width*bitmap.height>40000000)throw Error('Invalid image dimensions');
  const canvas=document.createElement('canvas');canvas.width=canvas.height=96;
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('Canvas unavailable');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,96,96);
  const size=Math.min(bitmap.width,bitmap.height);
  ctx.drawImage(bitmap,(bitmap.width-size)/2,(bitmap.height-size)/2,size,size,0,0,96,96);
  for(const quality of [.82,.65,.48,.32,.18]){
   const encoded=canvas.toDataURL('image/jpeg',quality);
   if(encoded.length<=10900&&validPhoto.test(encoded))return encoded;
  }
  throw Error('Image too large');
 }finally{bitmap.close();}
}
export function createPlayerCards(changed){
 let key='',cards=null,epoch=0,retryAt=0,loading=false;
 function sync(game){
  const next=game?game.id+'|'+game.white+'|'+(game.black||''):'';
  if(next!==key){key=next;cards=null;epoch++;retryAt=0;loading=false;}
  if(!game||cards||loading||performance.now()<retryAt)return;
  const current=epoch;loading=true;
  apiFetch('/games/'+encodeURIComponent(game.id)+'/players',{headers:{Accept:'application/json'},timeoutMs:8000})
   .then(async r=>{if(!r.ok||!r.headers.get('content-type')?.includes('application/json'))throw Error('Unavailable');return r.json();})
   .then(data=>{if(current!==epoch)return;cards=data;loading=false;changed();})
   .catch(()=>{if(current===epoch){loading=false;retryAt=performance.now()+10000;}});
 }
 return {sync,card(side){return cards?.[side]||null;},photo(side,name){const card=cards?.[side];return card?.username===name?card.avatar:null;}};
}
