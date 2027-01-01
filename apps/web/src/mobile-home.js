import {hybrid,serviceAvailable,probeService} from './hybrid-network.js';
import {t} from './i18n.js';
const $=id=>document.getElementById(id);
let permissionRequest=null;
function requestLanPermission(){
 const bridge=window.arenaLanPermission;
 if(!bridge)return Promise.resolve(true);
 if(permissionRequest)return permissionRequest;
 permissionRequest=new Promise(resolve=>{
  const done=ok=>{clearTimeout(timer);bridge.onmessage=null;resolve(ok);};
  const timer=setTimeout(()=>done(false),90000);
  bridge.onmessage=e=>done(e.data==="granted");
  try{bridge.postMessage("request");}catch{done(false);}
 }).finally(()=>{permissionRequest=null;});
 return permissionRequest;
}
export async function requireService(){
 if(!hybrid||serviceAvailable())return true;
 const dialog=$('mobile-service-dialog');
 const allowed=await requestLanPermission();
 if(!allowed){$('mobile-service-description').textContent=t('Allow Nearby devices in Android settings to play on your local network.');if(!dialog.open)dialog.showModal();return false;}
 if(await probeService()||window.arenaLanPermission&&await probeService())return true;
 $('mobile-service-description').textContent=t('Connect to continue with this online feature.');
 if(!dialog.open)dialog.showModal();
 return false;
}
export function mobilePage(page='play'){
 if(!hybrid)return;
 if(!['play','games','gallery','more','settings','online'].includes(page))return;
 document.body.dataset.hybridHome=page;
 for(const b of $('mobile-nav').querySelectorAll('[data-mobile-page]')){
  if(b.dataset.mobilePage===page||b.dataset.mobilePage==='play'&&['settings','online'].includes(page))b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
 }
 window.scrollTo(0,0);
}
export function setupMobileHome(){
 if(!hybrid)return;
 $('mobile-nav').hidden=false;
 $('mobile-game-settings').hidden=false;
 $('mobile-page-back').hidden=false;
 $('hero-play').removeAttribute('data-jump');
 $('hero-play').addEventListener('click',()=>$('play-online').click());
 for(const b of document.querySelectorAll('[data-mobile-page]'))b.addEventListener('click',()=>mobilePage(b.dataset.mobilePage));
 $('mobile-page-back').addEventListener('click',()=>mobilePage('play'));
 const retry=$('mobile-service-retry'),dialog=$('mobile-service-dialog');
 retry.addEventListener('click',async()=>{retry.disabled=true;try{if(await requireService()&&dialog.open)dialog.close();}finally{retry.disabled=false;}});
 window.addEventListener('arena:service',e=>{if(e.detail.online&&dialog.open)dialog.close();});
 mobilePage();
}
