import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {startApp} from '../dist/app.js';

let app,base,pool;
const origin=process.env.APP_ORIGIN||'http://localhost:5173';
const suffix=randomUUID().slice(0,8);
const account={username:'Player_'+suffix,email:'test_'+suffix+'@example.test',password:'test-only-password-12345'};
let cookie,user;
const request=(path,{method='GET',body,session,allowedOrigin=origin}={})=>fetch(base+path,{method,headers:{...(method!=='GET'?{Origin:allowedOrigin}:{}),...(body?{'Content-Type':'application/json'}:{}),...(session?{Cookie:session}:{})},...(body?{body:JSON.stringify(body)}:{})});
before(async()=>{app=await startApp(0);base='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';pool=new pg.Pool({connectionString:process.env.DATABASE_URL});});
after(async()=>{if(pool){await pool.query('DELETE FROM users WHERE email=$1',[account.email]);await pool.end();}if(app)await app.close();});

test('register persists an Argon2id hash and an opaque hashed session; private profile is authenticated',async()=>{
  const response=await request('/auth/register',{method:'POST',body:account});
  assert.equal(response.status,201);user=await response.json();assert.equal(user.username,account.username);assert.equal(user.emailVerified,false);assert.ok(!('password_hash' in user));
  const raw=response.headers.get('set-cookie');assert.ok(/HttpOnly/i.test(raw)&&/SameSite=Lax/i.test(raw));cookie=raw.split(';')[0];
  const {rows}=await pool.query('SELECT password_hash FROM users WHERE id=$1',[user.id]);assert.ok(rows[0].password_hash.startsWith('$argon2id$'));
  const token=cookie.slice(cookie.indexOf('=')+1);const stored=await pool.query('SELECT token_hash FROM sessions WHERE user_id=$1',[user.id]);assert.ok(stored.rows[0].token_hash===createHash('sha256').update(token).digest('hex'));
  assert.equal((await request('/me')).status,401);
  const me=await request('/me',{session:cookie});assert.equal(me.status,200);assert.deepEqual(await me.json(),user);
});
test('bad registration, duplicate account, cross-origin request and bad password are rejected',async()=>{
  assert.equal((await request('/auth/register',{method:'POST',body:{...account,password:'short'}})).status,400);
  assert.equal((await request('/auth/register',{method:'POST',body:{...account,username:account.username.toUpperCase()}})).status,409);
  assert.equal((await request('/auth/login',{method:'POST',body:account,allowedOrigin:'https://untrusted.invalid'})).status,403);
  assert.equal((await request('/auth/login',{method:'POST',body:{...account,password:'wrong-password-12345'}})).status,401);
});
test('login rotates current session; expiration and logout revoke authentication',async()=>{
  const login=await request('/auth/login',{method:'POST',body:{email:account.email.toUpperCase(),password:account.password},session:cookie});
  assert.equal(login.status,200);const next=login.headers.get('set-cookie').split(';')[0];assert.ok(next!==cookie);
  assert.equal((await request('/me',{session:cookie})).status,401);
  assert.equal((await request('/me',{session:next})).status,200);
  await pool.query('UPDATE sessions SET expires_at=now()-interval \'1 second\' WHERE user_id=$1',[user.id]);
  assert.equal((await request('/me',{session:next})).status,401);
  const fresh=await request('/auth/login',{method:'POST',body:account});assert.equal(fresh.status,200);
  const latest=fresh.headers.get('set-cookie').split(';')[0];assert.equal((await request('/auth/logout',{method:'POST',session:latest})).status,204);
  assert.equal((await request('/me',{session:latest})).status,401);
});

test('account owner can revoke existing sessions across devices',async()=>{
  const sessions=[];
  for(let i=0;i<2;i++){
    const result=await request('/auth/login',{method:'POST',body:account});
    assert.equal(result.status,200);
    sessions.push(result.headers.get('set-cookie').split(';')[0]);
  }
  assert.equal((await request('/auth/logout-all',{method:'POST'})).status,401);
  assert.equal((await request('/auth/logout-all',{method:'POST',session:sessions[0]})).status,204);
  for(const session of sessions)assert.equal((await request('/me',{session})).status,401);
});
