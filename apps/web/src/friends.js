import {apiFetch} from './api-client.js';
import {paintAvatar} from './avatars.js';
import {t} from './i18n.js';
const $=id=>document.getElementById(id);
const enabled=!['native-bundled','native-test','native-bridge-test'].includes(import.meta.env.MODE);
async function request(path,body){
 const r=await apiFetch(path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(!r.ok)throw Error('Friends unavailable');
 return r.json();
}
const titles={friend:'Friends',facebook:'Facebook friend',sent:'Request sent',received:'Friend request',none:''};
function badge(p){const e=document.createElement('span');e.className='facebook-friend-mark';e.textContent='f';e.title=t('Facebook friend');e.setAttribute('aria-label',t('Facebook friend'));e.hidden=!p.facebook;return e;}
export function setupFriends(){
 if(!enabled)return {setAccount(){},openPlayer(){}};
 const list=$('friends-dialog'),profile=$('other-player-dialog');
 let id=null,epoch=0,profileVersion=0,selected=null,items=[],notifications=[],loading=false,busy=false,error=false,seenNotification=null,loaded=false;
 function button(label,fn,secondary=false){const b=document.createElement('button');b.type='button';b.textContent=t(label);if(secondary)b.className='subtle';b.disabled=busy;b.addEventListener('click',fn);return b;}
 function action(p,what){return void change(p.id,what);}
 function actions(p,host){
  if(p.relation==='received')host.append(button('Accept',()=>action(p,'accept')),button('Decline',()=>action(p,'decline'),true));
  else if(p.relation==='sent')host.append(button('Cancel request',()=>action(p,'remove'),true));
  else if(p.relation==='friend')host.append(button('Remove friend',()=>{if(confirm(t('Remove this friend?')))action(p,'remove');},true));
  else host.append(button('Add friend',()=>action(p,'request')));
 }
 function paint(){
  const incoming=items.filter(p=>p.relation==='received').length;
  const unread=notifications[0]?.id&&notifications[0].id!==seenNotification;
  $('friends-count').textContent=incoming?' ('+incoming+')':unread?' •':'';
  $('friends-status').textContent=t(error?'Friends are unavailable. Try again.':loading&&!loaded?'Loading friends…':!items.length&&loaded?'No friends yet. Add a player after a match.':'');
  const host=$('friends-list');host.replaceChildren();
  for(const p of items){
   const li=document.createElement('li');li.className='friend-row';li.dataset.relation=p.relation;li.dataset.playerId=p.id;
   const open=button('',()=>void openPlayer(p.id),true);open.className='friend-identity';
   const avatar=document.createElement('span');avatar.className='account-avatar';paintAvatar(avatar,p.name,p.avatar);
   const copy=document.createElement('span');copy.className='friend-copy';const name=document.createElement('strong');name.dir='auto';name.textContent=p.name;
   const line=document.createElement('span');line.className='friend-name-line';line.append(name,badge(p));
   const state=document.createElement('small');state.textContent=t(titles[p.relation]||'');
   copy.append(line,state);open.append(avatar,copy);li.append(open);
   const buttons=document.createElement('div');buttons.className='friend-actions';
   if(p.relation==='received')actions(p,buttons);
   li.append(buttons);host.append(li);
  }
  if(selected&&profile.open){
   $('other-player-name').textContent=selected.name;
   paintAvatar($('other-player-avatar'),selected.name,selected.avatar);
   $('other-player-facebook').hidden=!selected.facebook;
   $('other-player-relation').textContent=t(titles[selected.relation]||'');
   const host=$('other-player-actions');host.replaceChildren();actions(selected,host);
  }
 }
 async function refresh(){
  if(!id||loading||busy)return;
  const current=epoch;loading=true;
  try{const result=await request('/me/friends');if(current!==epoch)return;items=result.players;notifications=result.notifications;loaded=true;error=false;if(list.open)seenNotification=notifications[0]?.id||null;}
  catch{if(current===epoch)error=true;}
  finally{if(current===epoch){loading=false;paint();}}
 }
 async function openPlayer(target){
  if(!id||target===id||!target)return;
  const current=epoch,version=++profileVersion;selected=null;
  $('other-player-name').textContent=t('Player profile');$('other-player-avatar').replaceChildren();$('other-player-facebook').hidden=true;$('other-player-relation').textContent='';$('other-player-actions').replaceChildren();$('other-player-status').textContent=t('Loading player…');
  if(!profile.open)profile.showModal();
  try{const p=await request('/players/'+encodeURIComponent(target)+'/profile');if(current!==epoch||version!==profileVersion||!profile.open)return;selected=p;$('other-player-status').textContent='';paint();}
  catch{if(current===epoch&&version===profileVersion)$('other-player-status').textContent=t('Player unavailable.');}
 }
 async function change(target,action){
  if(!id||busy)return;const current=epoch;busy=true;paint();
  try{const p=await request('/me/friends',{playerId:target,action});if(current!==epoch)return;if(selected?.id===target)selected=p;$('other-player-status').textContent='';error=false;}
  catch{if(current===epoch){error=true;$('other-player-status').textContent=t('Could not update friendship. Try again.');}}
  finally{if(current===epoch){busy=false;paint();void refresh();}}
 }
 $('friends-open').addEventListener('click',()=>{if(!id)return;seenNotification=notifications[0]?.id||null;list.showModal();paint();void refresh();});
 profile.addEventListener('close',()=>{profileVersion++;selected=null;});
 window.addEventListener('arena:language',paint);
 window.addEventListener('arena:friends-changed',()=>void refresh());
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});
 setInterval(()=>{if(id&&!document.hidden)void refresh();},15000);
 return {openPlayer,setAccount(account){
  const next=account?.signedIn?account.id:null;if(next===id)return;
  epoch++;profileVersion++;id=next;items=[];notifications=[];selected=null;seenNotification=null;loaded=false;loading=false;busy=false;error=false;
  if(profile.open)profile.close();if(list.open)list.close();$('friends-open').hidden=!id;paint();if(id)void refresh();
 }};
}
