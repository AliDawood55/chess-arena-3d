import {apiFetch,nativeTransportSelected} from './api-client.js';
import {t,errorKey} from './i18n.js';
import { loadProgression, clearProgression } from './progression.js';
import {paintAvatar,prepareAvatar} from './avatars.js';
import {createAccountSecurity,takeAccountLink} from './experience-journey-account.js';
import {nativeLinkInbox} from './verified-links.js';
import {createSocialUI} from './social-ui.js';
let accountLink=takeAccountLink();
let pendingVerification=accountLink?.kind==='verify-email'?accountLink.token:null;
if(pendingVerification)accountLink=null;
let security,social;
const $=id=>document.getElementById(id);
let mode='login',user=null,busy=false,epoch=0,avatarBusy=false,verifyBusy=false;
async function request(path,method='GET',body){
  const response=await apiFetch(path,{method,timeoutMs:15000,headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(response.status===204)return null;
  if(!response.headers.get('content-type')?.includes('application/json')){
    const error=new Error('Account service unavailable. Local play is still available.');
    error.status=response.ok?undefined:response.status;throw error;
  }
  const data=await response.json();
  if(!response.ok){const error=new Error(response.status>=500?'Account service unavailable. Please try again later.':(typeof data.message==='string'?data.message:'Request failed.'));error.status=response.status;throw error;}
  return data;
}
let accountMessage;
function describeAccount(){
  const message=accountMessage;
  $('account-name').textContent=user?user.username:t('Guest player');
  $('account-state').classList.toggle('warning',!!message);
  $('account-state').textContent=t(message)||(user?t('Signed in · ')+t(user.emailVerified?'Email verified':'Unverified email'):t('Local play is available without an account.'));
  if(user)$('profile-verified').textContent=t(user.emailVerified?'Email verified':'Email not yet verified');
  paintAvatar($('profile-avatar'),user?.username,user?.avatar);
  $('avatar-remove').disabled=avatarBusy||!user?.avatar;
  $('avatar-file').disabled=avatarBusy||!user;
  $('verify-email-section').hidden=!user||user.emailVerified||user.email.endsWith('@social.invalid');
  $('verify-request').disabled=verifyBusy||!user;
  $('verify-confirm').disabled=verifyBusy||!user;
  security?.describe({registering:mode==='register',accountBusy:busy||avatarBusy||verifyBusy});
  social?.paint();
}
window.addEventListener('arena:language',()=>{
  describeAccount();
  if($('profile-dialog').open)loadProgression();
});
function showAccount(profile,message){
  // Guest-to-account sign-in may be the explicit continuation of a link.
  // An existing account leaving or changing identity must discard links.
  if(user&&user.id!==profile?.id){
    nativeLinkInbox.clear();pendingVerification=null;accountLink=null;
  }
  user=profile;
  social?.reset();
  avatarMessage();verifyMessage();$('verify-token').value='';
  clearProgression();
  accountMessage=message;
  describeAccount();
  for(const id of ['sign-in','sign-up'])$(id).hidden=!!user;
  for(const id of ['profile','sign-out'])$(id).hidden=!user;
  publishAccount();
}
function publishAccount(){
  window.dispatchEvent(new CustomEvent('arena:account',{detail:{signedIn:!!user,id:user?.id||null,username:user?.username||null,avatar:user?.avatar||null,emailVerified:!!user?.emailVerified}}));
}
let avatarStatus='';
function avatarMessage(key=''){avatarStatus=key;$('avatar-message').textContent=t(key);}
window.addEventListener('arena:language',()=>avatarMessage(avatarStatus));
async function changeAvatar(file){
  if(!user||avatarBusy||busy||security?.isBusy())return;
  const id=user.id,version=epoch;
  avatarBusy=true;describeAccount();avatarMessage('Saving profile photo…');
  try{
    const photo=file?await prepareAvatar(file):null;
    if(version!==epoch||user?.id!==id)return;
    const profile=await request('/me/avatar','POST',{avatar:photo});
    if(version!==epoch||user?.id!==id)return;
    user=profile;describeAccount();publishAccount();avatarMessage('Profile photo saved.');
  }catch(e){
    if(version===epoch&&user?.id===id)avatarMessage(e?.status?'Could not save the profile photo. Try again.':'Choose a valid JPEG, PNG or WebP image under 8 MB.');
  }finally{avatarBusy=false;$('avatar-file').value='';describeAccount();}
}
$('avatar-file').addEventListener('change',()=>{const file=$('avatar-file').files?.[0];if(file)void changeAvatar(file);});
$('avatar-remove').addEventListener('click',()=>void changeAvatar(null));
let verifyStatus='';
function verifyMessage(key=''){verifyStatus=key;$('verify-message').textContent=t(key);}
window.addEventListener('arena:language',()=>verifyMessage(verifyStatus));
async function verifyEmail(confirm){
 if(!user||verifyBusy||busy||security?.isBusy()||user.emailVerified)return;
 const id=user.id,version=epoch,token=$('verify-token').value.trim();
 if(confirm&&!/^[a-f0-9]{64}$/.test(token)){verifyMessage('Enter a valid verification token.');return;}
 verifyBusy=true;describeAccount();verifyMessage('Working…');
 try{
  const result=await request(confirm?'/auth/email/confirm':'/auth/email/request','POST',confirm?{token}:{});
  if(version!==epoch||user?.id!==id)return;
  if(confirm){user=result;$('verify-token').value='';describeAccount();publishAccount();loadProgression();verifyMessage('Email verified');}
  else verifyMessage('Verification requested. Check the configured mailbox.');
 }catch(e){if(version===epoch&&user?.id===id)verifyMessage(e.status===503?'Verification delivery is not configured.':confirm?'Verification failed. Check your token.':'Could not request verification.');}
 finally{verifyBusy=false;describeAccount();}
}
$('verify-request').addEventListener('click',()=>void verifyEmail(false));
$('verify-confirm').addEventListener('click',()=>void verifyEmail(true));
$('profile-dialog').addEventListener('close',()=>{$('verify-token').value='';});
let formError='';
function error(message=''){formError=message;$('auth-error').textContent=t(formError);$('auth-error').hidden=!formError;}
const validation={
  username:'Use 3–24 English letters, numbers or underscores.',
  email:'Enter a valid email address.',
  password:'Use at least 12 characters.'
};
for(const [id,key] of Object.entries(validation)){
  const input=$(id);
  input.addEventListener('invalid',()=>input.setCustomValidity(t(key)));
  input.addEventListener('input',()=>{input.setCustomValidity('');if(!busy&&formError)error();});
}
function describeForm(){
  const registering=mode==='register';
  $('auth-heading').textContent=registering?t('Join the Arena'):t('Welcome back');
  $('auth-description').textContent=registering?t('Create a player account. Passwords must contain at least 12 characters.'):t('Sign in to your Arena account.');
  $('username-field').hidden=!registering;$('username').required=registering;
  $('password').autocomplete=registering?'new-password':'current-password';
  $('auth-submit').textContent=t(busy?(registering?'Creating account…':'Signing in…'):(registering?'Create account':'Sign in'));
  $('auth-switch').textContent=registering?t('Already registered? Sign in'):t('Create an account');
  security?.describe({registering,accountBusy:busy||avatarBusy||verifyBusy});
  social?.paint();
}
function setMode(next){
  for(const id of Object.keys(validation))$(id).setCustomValidity('');
  mode=next;describeForm();$('password').value='';error();
}
window.addEventListener('arena:language',()=>{
  describeForm();error(formError);
  for(const [id,key] of Object.entries(validation))if($(id).validity.customError)$(id).setCustomValidity(t(key));
});
function open(next){
  if(busy||security?.isBusy()||$('account-dialog').open)return;setMode(next);$('account-dialog').showModal();void social?.loadProviders();(mode==='register'?$('username'):$('email')).focus();
}
function setBusy(value){
  busy=value;
  $('account-form').setAttribute('aria-busy',String(value));
  for(const id of ['auth-submit','auth-switch','auth-close','sign-out','sign-in','sign-up'])$(id).disabled=value;
  for(const id of Object.keys(validation))$(id).readOnly=value;
  describeForm();
}
window.addEventListener('arena:request-auth',e=>open(e.detail?.mode==='register'?'register':'login'));
$('sign-in').addEventListener('click',()=>open('login'));
$('sign-up').addEventListener('click',()=>open('register'));
$('auth-switch').addEventListener('click',()=>{setMode(mode==='register'?'login':'register');$(mode==='register'?'username':'email').focus();});
$('auth-close').addEventListener('click',()=>$('account-dialog').close());
$('account-dialog').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
$('account-dialog').addEventListener('close',()=>{if(!$('account-dialog').open){$('password').value='';error();if(!user)pendingVerification=null;}});
$('account-form').addEventListener('submit',async event=>{
  event.preventDefault();if(busy||security?.isBusy())return;
  const body={email:$('email').value,password:$('password').value};
  if(mode==='register')body.username=$('username').value;
  const current=++epoch;setBusy(true);error();
  try{const profile=await request('/auth/'+mode,'POST',body);if(current===epoch){showAccount(profile);$('account-dialog').close();$('account-form').reset();if(pendingVerification)queueMicrotask(()=>$('profile').click());}}
  catch(e){error(e.status===429?'Too many attempts. Try again later.':e.status?errorKey(e):'Could not reach the account service. Please try again.');}
  finally{$('password').value='';setBusy(false);}
});
$('profile').addEventListener('click',()=>{
  if(!user||security?.isBusy())return;$('profile-username').textContent=user.username;$('profile-email').textContent=user.email.endsWith('@social.invalid')?t('No connected email'):user.email;if(!$('profile-dialog').open)$('profile-dialog').showModal();loadProgression();void social?.loadProviders();void social?.refresh();
  if(pendingVerification){if(!user.emailVerified){$('verify-token').value=pendingVerification;$('verify-token').focus();}pendingVerification=null;}
});
$('sign-out').addEventListener('click',async()=>{
  if(busy||security?.isBusy())return;const current=++epoch;setBusy(true);
  try{await request('/auth/logout','POST');if(current===epoch)showAccount(null);}
  catch{if(current===epoch){accountMessage='Could not sign out. Please try again.';describeAccount();}}
  finally{setBusy(false);}
});
$('logout-all').addEventListener('click',async()=>{
  if(!user||busy||security?.isBusy()||!confirm(t('Sign out of every session, including this device?')))return;
  const current=++epoch;
  setBusy(true);
  $('logout-error').textContent='';
  try{
    await request('/auth/logout-all','POST');
    if(current===epoch){$('profile-dialog').close();showAccount(null);}
  }catch{$('logout-error').textContent=t('Could not sign out on all devices. Please retry.');}
  finally{setBusy(false);}
});
security=createAccountSecurity({
 request,getUser:()=>user,isAccountBusy:()=>busy||avatarBusy||verifyBusy,nativeMode:nativeTransportSelected,
 onChanged(profile){epoch++;showAccount(profile);if(profile)loadProgression();else $('profile-dialog').close();},
 async onReset(){
  if(!user)return;
  const current=++epoch;
  try{const profile=await request('/me');if(current===epoch)showAccount(profile);}
  catch(e){if(current===epoch&&e.status===401){$('profile-dialog').close();showAccount(null);}}
 },
 onReturnToLogin(){if(!user&&!$('account-dialog').open)open('login');}
});
// Native verified account links may arrive while the app is running.
 // Show a non-destructive dashboard notice; no raw URL, auto-confirm,
 // auto-reset or new API call is triggered by delivery.
if(nativeTransportSelected){
 const notice=document.createElement('section'),copy=document.createElement('p'),openLink=document.createElement('button'),dismiss=document.createElement('button');
 notice.id='native-account-link';notice.className='invite-notice';notice.hidden=true;
 copy.setAttribute('role','status');openLink.type=dismiss.type='button';openLink.id='native-account-link-open';dismiss.id='native-account-link-dismiss';dismiss.className='subtle';
 notice.append(copy,openLink,dismiss);$('invite-notice').after(notice);
 function paintLink(){
  const kind=nativeLinkInbox.kind();notice.hidden=!['verify-email','reset-password'].includes(kind);
  copy.textContent=t(kind==='verify-email'?'You received a private email verification link.':'You received a private password recovery link.');
  openLink.textContent=t('Open account link');dismiss.textContent=t('Dismiss link');
 }
 nativeLinkInbox.subscribe(paintLink);window.addEventListener('arena:language',paintLink);
 dismiss.addEventListener('click',()=>{
  const kind=nativeLinkInbox.kind();if(kind==='verify-email'||kind==='reset-password')nativeLinkInbox.take(kind);
 });
 openLink.addEventListener('click',()=>{
  if(busy||avatarBusy||verifyBusy||security.isBusy()||document.querySelector('dialog[open]'))return;
  const kind=nativeLinkInbox.kind();
  if(kind==='verify-email'&&user?.emailVerified){
   copy.textContent=t('Sign in to the account that requested verification, or dismiss this link.');return;
  }
  if(kind!=='reset-password'&&kind!=='verify-email')return;
  const link=nativeLinkInbox.take(kind);if(!link)return;
  if(kind==='reset-password'){security.openReset(link.token);return;}
  pendingVerification=link.token;
  if(user)$('profile').click();else open('login');
 });
}
social=createSocialUI({request,getUser:()=>user,isBusy:()=>busy||avatarBusy||verifyBusy||security?.isBusy(),setBusy,report:error});
const initial=epoch;
request('/me').then(profile=>{if(initial===epoch)showAccount(profile);}).catch(e=>{if(initial===epoch)showAccount(null,e.status===401?undefined:'Account service unavailable · local play still available.');}).finally(()=>{
 const link=accountLink;accountLink=null;
 if(initial!==epoch){pendingVerification=null;return;}
 const socialNotice=social.takeResult(user);
 if(socialNotice){accountMessage=socialNotice;describeAccount();}
 if(link?.kind==='reset-password')security.openReset(link.token);
 else if(pendingVerification){if(user)$('profile').click();else open('login');}
});
