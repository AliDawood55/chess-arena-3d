import catalog from '../../../assets/blender/shop_catalog.json';
import {shopWeb,validPack} from './shop-packs.js';
import {language,t} from './i18n.js';
const packs=new Map(catalog.filter(validPack).map(p=>[p.id,p]));
export function sharedSkin(snapshot){
 if(!shopWeb||!snapshot||snapshot.state==='waiting')return null;
 const skin=snapshot.arenaSkin;
 if(!skin||!['w','b'].includes(skin.owner))return null;
 const pack=packs.get(skin.packId);
 return pack?{pack,owner:skin.owner}:null;
}
export function paintArenaSkin(snapshot,skin){
 const banner=document.getElementById('arena-skin-banner');
 const host=document.getElementById('match-screen');
 if(!skin||!snapshot){
  banner.hidden=true;
  delete host.dataset.arenaSkin;
  delete banner.dataset.owner;
  host.style.removeProperty('--arena-skin-accent');
  return;
 }
 host.dataset.arenaSkin=skin.pack.id;
 host.style.setProperty('--arena-skin-accent',skin.pack.accent);
 banner.dataset.owner=skin.owner;
 const owner=snapshot[skin.owner==='w'?'white':'black'];
 const name=language==='ar'?skin.pack.nameAr:skin.pack.name;
 const label=banner.querySelector('[data-skin-name]'),credit=banner.querySelector('[data-skin-owner]');
 const ownerLabel=t('Arena of {0}',typeof owner==='string'?owner:t(skin.owner==='w'?'White':'Black'));
 if(label.textContent!==name)label.textContent=name;
 if(credit.textContent!==ownerLabel)credit.textContent=ownerLabel;
 banner.hidden=false;
}
