import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import sharp from 'sharp';
import {facebookAvatar} from '../dist/facebook-avatar.js';
import {request as httpRequest} from 'node:http';
import {startApp} from '../dist/app.js';
import {providerConfig,authorizationUrl,pkceChallenge,verifyGoogleIdToken,validateFacebookDebug} from '../dist/social-providers.js';
import {isolatedNativeSchema} from './isolated-native-schema.mjs';

const origin='http://127.0.0.1:5173',realFetch=globalThis.fetch;
const googleId='test-client.apps.googleusercontent.com',facebookId='1234567890';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'test-key',alg:'RS256',use:'sig'};
const codes=new Map(),fbTokens=new Map(),calls=[];
const image=await sharp({create:{width:200,height:200,channels:3,background:'#206350'}}).png().toBuffer();
const photoUrl='https://scontent-test.fbcdn.net/fixture.png';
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
 if(url.href===photoUrl){assert.equal(options.headers.Authorization,undefined);assert.equal(options.redirect,'manual');return Promise.resolve(new Response(image,{headers:{'content-type':'image/png'}}));}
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
  if(url.pathname.endsWith('/me/picture')){assert.equal(url.searchParams.get('redirect'),'false');if(f.fallbackPhoto)return Promise.resolve(new Response(null,{status:400}));return Promise.resolve(json({data:{is_silhouette:f.noPhoto===true,url:f.badUrl||photoUrl}}));}
  if(url.pathname.endsWith('/'+f.subject+'/picture')&&f.fallbackPhoto){assert.equal(url.searchParams.get('redirect'),'0');return Promise.resolve(json({data:{is_silhouette:false,url:photoUrl}}));}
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

test('Facebook photo import is scoped to the linked identity and never overrides a manual removal on sign-in',async()=>{
 const subject='fb-photo-test',first=await complete(await start('facebook'),{subject});assert.equal(status(first),'success');let cookie=session(first);
 const profile=await me(cookie);assert.equal(profile.displayName,'Facebook Player');assert.match(profile.avatar,/^data:image\/jpeg;base64,/);
 const metadata=await sharp(Buffer.from(profile.avatar.split(',')[1],'base64')).metadata();assert.equal(metadata.width,96);assert.equal(metadata.height,96);
 await pool.query('UPDATE users SET avatar_jpeg=NULL WHERE id=$1',[profile.id]);
 const returning=await complete(await start('facebook'),{subject});assert.equal(status(returning),'success');cookie=session(returning);assert.equal((await me(cookie)).avatar,profile.avatar);
 const removed=await post('/me/avatar',{avatar:null},cookie);assert.equal(removed.status,200);assert.equal((await me(cookie)).avatar,null);
 const next=await complete(await start('facebook'),{subject});assert.equal(status(next),'success');cookie=session(next);assert.equal((await me(cookie)).avatar,null);
 assert.equal((await post('/auth/social/google/start',{mode:'photo'},cookie)).status,400);
 const wrong=await complete(await start('facebook','photo',cookie),{subject:'different-facebook'});assert.equal(status(wrong),'conflict');assert.equal((await me(cookie)).avatar,null);
 const attempt=await start('facebook','photo',cookie);assert.equal(attempt.url.searchParams.get('scope'),'public_profile');
 const saved=await complete(attempt,{subject});assert.equal(status(saved),'photo-saved');assert.equal((await me(cookie)).avatar,profile.avatar);assert.equal((await me(cookie)).id,profile.id);
 const unavailable=await complete(await start('facebook','photo',cookie),{subject,noPhoto:true});assert.equal(status(unavailable),'photo-unavailable');assert.equal((await me(cookie)).avatar,profile.avatar);
 const unsafe=await complete(await start('facebook','photo',cookie),{subject,badUrl:'http://127.0.0.1/private'});assert.equal(status(unsafe),'photo-unavailable');assert.equal((await me(cookie)).avatar,profile.avatar);
 assert.ok(!calls.some(x=>x.includes('/private')));
});
test('image downloader rejects untrusted redirects, SVG and oversized images',async()=>{
 await assert.rejects(facebookAvatar('https://example.test/photo',async()=>{throw Error('must not fetch');}));
 let count=0;await assert.rejects(facebookAvatar(photoUrl,async()=>{count++;return new Response(null,{status:302,headers:{location:'http://127.0.0.1/private'}});}));assert.equal(count,1);
 await assert.rejects(facebookAvatar(photoUrl,async()=>new Response('<svg/>',{headers:{'content-type':'image/svg+xml'}})));
 await assert.rejects(facebookAvatar(photoUrl,async()=>new Response(new Uint8Array(524289),{headers:{'content-type':'image/jpeg'}})));
});

test('alternate Facebook picture edge uses verified identity; optional imports run independently',async()=>{
 const subject='fb-picture-fallback',reply=await complete(await start('facebook'),{subject,fallbackPhoto:true,name:'Fallback Player'});
 assert.equal(status(reply),'success');
 const profile=await me(session(reply));assert.equal(profile.displayName,'Fallback Player');assert.match(profile.avatar,/^data:image\/jpeg;base64,/);
 assert.ok(calls.some(x=>x.endsWith('/'+subject+'/picture')));
 const {exchangeIdentity}=await import('../dist/social-providers.js');
 const c=providerConfig('facebook',origin,fixtures),proof={state:'fixture-state',verifier:'fixture-verifier',nonce:'fixture-nonce'};
 let release;const photoStarted=new Promise(resolve=>{release=resolve;});
 const code=randomUUID();codes.set(code,{provider:'facebook',subject:'fb-parallel-fixture',grant:true,friends:[]});
 const request=async(input,init)=>{
  const path=new URL(input).pathname;
  if(path.endsWith('/me/friends')){
   const deadline=AbortSignal.timeout(1500);
   await Promise.race([photoStarted,new Promise((_,reject)=>deadline.addEventListener('abort',()=>reject(Error('photo did not start')),{once:true}))]);
  }
  if(path.endsWith('/me/picture'))release();
  return fakeProvider(input,init);
 };
 const identity=await exchangeIdentity(c,code,proof,request,true,true);
 assert.deepEqual(identity.friends,[]);assert.match(identity.avatar,/^data:image\/jpeg;base64,/);
 const pixels=Buffer.alloc(200*200*3);for(let i=0;i<pixels.length;i++)pixels[i]=(i*7919^(i>>>4)*127)%256;
 const textured=await sharp(pixels,{raw:{width:200,height:200,channels:3}}).png().toBuffer();
 const avatar=await facebookAvatar(photoUrl,async()=>new Response(textured,{headers:{'content-type':'image/png'}}));
 const bytes=Buffer.from(avatar.split(',')[1],'base64');assert.ok(bytes.length<=8192);const meta=await sharp(bytes).metadata();assert.equal(meta.width,96);assert.equal(meta.height,96);
});
