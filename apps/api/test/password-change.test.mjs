import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
import * as argon2 from 'argon2';
import {startApp} from '../dist/app.js';
import {openEvents} from '../../../tests/distributed/event-stream.mjs';

const origin=process.env.APP_ORIGIN||'http://localhost:5173';
const apps=[],bases=[],ids=[],streams=[];
let pool;
const hash=value=>createHash('sha256').update(value).digest('hex');
const bucket=id=>hash('password-change:'+id);
const cookieHash=cookie=>hash(cookie.slice(cookie.indexOf('=')+1));
async function request(index,path,{body,cookie,allowedOrigin=origin}={}){
 const response=await fetch(bases[index]+path,{
  method:body===undefined?'GET':'POST',
  headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{Origin:allowedOrigin,'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)
 });
 const raw=await response.text(),setCookie=response.headers.get('set-cookie');
 return {status:response.status,data:raw?JSON.parse(raw):null,cookie:setCookie?.split(';')[0],setCookie,cache:response.headers.get('cache-control')};
}
async function register(index=0){
 const suffix=randomUUID().slice(0,8);
 const credentials={username:'Rotate_'+suffix,email:'rotate_'+suffix+'@example.test',password:'disposable-original-password-123'};
 const result=await request(index,'/auth/register',{body:credentials});
 assert.equal(result.status,201);assert.ok(result.cookie);
 ids.push(result.data.id);
 return {...credentials,id:result.data.id,cookie:result.cookie};
}
function login(index,account,password=account.password){
 return request(index,'/auth/login',{body:{email:account.email,password}});
}
function change(index,cookie,currentPassword,newPassword,extra={}){
 return request(index,'/auth/password/change',{body:{currentPassword,newPassword},cookie,...extra});
}
async function me(index,cookie,status){
 const result=await request(index,'/me',{cookie});assert.equal(result.status,status);return result.data;
}
async function sessionHashes(id){
 return (await pool.query('SELECT token_hash FROM sessions WHERE user_id=$1 ORDER BY token_hash',[id])).rows.map(row=>row.token_hash);
}
before(async()=>{
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:4});
 for(let i=0;i<2;i++){
  const app=await startApp(0);apps.push(app);
  bases.push('http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1');
 }
});
after(async()=>{
 try{
  await Promise.all(streams.map(stream=>stream.close()));
 }finally{
  try{await Promise.all(apps.map(app=>app.close()));}
  finally{
   if(pool){
    try{
     if(ids.length){
      await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);
      await pool.query('DELETE FROM request_budgets WHERE bucket=ANY($1::char(64)[])',[ids.map(bucket)]);
      await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);
     }
    }finally{await pool.end();}
   }
  }
 }
});

