// Synthetic provider keys exercise verification, never represent a genuine Google login.
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {nativeSocialEnabled,nativeProviderConfig} from '../dist/native-social-config.js';
import {verifyNativeSocialProof} from '../dist/social-providers.js';
import {SocialAuth} from '../dist/social-auth.js';
import {Accounts} from '../dist/accounts.js';
import {Database} from '../dist/database.js';
import {isolatedNativeSchema} from './isolated-native-schema.mjs';
import {startApp} from '../dist/app.js';

const origin='https://192.168.0.105:8446',webId='fixture-web.apps.googleusercontent.com',androidId='fixture-android.apps.googleusercontent.com';
const env={NODE_ENV:'production',APP_ORIGIN:origin,ARENA_NATIVE_SOCIAL:'1',ARENA_NATIVE_SOCIAL_ORIGINS:origin,GOOGLE_OAUTH_CLIENT_ID:webId,ARENA_GOOGLE_ANDROID_CLIENT_ID:androidId};
const config=nativeProviderConfig('google',origin,env);
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const key={...publicKey.export({format:'jwk'}),kid:'fixture',alg:'RS256',use:'sig'};
const originalFetch=globalThis.fetch,old={};
let isolation,db,accounts,social;
const claims=(nonce,extra={})=>({iss:'https://accounts.google.com',aud:webId,azp:androidId,sub:'subject-'+randomUUID(),nonce,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+300,email_verified:true,email:randomUUID()+'@gmail.com',...extra});
function jwt(value,k=privateKey,header={alg:'RS256',kid:'fixture'}){
 const data=[header,value].map(v=>Buffer.from(JSON.stringify(v)).toString('base64url')).join('.');
 return data+'.'+sign('RSA-SHA256',Buffer.from(data),k).toString('base64url');
}
const keys=async url=>{assert.equal(String(url),'https://www.googleapis.com/oauth2/v3/certs');return new Response(JSON.stringify({keys:[key]}),{headers:{'Content-Type':'application/json'}});};
before(async()=>{
 isolation=await isolatedNativeSchema();
 for(const [k,v] of Object.entries(env)){old[k]=process.env[k];process.env[k]=v;}
 db=new Database();accounts=new Accounts(db);social=new SocialAuth(db,accounts);globalThis.fetch=keys;
});
after(async()=>{
 globalThis.fetch=originalFetch;
 if(db)await db.pool.end();
 for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
 if(isolation)await isolation.close();
});
test('production native configuration is explicit, exact, HTTPS and secret-independent',()=>{
 assert.equal(nativeSocialEnabled(env),true);assert.equal(config.clientSecret,'');
 for(const change of [{ARENA_NATIVE_SOCIAL:'0'},{ARENA_NATIVE_SOCIAL_ORIGINS:''},{APP_ORIGIN:origin+'/'},{APP_ORIGIN:'http://192.168.0.105:8446'},{ARENA_NATIVE_SOCIAL_ORIGINS:origin+'.evil.test'}])assert.equal(nativeSocialEnabled({...env,...change}),false);
 assert.equal(nativeProviderConfig('google',origin,{...env,ARENA_GOOGLE_ANDROID_CLIENT_ID:''}),null);
 assert.equal(nativeProviderConfig('facebook',origin,{...env,ARENA_FACEBOOK_ANDROID_READY:'1'}),null);
 assert.equal(nativeSocialEnabled({NODE_ENV:'development',APP_ORIGIN:'https://127.0.0.1:8445',ARENA_USB_NATIVE_SOCIAL:'1'}),true);
});
test('Google library validates signature, audience, issuer, expiry, nonce and authorized party',async()=>{
 const nonce='a'.repeat(64),value=claims(nonce);
 assert.equal((await verifyNativeSocialProof(config,jwt(value),nonce,androidId,keys)).subject,value.sub);
 for(const change of [{aud:androidId},{iss:'https://evil.test'},{exp:0},{nonce:'wrong'},{azp:'foreign.apps.googleusercontent.com'},{iat:0},{iat:Math.floor(Date.now()/1000)+120},{sub:''}])await assert.rejects(verifyNativeSocialProof(config,jwt({...value,...change}),nonce,androidId,keys));
 const foreign=generateKeyPairSync('rsa',{modulusLength:2048});
 await assert.rejects(verifyNativeSocialProof(config,jwt(value,foreign.privateKey),nonce,androidId,keys));
 await assert.rejects(verifyNativeSocialProof(config,jwt(value,privateKey,{alg:'none',kid:'fixture'}),nonce,androidId,keys));
 for(const extra of [{email_verified:false},{email:'person@example.test'}])assert.equal((await verifyNativeSocialProof(config,jwt({...value,...extra}),nonce,androidId,keys)).email,null);
});
test('native challenge permits only one concurrent completion, returning subject restores account',async()=>{
 const ip=randomUUID(),a=await social.nativeStart('google',null,ip),value=claims(a.nonce);
 const input={state:a.state,proof:jwt(value)};
 const results=await Promise.allSettled([social.nativeFinish('google',input,a.browser,null,ip),social.nativeFinish('google',input,a.browser,null,ip)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 const result=results.find(r=>r.status==='fulfilled').value;
 assert.equal((await accounts.me(result.token)).id,result.user.id);
 const b=await social.nativeStart('google',null,ip);
 const returning=await social.nativeFinish('google',{state:b.state,proof:jwt({...value,nonce:b.nonce})},b.browser,null,ip);
 assert.equal(returning.user.id,result.user.id);
});
test('wrong browser does not consume challenge; expired and invalid proofs fail closed',async()=>{
 const ip=randomUUID(),a=await social.nativeStart('google',null,ip),input={state:a.state,proof:jwt(claims(a.nonce))};
 await assert.rejects(social.nativeFinish('google',input,'f'.repeat(64),null,ip));
 assert.ok((await social.nativeFinish('google',input,a.browser,null,ip)).token);
 const b=await social.nativeStart('google',null,ip);
 await db.pool.query("UPDATE social_login_attempts SET expires_at=now()-interval '1 second'");
 await assert.rejects(social.nativeFinish('google',{state:b.state,proof:jwt(claims(b.nonce))},b.browser,null,ip));
 const c=await social.nativeStart('google',null,ip);
 await assert.rejects(social.nativeFinish('google',{state:c.state,proof:jwt(claims('wrong'))},c.browser,null,ip));
 await assert.rejects(social.nativeFinish('google',{state:c.state,proof:jwt(claims(c.nonce))},c.browser,null,ip));
});
test('email cannot merge accounts; explicit linking requires the same current session',async()=>{
 const ip=randomUUID(),a=await social.nativeStart('google',null,ip),value=claims(a.nonce);
 const first=await social.nativeFinish('google',{state:a.state,proof:jwt(value)},a.browser,null,ip);
 const b=await social.nativeStart('google',null,ip);
 await assert.rejects(social.nativeFinish('google',{state:b.state,proof:jwt(claims(b.nonce,{email:value.email}))},b.browser,null,ip),e=>e.getStatus()===409);
 const link=await social.nativeStart('google',first.token,ip,'link');
 const input={state:link.state,proof:jwt({...value,nonce:link.nonce})};
 await assert.rejects(social.nativeFinish('google',input,link.browser,'a'.repeat(64),ip));
 assert.equal((await social.nativeFinish('google',input,link.browser,first.token,ip)).user.id,first.user.id);
 await assert.rejects(social.nativeStart('google',null,ip,'link'));
});
test('password account links a new subject, logout revokes session and Google returns the same account',async()=>{
 const ip=randomUUID(),suffix=randomUUID().slice(0,8);
 const registered=await accounts.register({username:'Link_'+suffix,email:suffix+'@gmail.com',password:'isolated-link-password-123'},null);
 const a=await social.nativeStart('google',registered.token,ip,'link');
 const value=claims(a.nonce,{email:suffix+'@gmail.com'});
 const linked=await social.nativeFinish('google',{state:a.state,proof:jwt(value)},a.browser,registered.token,ip);
 assert.equal(linked.user.id,registered.user.id);
 await accounts.logout(linked.token);
 await assert.rejects(accounts.me(linked.token));
 const b=await social.nativeStart('google',linked.token,ip);
 const returning=await social.nativeFinish('google',{state:b.state,proof:jwt({...value,nonce:b.nonce})},b.browser,linked.token,ip);
 assert.equal(returning.user.id,registered.user.id);
});
test('production HTTP native flow issues host-scoped secure session and rejects foreign origins',async()=>{
 const app=await startApp(0,'127.0.0.1');
 try{
  const base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
  const post=(path,body,cookie,allowed=origin)=>originalFetch(base+path,{method:'POST',headers:{Origin:allowed,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)});
  assert.equal((await post('/auth/social/native/google/start',{},null,'https://evil.test')).status,403);
  const start=await post('/auth/social/native/google/start',{}),a=await start.json();
  assert.equal(start.status,200);assert.equal(a.serverClientId,webId);
  const flow=start.headers.getSetCookie()[0].split(';')[0];
  const finish=await post('/auth/social/native/google/finish',{state:a.state,proof:jwt(claims(a.nonce))},flow);
  assert.equal(finish.status,204);
  const session=finish.headers.getSetCookie().find(v=>v.startsWith('__Host-arena_session='));
  assert.match(session,/HttpOnly/);assert.match(session,/Secure/);assert.match(session,/Path=\//);assert.doesNotMatch(session,/Domain=/);
  assert.equal((await originalFetch(base+'/me',{headers:{Cookie:session.split(';')[0]}})).status,200);
 }finally{await app.close();}
});
