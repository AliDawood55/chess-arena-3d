import {t} from './i18n.js';

export function setupPwa(){
 const button=document.getElementById('pwa-install'),help=document.getElementById('pwa-help');
 if(!button||!help)return;
 // A future bundled Capacitor build must not install a web service worker.
 if(!['https:','http:'].includes(location.protocol)||window.Capacitor?.isNativePlatform?.())return;
 const standalone=matchMedia('(display-mode: standalone)'),coarse=matchMedia('(pointer:coarse)');
 let prompt=null,installed=false,showHelp=false,busy=false;
 const apple=()=>/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 function paint(){
  const running=installed||standalone.matches||navigator.standalone===true;
  button.hidden=running||!window.isSecureContext||(!prompt&&!coarse.matches&&!apple());
  button.disabled=busy;button.textContent=t('Install game');
  button.setAttribute('aria-expanded',String(showHelp&&!button.hidden));
  help.hidden=button.hidden||!showHelp;
  help.textContent=t(apple()?'In your browser, open Share, then Add to Home Screen.':'Open your browser menu and choose Install app or Add to Home Screen if available.');
 }
 window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();prompt=event;paint();});
 window.addEventListener('appinstalled',()=>{installed=true;prompt=null;showHelp=false;paint();});
 standalone.addEventListener('change',paint);coarse.addEventListener('change',paint);
 window.addEventListener('arena:language',paint);
 button.addEventListener('click',async()=>{
  if(busy)return;
  if(!prompt){showHelp=!showHelp;paint();return;}
  const current=prompt;prompt=null;busy=true;
  try{await current.prompt();await current.userChoice;}
  catch{showHelp=true;}
  finally{busy=false;paint();}
 });
 paint();
 if(import.meta.env.PROD&&window.isSecureContext&&'serviceWorker' in navigator){
  navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'}).catch(()=>console.warn('Royal Arena: service worker registration unavailable.'));
 }
}