test('password rotation requires the current credential and atomically revokes other sessions and their SSE access',{timeout:30000},async()=>{
 const a=await register(0),b=await register(1);
 const second=await login(1,a);assert.equal(second.status,200);
 assert.equal((await sessionHashes(a.id)).length,2);
 const nextPassword='disposable-replacement-password-456';
 const beforeHash=(await pool.query('SELECT password_hash FROM users WHERE id=$1',[a.id])).rows[0].password_hash;
 // Preserve any existing verification, profile and game information.
 await pool.query('UPDATE users SET verified_at=clock_timestamp() WHERE id=$1',[a.id]);
 const created=await request(0,'/games',{cookie:a.cookie,body:{timeControl:'untimed'}});
 assert.equal(created.status,201);
 const joined=await request(1,'/invitations/redeem',{cookie:b.cookie,body:{token:created.data.invitation.token}});
 assert.equal(joined.status,200);
 const path='/games/'+joined.data.id;
 const oldStream=await openEvents(bases[1]+path+'/events',second.cookie);streams.push(oldStream);
 assert.deepEqual(await oldStream.next(),{event:'ready',data:{}});
 try{
  assert.equal((await change(0,null,a.password,nextPassword)).status,401);
  assert.equal((await change(1,a.cookie,a.password,nextPassword,{allowedOrigin:'https://untrusted.invalid'})).status,403);
  assert.equal((await change(0,a.cookie,a.password,'short')).status,400);
  assert.equal((await change(0,a.cookie,a.password,a.password)).status,400);
  assert.equal((await request(0,'/auth/password/change',{cookie:a.cookie,body:{currentPassword:a.password,newPassword:nextPassword,userId:b.id}})).status,400);
  assert.equal((await change(0,a.cookie,'disposable-wrong-password-123',nextPassword)).status,401);
  assert.equal((await sessionHashes(a.id)).length,2);
  assert.equal((await pool.query('SELECT password_hash FROM users WHERE id=$1',[a.id])).rows[0].password_hash,beforeHash);
  const result=await change(0,a.cookie,a.password,nextPassword);
  assert.equal(result.status,200);assert.equal(result.data.id,a.id);
  assert.equal(result.data.emailVerified,true);
  assert.deepEqual(Object.keys(result.data).sort(),['avatar','createdAt','email','emailVerified','id','username']);
  assert.match(result.setCookie,/HttpOnly/i);assert.match(result.setCookie,/SameSite=Lax/i);
  if(process.env.NODE_ENV==='production')assert.match(result.setCookie,/Secure/i);
  assert.equal(result.cache,'no-store');
  assert.ok(result.cookie!==a.cookie&&result.cookie!==second.cookie);
  const updated=(await pool.query('SELECT password_hash FROM users WHERE id=$1',[a.id])).rows[0].password_hash;
  assert.ok(updated.startsWith('$argon2id$')&&updated!==beforeHash);
  assert.equal(await argon2.verify(updated,nextPassword),true);
  assert.deepEqual(await sessionHashes(a.id),[cookieHash(result.cookie)]);
  for(const index of [0,1]){
   await me(index,a.cookie,401);await me(index,second.cookie,401);
   assert.equal((await me(index,result.cookie,200)).id,a.id);
  }
  // A stale logout-all cannot revoke the new session.
  assert.equal((await request(1,'/auth/logout-all',{cookie:second.cookie,body:{}})).status,401);
  await me(1,result.cookie,200);
  // A new committed move cannot be delivered to the revoked SSE session.
  const first=await request(0,path+'/moves',{cookie:result.cookie,body:{from:'e2',to:'e4',expectedVersion:1,clientMoveId:randomUUID()}});
  assert.equal(first.status,200);assert.equal(first.data.version,2);
  assert.equal(await oldStream.next(),null);
  const newStream=await openEvents(bases[1]+path+'/events',result.cookie);streams.push(newStream);
  try{
   assert.deepEqual(await newStream.next(),{event:'ready',data:{}});
   const reply=await request(0,path+'/moves',{cookie:b.cookie,body:{from:'e7',to:'e5',expectedVersion:2,clientMoveId:randomUUID()}});
   assert.equal(reply.status,200);
   assert.deepEqual(await newStream.next(),{event:'changed',data:{version:3}});
  }finally{await newStream.close();}
  assert.equal((await login(1,a)).status,401);
  assert.equal((await login(1,a,nextPassword)).status,200);
 }finally{await oldStream.close();}
});

test('simultaneous rotations on independent API instances permit only one old-password proof to commit',{timeout:30000},async()=>{
 const a=await register(0),other=await login(1,a);assert.equal(other.status,200);
 const choices=['disposable-concurrent-password-A123','disposable-concurrent-password-B456'];
 const results=await Promise.all([
  change(0,a.cookie,a.password,choices[0]),
  change(1,other.cookie,a.password,choices[1])
 ]);
 assert.deepEqual(results.map(x=>x.status).sort(),[200,401]);
 const winner=results.findIndex(x=>x.status===200),result=results[winner];
 assert.ok(result.cookie);
 assert.deepEqual(await sessionHashes(a.id),[cookieHash(result.cookie)]);
 await me(0,a.cookie,401);await me(1,other.cookie,401);
 await me(1,result.cookie,200);
 assert.equal((await login(1,a)).status,401);
 assert.equal((await login(1,a,choices[1-winner])).status,401);
 assert.equal((await login(0,a,choices[winner])).status,200);
});

