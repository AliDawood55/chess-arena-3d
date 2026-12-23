import {createHash,createHmac,createPublicKey,verify,type JsonWebKey} from 'node:crypto';
import {facebookAvatar} from './facebook-avatar.js';

export type Provider='google'|'facebook';
export type ProviderConfig={provider:Provider;clientId:string;clientSecret:string;redirectUri:string;graphVersion:string};
export type Identity={provider:Provider;subject:string;displayName:string;email:string|null;friends:string[]|null;avatar?:string|null};
export type AttemptProof={state:string;verifier:string;nonce:string};

export const isProvider=(value:unknown):value is Provider=>value==='google'||value==='facebook';
export function providerConfig(provider:Provider,origin:string,env=process.env):ProviderConfig|null {
 const clientId=(provider==='google'?env.GOOGLE_OAUTH_CLIENT_ID:env.FACEBOOK_APP_ID)?.trim();
 const clientSecret=(provider==='google'?env.GOOGLE_OAUTH_CLIENT_SECRET:env.FACEBOOK_APP_SECRET)?.trim();
 const graphVersion=env.FACEBOOK_GRAPH_VERSION||'v27.0';
 if(!clientId||!clientSecret||clientId.length>512||clientSecret.length>512||!/^[a-zA-Z0-9._-]+$/.test(clientId))return null;
 if(provider==='facebook'&&(!/^\d+$/.test(clientId)||!/^v\d{1,2}\.0$/.test(graphVersion)))return null;
 return {provider,clientId,clientSecret,graphVersion,redirectUri:origin+'/api/v1/auth/social/'+provider+'/callback'};
}
export const pkceChallenge=(verifier:string)=>createHash('sha256').update(verifier).digest('base64url');

export function authorizationUrl(c:ProviderConfig,p:AttemptProof,includeFriends=true){
 const google=c.provider==='google';
 const url=new URL(google?'https://accounts.google.com/o/oauth2/v2/auth':'https://www.facebook.com/'+c.graphVersion+'/dialog/oauth');
 const params:Record<string,string>={client_id:c.clientId,redirect_uri:c.redirectUri,response_type:'code',state:p.state,scope:google?'openid email profile':includeFriends?'public_profile,user_friends':'public_profile'};
 if(google)Object.assign(params,{nonce:p.nonce,code_challenge:pkceChallenge(p.verifier),code_challenge_method:'S256',prompt:'select_account'});
 url.search=new URLSearchParams(params).toString();
 return url.toString();
}
type Json=Record<string,unknown>;
const object=(v:unknown):Json=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid provider response');return v as Json;};
const subject=(v:unknown)=>{if(typeof v!=='string'||!/^[-a-zA-Z0-9_.:]{1,255}$/.test(v))throw Error('Invalid provider identity');return v;};
const name=(v:unknown)=>typeof v==='string'?Array.from(v.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'').trim()).slice(0,100).join(''):'';
const email=(v:unknown)=>typeof v==='string'&&v.length<=254&&/^[^\s@\u0000]+@[^\s@]+\.[^\s@]+$/.test(v)?v.toLowerCase():null;
const token=(v:unknown)=>{if(typeof v!=='string'||v.length<1||v.length>16384||!/^[\x21-\x7e]+$/.test(v))throw Error('Invalid provider token');return v;};
type Fetch=typeof fetch;

async function json(url:string|URL,options:RequestInit={},request:Fetch=fetch):Promise<Json>{
 const response=await request(url,{...options,redirect:'error',signal:AbortSignal.timeout(8000),headers:{Accept:'application/json',...options.headers}});
 if(!response.ok||!response.body)throw Error('Provider request failed');
 const reader=response.body.getReader();let length=0;const chunks:Uint8Array[]=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>262144){await reader.cancel();throw Error('Provider response too large');}chunks.push(value);}}
 finally{reader.releaseLock();}
 return object(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}

