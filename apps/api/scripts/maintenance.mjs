// Run against the intended database with a restricted maintenance role.
// Bounded batch, no game/reward deletion. Safe to invoke from multiple hosts.
import pg from 'pg';
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is required');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,statement_timeout:10000,lock_timeout:2000});
const client=await pool.connect();
try{
 await client.query('BEGIN');
 const {rows}=await client.query('SELECT pg_try_advisory_xact_lock(17381235) AS acquired');
 if(!rows[0].acquired){await client.query('ROLLBACK');console.log('Maintenance already running');}
 else{
  const counts={};
  for(const [table,condition] of [['game_presence',"last_seen_at<now()-interval '1 hour'"],['request_budgets','expires_at<now()'],['sessions','expires_at<now()'],['mobile_sessions','idle_expires_at<=now() OR absolute_expires_at<=now()'],['account_challenges','expires_at<now()'],['social_login_attempts','expires_at<now()'],['social_friends','expires_at<now()'],['matchmaking_tickets',"expires_at<now()-interval '24 hours' AND (game_id IS NULL OR EXISTS (SELECT 1 FROM games WHERE games.id=matchmaking_tickets.game_id AND games.state='finished'))"]]){
   // Table names and predicates are fixed literals, never from user input.
   const result=await client.query(`DELETE FROM ${table} WHERE ctid IN
      (SELECT ctid FROM ${table} WHERE ${condition} LIMIT 1000 FOR UPDATE SKIP LOCKED)`);
   counts[table]=result.rowCount;
  }
  await client.query('COMMIT');console.log(JSON.stringify(counts));
 }
}catch(e){await client.query('ROLLBACK');throw e;}
finally{client.release();await pool.end();}
