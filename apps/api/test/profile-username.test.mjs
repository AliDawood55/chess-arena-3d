import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {isolatedNativeSchema} from './isolated-native-schema.mjs';

let scope,app,base;
const origin='http://127.0.0.1:5173';
const suffix=randomUUID().slice(0,8);
const req=(path,{method='GET',body,cookie,requestOrigin=origin}={})=>fetch(base+path,{method,headers:{...(method==='POST'?{Origin:requestOrigin,'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
const rename=(cookie,username)=>req('/me/username',{method:'POST',cookie,body:{username}});
before(async()=>{process.env.NODE_ENV='test';process.env.APP_ORIGIN=origin;scope=await isolatedNativeSchema();app=await startApp(0);base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';});
after(async()=>{if(app)await app.close();if(scope)await scope.close();});
async function register(prefix){
 const r=await req('/auth/register',{method:'POST',body:{username:prefix+suffix,email:prefix+suffix+'@example.test',password:'fixture-password-123456'}});
 assert.equal(r.status,201);return {user:await r.json(),cookie:r.headers.get('set-cookie').split(';')[0]};
}
test('renaming is authenticated, unique, case-insensitive and preserves player identity and game names',async()=>{
 const a=await register('First_'),b=await register('Second_');
 assert.equal((await rename(undefined,'ChessHero')).status,401);
 assert.equal((await rename(a.cookie,b.user.username.toUpperCase())).status,409);
 assert.equal((await rename(a.cookie,'bad name')).status,400);
 assert.equal((await rename(a.cookie,'Deleted_0123456789abcdef')).status,400);
 assert.equal((await req('/me/username',{method:'POST',cookie:a.cookie,requestOrigin:'https://evil.invalid',body:{username:'ChessHero'}})).status,403);
 assert.equal((await req('/me/username',{method:'POST',cookie:a.cookie,body:{username:'ChessHero',id:b.user.id}})).status,400);
 const gameRes=await req('/games',{method:'POST',cookie:a.cookie,body:{timeControl:'untimed'}});assert.equal(gameRes.status,201);const {game}=await gameRes.json();
 const username='Royal_'+suffix,changed=await rename(a.cookie,username);assert.equal(changed.status,200);const player=await changed.json();
 assert.deepEqual(player,{...a.user,username});
 assert.deepEqual(await (await req('/me',{cookie:a.cookie})).json(),player);
 const cards=await req('/games/'+game.id+'/players',{cookie:a.cookie});assert.equal(cards.status,200);assert.equal((await cards.json()).white.username,username);
 assert.equal((await rename(b.cookie,username.toUpperCase())).status,409);
});
test('concurrent claims of the same player name permit exactly one winner',async()=>{
 const a=await register('Third_'),b=await register('Fourth_');
 const r=await Promise.all([rename(a.cookie,'Shared_'+suffix),rename(b.cookie,'SHARED_'+suffix)]);
 assert.deepEqual(r.map(x=>x.status).sort(),[200,409]);
});
