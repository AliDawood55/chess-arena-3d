import {hybrid,serviceAvailable} from './hybrid-network.js';
import {apiFetch,gameEventsSupported,openGameEvents,nativeTransportSelected} from './api-client.js';
import {t,errorKey,isolate} from './i18n.js';
import {estimateClock} from './match-clock.js';
import {paintAvatar} from './avatars.js';
import {createMatchNavigation,nativeLinkInbox} from './verified-links.js';
const $=id=>document.getElementById(id);
const validId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validToken=/^[a-f0-9]{64}$/;
async function request(path,method='GET',data,version){
  const response=await apiFetch(path,{method,timeoutMs:10000,headers:{Accept:'application/json',...(version!=null?{'X-Game-Version':String(version)}:{}),...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
  if(!response.headers.get('content-type')?.includes('application/json')){
    const error=new Error('Game service unavailable');error.status=response.ok?undefined:response.status;throw error;
  }
  const payload=await response.json();
  if(!response.ok){const e=new Error(response.status===401?'Sign in or create an account to play with friends.':response.status>=500?'Game service unavailable. Try again.':typeof payload.message==='string'?payload.message:'Request failed');e.status=response.status;throw e;}
  return payload;
}
const errorText=e=>errorKey(e,'Connection failed. Try again.');
export function createFriendMatch({isFriend,render,resetBoard,applySnapshot,onRoomReady=()=>{},getPhoto=()=>null}){
  let pollingFailures=0,state=null,roomId=null,invite=null,share=null,busy=false,generation=0,timer=null,message='',blocked=false,polling=false;
  let clockReceivedAt=0,invitationPreview=null,previewLoading=false,blockedReason='';
  let stream=null,streamReady=false,streamRetryAt=0,handshake=null,refreshPending=false,pageSuspended=false;
  let nativeSuspended=false,nativeOffline=false,nativeLifecycleEpoch=0;
  const navigation=createMatchNavigation({native:nativeTransportSelected,location,history});
  const readLink=()=>navigation.read();
  const suspended=()=>pageSuspended||nativeSuspended;
  const offline=()=>hybrid?!serviceAvailable():navigator.onLine===false||nativeOffline;
  function clearTimer(){clearTimeout(timer);timer=null;}
  function stopStream(){
    clearTimeout(handshake);handshake=null;
    const previous=stream;stream=null;streamReady=false;
    previous?.close();$('friend-controls').dataset.transport='polling';
  }
  function resetStream(){stopStream();streamRetryAt=0;refreshPending=false;delete $('friend-controls').dataset.eventVersion;}
  function wake(){refreshPending=true;if(!busy&&!polling)schedule();}
  function ensureStream(){
    if(stream||!state||state.state==='finished'||suspended()||offline()||!gameEventsSupported()||performance.now()<streamRetryAt)return;
    const id=roomId,epoch=generation;
    const backoff=()=>{streamRetryAt=performance.now()+10000+Math.random()*2000;};
    let source;
    try{source=openGameEvents(id);}catch{backoff();return;}
    stream=source;
    const current=()=>source===stream&&generation===epoch&&id===roomId&&isFriend()&&!blocked&&!suspended();
    const lost=()=>{if(!current())return;stopStream();backoff();wake();};
    handshake=setTimeout(lost,8000);
    source.addEventListener('ready',()=>{
      if(!current())return;
      clearTimeout(handshake);handshake=null;streamReady=true;
      $('friend-controls').dataset.transport='events';wake();
    });
    source.addEventListener('changed',event=>{
      if(!current()||!streamReady)return;
      try{
        const {version}=JSON.parse(event.data);
        if(!Number.isInteger(version)||version<0||version>2147483647)return;
        if(import.meta.env.DEV)$('friend-controls').dataset.eventVersion=String(version);
        if(!state||version>state.version)wake();
      }catch{/* Hints are optional; periodic snapshots remain authoritative. */}
    });
    source.onerror=lost;
  }
  function setSnapshot(next){
    if(state&&state.id===next.id&&next.version<=state.version){
      if(next.version===state.version){
        if('opponentPresent' in next)state.opponentPresent=next.opponentPresent;
        if('clock' in next){state.clock=next.clock;clockReceivedAt=performance.now();}
      }
      return;
    }
    const first=state?.id!==next.id;
    if(first)resetStream();
    applySnapshot(next);state=next;roomId=next.id;clockReceivedAt=performance.now();
    if(next.state!=='waiting')share=null;
    if(first)onRoomReady(next.id);
  }
  function openRoom(next,link=null){
    // Preserve the invitation and previous room until the snapshot has been
    // validated and applied. A failed local update must not consume the link.
    setSnapshot(next);share=state?.state==='waiting'?link:null;invite=null;
    roomId=state.id;navigation.resume(state.id);message='';blocked=false;blockedReason='';pollingFailures=0;
  }
  function schedule(){
    clearTimer();
    if(!isFriend()||!roomId||blocked||state?.state==='finished'||suspended()||offline()){stopStream();return;}
    if(busy||polling)return;
    ensureStream();
    // Notifications accelerate updates; periodic snapshots still refresh
    // presence, detect lost events and finalize server-authoritative flags.
    let delay=streamReady&&!pollingFailures?6000:Math.min(15000,1500*2**pollingFailures);
    delay+=Math.floor(Math.random()*350);
    if(!pollingFailures){
      const clock=estimateClock(state?.clock,performance.now()-clockReceivedAt);
      if(clock?.running)delay=Math.min(delay,Math.max(300,(clock.running==='w'?clock.whiteMs:clock.blackMs)+50));
    }
    timer=setTimeout(sync,refreshPending?0:delay);
  }
  async function sync(){
    if(!isFriend()||!roomId||busy||polling||blocked||suspended()||offline())return;
    const id=roomId,epoch=generation,lifecycle=nativeLifecycleEpoch;refreshPending=false;polling=true;
    try{
      const next=await request('/games/'+encodeURIComponent(id),'GET',undefined,state?.version);
      if(epoch===generation&&id===roomId&&!busy&&isFriend()&&lifecycle===nativeLifecycleEpoch&&(!nativeTransportSelected||!suspended()&&!offline())){
        const changed=!next.unchanged||state?.opponentPresent!==next.opponentPresent||pollingFailures>0;
        pollingFailures=0;
        setSnapshot(next);
        if(message.startsWith('Connection')||message.startsWith('You are offline.'))message='';
        if(changed)render();
      }
    }catch(e){
      if(epoch===generation&&id===roomId&&isFriend()&&lifecycle===nativeLifecycleEpoch){
        pollingFailures=Math.min(4,pollingFailures+1);
        blocked=e.status===401||e.status===404;
        blockedReason=e.status===404?'Match unavailable. Open your recent games.':blocked?'Sign in again':'';
        message=blocked?blockedReason:'Connection interrupted. Retrying…';render();
      }
    }finally{polling=false;if(epoch===generation)schedule();else if(isFriend())schedule();}
  }
  async function action(fn){
    if(busy||!isFriend())return;
    if(offline()||suspended()){message='You are offline. Reconnect before playing a move or pressing the clock.';render();return;}
    const epoch=generation,lifecycle=nativeLifecycleEpoch;busy=true;clearTimer();message='';render();
    try{
      const result=await fn();
      if(epoch===generation&&isFriend()&&lifecycle===nativeLifecycleEpoch&&(!nativeTransportSelected||!suspended()&&!offline()))result?.();
      else if(epoch===generation&&isFriend()&&roomId){pollingFailures=Math.max(1,pollingFailures);refreshPending=true;}
    }
    catch(e){if(epoch===generation&&isFriend()&&lifecycle===nativeLifecycleEpoch){
      message=errorText(e);
      if(e.status===401){blocked=true;blockedReason='Sign in again';}
      else if(roomId&&state?.state!=='finished'&&(e.status===undefined||e.status>=500||e.message==='Game version changed; refresh and try again')){
        // A lost response may mean a mutation committed. Never replay it
        // blindly or accept another move before a fresh saved snapshot.
        pollingFailures=Math.max(1,pollingFailures);refreshPending=true;
        message='Connection interrupted. Checking the saved match before another action.';
      }
    }}
    finally{if(epoch===generation&&isFriend()){busy=false;render();schedule();}}
  }
  if(hybrid)window.addEventListener('arena:service',event=>{
    if(!event.detail.online){clearTimer();stopStream();if(isFriend()&&roomId&&state?.state!=='finished')pollingFailures=Math.max(1,pollingFailures);}
    else{streamRetryAt=0;if(isFriend()&&roomId)wake();}
    if(isFriend())render();
  });
  window.addEventListener('online',()=>{
    if(hybrid)return;    streamRetryAt=0;
    // The browser's online event alone does not confirm game recovery.
    if(isFriend()&&roomId){render();wake();}
  });
  window.addEventListener('offline',()=>{
    if(hybrid)return;    if(isFriend()&&roomId&&state?.state!=='finished')pollingFailures=Math.max(1,pollingFailures);
    clearTimer();stopStream();if(isFriend())render();
  });
  window.addEventListener('pagehide',()=>{pageSuspended=true;clearTimer();stopStream();});
  window.addEventListener('pageshow',()=>{if(pageSuspended){pageSuspended=false;streamRetryAt=0;wake();}});
  if(nativeTransportSelected){
    window.addEventListener('arena:visibility',event=>{
      if(typeof event.detail?.active!=='boolean')return;
      const next=!event.detail.active;if(next===nativeSuspended)return;
      nativeSuspended=next;nativeLifecycleEpoch++;
      if(nativeSuspended){clearTimer();stopStream();if(isFriend())pollingFailures=Math.max(1,pollingFailures);}
      else{streamRetryAt=0;if(roomId&&isFriend())wake();}
      if(isFriend())render();
    });
    window.addEventListener('arena:network',event=>{
      if(typeof event.detail?.online!=='boolean')return;
      const next=!event.detail.online;if(next===nativeOffline)return;
      nativeOffline=next;nativeLifecycleEpoch++;
      if(nativeOffline){clearTimer();stopStream();if(isFriend())pollingFailures=Math.max(1,pollingFailures);}
      else{streamRetryAt=0;if(roomId&&isFriend())wake();}
      if(isFriend())render();
    });
  }
  async function loadInvitationPreview(){
    if(!invite||previewLoading||!isFriend())return;
    const token=invite,epoch=generation;previewLoading=true;
    try{
      const card=await request('/invitations/preview','POST',{token});
      if(epoch===generation&&invite===token&&isFriend()){invitationPreview=card;render();}
    }catch{/* The explicit redemption route remains authoritative. */}
    finally{if(epoch===generation)previewLoading=false;}
  }
  function enter(){
    pollingFailures=0;
    generation++;clearTimer();resetStream();state=null;share=null;busy=false;blocked=false;blockedReason='';message='';invitationPreview=null;previewLoading=false;resetBoard();
    const link=readLink();
    // An explicit resumed game takes precedence over a newly queued link.
    invite=link.invite||(!link.game&&nativeTransportSelected?nativeLinkInbox.take('invite')?.token:null)||null;roomId=link.game;
    if(invite)message='You received a private invitation. Sign in, then accept it.';
    render();if(roomId)sync();else if(invite)void loadInvitationPreview();
  }
  function leave(){
    generation++;clearTimer();resetStream();state=null;roomId=null;invite=null;share=null;busy=false;blocked=false;blockedReason='';message='';invitationPreview=null;previewLoading=false;
    navigation.clear();
  }
  $('create-match').addEventListener('click',()=>action(async()=>{
    const timeControl=$('friend-time-control').value;
    const result=await request('/games','POST',{timeControl,clockMode:timeControl==='untimed'?'automatic':$('friend-clock-mode').value});
    // Bundled localhost is not a verified public invitation domain.
    if(nativeTransportSelected)return ()=>openRoom(result.game,null);
    const url=new URL(location.pathname,location.origin);url.hash='invite='+result.invitation.token;
    return ()=>openRoom(result.game,url.toString());
  }));
  $('friend-time-control').addEventListener('change',render);
  $('join-match').addEventListener('click',()=>{
    if(!invite)return;
    const token=invite,epoch=generation;
    action(async()=>{
      let next;
      try{next=await request('/invitations/redeem','POST',{token});}
      catch(error){
        // Redemption is already idempotent for the same authenticated player
        // and token. A response can be lost after the database has committed.
        // Do not retry authorization, invalid/used invitations or rate limits.
        if(nativeTransportSelected||error.status!==undefined&&error.status<500)throw error;
        if(epoch!==generation||invite!==token||!isFriend())return;
        message='Connection interrupted. Retrying invitation…';render();
        await new Promise(resolve=>setTimeout(resolve,250));
        if(epoch!==generation||invite!==token||!isFriend())return;
        next=await request('/invitations/redeem','POST',{token});
      }
      return ()=>openRoom(next);
    });
  });
  $('copy-link').addEventListener('click',async()=>{
    if(!share)return;
    try{await navigator.clipboard.writeText(share);message='Invitation copied.';}
    catch{$('invite-link').select();message='Select and copy the invitation link manually.';}
    render();
  });
  let recent=[];
  function describeMatches(){
    const menu=$('recent-matches'),value=menu.value;
    menu.replaceChildren(new Option(t('Select a previous match'),''));
    for(const g of recent){
      const players=t('{0} vs {1}',isolate(g.white),g.black?isolate(g.black):t('Waiting'));
      const control=g.timeControl&&g.timeControl!=='untimed'?' · '+isolate(g.timeControl):'';
      menu.add(new Option(players+' · '+t(g.state)+control,g.id));
    }
    menu.value=value;
  }
  window.addEventListener('arena:language',describeMatches);
  $('load-matches').addEventListener('click',()=>action(async()=>{
    const games=await request('/games');return ()=>{
      recent=games;describeMatches();
      message=games.length?'Choose a match to resume.':'No friend matches yet.';
    };
  }));
  $('recent-matches').addEventListener('change',()=>{
    const id=$('recent-matches').value;if(!id)return;
    action(async()=>{const next=await request('/games/'+encodeURIComponent(id));return ()=>openRoom(next);});
  });
  $('resign-match').addEventListener('click',()=>{
    if(!state||state.state==='finished'||busy||blocked||pollingFailures||offline()||suspended())return;
    const label=state.state==='waiting'?'Cancel this private invitation?':'Resign this match?';
    if(!confirm(t(label)))return;
    const current=state;
    action(async()=>{const next=await request('/games/'+current.id+'/resign','POST',{expectedVersion:current.version});return ()=>setSnapshot(next);});
  });
  if(nativeTransportSelected){
    const notice=$('invite-notice'),dismiss=document.createElement('button');
    dismiss.type='button';dismiss.id='native-invite-dismiss';dismiss.className='subtle';dismiss.textContent=t('Dismiss invitation');
    dismiss.addEventListener('click',()=>nativeLinkInbox.take('invite'));
    notice.append(dismiss);
    nativeLinkInbox.subscribe(kind=>{
      dismiss.hidden=kind!=='invite';
      notice.hidden=kind!=='invite'&&!readLink().invite&&!readLink().game;
    });
    window.addEventListener('arena:language',()=>{dismiss.textContent=t('Dismiss invitation');});
  }
  window.addEventListener('arena:account',e=>{
    if(!isFriend())return;
    if(e.detail.signedIn){blocked=false;blockedReason='';message=invite?'Invitation ready. Accept to join.':'';render();if(roomId)sync();else if(invite)void loadInvitationPreview();}
    else{recent=[];describeMatches();generation++;clearTimer();resetStream();busy=false;blocked=true;blockedReason='Sign in again';state=null;share=null;resetBoard();message='Sign in to create, join or resume a friend match.';render();}
  });
  return {
    prepareResume:id=>navigation.resume(id),
    hasLink:()=>!!(readLink().invite||readLink().game||nativeTransportSelected&&nativeLinkInbox.kind()==='invite'),
    snapshot:()=>state,clock:()=>estimateClock(state?.clock,performance.now()-clockReceivedAt),connection:()=>blocked?blockedReason||'Sign in again':pollingFailures?'Reconnecting…':'',enter,leave,
    canMove:turn=>!!(isFriend()&&state?.state==='active'&&state.myColor===turn&&!state.awaitingClockPress&&!busy&&!blocked&&!pollingFailures&&!offline()&&!suspended()),
    canPressClock:side=>!!(isFriend()&&state?.state==='active'&&state.clockMode==='manual'&&state.awaitingClockPress&&state.myColor===side&&state.clock?.running===side&&!busy&&!blocked&&!pollingFailures&&!offline()&&!suspended()),
    clockMessage:()=>message,
    pressClock(side){
      if(!state||state.state!=='active'||state.clockMode!=='manual'||!state.awaitingClockPress||state.myColor!==side||state.clock?.running!==side||busy||blocked||pollingFailures||offline()||suspended())return;
      const current=state;
      action(async()=>{
        const next=await request('/games/'+current.id+'/clock/press','POST',{expectedVersion:current.version});
        return ()=>setSnapshot(next);
      });
    },
    move(from,to,promotion){
      if(!state||state.state!=='active'||state.awaitingClockPress||busy||blocked||pollingFailures||offline()||suspended())return;
      const current=state;
      action(async()=>{
        const next=await request('/games/'+current.id+'/moves','POST',{from,to,...(promotion?{promotion}:{}),expectedVersion:current.version,clientMoveId:crypto.randomUUID()});
        return ()=>setSnapshot(next);
      });
    },
    renderControls(){
      $('friend-controls').hidden=!isFriend();if(!isFriend())return;
      const sender=invite?invitationPreview:state?.state==='waiting'?{username:state.white,avatar:getPhoto('white',state.white)}:null;
      $('invitation-player-card').hidden=!sender;
      if(sender){
        paintAvatar($('invitation-player-avatar'),sender.username,sender.avatar);
        $('invitation-player-name').textContent=sender.username;
        $('invitation-player-label').textContent=t(invite?'Invited by':'Invitation from you');
      }
      $('friend-players').textContent=state?t('{0} (White) vs {1} (Black) · You: {2}',isolate(state.white),state.black?isolate(state.black):t('Waiting'),t(state.myColor==='w'?'White':'Black')):'';
      const publicMatch=['casual','ranked','tournament'].includes(state?.competition);
      $('friend-kind').textContent=t(state?.competition==='tournament'?'TOURNAMENT MATCH':state?.rated?'RANKED ONLINE MATCH':publicMatch?'PUBLIC ONLINE MATCH':'PRIVATE FRIEND MATCH');
      $('friend-rating-policy').textContent=t(state?.competition==='tournament'?'Tournament results are provisional until review.':state?.rated?'Ranked results update Elo. Currency rewards are paused.':'Signed-in players only. Casual games, no ranking points.');
      $('create-match').hidden=publicMatch||!!invite||!!(state&&state.state!=='finished');
      $('create-match').disabled=busy;
      $('friend-time-options').hidden=$('create-match').hidden;
      $('friend-time-control').disabled=busy;
      $('friend-clock-mode-options').hidden=$('friend-time-control').value==='untimed';
      $('friend-clock-mode').disabled=busy;
      $('friend-clock-summary').hidden=!state;
      $('friend-clock-summary').textContent=state?.timeControl&&state.timeControl!=='untimed'?t('Time control: {0} · {1}',isolate(state.timeControl),t(state.clockMode==='manual'?'Manual clock':'Automatic clock')):t('Untimed match');
      $('join-match').hidden=!invite;$('join-match').disabled=busy;
      $('load-matches').disabled=busy;$('recent-matches').disabled=busy;
      $('share-match').hidden=!(share&&state?.state==='waiting');
      $('invite-link').value=share||'';
      if(share)$('whatsapp-share').href='https://wa.me/?text='+encodeURIComponent(t('Join my Chess Arena {0} match: {1}',t(state?.timeControl||'private'),share));else $('whatsapp-share').removeAttribute('href');
      $('resign-match').hidden=!state||state.state==='finished';$('resign-match').disabled=busy||!!pollingFailures||blocked||offline()||suspended();
      $('resign-match').textContent=state?.state==='waiting'?t('Cancel invitation'):t('Resign');
      $('friend-message').textContent=t(message)||((state?.state==='waiting'&&!share)?t(nativeTransportSelected?'Invitation sharing is unavailable in this test build.':'Invitation link was shown at creation. Cancel and recreate if you lost it.'):'');
    }
  };
}
