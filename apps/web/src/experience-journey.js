// Shared player-journey rules; no DOM or network dependencies.
export const searchLeaseMs=120000;
export const timeControls=Object.freeze({
 '3+2':Object.freeze({minutes:3,increment:2}),
 '5+3':Object.freeze({minutes:5,increment:3}),
 '10+5':Object.freeze({minutes:10,increment:5}),
 '15+10':Object.freeze({minutes:15,increment:10})
});
export function searchRemainingMs(expiresAt,serverDate,clientNow=Date.now()){
 const expiry=typeof expiresAt==='string'?Date.parse(expiresAt):NaN;
 if(!Number.isFinite(expiry))return null;
 const serverNow=typeof serverDate==='string'?Date.parse(serverDate):NaN;
 const remaining=expiry-(Number.isFinite(serverNow)?serverNow:clientNow);
 return Number.isFinite(remaining)?Math.max(0,Math.min(searchLeaseMs,remaining)):null;
}
export function formatSearchRemaining(deadline,now){
 if(!Number.isFinite(deadline)||!Number.isFinite(now))return null;
 const seconds=Math.max(0,Math.min(120,Math.ceil((deadline-now)/1000)));
 return {seconds,label:Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')};
}
// A reload must first read the old ticket; POST join can create one.
// Stop sending joins at the confirmed deadline or the initial admission
// window; only read the authoritative result afterward.
export function searchAction(record,now){
 if(record.cancelling)return 'cancel';
 if(record.restoring||record.finalCheckUntil!==null&&record.finalCheckUntil!==undefined)return 'status';
 const until=Number.isFinite(record.deadline)?Math.min(record.deadline,record.admissionUntil):record.admissionUntil;
 return now>=until?'status':'join';
}
export const searchHints=Object.freeze({
 connecting:'Waiting for the server to confirm your search.',
 restoring:'Checking your previous search before resuming it.',
 checking:'Checking the final search result. No new search will be started.',
 missing:'Your previous search could not be recovered. Start a new search when you are ready.',
 unknown:'The final result could not be confirmed. Check recent games before starting a new search.',
 waiting:'Keep this search open. A compatible opponent will join automatically.',
 expired:'The search ended without a match. Search again or close this window to choose another time control.',
 cancelled:'Your search was cancelled. You can choose different match settings.',
 cancelling:'Checking the cancellation with the server. A match that already started will still open.',
 reconnecting:'We are reconnecting using the same search request. Please keep this window open.',
 busy:'The server is busy. Retrying the same search without creating another ticket.',
 activeMatch:'You already have a match or no free match slots. Open your recent games to resume or finish an existing match.',
 otherSearch:'Another search may be active on your account. Cancel it in the other tab or wait for it to expire before trying again.',
 signIn:'Return to the dashboard and sign in again.',
 verify:'Open your profile to verify your email, or choose Casual play.',
 ranked:'Choose Casual play while ranked access is unavailable.',
 unavailable:'Check recent games before starting another search.',
 cancelUnknown:'Cancellation could not be confirmed. Check recent games before starting another search.'
});
// Use an allowlisted interpretation of server errors, never arbitrary server copy.
export function classifySearchError(status,key){
 if(status===401)return {phase:'signIn',terminal:true,retry:false};
 if(status===403)return {phase:key==='Verify your email to play ranked.'?'verify':'ranked',terminal:true,retry:false};
 if(status===409){
  if(key==='Search expired; retry to recover its status')return {phase:'reconnecting',terminal:false};
  if(key==='Finish or cancel a match before searching')return {phase:'activeMatch',terminal:true,retry:false};
  if(key==='Cancel the existing search first'||key==='Search belongs to another session; cancel it first')return {phase:'otherSearch',terminal:true,retry:false};
 }
 if(status===400||status===404||status===409)return {phase:'unavailable',terminal:true,retry:true};
 return {phase:status===429||status===503?'busy':'reconnecting',terminal:false};
}

// Keep server recency within each state while putting actionable games first.
export function prioritizeRecentGames(games,limit=4){
 const priority={active:0,waiting:1,finished:2};
 return games.filter(g=>g&&Object.hasOwn(priority,g.state)).map((g,i)=>({g,i})).sort((a,b)=>priority[a.g.state]-priority[b.g.state]||a.i-b.i).slice(0,limit).map(x=>x.g);
}
