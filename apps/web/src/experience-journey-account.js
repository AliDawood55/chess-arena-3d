// Account security UI uses the existing authenticated API. No credential
// is stored in browser storage, a URL query, or an application log.
import {t} from './i18n.js';
const $=id=>document.getElementById(id);
const tokenPattern=/^[a-f0-9]{64}$/;
const validPassword=value=>value.length>=12&&value.length<=256&&new TextEncoder().encode(value).length<=1024;
export function takeAccountLink(){
 const match=/^#(reset-password|verify-email)=([a-f0-9]{64})$/.exec(location.hash);
 if(!match)return null;
 // A link only prefills a proof. Never consume it automatically.
 history.replaceState(history.state,'',location.pathname+location.search);
 return {kind:match[1],token:match[2]};
}
function element(tag,id,className){
 const node=document.createElement(tag);if(id)node.id=id;if(className)node.className=className;return node;
}
function button(id,key,submit=false){
 const node=element('button',id,submit?'':'subtle');node.type=submit?'submit':'button';
 return {node,key};
}
export function createAccountSecurity({request,getUser,isAccountBusy,onChanged,onReset,onReturnToLogin,nativeMode=false}){
 let busy=false,resetMode='request',resetNotice='',changeNotice='',resetFinished=false,changeFinished=false,registering=false,accountBusy=false;
 const texts=[];
 function bind(node,key){texts.push({node,key});node.textContent=t(key);}
 function addButton(parent,id,key,submit=false){
  const b=button(id,key,submit);bind(b.node,key);parent.append(b.node);return b.node;
 }
 function field(parent,id,key,opts){
  const wrapper=element('div',null,'auth-field'),label=element('label'),input=element('input',id);
  label.htmlFor=id;bind(label,key);
  Object.assign(input,opts);input.name=id;input.dir='ltr';input.required=true;
  wrapper.append(label,input);parent.append(wrapper);return input;
 }
 function createDialog(id,key){
  const dialog=element('dialog',id,'auth-dialog experience-journey-account'),heading=element('h2',id+'-title');
  bind(heading,key);dialog.setAttribute('aria-labelledby',heading.id);
  const copy=element('p',id+'-description','muted'),status=element('p',id+'-status','muted');
  dialog.setAttribute('aria-describedby',copy.id);
  status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  dialog.append(heading,copy);document.body.append(dialog);
  return {dialog,copy,status};
 }
 const launchReset=button('account-forgot-password','Forgot password?').node;
 bind(launchReset,'Forgot password?');$('auth-switch').before(launchReset);
 const launchChange=button('account-change-password','Change password').node;
 bind(launchChange,'Change password');$('logout-all').before(launchChange);
 const reset=createDialog('account-reset-dialog','Recover your account');
 bind(reset.copy,'Recovery uses a private one-time token. In local testing, real email delivery may not be configured.');
 const requestForm=element('form','account-reset-request-form');
 const resetEmail=field(requestForm,'account-reset-email','Email for account recovery',{type:'email',autocomplete:'email',maxLength:254});
 const requestButton=addButton(requestForm,'account-reset-send','Request recovery token',true);
 const useToken=addButton(requestForm,'account-reset-use-token','I already have a token');
 const confirmForm=element('form','account-reset-confirm-form');
 const resetToken=field(confirmForm,'account-reset-token','Recovery token',{type:'password',autocomplete:'off',maxLength:64,pattern:'[a-f0-9]{64}',spellcheck:false});
 const resetPassword=field(confirmForm,'account-reset-password','New password',{type:'password',autocomplete:'new-password',minLength:12,maxLength:256});
 const resetRepeat=field(confirmForm,'account-reset-repeat','Confirm new password',{type:'password',autocomplete:'new-password',minLength:12,maxLength:256});
 const resetSubmit=addButton(confirmForm,'account-reset-confirm','Reset password',true);
 const backRequest=addButton(confirmForm,'account-reset-back','Request another token');
 reset.dialog.append(requestForm,confirmForm,reset.status);
 const resetClose=addButton(reset.dialog,'account-reset-close','Close');
 const change=createDialog('account-change-dialog','Change password');
 bind(change.copy,nativeMode?'Changing your password signs out all devices. Sign in again afterwards.':'Changing your password signs out your other sessions. This device receives a new session.');
 const changeForm=element('form','account-change-form');
 const oldPassword=field(changeForm,'account-current-password','Current password',{type:'password',autocomplete:'current-password',minLength:12,maxLength:256});
 const newPassword=field(changeForm,'account-new-password','New password',{type:'password',autocomplete:'new-password',minLength:12,maxLength:256});
 const repeatPassword=field(changeForm,'account-repeat-password','Confirm new password',{type:'password',autocomplete:'new-password',minLength:12,maxLength:256});
 const changeSubmit=addButton(changeForm,'account-change-submit','Change password',true);
 change.dialog.append(changeForm,change.status);
 const changeClose=addButton(change.dialog,'account-change-close','Close');
 const forms=[requestForm,confirmForm,changeForm];
 function clearReset(){requestForm.reset();confirmForm.reset();resetNotice='';resetMode='request';resetFinished=false;}
 function clearChange(){changeForm.reset();changeNotice='';changeFinished=false;}
 function paint(){
  launchReset.hidden=registering;launchReset.disabled=accountBusy||busy;launchChange.disabled=!getUser()||accountBusy||busy;
  requestForm.hidden=resetMode!=='request'||resetFinished;
  confirmForm.hidden=resetMode!=='confirm'||resetFinished;
  changeForm.hidden=changeFinished;
  reset.status.textContent=t(resetNotice);change.status.textContent=t(changeNotice);
  reset.dialog.setAttribute('aria-busy',String(busy&&reset.dialog.open));
  change.dialog.setAttribute('aria-busy',String(busy&&change.dialog.open));
  for(const form of forms){
   for(const input of form.querySelectorAll('input'))input.readOnly=busy;
   for(const node of form.querySelectorAll('button'))node.disabled=busy;
  }
  resetClose.disabled=changeClose.disabled=busy;
  requestButton.textContent=t(busy&&reset.dialog.open?'Working…':'Request recovery token');
  resetSubmit.textContent=t(busy&&reset.dialog.open?'Working…':'Reset password');
  changeSubmit.textContent=t(busy&&change.dialog.open?'Working…':'Change password');
  resetClose.textContent=t(resetFinished&&!getUser()?'Return to sign in':'Close');
 }
 function openReset(token=''){
  if(busy||isAccountBusy()||reset.dialog.open||change.dialog.open)return;
  clearReset();
  if(tokenPattern.test(token)){resetMode='confirm';resetToken.value=token;}
  else resetEmail.value=$('email').value;
  reset.dialog.showModal();paint();
  (resetMode==='confirm'?resetPassword:resetEmail).focus();
 }
 function openChange(){
  if(!getUser()||busy||isAccountBusy()||change.dialog.open||reset.dialog.open)return;
  clearChange();change.dialog.showModal();paint();oldPassword.focus();
 }
 launchReset.addEventListener('click',()=>openReset());
 launchChange.addEventListener('click',openChange);
 useToken.addEventListener('click',()=>{if(!busy){resetMode='confirm';resetNotice='';paint();resetToken.focus();}});
 backRequest.addEventListener('click',()=>{if(!busy){confirmForm.reset();resetMode='request';resetNotice='';paint();resetEmail.focus();}});
 resetClose.addEventListener('click',()=>{if(!busy)reset.dialog.close();});
 changeClose.addEventListener('click',()=>{if(!busy)change.dialog.close();});
 for(const dialog of [reset.dialog,change.dialog])dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
 reset.dialog.addEventListener('close',()=>{
  if(reset.dialog.open)return;
  const finished=resetFinished;clearReset();paint();
  if(finished||!getUser()&&!$('account-dialog').open)onReturnToLogin();
 });
 change.dialog.addEventListener('close',()=>{if(!change.dialog.open){const finished=changeFinished;clearChange();paint();if(nativeMode&&finished&&!getUser())onReturnToLogin();}});
 function failure(error,fallback){
  return error?.status===429?'Too many attempts. Try again later.':error?.status===503?'Account service temporarily unavailable. Please try again later.':fallback;
 }
 requestForm.addEventListener('submit',async event=>{
  event.preventDefault();if(busy||isAccountBusy()||resetFinished||resetMode!=='request')return;
  busy=true;resetNotice='Working…';paint();
  try{
   await request('/auth/password/reset/request','POST',{email:resetEmail.value});
   // Accepted never reveals whether the account or delivered token exists.
   resetMode='confirm';
   resetNotice='If recovery is available for that address, check your private mailbox for a token. Acceptance does not guarantee delivery.';
  }catch(error){
   resetNotice=error?.status===503?'Password recovery is unavailable. Email delivery may not be configured.':failure(error,'Could not request recovery. Check your email address or try again.');
  }finally{busy=false;paint();if(resetMode==='confirm')resetToken.focus();}
 });
 confirmForm.addEventListener('submit',async event=>{
  event.preventDefault();if(busy||isAccountBusy()||resetFinished||resetMode!=='confirm')return;
  const token=resetToken.value.trim(),password=resetPassword.value;
  if(!tokenPattern.test(token)){resetNotice='Enter a valid recovery token.';paint();resetToken.focus();return;}
  if(!validPassword(password)){resetNotice='Use at least 12 characters.';paint();resetPassword.focus();return;}
  if(password!==resetRepeat.value){resetNotice='New passwords do not match.';paint();resetRepeat.focus();return;}
  busy=true;resetNotice='Working…';paint();
  try{
   await request('/auth/password/reset/confirm','POST',{token,newPassword:password});
   resetFinished=true;resetNotice='Password reset. Sign in with your new password. Previous sessions were revoked.';
   await onReset();
  }catch(error){
   if(error?.status===400)resetNotice='Invalid or expired recovery token. Request another token if necessary.';
   else if(!error?.status||error.status>=500)resetNotice='The reset result could not be confirmed. Try signing in with your new password before repeating the reset.';
   else resetNotice=failure(error,'Password reset failed. Please try again.');
  }finally{resetPassword.value=resetRepeat.value='';if(resetFinished)confirmForm.reset();busy=false;paint();}
 });
 changeForm.addEventListener('submit',async event=>{
  event.preventDefault();if(busy||isAccountBusy()||changeFinished||!getUser())return;
  const current=getUser().id,old=oldPassword.value,next=newPassword.value;
  if(!validPassword(old)||!validPassword(next)){changeNotice='Use at least 12 characters.';paint();return;}
  if(next!==repeatPassword.value){changeNotice='New passwords do not match.';paint();repeatPassword.focus();return;}
  if(old===next){changeNotice='Choose a different new password';paint();newPassword.focus();return;}
  busy=true;changeNotice='Working…';paint();
  try{
   const profile=await request('/auth/password/change','POST',{currentPassword:old,newPassword:next});
   if(getUser()?.id===current)onChanged(profile);
   changeFinished=true;changeNotice=nativeMode?'Password changed. Sign in again with your new password.':'Password changed. Your other sessions were signed out.';
  }catch(error){
   if(error?.status===401)changeNotice='Current password is incorrect or your session expired. Sign in again if necessary.';
   else if(!error?.status||error.status>=500)changeNotice='The change result could not be confirmed. Try signing in with your new password before repeating the change.';
   else changeNotice=failure(error,'Could not change your password. Please try again.');
  }finally{changeForm.reset();busy=false;paint();}
 });
 window.addEventListener('arena:language',()=>{for(const {node,key} of texts)node.textContent=t(key);paint();});
 paint();
 return {openReset,isBusy:()=>busy,describe(next){registering=!!next.registering;accountBusy=!!next.accountBusy;paint();}};
}
