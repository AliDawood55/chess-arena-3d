import {t} from './i18n.js';

const $=id=>document.getElementById(id);
const names={google:'Google',facebook:'Facebook'};
const web=!['native-bundled','native-test','native-bridge-test'].includes(import.meta.env.MODE);
const known=['google','facebook'];
const hybrid=import.meta.env.MODE==='native-hybrid';
const native=['usb-preview','native-hybrid'].includes(import.meta.env.MODE)&&['https://127.0.0.1:8445','https://192.168.0.105:8446'].includes(location.origin);

export function createSocialUI({request,getUser,isBusy,setBusy,report}){
 let providers=null,failed=false,profile=null,version=0,loading=false;
 let message='';
 function setMessage(key){message=key;$('social-message').textContent=t(key);}
 function paint(){
  if(!web)return;
  $('social-auth').hidden=false;
  for(const p of known){
   const b=$('social-login-'+p);
   b.disabled=!providers?.[p]||isBusy();
   if(hybrid)b.hidden=!providers?.[p];
  }
  $('social-auth-status').textContent=t(failed?'Social sign-in is unavailable. Try again later.':providers&&!providers.google&&!providers.facebook?'Social sign-in is not configured.':'');
  const user=getUser(),section=$('social-profile');
  section.hidden=!user;
  if(!user)return;
  $('social-message').textContent=t(message);
  const ids=profile?.identities||[],list=$('social-identities');
  list.replaceChildren();
  for(const p of known){
   const identity=ids.find(i=>i.provider===p);
   const label=document.createElement('p');
   label.className='social-identity';
   const copy=document.createElement('span'),brand=document.createElement('strong'),state=document.createElement('small');
   brand.textContent=names[p];brand.dir='ltr';
   copy.append(brand);
   if(identity?.displayName){const name=document.createElement('small');name.dir='auto';name.textContent=identity.displayName;copy.append(name);}
   state.className='social-identity-status';state.dataset.connected=String(!!identity);state.textContent=t(identity?'Connected':providers?.[p]?'Not connected':'Not available');
   label.append(copy,state);
   const button=$('social-link-'+p);
   button.textContent=t(p==='facebook'&&identity?'Refresh Facebook friends':p==='google'?'Connect Google':'Connect Facebook');
   button.hidden=p==='google'&&!!identity;
   button.disabled=!providers?.[p]||loading||isBusy();
   $('social-delete-'+p).hidden=!identity;
   $('social-delete-'+p).disabled=native||!providers?.[p]||loading||isBusy();
   list.append(label);
  }
  $('social-deletion').hidden=!ids.length;
  const fb=ids.some(i=>i.provider==='facebook');
  $('social-friends-section').hidden=!fb;
  $('social-hide-friends').hidden=!fb||profile?.friendsStatus==='hidden';
  $('social-hide-friends').disabled=loading||isBusy();
  if(fb){
   $('social-friends-status').textContent=t(profile.friendsStatus==='hidden'?'Facebook friends are hidden.':profile.friendsStatus!=='ready'?'Reconnect Facebook to refresh your friends.':'');
  }
  $('social-email-note').hidden=!user.email.endsWith('@social.invalid');
  const change=$('account-change-password');
  if(change)change.hidden=profile?.hasPassword===false||user.email.endsWith('@social.invalid');
  $('social-password-note').hidden=true;
 }
 async function loadProviders(){
  if(!web)return;
  try{providers=native?(window.arenaNativeSocial?await request('/auth/social/native/providers'):{google:false,facebook:false}):hybrid?{google:false,facebook:false}:await request('/auth/social/providers');if(hybrid&&native&&window.arenaNativeFacebookConfigured!==true)providers={...providers,facebook:false};failed=false;}
  catch{providers=null;failed=true;}
  paint();
 }
 async function refresh(){
  if(!web||!getUser())return;
  const current=++version,user=getUser().id;
  loading=true;setMessage('Loading connected accounts.');paint();
  try{
   const data=await request('/me/social');
   if(current!==version||getUser()?.id!==user)return;
   profile=data;setMessage('');
  }catch{if(current===version&&getUser()?.id===user){profile=null;setMessage('Could not load connected accounts.');}}
  finally{if(current===version){loading=false;paint();}}
 }
 async function start(provider,mode){
  if(!web||!known.includes(provider)||!providers?.[provider]||isBusy()||loading)return;
  if(hybrid&&!native)return;
  if(native){
   if(!['login','link'].includes(mode)||!window.arenaNativeSocial)return;
   setBusy(true);
   window.arenaNativeSocial.onmessage=event=>{
    setBusy(false);
    if(event.data==='conflict'){(mode==='link'?setMessage:report)('Sign in to your existing Arena account and connect the provider from your profile.');return;}
    if(event.data!=='success')(mode==='link'?setMessage:report)(event.data==='cancelled'?'Social sign-in was cancelled.':'Social sign-in could not be completed. Try again.');
   };
   try{window.arenaNativeSocial.postMessage(mode==='link'?provider+':link':provider);}catch{setBusy(false);report('Social sign-in could not be completed. Try again.');}
   return;
  }
  if(mode==='delete'){
   if(!confirm(t('Permanently delete this Arena account? Your sessions and personal data will be removed. Active games will end and limited match records may be retained. You must confirm with your connected provider.')))return;
   if(prompt(t('Type DELETE to confirm account deletion.'))!=='DELETE')return;
  }
  setBusy(true);setMessage('');
  try{
   const body=mode==='delete'?{mode,confirm:'DELETE'}:{mode};
   const result=await request('/auth/social/'+provider+'/start','POST',body);
   const url=new URL(result.url);
   const valid=url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&
     (provider==='google'?url.hostname==='accounts.google.com'&&url.pathname==='/o/oauth2/v2/auth':url.hostname==='www.facebook.com'&&/^\/v\d{1,2}\.0\/dialog\/oauth$/.test(url.pathname));
   if(!valid)throw Error('Unexpected authorization endpoint');
   location.assign(url.href);
  }catch(error){
   const key=error?.status===409?'Sign in to your existing Arena account and connect the provider from your profile.':'Social sign-in could not be completed. Try again.';
   if(mode==='login')report(key);else setMessage(key);
   setBusy(false);
  }
 }
 if(web){
  for(const p of known){
   $('social-login-'+p).addEventListener('click',()=>void start(p,'login'));
   $('social-link-'+p).addEventListener('click',()=>void start(p,'link'));
   $('social-delete-'+p).addEventListener('click',()=>void start(p,'delete'));
  }
  $('social-hide-friends').addEventListener('click',async()=>{
   if(isBusy()||loading||!getUser())return;
   setBusy(true);
   try{await request('/me/social/hide-friends','POST',{});await refresh();window.dispatchEvent(new Event('arena:friends-changed'));}
   catch{setMessage('Social sign-in is unavailable. Try again later.');}
   finally{setBusy(false);}
  });
  window.addEventListener('arena:language',paint);
 }
 function reset(){
  version++;profile=null;loading=false;$('social-identities').replaceChildren();setMessage('');paint();
 }
 function takeResult(user){
  if(!web)return '';
  const url=new URL(location.href),status=url.searchParams.get('social');
  if(!status)return '';
  url.searchParams.delete('social');
  history.replaceState(history.state,'',url.pathname+url.search+url.hash);
  if(status==='success'&&user)return '';
  if(status==='linked'&&user)return 'Your sign-in provider is connected.';
  if(status==='photo-saved'&&user)return 'Facebook profile photo saved.';
  if(status==='photo-unavailable'&&user)return 'Facebook photo unavailable. Your current photo is unchanged.';
  if(status==='conflict')return 'Sign in to your existing Arena account and connect the provider from your profile.';
  if(status==='cancelled')return 'Social sign-in was cancelled.';
  if(status==='deleted')return 'The deletion flow has ended. Check your account status before attempting deletion again.';
  return 'Social sign-in could not be completed. Try again.';
 }
 return {loadProviders,refresh,paint,reset,takeResult};
}
