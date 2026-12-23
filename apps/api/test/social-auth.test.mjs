import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {request as httpRequest} from 'node:http';
import {startApp} from '../dist/app.js';
import {providerConfig,authorizationUrl,pkceChallenge,verifyGoogleIdToken,validateFacebookDebug} from '../dist/social-providers.js';
import {isolatedNativeSchema} from './isolated-native-schema.mjs';

const origin='http://127.0.0.1:5173',realFetch=globalThis.fetch;
const googleId='test-client.apps.googleusercontent.com',facebookId='1234567890';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'test-key',alg:'RS256',use:'sig'};
const codes=new Map(),fbTokens=new Map(),calls=[];
let isolation,app,pool,base;
const fixtures={GOOGLE_OAUTH_CLIENT_ID:googleId,GOOGLE_OAUTH_CLIENT_SECRET:'test-only-google',FACEBOOK_APP_ID:facebookId,FACEBOOK_APP_SECRET:'test-only-facebook',FACEBOOK_GRAPH_VERSION:'v27.0'};
const oldEnv=Object.fromEntries(Object.keys(fixtures).concat('APP_ORIGIN','NODE_ENV').map(k=>[k,process.env[k]]));
const now=()=>Math.floor(Date.now()/1000);
function jwt(claims,algorithm='RS256'){
 const a=Buffer.from(JSON.stringify({alg:algorithm,kid:'test-key'})).toString('base64url');
 const b=Buffer.from(JSON.stringify(claims)).toString('base64url');
 return a+'.'+b+'.'+sign('RSA-SHA256',Buffer.from(a+'.'+b),privateKey).toString('base64url');
}
const claims=(nonce,extra={})=>({iss:'https://accounts.google.com',aud:googleId,sub:'google-'+randomUUID(),nonce,iat:now(),exp:now()+300,email:'verified_'+randomUUID()+'@gmail.com',email_verified:true,name:'Test Player',...extra});
const json=data=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
function fakeProvider(input,options={}){
 const url=new URL(input);
 calls.push(url.origin+url.pathname);
 if(url.href==='https://oauth2.googleapis.com/token'){
  assert.equal(options.method,'POST');
  const body=new URLSearchParams(options.body),fixture=codes.get(body.get('code'));
  assert.ok(fixture?.provider==='google');
  assert.equal(body.get('client_id'),googleId);
  assert.equal(body.get('redirect_uri'),origin+'/api/v1/auth/social/google/callback');
  assert.equal(pkceChallenge(body.get('code_verifier')),fixture.challenge);
  return Promise.resolve(json({id_token:jwt(fixture.claims)}));
 }
 if(url.href==='https://www.googleapis.com/oauth2/v3/certs')return Promise.resolve(json({keys:[jwk]}));
 if(url.hostname==='graph.facebook.com'){
  assert.ok(url.pathname.startsWith('/v27.0/'));
  if(url.pathname.endsWith('/oauth/access_token')){
   const code=url.searchParams.get('code'),fixture=codes.get(code);
   assert.ok(fixture?.provider==='facebook');
   assert.equal(url.searchParams.get('client_id'),facebookId);
   assert.equal(url.searchParams.get('redirect_uri'),origin+'/api/v1/auth/social/facebook/callback');
   fbTokens.set('token-'+code,fixture);
   return Promise.resolve(json({access_token:'token-'+code}));
  }
  if(url.pathname.endsWith('/debug_token')){
   const f=fbTokens.get(url.searchParams.get('input_token'));assert.ok(f);
   return Promise.resolve(json({data:{is_valid:true,app_id:facebookId,type:'USER',user_id:f.subject,expires_at:now()+300,scopes:f.grant?['public_profile','user_friends']:['public_profile'],...f.debug}}));
  }
  const f=fbTokens.get(options.headers.Authorization?.slice(7));assert.ok(f);
  assert.match(url.searchParams.get('appsecret_proof'),/^[a-f0-9]{64}$/);
  if(url.pathname.endsWith('/me/friends')){
   assert.ok(f.grant);
   if(f.paginate&&!url.searchParams.has('after'))return Promise.resolve(json({data:[],paging:{next:'https://untrusted.invalid/never-follow',cursors:{after:'cursor1'}}}));
   if(f.paginate)assert.equal(url.searchParams.get('after'),'cursor1');
   return Promise.resolve(json({data:f.friends.map(id=>({id}))}));
  }
  if(url.pathname.endsWith('/me'))return Promise.resolve(json({id:f.subject,name:f.name||'Facebook Player'}));
 }
 throw Error('Unexpected external request: '+url.origin+url.pathname);
}
before(async()=>{
 Object.assign(process.env,fixtures,{APP_ORIGIN:origin,NODE_ENV:'test'});
 isolation=await isolatedNativeSchema();
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 app=await startApp(0);
 base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
 globalThis.fetch=fakeProvider;
});
after(async()=>{
 globalThis.fetch=realFetch;
 try{if(app)await app.close();if(pool)await pool.end();if(isolation)await isolation.close();}
 finally{for(const [k,v] of Object.entries(oldEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
function req(path,{method='GET',body,cookie,headers={}}={}){
 return realFetch(base+path,{method,redirect:'manual',headers:{...(method==='POST'?{Origin:origin,'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});
}
const post=(path,body,cookie)=>req(path,{method:'POST',body,cookie});
const cookies=res=>res.headers.getSetCookie().map(c=>c.split(';')[0]);
const session=res=>cookies(res).find(c=>c.startsWith('arena_session='));
async function start(provider,mode='login',cookie){
 const r=await post('/auth/social/'+provider+'/start',mode==='delete'?{mode,confirm:'DELETE'}:{mode},cookie);
 assert.equal(r.status,200,await r.clone().text());
 const url=new URL((await r.json()).url);
 const flow=cookies(r).find(c=>c.startsWith('arena_social='));
 assert.ok(flow);assert.match(r.headers.get('set-cookie'),/HttpOnly/i);assert.match(r.headers.get('set-cookie'),/SameSite=Lax/i);
 return {provider,url,flow,state:url.searchParams.get('state'),cookie};
}
async function callback(a,code,extra={}){
 const path='/auth/social/'+a.provider+'/callback?'+new URLSearchParams({state:a.state,code,...extra.query});
 return new Promise((resolve,reject)=>{
  const headers={Cookie:extra.cookie??[a.flow,a.cookie].filter(Boolean).join('; '),'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document',...extra.headers};
  const request=httpRequest(base+path,{method:'GET',headers},response=>{
   const parts=[];response.on('data',chunk=>parts.push(chunk));response.on('end',()=>{
    const h=new Headers();for(let i=0;i<response.rawHeaders.length;i+=2)h.append(response.rawHeaders[i],response.rawHeaders[i+1]);
    resolve(new Response(Buffer.concat(parts),{status:response.statusCode,headers:h}));
   });response.on('error',reject);
  });request.on('error',reject);request.end();
 });
}
async function complete(a,fixture){
 const code=randomUUID();
 codes.set(code,a.provider==='google'?{provider:'google',challenge:a.url.searchParams.get('code_challenge'),claims:claims(a.url.searchParams.get('nonce'),fixture)}:{provider:'facebook',grant:true,friends:[],...fixture});
 return callback(a,code);
}
const status=res=>new URL(res.headers.get('location')).searchParams.get('social');
async function me(cookie){const r=await req('/me',{cookie});assert.equal(r.status,200);return r.json();}
async function social(cookie){const r=await req('/me/social',{cookie});assert.equal(r.status,200);return r.json();}

test('Google signature, issuer, audience, nonce, expiry and email authority are checked',()=>{
 const c=providerConfig('google',origin),proof={state:'state',nonce:'nonce',verifier:'verifier'},good=claims(proof.nonce,{sub:'subject'});
 const u=new URL(authorizationUrl(c,proof));
 assert.equal(u.searchParams.get('code_challenge_method'),'S256');assert.equal(u.searchParams.get('code_challenge'),pkceChallenge(proof.verifier));
 assert.equal(verifyGoogleIdToken(jwt(good),[jwk],c,proof.nonce).email,good.email);
 for(const change of [{aud:'wrong'},{iss:['https://accounts.google.com']},{nonce:'wrong'},{exp:now()-1},{iat:now()+1000},{azp:'wrong'},{sub:''}]){
  assert.throws(()=>verifyGoogleIdToken(jwt({...good,...change}),[jwk],c,proof.nonce));
 }
 assert.throws(()=>verifyGoogleIdToken(jwt(good,'none'),[jwk],c,proof.nonce));
 assert.throws(()=>verifyGoogleIdToken(jwt(good),[{...jwk,kid:'wrong'}],c,proof.nonce));
 assert.equal(verifyGoogleIdToken(jwt({...good,email:'someone@example.test'}),[jwk],c,proof.nonce).email,null);
 assert.equal(verifyGoogleIdToken(jwt({...good,email_verified:false}),[jwk],c,proof.nonce).email,null);
});
test('provider availability and OAuth callback origin exception fail closed',async()=>{
 assert.deepEqual(await (await req('/auth/social/providers')).json(),{google:true,facebook:true});
 const invalid=await post('/auth/social/unrecognized/start',{mode:'login'});assert.equal(invalid.status,400);
 const noOrigin=await req('/auth/social/google/start',{method:'POST',body:{mode:'login'},headers:{Origin:'https://untrusted.invalid'}});
 assert.equal(noOrigin.status,403);
 assert.equal((await req('/me',{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
 assert.equal((await req('/auth/social/google/callback?state=invalid',{headers:{'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'cors'}})).status,403);
 const old=process.env.GOOGLE_OAUTH_CLIENT_SECRET;delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
 try{assert.equal((await post('/auth/social/google/start',{mode:'login'})).status,503);}
 finally{process.env.GOOGLE_OAUTH_CLIENT_SECRET=old;}
});
let gUser,gCookie,gSubject='google-user-1',gEmail='test_social_google_'+randomUUID()+'@gmail.com';
test('Google callback consumes bound state once, creates a verified profile, and rotates existing sessions',async()=>{
 const a=await start('google'),code=randomUUID();
 codes.set(code,{provider:'google',challenge:a.url.searchParams.get('code_challenge'),claims:claims(a.url.searchParams.get('nonce'),{sub:gSubject,email:gEmail})});
 assert.match(a.state,/^[a-f0-9]{64}$/);
 assert.equal(status(await callback(a,code,{cookie:'arena_social='+'a'.repeat(64)})),'failed');
 const result=await callback(a,code);assert.equal(result.status,303);assert.equal(status(result),'success');
 gCookie=session(result);assert.ok(gCookie);
 gUser=await me(gCookie);assert.equal(gUser.email,gEmail);assert.equal(gUser.emailVerified,true);
 assert.equal((await social(gCookie)).hasPassword,false);
 const replay=await callback(a,code);assert.equal(status(replay),'failed');assert.equal(session(replay),undefined);
 assert.equal((await post('/auth/login',{email:gEmail,password:'not-a-real-password'})).status,401);
 const second=await start('google');
 const logged=await complete(second,{sub:gSubject,email:gEmail});
 assert.equal(status(logged),'success');assert.equal((await me(session(logged))).id,gUser.id);
});
test('email collision requires explicit authenticated linking and retains the original player identity',async()=>{
 const id=randomUUID().replaceAll('-','').slice(0,12),email='link_'+id+'@gmail.com',password='test-password-long-enough';
 const original=await post('/auth/register',{username:'Link_'+id,email,password});assert.equal(original.status,201);
 const user=await original.json(),cookie=session(original);
 const sub='google-link-'+id;
 const conflict=await complete(await start('google'),{sub,email});assert.equal(status(conflict),'conflict');assert.equal(session(conflict),undefined);
 const linked=await complete(await start('google','link',cookie),{sub,email});
 assert.equal(status(linked),'linked');const fresh=session(linked);
 assert.equal((await req('/me',{cookie})).status,401);assert.equal((await me(fresh)).id,user.id);
 assert.equal((await me(fresh)).emailVerified,true);
 assert.equal((await social(fresh)).hasPassword,true);
 const login=await complete(await start('google'),{sub,email});
 assert.equal((await me(session(login))).id,user.id);
});
let aCookie,bCookie,aId,bId;
const aSub='fb-111',bSub='fb-222';
test('Facebook token identity, consent, pagination, existing friends and opt-out are enforced',async()=>{
 const a=await complete(await start('facebook'),{subject:aSub,grant:true,friends:[],name:'Alice'});
 assert.equal(status(a),'success');aCookie=session(a);aId=(await me(aCookie)).id;
 const initial=await social(aCookie);assert.equal(initial.emailConnected,false);assert.equal(initial.hasPassword,false);
 assert.deepEqual(initial.friends,[]);assert.equal(initial.friendsStatus,'ready');
 const reserved=(await me(aCookie)).email;
 assert.equal((await post('/auth/register',{username:'ReservedPlayer',email:reserved,password:'test-password-long-enough'})).status,400);
 const b=await complete(await start('facebook'),{subject:bSub,grant:true,friends:[aSub,'unknown-friend'],paginate:true,name:'Bob'});
 assert.equal(status(b),'success');bCookie=session(b);bId=(await me(bCookie)).id;
 assert.deepEqual((await social(bCookie)).friends.map(f=>f.id),[aId]);
 const refreshed=await complete(await start('facebook','link',aCookie),{subject:aSub,friends:[bSub]});
 assert.equal(status(refreshed),'linked');aCookie=session(refreshed);
 assert.deepEqual((await social(aCookie)).friends.map(f=>f.id),[bId]);
 assert.equal((await post('/me/social/hide-friends',{},aCookie)).status,204);
 assert.equal((await social(aCookie)).friendsStatus,'hidden');assert.deepEqual((await social(bCookie)).friends,[]);
 const again=await complete(await start('facebook'),{subject:aSub,friends:[bSub]});
 assert.equal(status(again),'success');aCookie=session(again);
 assert.equal((await social(aCookie)).friendsStatus,'hidden');
 assert.ok(!calls.some(x=>x.includes('untrusted.invalid')));
});
test('Facebook wrong app and denied friend scope are handled without inventing friends',async()=>{
 const c=providerConfig('facebook',origin);
 assert.throws(()=>validateFacebookDebug({app_id:'wrong',is_valid:true,type:'USER',user_id:aSub,expires_at:now()+300},c));
 const rejected=await complete(await start('facebook'),{subject:'fb-invalid',debug:{app_id:'wrong'}});
 assert.equal(status(rejected),'failed');assert.equal(session(rejected),undefined);
 const denied=await complete(await start('facebook'),{subject:'fb-denied',grant:false,friends:[aSub]});
 assert.equal(status(denied),'success');const p=await social(session(denied));
 assert.equal(p.friendsStatus,'refresh');assert.deepEqual(p.friends,[]);
});
test('expired, cancelled and replayed attempts cannot issue sessions',async()=>{
 const a=await start('google');
 await pool.query('UPDATE social_login_attempts SET expires_at=now()-interval \'1 second\' WHERE state_hash=$1',[createHash('sha256').update(a.state).digest('hex')]);
 assert.equal(status(await callback(a,'expired')),'failed');
 const b=await start('google');
 const cancelled=await callback(b,'unused',{query:{error:'access_denied'}});
 assert.equal(status(cancelled),'cancelled');assert.equal(session(cancelled),undefined);
 assert.equal(status(await callback(b,'unused')),'failed');
});
test('explicit social deletion requires the same linked provider subject and revokes sessions/data',async()=>{
 const bad=await complete(await start('facebook','delete',aCookie),{subject:'other-fb-user'});
 assert.equal(status(bad),'failed');assert.equal((await me(aCookie)).id,aId);
 const good=await complete(await start('facebook','delete',aCookie),{subject:aSub});
 assert.equal(status(good),'deleted');
 assert.equal((await req('/me',{cookie:aCookie})).status,401);
 assert.equal((await pool.query('SELECT 1 FROM social_identities WHERE user_id=$1',[aId])).rowCount,0);
 assert.equal((await pool.query('SELECT 1 FROM social_friends WHERE user_id=$1 OR friend_id=$1',[aId])).rowCount,0);
 const user=(await pool.query('SELECT deleted_at,email FROM users WHERE id=$1',[aId])).rows[0];
 assert.ok(user.deleted_at);assert.match(user.email,/@deleted\.invalid$/);
});