export function verifyGoogleIdToken(jwt:string,keys:unknown,c:ProviderConfig,nonce:string,now=Math.floor(Date.now()/1000)):Identity {
 const parts=jwt.split('.');
 if(parts.length!==3||parts.some(p=>!/^[A-Za-z0-9_-]+$/.test(p)))throw Error('Invalid ID token');
 const header=object(JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8')));
 const claims=object(JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8')));
 if(header.alg!=='RS256'||typeof header.kid!=='string'||header.crit!==undefined)throw Error('Invalid ID token algorithm');
 if(!Array.isArray(keys))throw Error('Invalid provider keys');
 const matches=keys.map(object).filter(k=>k.kid===header.kid&&k.kty==='RSA'&&(k.alg===undefined||k.alg==='RS256')&&(k.use===undefined||k.use==='sig'));
 if(matches.length!==1)throw Error('Unknown signing key');
 const pub=createPublicKey({key:matches[0] as JsonWebKey,format:'jwk'});
 if(!verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),pub,Buffer.from(parts[2],'base64url')))throw Error('Invalid ID token signature');
 if((claims.iss!=='https://accounts.google.com'&&claims.iss!=='accounts.google.com')||claims.aud!==c.clientId||
  (claims.azp!==undefined&&claims.azp!==c.clientId)||claims.nonce!==nonce||typeof claims.exp!=='number'||!Number.isSafeInteger(claims.exp)||claims.exp<=now||
  typeof claims.iat!=='number'||!Number.isSafeInteger(claims.iat)||claims.iat>now+60||claims.iat<now-900)throw Error('Invalid ID token claims');
 const addr=email(claims.email),domain=addr?.split('@').at(-1);
 const verified=claims.email_verified===true||claims.email_verified==='true';
 // Google is authoritative for Gmail and verified Workspace domains.
 const authoritative=verified&&domain&&(domain==='gmail.com'||domain==='googlemail.com'||(typeof claims.hd==='string'&&claims.hd.toLowerCase()===domain));
 return {provider:'google',subject:subject(claims.sub),displayName:name(claims.name),email:authoritative?addr:null,friends:null};
}

async function google(c:ProviderConfig,code:string,proof:AttemptProof,request:Fetch){
 const response=await json('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({
  code,client_id:c.clientId,client_secret:c.clientSecret,redirect_uri:c.redirectUri,grant_type:'authorization_code',code_verifier:proof.verifier
 })},request);
 const keys=await json('https://www.googleapis.com/oauth2/v3/certs',{},request);
 return verifyGoogleIdToken(token(response.id_token),keys.keys,c,proof.nonce);
}

export function validateFacebookDebug(value:unknown,c:ProviderConfig,now=Math.floor(Date.now()/1000)){
 const d=object(value);
 if(d.is_valid!==true||d.app_id!==c.clientId||d.type!=='USER'||typeof d.expires_at!=='number'||d.expires_at<=now||
 (typeof d.data_access_expires_at==='number'&&d.data_access_expires_at!==0&&d.data_access_expires_at<=now))throw Error('Invalid Facebook token');
 return {subject:subject(d.user_id),friends:Array.isArray(d.scopes)&&d.scopes.includes('user_friends')};
}

async function facebookFriends(base:string,headers:Record<string,string>,proof:string,request:Fetch):Promise<string[]|null>{
 let friends:string[]|null=null;
 {
  try{
   const ids=new Set<string>();let cursor:string|undefined;
   for(let page=0;page<10;page++){
    const endpoint=new URL(base+'me/friends');endpoint.search=new URLSearchParams({fields:'id',limit:'100',appsecret_proof:proof,...(cursor?{after:cursor}:{})}).toString();
    const result=await json(endpoint,{headers},request);
    if(!Array.isArray(result.data)||result.data.length>100)throw Error('Invalid friends');
    for(const item of result.data)ids.add(subject(object(item).id));
    const paging=result.paging?object(result.paging):{};
    if(!paging.next){friends=[...ids];break;}
    // Never follow an externally supplied URL; use only the opaque cursor.
    const after=object(paging.cursors).after;
    if(typeof after!=='string'||after.length>2048||after===cursor)throw Error('Invalid friend cursor');
    cursor=after;
   }
  }catch{/* Login still succeeds; stale discovery is cleared. */}
 }
 return friends;
}

