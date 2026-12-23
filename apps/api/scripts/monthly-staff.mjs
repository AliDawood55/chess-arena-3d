// Trusted loopback development DB provisioning only. No HTTP role grant.
import pg from 'pg';
const [action,user,role,reason,...extra]=process.argv.slice(2);
const roles=['admin','arbiter','reviewer'];
if(!['grant','revoke'].includes(action)||!user||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(user)||!(action==='grant'?roles.includes(role):role==='-')||typeof reason!=='string'||reason.trim().length<12||reason.length>500||/[\u0000-\u001f\u007f]/.test(reason)||extra.length)throw Error('Usage: monthly-staff.mjs grant USER_UUID admin|arbiter|reviewer "REASON" | revoke USER_UUID - "REASON"');
const url=new URL(process.env.DATABASE_URL||'');
if(!['postgresql:','postgres:'].includes(url.protocol)||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.searchParams.has('host')||url.searchParams.has('port')||!['development','test'].includes(process.env.NODE_ENV||'')||process.env.ARENA_MONTHLY_ENABLED!=='1'||process.env.ARENA_MONTHLY_STAFF_ENABLED!=='1')throw Error('Staff provisioning requires explicitly enabled local development/test database');
const pool=new pg.Pool({connectionString:url.href,max:1,statement_timeout:8000,lock_timeout:3000});
const client=await pool.connect();
try{
 await client.query('BEGIN');
 const account=(await client.query('SELECT verified_at,deleted_at FROM users WHERE id=$1 FOR UPDATE',[user])).rows[0];
 if(!account||action==='grant'&&(!account.verified_at||account.deleted_at))throw Error('Verified active account required');
 if(action==='grant'){
  if((await client.query("SELECT 1 FROM monthly_competition_entries e JOIN monthly_competitions t USING(month) WHERE e.user_id=$1 AND t.state<>'cancelled' AND NOT EXISTS(SELECT 1 FROM monthly_competition_publications p WHERE p.month=t.month)",[user])).rowCount)throw Error('Use a dedicated staff account without an active tournament entry');
  await client.query('INSERT INTO monthly_staff(user_id,role) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET role=excluded.role,granted_at=clock_timestamp(),revoked_at=NULL',[user,role]);
 }else if((await client.query('UPDATE monthly_staff SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE user_id=$1',[user])).rowCount!==1)throw Error('No staff assignment');
 await client.query("INSERT INTO monthly_staff_audit(actor_role,target_id,action,justification) VALUES('bootstrap',$1,$2,$3)",[user,action,reason.trim()]);
 await client.query('COMMIT');console.log(JSON.stringify({action,user,role:action==='grant'?role:null}));
}catch(error){await client.query('ROLLBACK');throw error;}
finally{client.release();await pool.end();}
