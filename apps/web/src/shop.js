import {apiFetch,requestDeadline} from './api-client.js';
import {hybrid,serviceAvailable,probeService} from './hybrid-network.js';
import bundledCatalog from '../../../assets/blender/shop_catalog.json';
import {language,t} from './i18n.js';
import {shopWeb,validPack,packUrl} from './shop-packs.js';
const $=id=>document.getElementById(id);
const categories=['all','elemental','mythic','celestial','ancient','owned'];
const title={all:'All sets',elemental:'Elemental',mythic:'Mythic',celestial:'Celestial',ancient:'Ancient',owned:'My collection'};
function catalog(d){
 if(!d||!Array.isArray(d.packs)||d.packs.length!==20||!d.packs.every(validPack)||new Set(d.packs.map(p=>p.id)).size!==20||!Number.isSafeInteger(d.welcomeGems)||d.welcomeGems<0)throw Error('Invalid catalog');
 return d;
}
function inventory(d){
 catalog(d);if(!Array.isArray(d.owned)||!d.owned.every(id=>d.packs.some(p=>p.id===id))||new Set(d.owned).size!==d.owned.length||!Number.isSafeInteger(d.balance)||d.balance<0||(d.equipped!==null&&!d.owned.includes(d.equipped)))throw Error('Invalid inventory');
 return d;
}
async function request(path,body,signal){
 const res=await apiFetch(path,body===undefined?{signal}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(!res.ok){const e=Error('Shop request failed');e.status=res.status;throw e;}
 return res.json();
}
const name=p=>language==='ar'?p.nameAr:p.name;
const description=p=>language==='ar'?p.descriptionAr:p.description;
export function setupShop({onAuth,onEquip}){
 if(!shopWeb)return {setAccount(){},refresh(){},connectionChanged(){}};
 let account=null,generation=0,serial=0,busy=false,data=null,publicData=null,filter='all',pending=null,message='',refreshQueued=false;
 let guestLoad=null;
 const offline=()=>hybrid&&!serviceAvailable();
 const preferenceKey='arena.local-cosmetic-preview.v1';
 let localPreview=null;
 if(hybrid){publicData=catalog({packs:bundledCatalog,welcomeGems:120});try{localPreview=bundledCatalog.find(p=>p.id===localStorage.getItem(preferenceKey))||null;}catch{}}
 function setPreview(pack){localPreview=pack||null;try{if(localPreview)localStorage.setItem(preferenceKey,localPreview.id);else localStorage.removeItem(preferenceKey);}catch{}onEquip(localPreview);}
 const dialog=$('royal-shop'),grid=$('shop-grid'),tabs=$('shop-tabs'),confirmDialog=$('shop-confirm');
 function announce(key){message=key;$('shop-status').textContent=t(key);}
 function getEquipped(){return data?.packs.find(p=>p.id===data.equipped)||null;}
 function paint(){
  $('shop-status').textContent=t(message);
  const local=offline(),current=local?null:data;
  const packs=(current||publicData)?.packs||[];
  const own=new Set(current?.owned||[]);
  $('shop-balance').textContent=current?String(current.balance):'—';
  $('shop-lobby-balance').textContent=current?t('{0} gems',current.balance):t('20 original fantasy sets');
  const shown=local?localPreview:getEquipped();
  $('shop-lobby-equipped').textContent=shown?name(shown):t('Original collection board');
  $('shop-owned-count').textContent=local?t('Offline gallery'):t('{0} / 20 owned',own.size);
  $('shop-sign-in').hidden=!!account||local;
  $('shop-classic').disabled=busy||!(local?localPreview:data?.equipped);
  $('shop-classic').textContent=(local?localPreview:data?.equipped)?t('Restore original collection board'):t('Classic board active');
  for(const b of tabs.children){b.setAttribute('aria-pressed',String(b.dataset.filter===filter));b.disabled=busy;}
  const visible=packs.filter(p=>filter==='all'||filter==='owned'&&own.has(p.id)||p.category===filter);
  const focused=document.activeElement?.closest?.('[data-pack-id]')?.dataset.packId;
  grid.replaceChildren();
  for(const p of visible){
   const owned=own.has(p.id),equipped=local?localPreview?.id===p.id:current?.equipped===p.id;
   const article=document.createElement('article');article.className='shop-card';article.dataset.packId=p.id;
   const img=document.createElement('img');img.alt=name(p);img.loading='lazy';img.decoding='async';img.src=packUrl(p,'png');img.width=480;img.height=360;
   const copy=document.createElement('div');copy.className='shop-card-copy';
   const heading=document.createElement('h3');heading.textContent=name(p);
   const cat=document.createElement('span');cat.className='shop-category';cat.textContent=t(title[p.category]);
   const desc=document.createElement('p');desc.textContent=description(p);
   const palette=document.createElement('div');palette.className='shop-palette';palette.setAttribute('aria-hidden','true');
   for(const c of [p.light,p.dark,p.frame,p.accent]){const dot=document.createElement('span');dot.style.backgroundColor=c;palette.append(dot);}
   const action=document.createElement('button');action.type='button';action.dataset.shopAction=owned?'equip':'buy';
   action.textContent=equipped?t('Equipped'):owned?t('Equip set'):t('Buy · {0} gems',p.price);
   action.disabled=busy||equipped||!local&&(!!account&&!current||!!current&&!owned&&current.balance<p.price);
   if(local){action.dataset.shopAction='preview';action.textContent=t(equipped?'Local preview active':'Try in local play');}
   action.addEventListener('click',()=>{if(offline()){setPreview(p);announce('Local preview only. Purchases and online designs require a connection.');paint();return;}if(!account){dialog.close();onAuth();return;}if(owned)void mutate('equip',p.id);else confirmBuy(p);});
   const state=document.createElement('small');state.className='shop-card-state';state.textContent=equipped?t('Active design'):owned?t('Owned'):data&&data.balance<p.price?t('Not enough gems'):t('Board + 12 piece models');
   if(local)state.textContent=t('Local preview only');
   copy.append(cat,heading,desc,palette,action,state);article.append(img,copy);grid.append(article);
  }
  $('shop-empty').hidden=visible.length!==0;
  if(focused&&dialog.open){const next=[...grid.children].find(x=>x.dataset.packId===focused)?.querySelector('button');if(next&&!next.disabled)next.focus({preventScroll:true});}
 }
 for(const f of categories){
  const b=document.createElement('button');b.type='button';b.className='subtle';b.dataset.filter=f;b.textContent=t(title[f]);b.addEventListener('click',()=>{filter=f;paint();});tabs.append(b);
 }
 function apply(value){data=inventory(value);if(hybrid)setPreview(getEquipped());else onEquip(getEquipped());}
 async function loadCatalog(controller){
  try{
   const result=await request('/shop/catalog',undefined,requestDeadline(10000,controller.signal));
   if(controller.signal.aborted||!dialog.open)return;
   publicData=catalog(result);announce('');paint();
  }catch{
   if(!controller.signal.aborted&&dialog.open){announce('Shop is unavailable. Try again.');paint();}
  }finally{
   if(guestLoad?.controller===controller)guestLoad=null;
  }
 }
 async function refresh(){
  if(offline()){announce('Local preview only. Purchases and online designs require a connection.');paint();return;}
  // Lobby refreshes need equipped pieces for players, but no catalog for guests.
  if(!account){
   if(!dialog.open)return;
   if(!guestLoad){
    const controller=new AbortController();
    guestLoad={controller,promise:loadCatalog(controller)};
   }
   return guestLoad.promise;
  }
  if(busy){refreshQueued=true;return;}
  const epoch=generation,requestId=++serial;
  try{
   const result=await request('/me/shop');
   if(epoch!==generation||requestId!==serial)return;
   apply(result);announce('');paint();
  }catch{if(epoch===generation&&requestId===serial){announce('Shop is unavailable. Try again.');paint();}}
 }
 function confirmBuy(p){
  if(busy||!account||!data||data.owned.includes(p.id)||data.balance<p.price)return;
  pending={id:p.id,generation};
  $('shop-confirm-title').textContent=t('Purchase {0}?',name(p));
  $('shop-confirm-detail').textContent=t('Spend {0} gems. Remaining balance: {1}.',p.price,data.balance-p.price);
  confirmDialog.showModal();
 }
 $('shop-confirm-buy').addEventListener('click',()=>{
  const selected=pending;pending=null;confirmDialog.close();
  if(selected&&selected.generation===generation)void mutate('buy',selected.id);
 });
 confirmDialog.addEventListener('close',()=>{pending=null;});
 async function mutate(action,id){
  if(offline()||!account||busy||!data)return;
  const epoch=generation;++serial;busy=true;announce('Updating your collection…');paint();
  try{
   const result=inventory(await request('/me/shop/'+action,{packId:id}));
   if(epoch!==generation)return;
   apply(result);announce(action==='buy'?'Purchase complete. Equip your new set.':'Design updated.');
  }catch(e){
   if(epoch===generation){announce(e.status===403?'Purchase or selection is not available.':e.status===401?'Sign in again to manage your shop.':'Shop is unavailable. Try again.');refreshQueued=true;}
  }finally{if(epoch===generation){busy=false;paint();if(refreshQueued){refreshQueued=false;void refresh();}}}
 }
 function open(){filter='all';announce('');if(!dialog.open)dialog.showModal();paint();void refresh();}
 for(const el of document.querySelectorAll('[data-shop-open]')){el.hidden=false;el.addEventListener('click',open);}
 $('shop-lobby').hidden=false;
 $('shop-sign-in').addEventListener('click',()=>{dialog.close();onAuth();});
 $('shop-classic').addEventListener('click',()=>{if(offline()){setPreview(null);paint();}else void mutate('equip',null);});
 $('shop-refresh').addEventListener('click',async()=>{if(hybrid)await probeService();await refresh();});
 window.addEventListener('arena:language',()=>{for(const b of tabs.children)b.textContent=t(title[b.dataset.filter]);paint();});
 if(hybrid&&offline())onEquip(localPreview);
 paint();
 return {refresh,connectionChanged(){if(!hybrid)return;if(offline()){if(confirmDialog.open)confirmDialog.close();pending=null;filter='all';onEquip(localPreview);announce('Local preview only. Purchases and online designs require a connection.');paint();}else{onEquip(getEquipped());announce('');paint();void refresh();}},setAccount(value){
  const next=value?.signedIn?value.user?.id||value.id||'signed-in':null;
  if(next===account){if(account)void refresh();return;}
  guestLoad?.controller.abort();guestLoad=null;
  const previous=account;generation++;serial++;account=next;data=null;busy=false;refreshQueued=false;pending=null;
  if(hybrid&&previous&&previous!==next)setPreview(null);
  if(confirmDialog.open)confirmDialog.close();announce('');onEquip(offline()?localPreview:null);paint();
  if(account||dialog.open)void refresh();
 }};
}