test('a stale verified login cannot issue a session after a competing password update commits',{timeout:30000},async()=>{
 const a=await register(0);
 const nextPassword='disposable-race-replacement-password-123';
 const replacement=await argon2.hash(nextPassword,{type:argon2.argon2id,memoryCost:19456,timeCost:2,parallelism:1});
 const locked=await pool.connect();
 let pending,committed=false;
 try{
  await locked.query('BEGIN');
  const pid=(await locked.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  await locked.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[a.id]);
  // The read and hash verification can finish; the new user-row lock must
  // block session issuance. Observe a real PostgreSQL wait, not a sleep
  // guessed to coincide with Argon2 execution.
  pending=login(1,a);pending.catch(()=>{});
  const until=Date.now()+6000;
  let waiting=false;
  while(Date.now()<until){
   const {rows}=await pool.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))) AS waiting',[pid]);
   if(rows[0].waiting){waiting=true;break;}
   await delay(30);
  }
  assert.ok(waiting,'Expected login to serialize on the account row');
  // Simulate the committed credential/session replacement of the endpoint
  // while the already-verified login waits for its lock.
  await locked.query('UPDATE users SET password_hash=$2 WHERE id=$1',[a.id,replacement]);
  await locked.query('DELETE FROM sessions WHERE user_id=$1',[a.id]);
  await locked.query('COMMIT');committed=true;
  const result=await pending;
  assert.equal(result.status,401);assert.equal(result.cookie,undefined);
  assert.deepEqual(await sessionHashes(a.id),[]);
  await me(0,a.cookie,401);
  assert.equal((await login(1,a,nextPassword)).status,200);
 }finally{
  try{if(!committed)await locked.query('ROLLBACK');}
  finally{locked.release();if(pending)await pending.catch(()=>{});}
 }
});

test('authenticated password-change attempt budget is shared between instances and resets after expiry',{timeout:30000},async()=>{
 const a=await register(0),other=await login(1,a);assert.equal(other.status,200);
 const nextPassword='disposable-budget-replacement-password-123';
 for(let i=0;i<5;i++){
  const result=await change(i%2,i%2?other.cookie:a.cookie,'disposable-wrong-password-123',nextPassword);
  assert.equal(result.status,401);
 }
 const denied=await change(1,other.cookie,a.password,nextPassword);
 assert.equal(denied.status,429);
 assert.equal((await sessionHashes(a.id)).length,2);
 await me(0,a.cookie,200);await me(1,other.cookie,200);
 await pool.query("UPDATE request_budgets SET expires_at=clock_timestamp()-interval '1 second' WHERE bucket=$1",[bucket(a.id)]);
 const renewed=await change(0,a.cookie,a.password,nextPassword);
 assert.equal(renewed.status,200);
 assert.deepEqual(await sessionHashes(a.id),[cookieHash(renewed.cookie)]);
 await me(1,other.cookie,401);await me(1,renewed.cookie,200);
 console.log('ACCOUNT_ROTATION_SMOKE '+JSON.stringify({sharedBudget:true,attempts:5,expiryReset:true,replicas:2}));
});

test('stored Argon2id PHC hashes remain usable across a library upgrade and password rotation',{timeout:30000},async()=>{
 // Synthetic, independently generated Argon2 v19 PHC fixture using the
 // original 19 MiB / 2 iterations / 1 lane policy. Not a real credential
 // or a hash generated by the dependency under test.
 const password='disposable-legacy-password-123';
 const legacy='$argon2id$v=19$m=19456,t=2,p=1$YXJlbmEtdGVzdC1zYWx0IQ$kWApKYEfzIGhVJzYW7E2IAql8FFd76aOt0yDO5C0PC8';
 const a=await register(1);
 await pool.query('UPDATE users SET password_hash=$2 WHERE id=$1',[a.id,legacy]);
 await pool.query('DELETE FROM sessions WHERE user_id=$1',[a.id]);
 assert.equal(await argon2.verify(legacy,password),true);
 assert.equal(await argon2.verify(legacy,'disposable-incorrect-password-123'),false);
 assert.equal((await login(0,a,'disposable-incorrect-password-123')).status,401);
 const logged=await login(1,a,password);
 assert.equal(logged.status,200);
 assert.equal(logged.data.id,a.id);
 assert.equal((await pool.query('SELECT password_hash FROM users WHERE id=$1',[a.id])).rows[0].password_hash,legacy);
 const fresh='disposable-upgraded-password-456';
 const rotated=await change(1,logged.cookie,password,fresh);
 assert.equal(rotated.status,200);
 const updated=(await pool.query('SELECT password_hash FROM users WHERE id=$1',[a.id])).rows[0].password_hash;
 assert.match(updated,/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
 assert.equal(await argon2.verify(updated,fresh),true);
 assert.equal(await argon2.verify(updated,password),false);
 await me(0,logged.cookie,401);
 await me(0,rotated.cookie,200);
 assert.equal((await login(0,a,password)).status,401);
 assert.equal((await login(0,a,fresh)).status,200);
});
