// Real HTTP, PostgreSQL and queue. Only provider I/O uses synthetic credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, generateKeyPairSync, sign} from 'node:crypto';
import {isolatedNativeSchema} from './isolated-native-schema.mjs';
import {startApp} from '../dist/app.js';

test('LAN native and desktop OAuth sign-ins join the same 5+3 game and exchange moves',async()=>{
  const isolation=await isolatedNativeSchema();
  const env={...process.env}, http=globalThis.fetch, apps=[];
  const web='https://localhost:8447', lan='https://192.168.0.105:8446';
  const id='fixture.apps.googleusercontent.com', android='mobile.apps.googleusercontent.com';
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const jwk={...publicKey.export({format:'jwk'}),kid:'test',alg:'RS256',use:'sig'};
  const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  function token(nonce,azp){
    const now=Math.floor(Date.now()/1000),sub=randomUUID();
    const data=encode({alg:'RS256',kid:'test'})+'.'+encode({
      nonce,sub,azp,iss:'https://accounts.google.com',aud:id,iat:now,exp:now+300,
      email:sub+'@gmail.com',email_verified:true
    });
    return data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url');
  }
  async function start(origin){
    process.env.APP_ORIGIN=origin;
    const app=await startApp(0,'127.0.0.1');
    apps.push(app);
    const base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
    const client={cookie:'',ticket:randomUUID()};
    client.request=(path,body)=>http(base+path,{
      redirect:'manual',method:body?'POST':'GET',
      headers:{Cookie:client.cookie,...(body?{Origin:origin,'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000)
    });
    client.json=async(path,body)=>{
      const res=await client.request(path,body);
      assert.equal(res.status,200,path);
      return res.json();
    };
    client.accept=res=>{
      const cookie=res.headers.getSetCookie().find(v=>v.startsWith('__Host-arena_session='));
      assert.ok(cookie?.includes('Secure')&&cookie.includes('HttpOnly'));
      client.cookie=cookie.split(';')[0];
    };
    return client;
  }
  try{
    Object.assign(process.env,{NODE_ENV:'production',GOOGLE_OAUTH_CLIENT_ID:id,
      ARENA_NATIVE_SOCIAL:'1',ARENA_NATIVE_SOCIAL_ORIGINS:lan,ARENA_GOOGLE_ANDROID_CLIENT_ID:android});
    delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    let auth;
    const callback=web+'/api/v1/auth/social/google/callback';
    globalThis.fetch=async(url,options)=>{
      if(String(url)==='https://www.googleapis.com/oauth2/v3/certs')return Response.json({keys:[jwk]});
      assert.equal(String(url),'https://oauth2.googleapis.com/token');
      assert.equal(options.body.get('redirect_uri'),callback);
      return Response.json({id_token:token(auth.get('nonce'),id)});
    };
    const a=await start(lan);
    const first=await a.request('/auth/social/native/google/start',{});
    const {state,nonce}=await first.json();
    a.cookie=first.headers.getSetCookie()[0].split(';')[0];
    a.accept(await a.request('/auth/social/native/google/finish',{state,proof:token(nonce,android)}));
    process.env.ARENA_NATIVE_SOCIAL='0';
    process.env.GOOGLE_OAUTH_CLIENT_SECRET='test-only-secret';
    const b=await start(web);
    const flow=await b.request('/auth/social/google/start',{mode:'login'});
    auth=new URL((await flow.json()).url).searchParams;
    assert.equal(auth.get('redirect_uri'),callback);
    b.cookie=flow.headers.getSetCookie()[0].split(';')[0];
    const login=await b.request('/auth/social/google/callback?code=fixture&state='+auth.get('state'));
    assert.equal(login.status,303);
    assert.equal(login.headers.get('location'),web+'/?social=success');
    b.accept(login);
    for(const client of [a,b])await client.json('/matchmaking/join',{requestId:client.ticket,timeControl:'5+3'});
    const [one,two]=await Promise.all([a,b].map(c=>c.json('/matchmaking/'+c.ticket)));
    assert.ok(one.gameId);
    assert.equal(one.gameId,two.gameId);
    const path='/games/'+one.gameId;
    const initial=await a.json(path);
    const [white,black]=initial.myColor==='w'?[a,b]:[b,a];
    const move=(c,from,to,expectedVersion)=>c.json(path+'/moves',{from,to,expectedVersion,clientMoveId:randomUUID()});
    await move(white,'e2','e4',initial.version);
    const reply=await black.json(path);
    assert.equal(reply.moves[0].san,'e4');
    await move(black,'e7','e5',reply.version);
    assert.deepEqual((await white.json(path)).moves.map(m=>m.san),['e4','e5']);
  }finally{
    globalThis.fetch=http;
    await Promise.all(apps.map(app=>app.close()));
    for(const key of Object.keys(process.env))if(!(key in env))delete process.env[key];
    Object.assign(process.env,env);
    await isolation.close();
  }
});