async function facebookPhoto(base:string,id:string,headers:Record<string,string>,proof:string,request:Fetch):Promise<string|null>{
 // Only the verified user identity and its user access token may be used.
 const candidates=[{path:'me/picture',redirect:'false'},{path:encodeURIComponent(id)+'/picture',redirect:'0'}];
 let outcome='metadata-unavailable';
 for(const candidate of candidates){
  try{
   const endpoint=new URL(base+candidate.path);
   endpoint.search=new URLSearchParams({width:'200',height:'200',redirect:candidate.redirect,appsecret_proof:proof}).toString();
   const data=object((await json(endpoint,{headers},request)).data);
   if(data.is_silhouette===true){outcome='silhouette';break;}
   if(data.is_silhouette!==false){outcome='metadata-invalid';continue;}
   outcome='image-unavailable';
   const avatar=await facebookAvatar(data.url,request);
   if(process.env.NODE_ENV==='development')console.info('Facebook avatar import: candidate ready');
   return avatar;
  }catch{/* Fail closed; retry only the authenticated alternative Graph edge. */}
 }
 // Fixed diagnostic; no IDs, tokens, URLs or provider errors in logs.
 if(process.env.NODE_ENV==='development')console.info('Facebook avatar import: '+outcome);
 return null;
}

async function facebook(c:ProviderConfig,code:string,request:Fetch,includeFriends:boolean,includePhoto:boolean):Promise<Identity>{
 const base='https://graph.facebook.com/'+c.graphVersion+'/';
 const url=new URL(base+'oauth/access_token');
 url.search=new URLSearchParams({client_id:c.clientId,client_secret:c.clientSecret,redirect_uri:c.redirectUri,code}).toString();
 const access=token((await json(url,{},request)).access_token);
 const debug=new URL(base+'debug_token');debug.searchParams.set('input_token',access);
 const validated=validateFacebookDebug((await json(debug,{headers:{Authorization:'Bearer '+c.clientId+'|'+c.clientSecret}},request)).data,c);
 const proof=createHmac('sha256',c.clientSecret).update(access).digest('hex');
 const headers={Authorization:'Bearer '+access};
 const me=new URL(base+'me');me.search=new URLSearchParams({fields:'id,name',appsecret_proof:proof}).toString();
 const user=await json(me,{headers},request);
 if(subject(user.id)!==validated.subject)throw Error('Facebook identity mismatch');
 // Optional calls run concurrently within the same bounded OAuth deadline.
 const [friends,avatar]=await Promise.all([
  includeFriends&&validated.friends?facebookFriends(base,headers,proof,request):Promise.resolve(null),
  includePhoto?facebookPhoto(base,validated.subject,headers,proof,request):Promise.resolve(null)
 ]);
 return {provider:'facebook',subject:validated.subject,displayName:name(user.name),email:null,friends,avatar};
}

export async function exchangeIdentity(c:ProviderConfig,code:string,proof:AttemptProof,request:Fetch=fetch,includeFriends=true,includePhoto=false):Promise<Identity>{
 if(!code||code.length>4096||!/^[\x21-\x7e]+$/.test(code))throw Error('Invalid code');
 const deadline=AbortSignal.timeout(18000);
 const bounded:Fetch=(input,init)=>request(input,{...init,signal:init?.signal?AbortSignal.any([deadline,init.signal]):deadline});
 return c.provider==='google'?google(c,code,proof,bounded):facebook(c,code,bounded,includeFriends,includePhoto);
}
