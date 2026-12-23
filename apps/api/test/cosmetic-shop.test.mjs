import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {Chess} from 'chess.js';
import {startApp} from '../dist/app.js';
import {isolatedNativeSchema} from './isolated-native-schema.mjs';

const origin='http://127.0.0.1:5173';
let scope,app,base,pool;
const req=(path,{method='GET',body,cookie,requestOrigin=origin}={})=>fetch(base+path,{method,headers:{...(method==='POST'?{Origin:requestOrigin,'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
const mutate=(cookie,action,packId)=>req('/me/shop/'+action,{method:'POST',cookie,body:{packId}});
async function state(cookie){const r=await req('/me/shop',{cookie});assert.equal(r.status,200);return r.json();}
before(async()=>{process.env.NODE_ENV='test';process.env.APP_ORIGIN=origin;scope=await isolatedNativeSchema();pool=new pg.Pool({connectionString:process.env.DATABASE_URL});app=await startApp(0);base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';});
after(async()=>{if(app)await app.close();if(pool)await pool.end();if(scope)await scope.close();});
async function register(){
 const suffix=randomUUID().slice(0,12).replaceAll('-',''),username='Shop_'+suffix;
 const r=await req('/auth/register',{method:'POST',body:{username,email:username+'@example.test',password:'shop-test-password-long-123'}});
 assert.equal(r.status,201);return {user:await r.json(),cookie:r.headers.get('set-cookie').split(';')[0]};
}
test('shop catalog is public; purchases require a valid session, origin and server-owned price',async()=>{
 const catalog=await (await req('/shop/catalog')).json();assert.equal(catalog.packs.length,20);assert.equal(catalog.welcomeGems,120);
 const a=await register(),b=await register();
 assert.equal((await state(a.cookie)).balance,120);
 assert.equal((await req('/me/shop')).status,401);
 assert.equal((await mutate(undefined,'buy','frostborn')).status,401);
 assert.equal((await req('/me/shop/buy',{method:'POST',cookie:a.cookie,requestOrigin:'https://evil.invalid',body:{packId:'frostborn'}})).status,403);
 assert.equal((await req('/me/shop/buy',{method:'POST',cookie:a.cookie,body:{packId:'frostborn',price:1}})).status,400);
 assert.equal((await mutate(a.cookie,'buy','unknown')).status,400);
 assert.equal((await mutate(a.cookie,'buy','diamond')).status,403);
 assert.equal((await mutate(a.cookie,'equip','frostborn')).status,403);
 const buy=await mutate(a.cookie,'buy','frostborn');assert.equal(buy.status,200);let s=await buy.json();assert.equal(s.balance,60);assert.deepEqual(s.owned,['frostborn']);assert.equal(s.equipped,null);
 const repeat=await mutate(a.cookie,'buy','frostborn');assert.equal(repeat.status,200);assert.equal((await repeat.json()).balance,60);
 const equip=await mutate(a.cookie,'equip','frostborn');assert.equal(equip.status,200);assert.equal((await equip.json()).equipped,'frostborn');
 assert.equal((await state(a.cookie)).equipped,'frostborn');
 assert.equal((await state(b.cookie)).balance,120);assert.deepEqual((await state(b.cookie)).owned,[]);
 assert.equal((await mutate(b.cookie,'equip','frostborn')).status,403);
 assert.equal((await mutate(a.cookie,'equip',null)).status,200);s=await state(a.cookie);assert.equal(s.equipped,null);assert.deepEqual(s.owned,['frostborn']);assert.equal(s.balance,60);
 const progress=await req('/me/progression',{cookie:a.cookie});assert.equal(progress.status,200);assert.equal((await progress.json()).rewards.coins,0);
 await req('/auth/logout',{method:'POST',cookie:a.cookie,body:{}});
 assert.equal((await mutate(a.cookie,'buy','dune-empire')).status,401);
});
test('simultaneous purchases cannot overspend or charge the same item twice',async()=>{
 const a=await register();
 const both=await Promise.all([mutate(a.cookie,'buy','frostborn'),mutate(a.cookie,'buy','frostborn')]);
 assert.deepEqual(both.map(r=>r.status),[200,200]);assert.equal((await state(a.cookie)).balance,60);
 const b=await register();
 const race=await Promise.all([mutate(b.cookie,'buy','inferno'),mutate(b.cookie,'buy','tempest')]);
 assert.deepEqual(race.map(r=>r.status).sort(),[200,403]);const s=await state(b.cookie);
 assert.equal(s.owned.length,1);assert.equal(s.balance,120-s.packs.find(p=>p.id===s.owned[0]).price);
});
test('eligible capped cosmetic XP grants shop gems without changing ranked rewards',async()=>{
 const a=await register(),b=await register(),game=randomUUID(),fen=new Chess().fen();
 await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,competition,rated,result,reason,ended_at) VALUES($1,$2,$3,'finished',$4,$4,'private',false,'1-0','checkmate',now())",[game,a.user.id,b.user.id,fen]);
 await pool.query('INSERT INTO cosmetic_xp_events(game_id,user_id,opponent_id,xp) VALUES($1,$2,$3,20)',[game,a.user.id,b.user.id]);
 const s=await state(a.cookie);assert.equal(s.earned,20);assert.equal(s.balance,140);
 const buy=await mutate(a.cookie,'buy','serpent');assert.equal(buy.status,200);assert.equal((await buy.json()).balance,0);
 const progress=await (await req('/me/progression',{cookie:a.cookie})).json();assert.equal(progress.rewards.cosmeticXp,20);assert.equal(progress.rewards.coins,0);assert.equal(progress.ranked.rating,1200);
});
