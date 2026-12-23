import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {Chess} from 'chess.js';
import {startApp} from '../dist/app.js';
import {Friends} from '../dist/friends.js';
import {isolatedNativeSchema} from './isolated-native-schema.mjs';
const origin='http://127.0.0.1:5173';
let app,scope,pool,base;
const req=(path,{cookie,body,originOverride=origin}={})=>fetch(base+path,{method:body===undefined?'GET':'POST',headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{Origin:originOverride,'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
async function register(){
 const username='Friend_'+randomUUID().slice(0,8);
 const r=await req('/auth/register',{body:{username,email:username+'@example.test',password:'fixture-friends-password-123'}});
 assert.equal(r.status,201);return {...await r.json(),cookie:r.headers.get('set-cookie').split(';')[0]};
}
const change=(a,b,action)=>req('/me/friends',{cookie:a.cookie,body:{playerId:b.id,action}});
async function card(a,b){const r=await req('/players/'+b.id+'/profile',{cookie:a.cookie});assert.equal(r.status,200);return r.json();}
async function list(a){const r=await req('/me/friends',{cookie:a.cookie});assert.equal(r.status,200);return r.json();}
before(async()=>{process.env.NODE_ENV='test';process.env.APP_ORIGIN=origin;scope=await isolatedNativeSchema();pool=new pg.Pool({connectionString:process.env.DATABASE_URL});app=await startApp(0);base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';});
after(async()=>{if(app)await app.close();if(pool)await pool.end();if(scope)await scope.close();});
async function play(a,b){const fen=new Chess().fen();await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,competition,rated,result,reason,ended_at) VALUES($1,$2,$3,'finished',$4,$4,'private',false,'1-0','checkmate',now())",[randomUUID(),a.id,b.id,fen]);}
test('private opponent profiles, friend requests, consent and durable queue delivery',async()=>{
 const a=await register(),b=await register(),c=await register();
 assert.equal((await req('/me/friends')).status,401);
 assert.equal((await req('/players/'+b.id+'/profile',{cookie:a.cookie})).status,404);
 assert.equal((await change(a,b,'request')).status,404);
 await play(a,b);
 assert.equal((await card(a,b)).relation,'none');
 assert.deepEqual(Object.keys(await card(a,b)).sort(),['avatar','facebook','id','name','relation']);
 assert.equal((await change(a,a,'request')).status,400);
 assert.equal((await req('/me/friends',{cookie:a.cookie,body:{playerId:b.id,action:'request'},originOverride:'https://invalid.example'})).status,403);
 const both=await Promise.all([change(a,b,'request'),change(a,b,'request')]);assert.deepEqual(both.map(r=>r.status),[200,200]);
 assert.equal((await card(a,b)).relation,'sent');assert.equal((await card(b,a)).relation,'received');
 assert.equal((await change(a,b,'accept')).status,403);
 assert.equal((await change(c,b,'accept')).status,404);
 assert.equal((await change(b,a,'accept')).status,200);
 assert.equal((await change(b,a,'accept')).status,200);
 assert.equal((await card(a,b)).relation,'friend');assert.equal((await card(b,a)).relation,'friend');
 assert.equal((await list(a)).players.length,1);
 await Promise.all([app.get(Friends).drain(),app.get(Friends).drain()]);
 assert.equal((await list(a)).notifications.filter(n=>n.kind==='accepted').length,1);
 assert.equal((await list(b)).notifications.filter(n=>n.kind==='requested').length,1);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM friend_jobs')).rows[0].n,0);
 assert.equal((await change(a,b,'remove')).status,200);assert.equal((await list(b)).players.length,0);
 assert.equal((await change(a,b,'request')).status,200);assert.equal((await change(b,a,'decline')).status,200);
 assert.equal((await card(a,b)).relation,'none');
});
test('Facebook-derived friends merge with game friends and disappear on privacy opt-out',async()=>{
 const a=await register(),b=await register(),c=await register();
 for(const u of [a,b])await pool.query("INSERT INTO social_identities(provider,subject,user_id,display_name,friends_expires_at) VALUES('facebook',$1,$2,$3,now()+interval '1 hour')",['fixture-'+u.id,u.id,u.username]);
 await pool.query("INSERT INTO social_friends(user_id,friend_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",[a.id,b.id]);
 assert.equal((await card(a,b)).facebook,true);
 assert.equal((await card(a,b)).relation,'facebook');
 await play(a,b);await play(a,c);
 await change(a,b,'request');await change(b,a,'accept');await change(a,c,'request');await change(c,a,'accept');
 const merged=(await list(a)).players;assert.equal(merged.length,2);assert.equal(merged.find(x=>x.id===b.id).facebook,true);assert.equal(merged.find(x=>x.id===c.id).facebook,false);
 assert.equal((await req('/me/social/hide-friends',{cookie:a.cookie,body:{}})).status,204);
 const hidden=(await list(a)).players;assert.equal(hidden.length,2);assert.ok(hidden.every(x=>!x.facebook));
});

test('durable queue survives a failed insert and two independent API replicas drain 1000 jobs without duplicates',{timeout:30000},async()=>{
 const a=await register(),b=await register(),second=await startApp(0);
 const primary=app.get(Friends),replica=second.get(Friends),count=1000;
 const initialDelivered=primary.metrics.delivered+replica.metrics.delivered;
 try{
  // This fault is injected only in the disposable schema.
  await pool.query("ALTER TABLE friend_notifications ADD CONSTRAINT queue_test_reject CHECK (actor_id <> '"+a.id+"'::uuid)");
  const {rows}=await pool.query("INSERT INTO friend_jobs(recipient_id,actor_id,kind) VALUES($1,$2,'requested') RETURNING id::text",[b.id,a.id]);
  const failuresBefore=primary.metrics.failures;
  await assert.rejects(primary.drain());
  assert.ok(primary.metrics.failures>failuresBefore);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM friend_jobs WHERE id=$1',[rows[0].id])).rows[0].n,1);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM friend_notifications WHERE id=$1',[rows[0].id])).rows[0].n,0);
  await pool.query('ALTER TABLE friend_notifications DROP CONSTRAINT queue_test_reject');
  await pool.query("INSERT INTO friend_jobs(recipient_id,actor_id,kind) SELECT $1,$2,'accepted' FROM generate_series(1,$3)",[b.id,a.id,count-1]);
  const start=performance.now();
  for(let i=0;i<10;i++){
   await Promise.all([primary.drain(),replica.drain()]);
   if(!(await pool.query('SELECT 1 FROM friend_jobs WHERE actor_id=$1 LIMIT 1',[a.id])).rowCount)break;
  }
  const delivered=(await pool.query('SELECT count(*)::int AS n,count(DISTINCT id)::int AS unique FROM friend_notifications WHERE actor_id=$1 AND recipient_id=$2',[a.id,b.id])).rows[0];
  assert.deepEqual(delivered,{n:count,unique:count});
  assert.ok(primary.metrics.delivered+replica.metrics.delivered>=initialDelivered+count);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM friend_jobs WHERE actor_id=$1',[a.id])).rows[0].n,0);
  console.log('SOCIAL_QUEUE_BACKLOG '+JSON.stringify({jobs:count,replicas:2,elapsedMs:Math.round(performance.now()-start),duplicates:0,remaining:0}));
 }finally{
  await pool.query('ALTER TABLE friend_notifications DROP CONSTRAINT IF EXISTS queue_test_reject');
  await second.close();
 }
});
