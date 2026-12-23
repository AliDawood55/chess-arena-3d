import {validBoard} from './board-themes.js';
const hex=/^#[0-9a-f]{6}$/i;
export const shopWeb=!['native-bundled','native-test','native-bridge-test'].includes(import.meta.env?.MODE);
export function validPack(p){
 return !!p&&typeof p.id==='string'&&/^[a-z0-9-]{1,40}$/.test(p.id)&&typeof p.name==='string'&&typeof p.nameAr==='string'&&
 typeof p.description==='string'&&typeof p.descriptionAr==='string'&&['elemental','mythic','celestial','ancient'].includes(p.category)&&
 Number.isSafeInteger(p.price)&&p.price>0&&p.price<=10000&&[p.light,p.dark,p.frame,p.white,p.black,p.accent].every(c=>typeof c==='string'&&hex.test(c))&&
 validBoard(packBoard(p));
}
export function packBoard(p){return {id:'shop-'+p.id,level:1,name:p.name,description:p.description,light:p.light,dark:p.dark,frame:p.frame,finish:p.finish,roughness:p.roughness,unlocked:true};}
export function packUrl(p,extension){
 if(!validPack(p)||!['glb','png'].includes(extension))throw Error('Invalid shop pack');
 return import.meta.env.BASE_URL+'models/shop/'+p.id+'.'+extension;
}
export function paintPack2d(host,p){
 if(p&&validPack(p)){
  host.dataset.shopPack=p.id;
  host.style.setProperty('--shop-piece-light',p.white);
  host.style.setProperty('--shop-piece-dark',p.black);
 }else{
  delete host.dataset.shopPack;host.style.removeProperty('--shop-piece-light');host.style.removeProperty('--shop-piece-dark');
 }
}
