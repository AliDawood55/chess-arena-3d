import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,rm,readdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startApp} from '../dist/app.js';
import {Accounts} from '../dist/accounts.js';
import {Database} from '../dist/database.js';
import {MobileSessions} from '../dist/mobile-sessions.js';
import {config} from '../dist/config.js';

const apps=[],accounts=[],native=[],bases=[],ids=[];
let pool,mail;
const previous={NODE_ENV:process.env.NODE_ENV,ARENA_LOCAL_MAIL_DIR:process.env.ARENA_LOCAL_MAIL_DIR};
const hash=token=>createHash('sha256').update(token).digest('hex');
const rejected=error=>error?.getStatus?.()===401;
const cookie=token=>config().cookieName+'='+token;
before(async()=>{
 mail=await mkdtemp(join(tmpdir(),'arena-mobile-auth-'));
 process.env.NODE_ENV='test';process.env.ARENA_LOCAL_MAIL_DIR=mail;
 for(let i=0;i<2;i++){
  const app=await startApp(0);apps.push(app);
  accounts.push(app.get(Accounts));native.push(new MobileSessions(app.get(Database),accounts[i]));
  bases.push('http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1');
 }
 pool=apps[0].get(Database).pool;
});
after(async()=>{
 try{
  if(pool&&ids.length)await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);
 }finally{
  try{await Promise.all(apps.map(app=>app.close()));}
  finally{
   if(mail)await rm(mail,{recursive:true,force:true});
   for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
 }
});
async function player(){
 const suffix=randomUUID().slice(0,8),email='native_'+suffix+'@example.test',password='disposable-native-password-123';
 const registered=await accounts[0].register({username:'Native_'+suffix,email,password},null);
 ids.push(registered.user.id);return {id:registered.user.id,email,password,web:registered.token};
}
const login=(i,p)=>native[i].login({email:p.email,password:p.password});
async function request(i,path,{token,bearer,body,origin=config().appOrigin}={}){
 const response=await fetch(bases[i]+path,{method:body===undefined?'GET':'POST',headers:{
  ...(token?{Cookie:cookie(token)}:{}),...(bearer?{Authorization:'Bearer '+bearer}:{}),
  ...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'})
 },...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)});
 await response.text();return response.status;
}
async function familyCount(id){
 return (await pool.query('SELECT count(*)::int AS n FROM mobile_sessions WHERE user_id=$1',[id])).rows[0].n;
}
test('opaque native proofs are hashed, time bounded and never authorize existing web routes',{timeout:30000},async()=>{
 const p=await player(),s=await login(0,p);
 assert.equal(s.user.id,p.id);assert.match(s.accessToken,/^ma_[a-f0-9]{64}$/);assert.match(s.refreshToken,/^mr_[a-f0-9]{64}$/);
 const {rows:[row]}=await pool.query('SELECT * FROM mobile_sessions WHERE id=$1',[s.sessionId]);
 assert.equal(row.access_hash,hash(s.accessToken));assert.equal(row.access_expires_at.getTime()-row.created_at.getTime(),300000);
 assert.equal(row.idle_expires_at.getTime()-row.created_at.getTime(),86400000);assert.equal(row.absolute_expires_at.getTime()-row.created_at.getTime(),604800000);
 const refresh=(await pool.query('SELECT token_hash FROM mobile_refresh_tokens WHERE session_id=$1',[s.sessionId])).rows[0];
 assert.equal(refresh.token_hash,hash(s.refreshToken));
 assert.deepEqual(await native[1].authenticate(s.accessToken),{sessionId:s.sessionId,userId:p.id});
 await assert.rejects(native[1].authenticate(s.refreshToken),rejected);
 await assert.rejects(native[1].authenticate(p.web),rejected);
 await assert.rejects(native[1].rotate(p.web),rejected);
 await assert.rejects(native[1].rotate(s.accessToken),rejected);
 assert.equal(await request(1,'/me',{token:s.accessToken}),401);
 assert.equal(await request(1,'/me',{bearer:s.accessToken}),401);
 assert.equal(await request(1,'/me',{token:p.web}),200);
 assert.equal(await request(0,'/mobile/auth/login',{body:{email:p.email,password:p.password}}),404);
 assert.equal(await request(0,'/mobile/auth/login',{origin:'capacitor://localhost',body:{email:p.email,password:p.password}}),403);
 await pool.query("UPDATE mobile_sessions SET access_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[s.sessionId]);
 await assert.rejects(native[0].authenticate(s.accessToken),rejected);
 const next=await native[1].rotate(s.refreshToken);
 assert.equal(next.sessionId,s.sessionId);assert.equal(next.absoluteExpiresAt,s.absoluteExpiresAt);
 assert.deepEqual(await native[0].authenticate(next.accessToken),{sessionId:s.sessionId,userId:p.id});
 await assert.rejects(native[0].authenticate(s.accessToken),rejected);
});
test('replayed refresh revokes its family across independent services, including concurrent rotation',{timeout:30000},async()=>{
 const p=await player(),a=await login(0,p),other=await login(1,p);
 const next=await native[1].rotate(a.refreshToken);
 await assert.rejects(native[0].rotate(a.refreshToken),rejected);
 await assert.rejects(native[1].authenticate(next.accessToken),rejected);
 await assert.rejects(native[1].rotate(next.refreshToken),rejected);
 assert.equal(await familyCount(p.id),1);
 assert.equal((await native[0].authenticate(other.accessToken)).userId,p.id);
 const pair=await Promise.allSettled([native[0].rotate(other.refreshToken),native[1].rotate(other.refreshToken)]);
 assert.equal(pair.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(pair.filter(r=>r.status==='rejected'&&rejected(r.reason)).length,1);
 const winner=pair.find(r=>r.status==='fulfilled').value;
 await assert.rejects(native[0].authenticate(winner.accessToken),rejected);
 assert.equal(await familyCount(p.id),0);
 assert.equal(await request(1,'/me',{token:p.web}),200);
});
test('web password change, password reset and logout-all revoke native families atomically',{timeout:30000},async()=>{
 const p=await player(),s=await login(0,p);
 const changed=await accounts[1].changePassword({currentPassword:p.password,newPassword:'disposable-new-native-password-456'},p.web);
 await assert.rejects(native[1].authenticate(s.accessToken),rejected);await assert.rejects(native[0].rotate(s.refreshToken),rejected);
 p.password='disposable-new-native-password-456';p.web=changed.token;
 const fresh=await login(1,p);
 assert.equal(await request(0,'/auth/logout-all',{token:p.web,body:{}}),204);
 await assert.rejects(native[1].authenticate(fresh.accessToken),rejected);
 const afterLogout=await login(0,p);
 await accounts[1].requestPasswordReset({email:p.email},'mobile-test-reset');
 const messages=await Promise.all((await readdir(mail)).map(async name=>JSON.parse(await readFile(join(mail,name),'utf8'))));
 const message=messages.find(x=>x.recipient===p.email&&x.purpose==='reset_password');assert.ok(message);
 await accounts[0].confirmPasswordReset({token:message.token,newPassword:'disposable-reset-native-password-789'},'mobile-test-reset');
 await assert.rejects(native[0].rotate(afterLogout.refreshToken),rejected);await assert.rejects(native[1].authenticate(afterLogout.accessToken),rejected);
 assert.equal(await familyCount(p.id),0);
});
test('family admission is bounded and explicit revoke, expiry and rotation exhaustion are scoped',{timeout:30000},async()=>{
 const p=await player(),sessions=[];
 for(let i=0;i<5;i++)sessions.push(await login(i%2,p));
 await assert.rejects(login(1,p),error=>error?.getStatus?.()===409);
 assert.equal(await familyCount(p.id),5);
 await native[1].revoke(sessions[0].refreshToken);await native[0].revoke(sessions[0].refreshToken);
 await assert.rejects(native[0].authenticate(sessions[0].accessToken),rejected);
 const extra=await login(1,p);assert.equal(await familyCount(p.id),5);
 await pool.query("UPDATE mobile_sessions SET access_expires_at=clock_timestamp()-interval '1 second',idle_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[extra.sessionId]);
 await assert.rejects(native[0].rotate(extra.refreshToken),rejected);assert.equal(await familyCount(p.id),4);
 await pool.query('UPDATE mobile_sessions SET rotations=2048 WHERE id=$1',[sessions[1].sessionId]);
 await assert.rejects(native[1].rotate(sessions[1].refreshToken),rejected);assert.equal(await familyCount(p.id),3);
 assert.equal((await native[0].authenticate(sessions[2].accessToken)).userId,p.id);
 // Account deletion cascades both families and their retained proof digests.
 await pool.query('DELETE FROM users WHERE id=$1',[p.id]);
 assert.equal(await familyCount(p.id),0);
 assert.equal((await pool.query('SELECT count(*)::int n FROM mobile_refresh_tokens WHERE session_id=ANY($1::uuid[])',[sessions.map(s=>s.sessionId)])).rows[0].n,0);
});
