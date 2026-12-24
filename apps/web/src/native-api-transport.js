// Renderer-side adapter for the reviewed native networking boundary.
// No URL, HTTP credentials, cookies, native vault access or arbitrary
// headers cross this interface. Native must independently enforce the
// same operation allowlist and redact credential-bearing auth responses.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const gameRoute=/^\/games\/([a-f0-9-]{36})(?:\/(players|moves|clock\/press|resign|report))?$/i;
const monthPattern=/^(?:202[6-9]|20[3-9][0-9])-(?:0[1-9]|1[0-2])$/;
const fixturePattern=/^(?:G(?:[1-9]|10)-R[1-9]-B[1-5]|K[1-4]-[1-8]-G(?:[1-9][0-9]{0,2}|1000)|T(?:group-(?:[1-9]|10)-(?:first|second)|best-runners-up)-G[1-9][0-9]{0,2})$/;
const staticRoutes=new Map([
 ['GET /competitions/monthly','monthly.current'],
 ['POST /auth/login','auth.login'],['POST /auth/register','auth.register'],
 ['POST /auth/logout','auth.logout'],['POST /auth/logout-all','auth.logoutAll'],
 ['POST /auth/password/change','auth.changePassword'],
 ['POST /auth/password/reset/request','auth.resetRequest'],
 ['POST /auth/password/reset/confirm','auth.resetConfirm'],
 ['POST /auth/email/request','auth.verifyRequest'],['POST /auth/email/confirm','auth.verifyConfirm'],
 ['POST /auth/delete-account','auth.deleteAccount'],
 ['GET /me','account.me'],['POST /me/avatar','account.avatar'],
 ['GET /me/progression','account.progression'],['GET /me/boards','account.boards'],
 ['POST /me/boards','account.selectBoard'],['GET /games','games.list'],
 ['GET /games/open','games.open'],['POST /games','games.create'],
 ['POST /invitations/preview','games.previewInvite'],['POST /invitations/redeem','games.redeemInvite'],
 ['POST /matchmaking/join','queue.join'],['POST /matchmaking/cancel','queue.cancel']
]);
const emptyBodies=new Set(['auth.logout','auth.logoutAll','auth.verifyRequest']);
const profileOperations=new Set(['auth.login','auth.register','account.me','account.avatar','auth.verifyConfirm']);
const statuses=new Set([200,201,202,204,400,401,403,404,405,409,413,415,429,500,502,503,504]);
const noContent=new Set(['auth.logout','auth.logoutAll','auth.changePassword','auth.resetConfirm','auth.deleteAccount']);
const created=new Set(['auth.register','games.create']);
const accepted=new Set(['auth.resetRequest','auth.verifyRequest','games.report']);
const successStatus=operation=>noContent.has(operation)?204:created.has(operation)?201:accepted.has(operation)?202:200;
const credentialValue=/(?:ma_|mr_)[a-f0-9]{64}/i;
const secretKeys=new Set(['accesstoken','refreshtoken','sessionid','accesshash','tokenhash','passwordhash','authorization','cookie','setcookie','password','currentpassword','newpassword']);
const encoder=new TextEncoder();
const responseLimit=2*1024*1024, requestLimit=16*1024;
const unavailable=()=>new Error('Native transport unavailable');
const jsonError=(message,status=503)=>new Response(JSON.stringify({message}),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);

