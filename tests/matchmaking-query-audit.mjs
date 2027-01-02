import {readFile,writeFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {isolatedNativeSchema} from '../apps/api/test/isolated-native-schema.mjs';
const isolation=await isolatedNativeSchema();
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
try{
 const users=Array.from({length:500},()=>randomUUID()),requests=users.map(()=>randomUUID());
 await pool.query(`INSERT INTO users(id,username,username_normalized,email,password_hash)
 SELECT id,'Bench_'||n,'bench_'||n,'bench_'||n||'@example.test','!fixture!' FROM unnest($1::uuid[]) WITH ORDINALITY t(id,n)`,[users]);
 const hashes=users.map(id=>createHash('sha256').update('isolated-'+id).digest('hex'));
 await pool.query(`INSERT INTO sessions(token_hash,user_id,expires_at) SELECT hash,id,now()+interval '1 hour' FROM unnest($1::text[],$2::uuid[]) t(hash,id)`,[hashes,users]);
 await pool.query(`INSERT INTO matchmaking_tickets(user_id,request_id,session_hash,clock_preset,expires_at)
 SELECT id,request,hash,'5+3',now()+interval '2 minutes' FROM unnest($1::uuid[],$2::uuid[],$3::text[]) t(id,request,hash)`,[users,requests,hashes]);
 const fen='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
 await pool.query(`INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,result,reason,ended_at,competition,clock_mode,clock_preset,white_ms,black_ms)
 SELECT gen_random_uuid(),($1::uuid[])[1+n%500],($1::uuid[])[1+(n+1)%500],'finished',$2,$2,CASE WHEN n%3=0 THEN '1/2-1/2' WHEN n%2=0 THEN '1-0' ELSE '0-1' END,'resign',now()-n*interval '1 second','casual','automatic','5+3',300000,300000 FROM generate_series(1,20000) n`,[users,fen]);
 await pool.query('ANALYZE users');await pool.query('ANALYZE games');await pool.query('ANALYZE sessions');await pool.query('ANALYZE matchmaking_tickets');
 const source=await readFile('apps/api/src/matchmaking.ts','utf8');
 const live=source.split('const ticketLive="')[1]?.split('";')[0];
 const query=source.split('const candidate=(await client.query<Ticket>(`')[1]?.split('`,[preset,user,competition,id,skill]')[0]?.replace('${ticketLive}',live);
 if(!query||query.includes('${'))throw Error('Review candidate query extraction');
 const plans=[];
 for(let run=0;run<3;run++){
  const result=await pool.query('EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) '+query,['5+3',users[0],'casual',requests[0],1200]);
  plans.push(result.rows[0]['QUERY PLAN'][0]);
 }
 const result={environment:'isolated PostgreSQL 18.4 on Windows; not deployment PostgreSQL 17',users:500,waitingTickets:500,finishedGames:20000,executionMs:plans.map(p=>p['Execution Time']),plans};
 await writeFile('test-results/mobile-final/matchmaking-query.json',JSON.stringify(result,null,2));
 console.log(JSON.stringify({...result,plans:undefined}));
}finally{await pool.end();await isolation.close();}
