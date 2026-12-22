import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {Accounts} from '../dist/accounts.js';
import {Database} from '../dist/database.js';
import {MobileSessions,requireMobileGameSession} from '../dist/mobile-sessions.js';

test('transactional mobile session guard rejects revoked, rotated, expired and wrong-user access',{timeout:45000},async()=>{
 const app=await startApp(0),db=app.get(Database),accounts=app.get(Accounts),sessions=new MobileSessions(db,accounts);
 const ids=[];
 try{
  const create=async()=>{
   const suffix=randomUUID().slice(0,8),email='guard_'+suffix+'@example.test',password='disposable-native-guard-password-123';
   const account=await accounts.register({username:'Guard_'+suffix,email,password},null);
   ids.push(account.user.id);
   return sessions.login({email,password});
  };
  const first=await create(),other=await create();
  const guard=async(user,token)=>{
   const c=await db.pool.connect();
   try{await c.query('BEGIN');await requireMobileGameSession(c,user,token);await c.query('COMMIT');}
   catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  };
  const denied=e=>e?.getStatus?.()===401;
  await guard(first.user.id,first.accessToken);
  await assert.rejects(guard(other.user.id,first.accessToken),denied);
  await assert.rejects(guard(first.user.id,first.refreshToken),denied);
  const next=await sessions.rotate(first.refreshToken);
  await assert.rejects(guard(first.user.id,first.accessToken),denied);
  await guard(first.user.id,next.accessToken);
  await db.pool.query("UPDATE mobile_sessions SET access_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[next.sessionId]);
  await assert.rejects(guard(first.user.id,next.accessToken),denied);
  await sessions.revoke(other.refreshToken);
  await assert.rejects(guard(other.user.id,other.accessToken),denied);
 }finally{
  try{if(ids.length)await db.pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);}
  finally{await app.close();}
 }
});