function operationFor(path,method){
 const fixed=staticRoutes.get(method+' '+path);
 if(fixed)return {operation:fixed,params:{}};
 if(method==='GET'&&(path==='/leaderboard'||path.startsWith('/leaderboard?'))){
  const raw=path.slice('/leaderboard'.length);
  if(!/^(?:\?(?:limit|offset)=\d{1,5}(?:&(?:limit|offset)=\d{1,5})?)?$/.test(raw))throw new TypeError('Invalid leaderboard pagination');
  const query=new URLSearchParams(raw);
  if(query.getAll('limit').length>1||query.getAll('offset').length>1)throw new TypeError('Duplicate pagination');
  const limit=Number(query.get('limit')??20),offset=Number(query.get('offset')??0);
  if(limit<1||limit>50||offset<0||offset>10000)throw new TypeError('Invalid leaderboard pagination');
  return {operation:'account.leaderboard',params:{limit,offset}};
 }
 const monthly=/^\/(me\/)?competitions\/monthly\/([^/]+)(?:\/(standings|ready|appeal))?$/.exec(path);
 if(monthly&&monthPattern.test(monthly[2])){
  const [,own,month,action]=monthly;
  const op=own?(method==='GET'&&!action?'monthly.own':method==='POST'?(!action?'monthly.act':action==='ready'?'monthly.ready':action==='appeal'?'monthly.appeal':null):null):
   method==='GET'?(!action?'monthly.view':action==='standings'?'monthly.standings':null):null;
  if(op)return {operation:op,params:{month}};
 }
 const game=gameRoute.exec(path);
 if(game&&uuid.test(game[1])){
  const action=game[2],op=method==='GET'&&!action?'games.snapshot':method==='GET'&&action==='players'?'games.players':method==='POST'?({'moves':'games.move','clock/press':'games.pressClock','resign':'games.resign','report':'games.report'})[action]:undefined;
  if(op)return {operation:op,params:{gameId:game[1].toLowerCase()}};
 }
 const search=/^\/matchmaking\/([^/]+)$/.exec(path);
 if(method==='GET'&&search&&uuid.test(search[1]))return {operation:'queue.status',params:{requestId:search[1].toLowerCase()}};
 // Server Stockfish does not have a native endpoint.
 // In particular, do not fall back to a web-cookie request or claim success.
 return null;
}
function prepare(path,{method='GET',headers,body,timeoutMs=10000}={}){
 if(typeof path!=='string'||path.length>2048||!['GET','POST'].includes(method))throw new TypeError('Invalid native API operation');
 if(!Number.isFinite(timeoutMs)||timeoutMs<0||timeoutMs>60000)throw new RangeError('Invalid native deadline');
 const h=new Headers(headers);
 for(const [name,value] of h){
  if(name==='accept'&&value==='application/json')continue;
  if(name==='content-type'&&value==='application/json'&&method==='POST')continue;
  if(name==='x-game-version'&&/^(0|[1-9]\d{0,9})$/.test(value)&&Number(value)<=2147483647)continue;
  throw new TypeError('Unsupported native API header');
 }
 const mapping=operationFor(path,method);
 if(!mapping)return null;
 const known=h.get('X-Game-Version');
 if(known!==null){
  if(mapping.operation!=='games.snapshot')throw new TypeError('Version header is only for snapshots');
  mapping.params.knownVersion=Number(known);
 }
 if(method==='GET'&&body!==undefined)throw new TypeError('GET cannot carry a body');
 let payload=null;
 if(method==='POST'){
  if(body===undefined&&emptyBodies.has(mapping.operation))payload={};
  else{
   if(typeof body!=='string'||body.length>requestLimit||encoder.encode(body).byteLength>requestLimit||h.get('content-type')!=='application/json')throw new TypeError('Bounded JSON request required');
   try{payload=JSON.parse(body);}catch{throw new TypeError('Invalid JSON request');}
   if(!object(payload))throw new TypeError('JSON object required');
  }
  if(emptyBodies.has(mapping.operation)&&Object.keys(payload).length!==0)throw new TypeError('Expected empty JSON object');
  if(mapping.operation.startsWith('monthly.')){
   const keys=Object.keys(payload).sort().join(',');
   const validFixture=typeof payload.fixtureId==='string'&&fixturePattern.test(payload.fixtureId);
   const valid=mapping.operation==='monthly.act'?keys==='action,rulesVersion'&&['register','check-in','withdraw'].includes(payload.action)&&['royal-monthly-v1','royal-monthly-v2'].includes(payload.rulesVersion):
    mapping.operation==='monthly.ready'?keys==='fixtureId'&&validFixture:
    mapping.operation==='monthly.appeal'&&keys==='fixtureId,reason'&&validFixture&&typeof payload.reason==='string'&&payload.reason.trim().length>=12&&payload.reason.length<=500;
   if(!valid)throw new TypeError('Invalid tournament operation');
  }
 }
 return {...mapping,body:payload,deadlineMs:Math.ceil(timeoutMs)};
}
function cleanProfile(value){
 return object(value)&&Object.keys(value).sort().join(',')==='avatar,createdAt,email,emailVerified,id,username'&&uuid.test(value.id)&&
  typeof value.username==='string'&&typeof value.email==='string'&&typeof value.createdAt==='string'&&typeof value.emailVerified==='boolean'&&
  (value.avatar===null||typeof value.avatar==='string');
}
function credentialFree(value){
 // Bounded JSON, iterative traversal: never let accidentally unredacted
 // credentials reach application callers. Redaction MUST happen natively
 // before crossing the bridge; this is defense in depth, not a vault.
 const pending=[value];
 while(pending.length){
  const next=pending.pop();
  if(typeof next==='string'&&credentialValue.test(next))return false;
  if(next===null||typeof next!=='object')continue;
  for(const [key,item] of Object.entries(next)){
   if(secretKeys.has(key.replace(/[_-]/g,'').toLowerCase())||credentialValue.test(key))return false;
   if(typeof item==='string'||item!==null&&typeof item==='object')pending.push(item);
  }
 }
 return true;
}
function asResponse(reply,operation){
 if(!object(reply)||Object.keys(reply).sort().join(',')!=='body,status'||!statuses.has(reply.status))throw unavailable();
 const {status,body}=reply;
 if(status<300&&status!==successStatus(operation))throw unavailable();
 if(status===204){
  if(body!==null)throw unavailable();
  return new Response(null,{status,headers:{'Cache-Control':'no-store'}});
 }
 if(typeof body!=='string'||body.length>responseLimit||encoder.encode(body).byteLength>responseLimit)throw unavailable();
 let data;
 try{data=JSON.parse(body);}catch{throw unavailable();}
 if(!credentialFree(data))throw unavailable();
 if(status<300&&profileOperations.has(operation)&&!cleanProfile(data))throw unavailable();
 if(status===202&&(!object(data)||Object.keys(data).length!==1||data.accepted!==true))throw unavailable();
 if(status>=400&&(!object(data)||typeof data.message!=='string'||data.message.length>512))throw unavailable();
 // Re-serialize only the parsed, checked value. Never return the original
 // bytes (duplicate JSON keys can conceal overwritten credential values).
 // No redirect/location header or arbitrary native metadata is surfaced.
 return new Response(JSON.stringify(status>=400?{message:data.message}:data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
}
function cancelQuietly(fn){
 try{Promise.resolve(fn()).catch(()=>{});}catch{/* Native must enforce its own deadline. */}
}
function abortError(timeout=false){return new DOMException(timeout?'Native request deadline exceeded':'Native request aborted',timeout?'TimeoutError':'AbortError');}

// No automatic retries, refresh loops, mutation replay or browser fetch.
// Native owns session rotation, deadlines, TLS and secure persistence.
export function createNativeTransport(exchange){
 if(!exchange||typeof exchange.request!=='function'||typeof exchange.cancel!=='function')throw new TypeError('Native exchange unavailable');
 const active=new Map();
 let closed=false;
 function request(path,options={}){
  const prepared=prepare(path,options);
  if(closed)return Promise.reject(unavailable());
  if(!prepared)return Promise.resolve(jsonError('Native operation unavailable'));
  const signal=options.signal;
  if(signal?.aborted)return Promise.reject(abortError());
  if(prepared.deadlineMs===0)return Promise.reject(abortError(true));
  const requestId=crypto.randomUUID();
  return new Promise((resolve,reject)=>{
   let done=false,timer;
   const finish=(error,response,cancel=false)=>{
    if(done)return;
    done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);active.delete(requestId);
    if(cancel)cancelQuietly(()=>exchange.cancel(requestId));
    if(error)reject(error);else resolve(response);
   };
   const abort=()=>finish(abortError(),null,true);
   active.set(requestId,abort);
   signal?.addEventListener('abort',abort,{once:true});
   timer=setTimeout(()=>finish(abortError(true),null,true),prepared.deadlineMs);
   if(signal?.aborted){abort();return;}
   Promise.resolve().then(()=>{
    if(done)return;
    return exchange.request({requestId,...prepared});
   }).then(reply=>{
    if(done)return;
    try{finish(null,asResponse(reply,prepared.operation));}catch{finish(unavailable());}
   },()=>finish(unavailable()));
  });
 }
 const streams=new Set();
 function eventsSupported(){return !closed&&typeof exchange.openEvents==='function'&&typeof exchange.closeEvents==='function';}
 function openEvents(gameId){
  if(typeof gameId!=='string'||!uuid.test(gameId))throw new TypeError('Invalid game id');
  if(!eventsSupported())throw unavailable();
  const streamId=crypto.randomUUID(),listeners=new Map();
  let ended=false,ready=false;
  const source={
   onerror:null,
   addEventListener(name,listener){if(!ended&&['ready','changed'].includes(name)&&typeof listener==='function'){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(listener);}},
   removeEventListener(name,listener){listeners.get(name)?.delete(listener);},
   close(){if(ended)return;ended=true;streams.delete(source);listeners.clear();source.onerror=null;cancelQuietly(()=>exchange.closeEvents(streamId));}
  };
  function fail(){
   if(ended)return;
   const handler=source.onerror;source.close();
   if(typeof handler==='function')handler({type:'error'});
  }
  function notify(event){
   if(ended)return;
   if(!object(event)){fail();return;}
   if(event.type==='error'){fail();return;}
   const keys=Object.keys(event).sort().join(',');
   if(event.type==='ready'&&keys==='type'&&!ready)ready=true;
   else if(event.type!=='changed'||keys!=='type,version'||!ready||!Number.isInteger(event.version)||event.version<0||event.version>2147483647){fail();return;}
   const data=event.type==='ready'?'{}':JSON.stringify({version:event.version});
   for(const listener of [...(listeners.get(event.type)||[])]){if(ended)break;listener({type:event.type,data});}
  }
  streams.add(source);
  // Let the existing room controller attach ready/changed/error listeners.
  Promise.resolve().then(()=>{
   if(ended)return;
   return exchange.openEvents({streamId,gameId:gameId.toLowerCase()},notify);
  }).catch(fail);
  return source;
 }
 return Object.freeze({request,eventsSupported,openEvents,close(){
  if(closed)return;closed=true;
  for(const cancel of [...active.values()])cancel();
  for(const stream of [...streams])stream.close();
 }});
}
