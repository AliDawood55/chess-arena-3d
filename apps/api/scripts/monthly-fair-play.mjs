import pg from 'pg';
import {queueMonthlyAnalysis,runMonthlyAnalysis} from './monthly-engine.mjs';
const [action,value,...rest]=process.argv.slice(2);
const url=new URL(process.env.DATABASE_URL||'');
if(!['postgresql:','postgres:'].includes(url.protocol)||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.searchParams.has('host')||url.searchParams.has('port')||!['development','test'].includes(process.env.NODE_ENV||'')||process.env.ARENA_MONTHLY_ENABLED!=='1')throw Error('Experimental operator tool requires explicitly enabled local development/test database');
if(rest.length||!['queue','run','inspect'].includes(action)||(action==='inspect'?!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value||''):action==='run'?value!==undefined&&(!/^\d+$/.test(value)||Number(value)<1||Number(value)>10):value!==undefined))throw Error('Usage: monthly-fair-play.mjs queue|run [1..10]|inspect GAME_UUID');
const pool=new pg.Pool({connectionString:url.href,max:2,connectionTimeoutMillis:5000});
try{
 if(action==='queue'){
  await queueMonthlyAnalysis(pool);
  console.log(JSON.stringify((await pool.query('SELECT state,count(*)::int AS count FROM monthly_competition_analysis GROUP BY state ORDER BY state')).rows));
 }else if(action==='inspect'){
  const row=(await pool.query('SELECT state,attempts,completed_at,evidence FROM monthly_competition_analysis WHERE game_id=$1',[value])).rows[0];
  if(!row)throw Error('Evidence not found');
  console.log(JSON.stringify(row,null,2));
 }else{
  const summary={};
  for(let i=0;i<Number(value||1);i++){
   const result=await runMonthlyAnalysis(pool);
   summary[result.state]=(summary[result.state]||0)+1;
   if(result.state==='empty'||result.state==='retry')break;
  }
  console.log(JSON.stringify(summary));
 }
}finally{await pool.end();}
