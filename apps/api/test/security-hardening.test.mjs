import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {startApp} from '../dist/app.js';
import {Accounts} from '../dist/accounts.js';
import {Database} from '../dist/database.js';
import {consume} from '../dist/http.js';

const origin=process.env.APP_ORIGIN||'http://localhost:5173';
const endpoint=app=>'http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
async function request(base,path,{method='GET',body,cookie,headers={}}={}){
 const r=await fetch(base+path,{method,headers:{...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)});
 const raw=await r.text();
 return {status:r.status,body:raw?JSON.parse(raw):null,cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
test('a nonmember cannot acquire another game row lock, even while that game is locked',{timeout:45000},async()=>{
 const app=await startApp(0),base=endpoint(app),pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2});
 const ids=[];let blocker;
 async function register(){
  const s=randomUUID().slice(0,8);
  const p=await request(base,'/auth/register',{method:'POST',body:{username:'Sec_'+s,email:'security_'+s+'@example.test',password:'disposable-security-test-123'}});
  assert.equal(p.status,201);ids.push(p.body.id);assert.ok(p.cookie);return p;
 }
 try{
  const a=await register(),b=await register(),outsider=await register();
  const room=await request(base,'/games',{method:'POST',cookie:a.cookie,body:{timeControl:'5+3'}});
  assert.equal(room.status,201);
  const id=room.body.game.id;
  const join=await request(base,'/invitations/redeem',{method:'POST',cookie:b.cookie,body:{token:room.body.invitation.token}});
  assert.equal(join.status,200);const path='/games/'+id,version=join.body.version;
  blocker=await pool.connect();await blocker.query('BEGIN');
  await blocker.query('SELECT id FROM games WHERE id=$1 FOR UPDATE',[id]);
  const results=await Promise.all([
   request(base,path,{cookie:outsider.cookie}),
   request(base,path+'/moves',{method:'POST',cookie:outsider.cookie,body:{from:'e2',to:'e4',expectedVersion:version,clientMoveId:randomUUID()}}),
   request(base,path+'/clock/press',{method:'POST',cookie:outsider.cookie,body:{expectedVersion:version}}),
   request(base,path+'/resign',{method:'POST',cookie:outsider.cookie,body:{expectedVersion:version}})
  ]);
  assert.deepEqual(results.map(r=>r.status),[404,404,404,404]);
  await blocker.query('ROLLBACK');blocker.release();blocker=undefined;
  for(const headers of [{Origin:'https://foreign.example'},{Origin:'null'},{'Sec-Fetch-Site':'cross-site'},{'Sec-Fetch-Site':'same-site'}]){
   assert.equal((await request(base,path,{cookie:a.cookie,headers})).status,403);
   assert.equal((await request(base,path,{method:'HEAD',cookie:a.cookie,headers})).status,403);
  }
  assert.equal((await request(base,path,{cookie:a.cookie,headers:{'Sec-Fetch-Site':'same-origin'}})).status,200);
  const move=await request(base,path+'/moves',{method:'POST',cookie:a.cookie,body:{from:'e2',to:'e4',expectedVersion:version,clientMoveId:randomUUID()}});
  assert.equal(move.status,200);assert.equal(move.body.moves[0].san,'e4');
 }finally{
  if(blocker){await blocker.query('ROLLBACK').catch(()=>{});blocker.release();}
  try{if(ids.length){await pool.query('DELETE FROM games WHERE white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])',[ids]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}}
  finally{await pool.end();await app.close();}
 }
});
test('the normalized login identity budget is shared across independent API instances, without revealing account existence',{timeout:30000},async()=>{
 const apps=[],email='security_budget_'+randomUUID()+'@example.test',key='login-identity:'+email;
 try{
  apps.push(await startApp(0));apps.push(await startApp(0));
  const db=apps[0].get(Database);
  // Preconsume the first nineteen attempts through the same production
  // counter. The final two requests exercise real password admission.
  for(let i=0;i<19;i++)assert.equal(await consume(db,key,20,900),true);
  const result=await Promise.all(apps.map(async(app,i)=>{
   try{await app.get(Accounts).login({email:i?' '+email.toUpperCase()+' ':email,password:'disposable-wrong-password-123'},null);return 200;}
   catch(error){return error.getStatus?.()??0;}
  }));
  assert.deepEqual(result.sort((a,b)=>a-b),[401,429]);
  const denied=await request(endpoint(apps[1]),'/auth/login',{method:'POST',body:{email,password:'disposable-wrong-password-123'}});
  assert.equal(denied.status,429);
  assert.equal(denied.body.message,'Too many attempts. Try again later.');
 }finally{
  if(apps.length)await apps[0].get(Database).pool.query('DELETE FROM request_budgets WHERE bucket=$1',[createHash('sha256').update(key).digest('hex')]);
  await Promise.all(apps.map(app=>app.close()));
 }
});
