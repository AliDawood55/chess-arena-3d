import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash,randomBytes} from 'node:crypto';
import {mkdtemp,readdir,readFile,lstat,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import {startApp} from '../dist/app.js';
import {LocalAccountMail} from '../dist/account-mail.js';

const origin=process.env.APP_ORIGIN||'http://localhost:5173';
const oldEnv={NODE_ENV:process.env.NODE_ENV,ARENA_LOCAL_MAIL_DIR:process.env.ARENA_LOCAL_MAIL_DIR};
const ids=[],apps=[],bases=[];
let pool,mailbox;
const hash=token=>createHash('sha256').update(token).digest('hex');
const token=()=>randomBytes(32).toString('hex');
async function request(index,path,{body,cookie,allowedOrigin=origin}={}){
 const response=await fetch(bases[index]+path,{
  method:body===undefined?'GET':'POST',
  headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{Origin:allowedOrigin,'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)
 });
 const raw=await response.text();
 assert.equal(response.headers.get('cache-control'),'no-store');
 return {status:response.status,data:raw?JSON.parse(raw):null,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function register(index=0){
 const suffix=randomUUID().slice(0,8),credentials={
  username:'Mail_'+suffix,email:'mail_'+suffix+'@example.test',password:'disposable-mail-original-pass-123'
 };
 const result=await request(index,'/auth/register',{body:credentials});
 assert.equal(result.status,201);assert.ok(result.cookie);ids.push(result.data.id);
 return {...credentials,id:result.data.id,cookie:result.cookie};
}
function login(index,user,password=user.password){
 return request(index,'/auth/login',{body:{email:user.email,password}});
}
const verifyRequest=(i,user)=>request(i,'/auth/email/request',{cookie:user?.cookie,body:{}});
const verifyConfirm=(i,user,proof)=>request(i,'/auth/email/confirm',{cookie:user?.cookie,body:{token:proof}});
const resetRequest=(i,email)=>request(i,'/auth/password/reset/request',{body:{email}});
const resetConfirm=(i,proof,newPassword='disposable-mail-replacement-pass-123')=>request(i,'/auth/password/reset/confirm',{body:{token:proof,newPassword}});
function accepted(response){
 assert.equal(response.status,202);assert.deepEqual(response.data,{accepted:true});assert.equal(response.cookie,undefined);
}
async function messages(){
 const result=[];
 for(const name of await readdir(mailbox)){
  assert.match(name,/^[a-f0-9-]{36}\.json$/);
  const path=join(mailbox,name),st=await lstat(path);
  assert.ok(st.isFile());
  if(process.platform!=='win32')assert.equal(st.mode&0o077,0);
  result.push({name,...JSON.parse(await readFile(path,'utf8'))});
 }
 return result;
}
async function deliver(user,purpose,action){
 const before=new Set((await messages()).map(m=>m.name));
 accepted(await action());
 const added=(await messages()).filter(m=>!before.has(m.name));
 assert.equal(added.length,1,'Exactly one local message expected');
 const m=added[0];
 assert.equal(m.recipient,user.email);assert.equal(m.purpose,purpose);
 assert.match(m.token,/^[a-f0-9]{64}$/);
 const fragment=purpose==='verify_email'?'verify-email':'reset-password';
 assert.equal(m.link,origin+'/#'+fragment+'='+m.token);
 const {rows}=await pool.query('SELECT email,token_hash,created_at,expires_at FROM account_challenges WHERE user_id=$1 AND purpose=$2',[user.id,purpose]);
 assert.equal(rows.length,1);const row=rows[0];
 assert.equal(row.email,user.email);assert.equal(row.token_hash,hash(m.token));assert.notEqual(row.token_hash,m.token);
 assert.equal(row.expires_at.toISOString(),m.expiresAt);
 assert.equal(row.expires_at.getTime()-row.created_at.getTime(),purpose==='verify_email'?1800000:900000);
 return m;
}
async function expire(user,purpose){
 await pool.query("UPDATE account_challenges SET created_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE user_id=$1 AND purpose=$2",[user.id,purpose]);
}
async function me(index,user,status){
 const r=await request(index,'/me',{cookie:user.cookie});assert.equal(r.status,status);return r.data;
}
async function challenges(user){
 return (await pool.query('SELECT purpose FROM account_challenges WHERE user_id=$1 ORDER BY purpose',[user.id])).rows.map(r=>r.purpose);
}
before(async()=>{
 mailbox=await mkdtemp(join(tmpdir(),'arena-account-mail-test-'));
 process.env.NODE_ENV='test';process.env.ARENA_LOCAL_MAIL_DIR=mailbox;
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:4});
 for(let i=0;i<2;i++){
  const app=await startApp(0);apps.push(app);bases.push('http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1');
 }
});
after(async()=>{
 try{await Promise.all(apps.map(app=>app.close()));}
 finally{
  try{
   if(pool){
    try{
     const keys=ids.flatMap(id=>['verify-user:'+id,'reset-user:'+id]);
     for(const action of ['verify-request','verify-confirm','reset-request','reset-confirm']){
      for(const ip of ['127.0.0.1','::ffff:127.0.0.1','::1'])keys.push(action+':ip:'+ip);
     }
     await pool.query('DELETE FROM request_budgets WHERE bucket=ANY($1::char(64)[])',[keys.map(key=>hash('account-challenge:'+key))]);
     if(ids.length)await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);
    }finally{await pool.end();}
   }
  }finally{
   if(mailbox)await rm(mailbox,{recursive:true,force:true});
   for(const [key,value] of Object.entries(oldEnv)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  }
 }
});

test('mail delivery is opt-in and local only; no token-reader HTTP route exists',{timeout:30000},async()=>{
 const original=process.env.ARENA_LOCAL_MAIL_DIR;
 delete process.env.ARENA_LOCAL_MAIL_DIR;
 let disabled;
 try{
  disabled=await startApp(0);
  const base='http://127.0.0.1:'+disabled.getHttpServer().address().port+'/api/v1';
  for(const [path,body] of [
   ['/auth/email/request',{}],
   ['/auth/email/confirm',{token:token()}],
   ['/auth/password/reset/request',{email:'unknown@example.test'}],
   ['/auth/password/reset/confirm',{token:token(),newPassword:'disposable-disabled-pass-123'}]
  ]){
   const response=await fetch(base+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
   assert.equal(response.status,503);await response.text();
  }
  const absent=await fetch(base+'/auth/mailbox',{signal:AbortSignal.timeout(5000)});
  assert.equal(absent.status,404);await absent.text();
 }finally{
  if(disabled)await disabled.close();
  process.env.ARENA_LOCAL_MAIL_DIR=original;
 }
 try{
  process.env.NODE_ENV='production';assert.throws(()=>new LocalAccountMail(),/development\/test mode/);
  process.env.NODE_ENV='test';process.env.ARENA_LOCAL_MAIL_DIR='relative-mailbox';assert.throws(()=>new LocalAccountMail(),/absolute path/);
 }finally{process.env.NODE_ENV='test';process.env.ARENA_LOCAL_MAIL_DIR=original;}
 assert.equal((await messages()).length,0);
});

test('verification proof is private, account-bound, purpose-bound, replaceable and consumed only once',{timeout:30000},async()=>{
 const a=await register(0),b=await register(1);
 assert.equal((await me(0,a,200)).emailVerified,false);
 assert.equal((await verifyRequest(0,null)).status,401);
 assert.equal((await request(0,'/auth/email/request',{cookie:a.cookie,body:{email:b.email}})).status,400);
 assert.equal((await request(0,'/auth/email/request',{cookie:a.cookie,body:{},allowedOrigin:'https://untrusted.invalid'})).status,403);
 const first=await deliver(a,'verify_email',()=>verifyRequest(0,a));
 const second=await deliver(a,'verify_email',()=>verifyRequest(1,a));
 assert.notEqual(first.token,second.token);
 assert.equal((await verifyConfirm(0,a,first.token)).status,400);
 assert.equal((await verifyConfirm(1,b,second.token)).status,400);
 assert.equal((await verifyConfirm(0,null,second.token)).status,401);
 assert.equal((await resetConfirm(1,second.token)).status,400);
 assert.equal((await verifyConfirm(0,a,token())).status,400);
 const results=await Promise.all([verifyConfirm(0,a,second.token),verifyConfirm(1,a,second.token)]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
 const winner=results.find(r=>r.status===200);
 assert.equal(winner.data.id,a.id);assert.equal(winner.data.emailVerified,true);
 assert.equal((await me(1,a,200)).emailVerified,true);assert.equal((await me(0,b,200)).emailVerified,false);
 assert.deepEqual(await challenges(a),[]);
 const count=(await messages()).length;
 accepted(await verifyRequest(0,a));assert.equal((await messages()).length,count);
});

test('expired verification and per-account issuance budget cannot be bypassed on another API',{timeout:30000},async()=>{
 const a=await register();
 const first=await deliver(a,'verify_email',()=>verifyRequest(0,a));
 await expire(a,'verify_email');
 assert.equal((await verifyConfirm(1,a,first.token)).status,400);
 const second=await deliver(a,'verify_email',()=>verifyRequest(1,a));
 const third=await deliver(a,'verify_email',()=>verifyRequest(0,a));
 const count=(await messages()).length;
 assert.equal((await verifyRequest(1,a)).status,429);
 assert.equal((await messages()).length,count);
 assert.equal((await verifyConfirm(0,a,second.token)).status,400);
 assert.equal((await verifyConfirm(1,a,third.token)).status,200);
});

test('reset requests hide account existence in their response; expired and concurrent proofs cannot replace a password twice',{timeout:30000},async()=>{
 const a=await register(0),other=await login(1,a);assert.equal(other.status,200);
 const verification=await deliver(a,'verify_email',()=>verifyRequest(0,a));
 const count=(await messages()).length;
 accepted(await resetRequest(0,'unknown_'+randomUUID()+'@example.test'));
 assert.equal((await messages()).length,count);
 const first=await deliver(a,'reset_password',()=>resetRequest(1,a.email.toUpperCase()));
 assert.equal((await verifyConfirm(0,a,first.token)).status,400);
 await expire(a,'reset_password');
 assert.equal((await resetConfirm(1,first.token)).status,400);
 const second=await deliver(a,'reset_password',()=>resetRequest(0,a.email));
 assert.equal((await resetConfirm(1,first.token)).status,400);
 assert.equal((await resetConfirm(0,second.token,'short')).status,400);
 const choices=['disposable-recovered-password-A123','disposable-recovered-password-B456'];
 const results=await Promise.all([resetConfirm(0,second.token,choices[0]),resetConfirm(1,second.token,choices[1])]);
 assert.deepEqual(results.map(r=>r.status).sort(),[204,400]);
 const winner=results.findIndex(r=>r.status===204);
 assert.equal(results[winner].cookie,undefined);assert.equal(results[winner].data,null);
 assert.deepEqual(await challenges(a),[]);
 await me(0,a,401);await me(1,{cookie:other.cookie},401);
 assert.equal((await login(0,a)).status,401);
 assert.equal((await login(1,a,choices[1-winner])).status,401);
 const current=await login(1,a,choices[winner]);assert.equal(current.status,200);
 assert.equal(current.data.emailVerified,false);
 assert.equal((await verifyConfirm(1,{cookie:current.cookie},verification.token)).status,400);
 assert.equal((await resetConfirm(0,second.token)).status,400);
});

test('authenticated password rotation invalidates outstanding verification and reset proofs',{timeout:30000},async()=>{
 const a=await register();
 const verification=await deliver(a,'verify_email',()=>verifyRequest(0,a));
 const reset=await deliver(a,'reset_password',()=>resetRequest(1,a.email));
 const newPassword='disposable-rotation-with-mail-pass-123';
 const rotated=await request(0,'/auth/password/change',{cookie:a.cookie,body:{currentPassword:a.password,newPassword}});
 assert.equal(rotated.status,200);
 assert.deepEqual(await challenges(a),[]);
 assert.equal((await verifyConfirm(1,{cookie:rotated.cookie},verification.token)).status,400);
 assert.equal((await resetConfirm(0,reset.token)).status,400);
 await me(1,a,401);await me(0,{cookie:rotated.cookie},200);
});

test('reset account budget is shared but does not disclose quota exhaustion or replace the last valid proof',{timeout:30000},async()=>{
 const a=await register(1);
 await deliver(a,'reset_password',()=>resetRequest(0,a.email));
 await deliver(a,'reset_password',()=>resetRequest(1,a.email));
 const third=await deliver(a,'reset_password',()=>resetRequest(0,a.email));
 const count=(await messages()).length;
 accepted(await resetRequest(1,a.email));assert.equal((await messages()).length,count);
 const {rows}=await pool.query("SELECT token_hash FROM account_challenges WHERE user_id=$1 AND purpose='reset_password'",[a.id]);
 assert.equal(rows[0].token_hash,hash(third.token));
 assert.equal((await resetConfirm(1,third.token)).status,204);
 console.log('ACCOUNT_CHALLENGE_SMOKE '+JSON.stringify({localOnly:true,tokenDigests:true,accountAndPurposeBinding:true,expiry:true,oneTimeConsumption:true,rotationRevocation:true,sharedBudgets:true,genericResetResponse:true}));
});

test('reset-request IP limit is exact and shared across API replicas, without blocking a separate action',{timeout:30000},async()=>{
 // Reuse the disposable suite's loopback budget without assuming an
 // Express IPv4/IPv6 representation or a particular preceding test count.
 const buckets=['127.0.0.1','::ffff:127.0.0.1','::1'].map(ip=>hash('account-challenge:reset-request:ip:'+ip));
 const readBudget=async()=> (await pool.query('SELECT hits FROM request_budgets WHERE bucket=ANY($1::char(64)[]) AND expires_at>clock_timestamp()',[buckets])).rows;
 const previous=await readBudget();
 assert.equal(previous.length,1);
 const remaining=12-Number(previous[0].hits);
 assert.ok(remaining>0&&remaining<=12);
 const count=(await messages()).length;
 for(let i=0;i<remaining;i++)accepted(await resetRequest(i%2,'unknown_'+randomUUID()+'@example.test'));
 const full=await readBudget();
 assert.equal(full.length,1);assert.equal(Number(full[0].hits),12);
 for(const i of [0,1]){
  const response=await resetRequest(i,'unknown_'+randomUUID()+'@example.test');
  assert.equal(response.status,429);assert.equal(response.cookie,undefined);
 }
 assert.equal((await messages()).length,count);
 // The reset confirmation budget is distinct from the issuance budget.
 assert.equal((await resetConfirm(1,token())).status,400);
});
