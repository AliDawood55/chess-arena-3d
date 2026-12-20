import { loadProgression, clearProgression } from './progression.js';
const $=id=>document.getElementById(id);
let mode='login',user=null,busy=false,epoch=0;
async function request(path,method='GET',body){
  const response=await fetch('/api/v1'+path,{method,credentials:'same-origin',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(response.status===204)return null;
  if(!response.headers.get('content-type')?.includes('application/json'))throw new Error('Account service unavailable. Local play is still available.');
  const data=await response.json();
  if(!response.ok){const error=new Error(response.status>=500?'Account service unavailable. Please try again later.':(typeof data.message==='string'?data.message:'Request failed.'));error.status=response.status;throw error;}
  return data;
}
function showAccount(profile,message){
  user=profile;
  clearProgression();
  $('account-name').textContent=user?user.username:'Guest player';
  $('account-state').classList.toggle('warning',!!message);
  $('account-state').textContent=message||(user?'Signed in · '+(user.emailVerified?'Email verified':'Unverified email'):'Local play is available without an account.');
  for(const id of ['sign-in','sign-up'])$(id).hidden=!!user;
  for(const id of ['profile','sign-out'])$(id).hidden=!user;
  window.dispatchEvent(new CustomEvent('arena:account',{detail:{signedIn:!!user,username:user?.username||null}}));
}
function error(message=''){$('auth-error').textContent=message;$('auth-error').hidden=!message;}
function setMode(next){
  mode=next;const registering=mode==='register';
  $('auth-heading').textContent=registering?'Join the Arena':'Welcome back';
  $('auth-description').textContent=registering?'Create a player account. Passwords must contain at least 12 characters.':'Sign in to your Arena account.';
  $('username-field').hidden=!registering;$('username').required=registering;
  $('password').autocomplete=registering?'new-password':'current-password';
  $('auth-submit').textContent=registering?'Create account':'Sign in';
  $('auth-switch').textContent=registering?'Already registered? Sign in':'Create an account';
  $('password').value='';error();
}
function open(next){
  if(busy||$('account-dialog').open)return;setMode(next);$('account-dialog').showModal();(mode==='register'?$('username'):$('email')).focus();
}
function setBusy(value){busy=value;for(const id of ['auth-submit','auth-switch','auth-close','sign-out','sign-in','sign-up'])$(id).disabled=value;}
window.addEventListener('arena:request-auth',e=>open(e.detail?.mode==='register'?'register':'login'));
$('sign-in').addEventListener('click',()=>open('login'));
$('sign-up').addEventListener('click',()=>open('register'));
$('auth-switch').addEventListener('click',()=>setMode(mode==='register'?'login':'register'));
$('auth-close').addEventListener('click',()=>$('account-dialog').close());
$('account-dialog').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
$('account-dialog').addEventListener('close',()=>{$('password').value='';error();});
$('account-form').addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;
  const body={email:$('email').value,password:$('password').value};
  if(mode==='register')body.username=$('username').value;
  const current=++epoch;setBusy(true);error();
  try{const profile=await request('/auth/'+mode,'POST',body);if(current===epoch){showAccount(profile);$('account-dialog').close();$('account-form').reset();}}
  catch(e){error(e.status?e.message:'Could not reach the account service. Please try again.');}
  finally{$('password').value='';setBusy(false);}
});
$('profile').addEventListener('click',()=>{
  if(!user)return;$('profile-username').textContent=user.username;$('profile-email').textContent=user.email;$('profile-verified').textContent=user.emailVerified?'Email verified':'Email not yet verified';$('profile-dialog').showModal();loadProgression();
});
$('sign-out').addEventListener('click',async()=>{
  if(busy)return;const current=++epoch;setBusy(true);
  try{await request('/auth/logout','POST');if(current===epoch)showAccount(null);}
  catch{if(current===epoch){$('account-state').classList.add('warning');$('account-state').textContent='Could not sign out. Please try again.';}}
  finally{setBusy(false);}
});
$('logout-all').addEventListener('click',async()=>{
  if(!user||busy||!confirm('Sign out of every session, including this device?'))return;
  const current=++epoch;
  setBusy(true);
  $('logout-error').textContent='';
  try{
    await request('/auth/logout-all','POST');
    if(current===epoch){$('profile-dialog').close();showAccount(null);}
  }catch{$('logout-error').textContent='Could not sign out on all devices. Please retry.';}
  finally{setBusy(false);}
});
const initial=epoch;
request('/me').then(profile=>{if(initial===epoch)showAccount(profile);}).catch(e=>{if(initial===epoch)showAccount(null,e.status===401?undefined:'Account service unavailable · local play still available.');});
