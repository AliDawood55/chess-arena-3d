import pg from 'pg';
import {createMonthlyCompetition,freezeMonthlyCompetition} from '../dist/monthly-competition.js';
import {reviewMonthlyFixture} from '../dist/monthly-live.js';
const [action,month,...rest]=process.argv.slice(2);
if(!['create','freeze','review'].includes(action)||!month||(action==='review'?rest.length!==4:rest.length!==0))throw Error('Usage: monthly-competition.mjs create|freeze YYYY-MM OR review YYYY-MM FIXTURE accept|RESULT OPERATOR REASON');
const url=new URL(process.env.DATABASE_URL||'');
if(!['postgresql:','postgres:'].includes(url.protocol)||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.searchParams.has('host')||url.searchParams.has('port')||!['development','test'].includes(process.env.NODE_ENV||'')||process.env.ARENA_MONTHLY_ENABLED!=='1')throw Error('Experimental operator tool requires explicitly enabled local development/test database');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2,connectionTimeoutMillis:5000});
try{
 const result=await (action==='create'?createMonthlyCompetition(pool,month):action==='freeze'?freezeMonthlyCompetition(pool,month):reviewMonthlyFixture(pool,month,...rest));
 console.log(JSON.stringify(result,null,2));
}finally{await pool.end();}
