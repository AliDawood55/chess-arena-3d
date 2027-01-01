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

test('operator gem grants are isolated from earned XP and other accounts',async()=>{
 const a=await register(),b=await register();
 await pool.query("INSERT INTO shop_gem_grants(user_id,grant_key,amount,reason) VALUES($1,'test-credit',999880,'local cosmetic test')",[a.user.id]);
 const s=await state(a.cookie);assert.equal(s.balance,1000000);assert.equal(s.earned,0);assert.equal(s.granted,999880);
 assert.equal((await state(b.cookie)).balance,120);
 const bought=await mutate(a.cookie,'buy','frostborn');assert.equal(bought.status,200);assert.equal((await bought.json()).balance,999940);
 const progress=await (await req('/me/progression',{cookie:a.cookie})).json();
 assert.equal(progress.rewards.cosmeticXp,0);assert.equal(progress.rewards.coins,0);
});

test('shared arena freezes the highest equipped owned skin for both players',async()=>{
 const catalog=(await (await req('/shop/catalog')).json()).packs;
 for(const pack of catalog){
  const r=await pool.query('SELECT arena_skin_priority($1) AS priority',[pack.id]);
  assert.equal(r.rows[0].priority,pack.price);
 }
 const a=await register(),b=await register(),outsider=await register();
 for(const p of [a,b])await pool.query("INSERT INTO shop_gem_grants(user_id,grant_key,amount,reason) VALUES($1,'skin-test',1000,'isolated test')",[p.user.id]);
 for(const [p,pack] of [[a,'frostborn'],[a,'diamond'],[b,'eclipse']]){
  assert.equal((await mutate(p.cookie,'buy',pack)).status,200);
 }
 assert.equal((await mutate(a.cookie,'equip','frostborn')).status,200);
 assert.equal((await mutate(b.cookie,'equip','eclipse')).status,200);
 const created=await req('/games',{method:'POST',body:{},cookie:a.cookie});assert.equal(created.status,201);
 const {game,invitation}=await created.json();assert.equal(game.arenaSkin,null);
 const join=await req('/invitations/redeem',{method:'POST',body:{token:invitation.token},cookie:b.cookie});assert.equal(join.status,200);
 const first=await join.json(),expected={packId:'eclipse',owner:'b'};
 assert.deepEqual(first.arenaSkin,expected);
 const read=async(p)=>(await (await req('/games/'+game.id,{cookie:p.cookie})).json());
 assert.deepEqual((await read(a)).arenaSkin,expected);
 assert.deepEqual((await read(b)).arenaSkin,expected);
 assert.equal((await req('/games/'+game.id,{cookie:outsider.cookie})).status,404);
 assert.equal((await mutate(a.cookie,'equip','diamond')).status,200);
 assert.equal((await mutate(b.cookie,'equip',null)).status,200);
 const compact=await fetch(base+'/games/'+game.id,{headers:{Cookie:a.cookie,'X-Game-Version':String(first.version)}});
 assert.equal(compact.status,200);const unchanged=await compact.json();assert.equal(unchanged.unchanged,true);assert.deepEqual(unchanged.arenaSkin,expected);
 const moved=await req('/games/'+game.id+'/moves',{method:'POST',cookie:a.cookie,body:{from:'e2',to:'e4',expectedVersion:first.version,clientMoveId:randomUUID()}});
 assert.equal(moved.status,200);assert.deepEqual((await moved.json()).arenaSkin,expected);
 assert.deepEqual((await read(b)).arenaSkin,expected);
 const game2=await req('/games',{method:'POST',body:{},cookie:a.cookie});assert.equal(game2.status,201);
 const room2=await game2.json();
 const join2=await req('/invitations/redeem',{method:'POST',body:{token:room2.invitation.token},cookie:b.cookie});assert.equal(join2.status,200);
 assert.deepEqual((await join2.json()).arenaSkin,{packId:'diamond',owner:'w'});
});
test('match skin has deterministic ties, classic fallback and activation across game types',async()=>{
 const a=await register(),b=await register(),fen=new Chess().fen();
 async function active(competition){
  const id=randomUUID();
  await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,competition,rated,clock_preset,white_ms,black_ms,turn_started_at,ranked_white_start,ranked_black_start) VALUES($1,$2,$3,'active',$4,$4,$5,$6,'5+3',300000,300000,clock_timestamp(),$7,$7)",[id,a.user.id,b.user.id,fen,competition,competition==='ranked',competition==='ranked'?1200:null]);
  return (await pool.query('SELECT arena_skin_pack_id AS pack,arena_skin_owner AS owner FROM games WHERE id=$1',[id])).rows[0];
 }
 assert.deepEqual(await active('casual'),{pack:null,owner:null});
 assert.equal((await mutate(a.cookie,'buy','dune-empire')).status,200);
 assert.equal((await mutate(b.cookie,'buy','frostborn')).status,200);
 assert.equal((await mutate(a.cookie,'equip','dune-empire')).status,200);
 assert.equal((await mutate(b.cookie,'equip','frostborn')).status,200);
 for(const competition of ['private','casual','ranked','tournament']){
  assert.deepEqual(await active(competition),{pack:'dune-empire',owner:'w'});
 }
});
